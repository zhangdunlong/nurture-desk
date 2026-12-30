/**
 * 故事朗读钩子与控制条。
 *
 * 三种声音走同一套「逐段推进」的骨架：
 *   - system：Android 走原生 StoryTts（每段一次完成回调推进下一段），
 *     桌面与网页走 Web Speech（SpeechSynthesisUtterance 的 onend）。
 *   - timbre（我的音色 · 本机转换）：Android 上先用系统 TTS 导出当前段 WAV
 *     （StoryTtsPlugin.synthesizeToFile），本机按音色画像做音高 / 共振峰 / 明亮度转换后
 *     用 Audio 播放，并提前导出、转换下一段；导出或转换失败退回系统朗读（只调音高）。
 *     桌面与网页拿不到系统语音音频流，直接按基频调 Web Speech 音高。
 *   - clone：逐段向声音服务请求合成（后一段提前预取），用 Audio 播放。
 *
 * 所有异步回调都带 session 号：停止、暂停、换段、改语速都会让旧 session 作废，
 * 旧的 onend / 回调晚到也不会把新的一轮带跑。朗读只是「念」，不写「讲过了」。
 */
import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { useVoiceSettings } from './voice-store';
import {
  audioUrlFromBase64,
  audioUrlFromBytes,
  cloneSynthesize,
  convertSystemSpeech,
  nativeTtsSpeak,
  nativeTtsStop,
  nativeTtsSynthesize,
  onNativeTtsProgress,
  voiceShell,
  setVoiceSettings,
} from '../data/voice';
import {
  effectiveVoiceMode,
  isValidRate,
  modeLabel,
  SPEECH_RATES,
  type VoiceMode,
  type VoiceSettings,
} from '../lib/story/speech';

export type ReadStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export type StoryReader = {
  status: ReadStatus;
  /** 当前正在念 / 暂停住的段落下标，-1 表示没有 */
  current: number;
  message: string;
  rate: number;
  voiceMode: VoiceMode;
  voiceLabel: string;
  active: boolean;
  toggle: () => void;
  stop: () => void;
  setRate: (r: number) => void;
};

type CloneResult = { base64: string; mime: string };

type PendingUtter = {
  id: string;
  resolve: () => void;
  reject: (e: Error) => void;
  timer: number;
};

export function useStoryReader(paras: string[], storyKey: string): StoryReader {
  const settings = useVoiceSettings();
  const mode = effectiveVoiceMode(settings);
  const [status, setStatus] = useState<ReadStatus>('idle');
  const [current, setCurrent] = useState(-1);
  const [message, setMessage] = useState('');

  const settingsRef = useRef<VoiceSettings>(settings);
  settingsRef.current = settings;
  const parasRef = useRef<string[]>(paras);
  parasRef.current = paras;
  const statusRef = useRef<ReadStatus>(status);
  statusRef.current = status;
  const currentRef = useRef(-1);
  currentRef.current = current;

  const aliveRef = useRef(true);
  const sessionRef = useRef(0);
  const utterSeqRef = useRef(0);
  const pendingUtterRef = useRef<PendingUtter | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** 用户自己按的暂停（Audio 挂起等「继续」）；false 时 Audio 被暂停视为被别的应用抢了音频焦点 */
  const holdRef = useRef(false);
  const urlsRef = useRef<string[]>([]);
  const webCancelRef = useRef<(() => void) | null>(null);
  const cloneCacheRef = useRef<Record<string, Promise<CloneResult>>>({});
  /** 本机音色转换：每段导出 + 转换后的 Blob URL（按 画像+语速+文本 缓存，停止时连同 URL 一起清） */
  const timbreCacheRef = useRef<Record<string, Promise<{ url: string }>>>({});

  function revokeUrls(): void {
    const list = urlsRef.current;
    urlsRef.current = [];
    for (let i = 0; i < list.length; i++) {
      try {
        URL.revokeObjectURL(list[i]);
      } catch (e) {
        // 忽略
      }
    }
  }

  /** 立刻掐断所有声音并让本轮 session 作废（不碰状态） */
  function hardStop(): void {
    sessionRef.current++;
    const p = pendingUtterRef.current;
    if (p) {
      pendingUtterRef.current = null;
      window.clearTimeout(p.timer);
      try {
        p.resolve();
      } catch (e) {
        // 忽略
      }
    }
    if (voiceShell() === 'android') {
      try {
        void nativeTtsStop();
      } catch (e) {
        // 忽略
      }
    }
    const cancel = webCancelRef.current;
    webCancelRef.current = null;
    if (cancel) {
      try {
        cancel();
      } catch (e) {
        // 忽略
      }
    }
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (e) {
      // 忽略
    }
    const a = audioRef.current;
    audioRef.current = null;
    holdRef.current = false;
    if (a) {
      a.onended = null;
      a.onerror = null;
      a.onpause = null;
      a.onplaying = null;
      try {
        a.pause();
      } catch (e) {
        // 忽略
      }
    }
    timbreCacheRef.current = {};
    revokeUrls();
  }

  /* 原生 TTS 的完成 / 出错事件：只认当前等待中的那一句 id */
  useEffect(function () {
    return onNativeTtsProgress(function (ev) {
      const p = pendingUtterRef.current;
      if (!p || !ev || ev.id !== p.id) return;
      if (ev.status === 'done') {
        pendingUtterRef.current = null;
        window.clearTimeout(p.timer);
        p.resolve();
      } else if (ev.status === 'error') {
        pendingUtterRef.current = null;
        window.clearTimeout(p.timer);
        p.reject(new Error(ev.message || '系统朗读出错'));
      }
    });
  }, []);

  /* 卸载：把声音停干净 */
  useEffect(function () {
    aliveRef.current = true;
    return function () {
      aliveRef.current = false;
      hardStop();
    };
  }, []);

  /* 换故事：停掉上一轮，合成缓存也按故事清掉 */
  useEffect(
    function () {
      hardStop();
      cloneCacheRef.current = {};
      timbreCacheRef.current = {};
      if (aliveRef.current) {
        setStatus('idle');
        setCurrent(-1);
        setMessage('');
      }
    },
    [storyKey]
  );

  /* 声音模式被别处改掉（如删了克隆声音）：正在进行的朗读作废，免得用旧声音念完 */
  useEffect(
    function () {
      hardStop();
      if (aliveRef.current) {
        setStatus('idle');
        setCurrent(-1);
        setMessage('');
      }
    },
    [mode]
  );

  function webSpeak(text: string, rate: number, pitch: number): Promise<void> {
    return new Promise(function (resolve, reject) {
      const syn = window.speechSynthesis;
      if (!syn || typeof SpeechSynthesisUtterance === 'undefined') {
        reject(new Error('当前环境不支持系统朗读'));
        return;
      }
      try {
        syn.cancel();
      } catch (e) {
        // 忽略
      }
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      u.rate = Math.max(0.5, Math.min(2, rate));
      u.pitch = Math.max(0.5, Math.min(2, pitch));
      try {
        const voices = syn.getVoices ? syn.getVoices() : [];
        for (let i = 0; i < voices.length; i++) {
          if (/^zh([-_]CN|[-_]Hans)?/i.test(String(voices[i].lang || ''))) {
            u.voice = voices[i];
            break;
          }
        }
      } catch (e) {
        // 拿不到语音列表就用引擎默认
      }
      let done = false;
      function finish(ok: boolean, err?: string) {
        if (done) return;
        done = true;
        webCancelRef.current = null;
        if (ok) resolve();
        else reject(new Error(err || '浏览器朗读失败'));
      }
      u.onend = function () {
        finish(true);
      };
      u.onerror = function (ev: Event) {
        const code = ev && typeof ev === 'object' ? String((ev as unknown as { error?: string }).error || '') : '';
        if (code === 'interrupted' || code === 'canceled') finish(true);
        else finish(false, '浏览器朗读失败' + (code ? '：' + code : ''));
      };
      webCancelRef.current = function () {
        finish(true);
      };
      try {
        syn.speak(u);
      } catch (e) {
        finish(false, '浏览器朗读失败');
      }
    });
  }

  async function speakParagraphSystem(i: number, session: number): Promise<void> {
    const text = parasRef.current[i];
    if (!text) return;
    /* 高亮与「暂停后从哪段继续」都看 current：换成系统 / 本机音色朗读时也要逐段更新 */
    if (session === sessionRef.current) setCurrent(i);
    const st = settingsRef.current;
    const pitch = effectiveVoiceMode(st) === 'timbre' && st.offline ? st.offline.pitch : 1;
    const rate = st.rate;
    if (voiceShell() === 'android') {
      const id = 'r' + ++utterSeqRef.current;
      const done = new Promise<void>(function (resolve, reject) {
        const timer = window.setTimeout(
          function () {
            if (pendingUtterRef.current && pendingUtterRef.current.id === id) {
              pendingUtterRef.current = null;
              reject(new Error('系统朗读超时，没有等到完成回调'));
            }
          },
          Math.max(20000, Math.round((text.length * 1000) / Math.max(0.5, rate)) + 15000)
        );
        pendingUtterRef.current = { id: id, resolve: resolve, reject: reject, timer: timer };
      });
      try {
        await nativeTtsSpeak(text, rate, pitch, id);
      } catch (e) {
        const p = pendingUtterRef.current;
        if (p && p.id === id) {
          pendingUtterRef.current = null;
          window.clearTimeout(p.timer);
        }
        throw e instanceof Error ? e : new Error('系统朗读失败');
      }
      if (session === sessionRef.current) setStatus('playing');
      await done;
      return;
    }
    if (session === sessionRef.current) setStatus('playing');
    await webSpeak(text, rate, pitch);
  }

  /* ------------------------------------------------------------------ *
   *  timbre：系统 TTS 导出 WAV → 本机音色转换 → Audio 播放
   * ------------------------------------------------------------------ */

  function timbreKey(text: string): string {
    const st = settingsRef.current;
    const o = st.offline;
    return [
      o ? o.at : '',
      o ? o.f0 : 0,
      o ? o.formant : 0,
      o ? o.centroid : 0,
      st.rate,
      text,
    ].join('|');
  }

  /** 导出一段并做音色转换，返回可播放的 Blob URL；同一段只做一次（缓存 Promise，供预取复用） */
  function prepareTimbre(i: number): Promise<{ url: string }> {
    const text = parasRef.current[i] || '';
    const st = settingsRef.current;
    const off = st.offline;
    if (!text) return Promise.reject(new Error('这一段是空的'));
    if (!off) return Promise.reject(new Error('还没有录过示范稿'));
    const key = timbreKey(text);
    const cache = timbreCacheRef.current;
    if (!cache[key]) {
      const sessionAt = sessionRef.current;
      const rate = st.rate;
      const task = (async function () {
        /* 固定 rate=1 / pitch=1 导出：实测不少机型（ColorOS/讯飞引擎）的导出既不认 rate/pitch，
           还会按文本缓存同一段音频。音高由转换按「画像 f0 / 导出音频实测 f0」改，
           语速也交给本机 DSP（转换后再按朗读语速做时间伸缩），避免两处叠加、也绕开引擎差异 */
        const synth = await nativeTtsSynthesize(text, 1, 1, 't' + ++utterSeqRef.current);
        const conv = convertSystemSpeech(synth.bytes, off, rate);
        const url = audioUrlFromBytes(conv.wav, 'audio/wav');
        if (sessionAt !== sessionRef.current) {
          try {
            URL.revokeObjectURL(url);
          } catch (e) {
            // 忽略
          }
          throw new Error('已取消');
        }
        urlsRef.current.push(url);
        return { url: url };
      })().catch(function (e) {
        delete cache[key];
        throw e;
      });
      cache[key] = task;
    }
    return cache[key];
  }

  /**
   * 外部打断（后台音乐等抢走音频焦点）：WebView 把 Audio 暂停了但不触发 ended。
   * 把界面切到「暂停」并提示，点「继续」从停下的地方接着听；若系统随后自己恢复播放，再切回「播放中」。
   */
  function watchInterrupt(a: HTMLAudioElement): void {
    let soft = false;
    a.onpause = function () {
      if (audioRef.current !== a || holdRef.current || soft) return;
      soft = true;
      setStatus('paused');
      setMessage('被其他声音打断了，点「继续」接着听');
    };
    a.onplaying = function () {
      if (audioRef.current !== a || !soft) return;
      soft = false;
      if (!holdRef.current) {
        setStatus('playing');
        setMessage('');
      }
    };
  }

  /** 播放转换好的音频；整段播完才 resolve（暂停时 Audio 挂起、Promise 保持未决，与 clone 一致） */
  function playTimbreUrl(url: string, i: number, session: number): Promise<void> {
    return new Promise<void>(function (resolve, reject) {
      const a = new Audio(url);
      audioRef.current = a;
      a.onended = function () {
        if (audioRef.current === a) audioRef.current = null;
        resolve();
      };
      a.onerror = function () {
        if (audioRef.current === a) audioRef.current = null;
        reject(new Error('转换后的音频放不出来'));
      };
      watchInterrupt(a);
      setStatus('playing');
      setCurrent(i);
      setMessage('');
      a.play().then(
        function () {
          /* 当前段响起来了，提前导出 + 转换下一段，不阻塞当前播放 */
          if (session === sessionRef.current && i + 1 < parasRef.current.length) {
            prepareTimbre(i + 1).catch(function () {});
          }
        },
        function () {
          if (audioRef.current === a) audioRef.current = null;
          reject(new Error('浏览器没有允许播放'));
        }
      );
    });
  }

  /**
   * 本机音色朗读一段：非 Android 或没有画像 → 直接走系统朗读（只调音高）；
   * Android 上导出 / 转换 / 播放任一步失败 → 也退回系统朗读，不让朗读中断。
   */
  function speakParagraphTimbre(i: number, session: number): Promise<void> {
    if (session !== sessionRef.current) return Promise.resolve();
    const st = settingsRef.current;
    if (voiceShell() !== 'android' || !st.offline) return speakParagraphSystem(i, session);
    setStatus('loading');
    setMessage('');
    return prepareTimbre(i).then(
      function (res) {
        if (session !== sessionRef.current) return;
        return playTimbreUrl(res.url, i, session);
      },
      function () {
        if (session !== sessionRef.current) return;
        return speakParagraphSystem(i, session);
      }
    ).catch(function () {
      if (session !== sessionRef.current) return;
      return speakParagraphSystem(i, session);
    });
  }

  function fetchClone(i: number): Promise<CloneResult> {
    const st = settingsRef.current;
    const text = parasRef.current[i] || '';
    if (!st.service || !st.clone) return Promise.reject(new Error('还没有配置克隆声音'));
    const key = st.clone.voiceId + '|' + text;
    const cache = cloneCacheRef.current;
    if (!cache[key]) {
      cache[key] = cloneSynthesize(st.service, st.clone.voiceId, text).catch(function (e) {
        delete cache[key];
        throw e;
      });
    }
    return cache[key];
  }

  /**
   * 克隆朗读一段：合成 → 播放整段 → 结束才 resolve（由 launch 统一推进下一段）。
   * 暂停时 Audio 只是挂起，Promise 保持未决，继续播放后播完再 resolve。
   */
  function speakParagraphClone(i: number, session: number): Promise<void> {
    if (session !== sessionRef.current) return Promise.resolve();
    setStatus('loading');
    setMessage('正在用你的声音合成第 ' + (i + 1) + ' 段…');
    return fetchClone(i).then(function (res) {
      if (session !== sessionRef.current) return;
      const url = audioUrlFromBase64(res.base64, res.mime);
      urlsRef.current.push(url);
      const a = new Audio(url);
      audioRef.current = a;
      a.playbackRate = settingsRef.current.rate;
      let rejectPlay: (e: Error) => void = function () {
        // 占位，真正的 reject 在下面 Promise 构造时替换
      };
      const finished = new Promise<void>(function (resolve, reject) {
        rejectPlay = reject;
        a.onended = function () {
          if (audioRef.current === a) audioRef.current = null;
          resolve();
        };
        a.onerror = function () {
          if (audioRef.current === a) audioRef.current = null;
          reject(new Error('合成出来的音频放不出来，可以在声音页试听检查服务'));
        };
      });
      watchInterrupt(a);
      setStatus('playing');
      setCurrent(i);
      setMessage('');
      a.play().then(
        function () {
          // 当前段响起来了，再预取下一段，不阻塞当前播放
          if (session === sessionRef.current && i + 1 < parasRef.current.length) {
            fetchClone(i + 1).catch(function () {});
          }
        },
        function () {
          rejectPlay(new Error('浏览器没有允许播放，点「重试」再试一次'));
        }
      );
      return finished;
    });
  }

  function launch(i: number, session: number): void {
    const m = effectiveVoiceMode(settingsRef.current);
    const runner = m === 'clone' ? speakParagraphClone : m === 'timbre' ? speakParagraphTimbre : speakParagraphSystem;
    runner(i, session).then(
      function () {
        if (session !== sessionRef.current) return;
        advance(i, session);
      },
      function (e) {
        if (session !== sessionRef.current) return;
        const msg =
          e && typeof e === 'object' && 'message' in e
            ? String((e as { message?: string }).message || '')
            : String(e || '');
        setStatus('error');
        setMessage(msg || '朗读失败');
      }
    );
  }

  function advance(i: number, session: number): void {
    if (session !== sessionRef.current) return;
    if (i + 1 < parasRef.current.length) {
      launch(i + 1, session);
      return;
    }
    setStatus('idle');
    setCurrent(-1);
    setMessage('读完了');
  }

  function startFrom(i: number): void {
    const list = parasRef.current;
    if (!list.length) return;
    hardStop();
    const session = sessionRef.current;
    const idx = Math.max(0, Math.min(list.length - 1, i));
    setMessage('');
    setStatus('loading');
    setCurrent(idx);
    launch(idx, session);
  }

  function pause(): void {
    const st = statusRef.current;
    if (st !== 'playing' && st !== 'loading') return;
    const m = effectiveVoiceMode(settingsRef.current);
    const canHoldAudio = m === 'clone' || (m === 'timbre' && voiceShell() === 'android');
    if (canHoldAudio && audioRef.current && st === 'playing') {
      holdRef.current = true;
      try {
        audioRef.current.pause();
      } catch (e) {
        // 忽略
      }
      setStatus('paused');
      return;
    }
    hardStop();
    setStatus('paused');
    setMessage('');
  }

  function resume(): void {
    const m = effectiveVoiceMode(settingsRef.current);
    const canHoldAudio = m === 'clone' || (m === 'timbre' && voiceShell() === 'android');
    if (canHoldAudio && audioRef.current) {
      const a = audioRef.current;
      holdRef.current = false;
      a.playbackRate = settingsRef.current.rate;
      setStatus('playing');
      setMessage('');
      a.play().catch(function () {
        setStatus('error');
        setMessage('浏览器没有允许播放，点「重试」再试一次');
      });
      return;
    }
    startFrom(currentRef.current >= 0 ? currentRef.current : 0);
  }

  function toggle(): void {
    const st = statusRef.current;
    if (st === 'playing' || st === 'loading') {
      pause();
      return;
    }
    if (st === 'paused') {
      resume();
      return;
    }
    if (st === 'error' && currentRef.current >= 0) {
      startFrom(currentRef.current);
      return;
    }
    startFrom(0);
  }

  function stop(): void {
    hardStop();
    setStatus('idle');
    setCurrent(-1);
    setMessage('');
  }

  function setRate(r: number): void {
    if (!isValidRate(r)) return;
    setVoiceSettings({ rate: r });
    const st = statusRef.current;
    if (st === 'playing' || st === 'loading') {
      startFrom(currentRef.current >= 0 ? currentRef.current : 0);
    }
  }

  return {
    status: status,
    current: current,
    message: message,
    rate: settings.rate,
    voiceMode: mode,
    voiceLabel: modeLabel(settings),
    active: status !== 'idle',
    toggle: toggle,
    stop: stop,
    setRate: setRate,
  };
}

export function StoryReadBar({
  reader,
  onVoice,
  safety,
}: {
  reader: StoryReader;
  onVoice: () => void;
  /** 胎教两段（P0 / P1）才显示腹部音量安全提示，已出生后的故事不显示 */
  safety?: boolean;
}) {
  const busy = reader.status === 'playing' || reader.status === 'loading';
  let toggleLabel = '听故事';
  if (reader.status === 'playing' || reader.status === 'loading') toggleLabel = '暂停';
  else if (reader.status === 'paused') toggleLabel = '继续';
  else if (reader.status === 'error') toggleLabel = '重试';
  else if (reader.message === '读完了') toggleLabel = '再听一遍';

  let msgClass = 'st-listen__msg';
  if (reader.status === 'error') msgClass += ' st-listen__msg--err';

  return (
    <div
      className={'st-listen' + (reader.active ? ' st-listen--on' : '')}
      data-story-reader="1"
      data-reader-status={reader.status}
      data-reader-mode={reader.voiceMode}
    >
      <div className="st-listen__row">
        <button
          className="st-listen__toggle"
          type="button"
          data-reader-toggle="1"
          aria-label={toggleLabel}
          onClick={reader.toggle}
        >
          <Icon name={busy ? 'pause' : 'play'} size={15} />
          <span>{toggleLabel}</span>
        </button>
        {reader.active ? (
          <button className="st-listen__stop" type="button" data-reader-stop="1" aria-label="停止朗读" onClick={reader.stop}>
            <Icon name="stop" size={13} />
            <span>停止</span>
          </button>
        ) : null}
        <button className="st-listen__voice" type="button" data-reader-voice="1" onClick={onVoice}>
          <Icon name="volume" size={14} />
          <span className="st-listen__vname">{reader.voiceLabel}</span>
          <Icon name="chevron" size={12} />
        </button>
      </div>
      <div className="st-listen__rates">
        <span className="st-listen__cap">语速</span>
        {SPEECH_RATES.map(function (r) {
          return (
            <button
              key={r}
              type="button"
              className={'st-listen__rate' + (reader.rate === r ? ' st-listen__rate--on' : '')}
              data-reader-rate={r}
              onClick={() => reader.setRate(r)}
            >
              {r}×
            </button>
          );
        })}
      </div>
      {reader.message ? (
        <div className={msgClass} data-reader-msg="1">
          {reader.message}
        </div>
      ) : null}
      {safety ? (
        <div className="st-listen__safety" data-story-safety="1">
          <Icon name="info" size={13} />
          <span>不要贴在肚皮上，正常说话的音量就好。</span>
        </div>
      ) : null}
    </div>
  );
}
