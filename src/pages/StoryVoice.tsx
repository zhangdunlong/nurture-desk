/**
 * 声音训练页（/story/voice）：给故事朗读挑声音、录示范稿、连克隆服务。
 *
 * 三块自上而下对应三种能力：
 *   1. 系统朗读 —— 什么都不用配；
 *   2. 我的音色（本机转换）—— 读一遍示范稿（或选一个音频文件），本机估音色画像
 *      （平均基频、前两共振峰几何均值、频谱质心）；Android 上朗读时先让系统 TTS
 *      导出 WAV，再按画像改音高 / 共振峰 / 明亮度后播放；网页与桌面退化为只调音高；
 *   3. 声音克隆 —— 填自建服务地址与令牌，提交同一份示范稿登记后按段合成。
 *
 * 录音与声音画像只在本机；克隆录音只发给用户自己填写的服务地址。
 * 本页不写「讲过了」，只把设置存进 nd_voice_v1（见 data/voice.ts）。
 */
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { SectionHead } from '../ui/components';
import { Icon } from '../ui/icons';
import { useVoiceSettings } from '../ui/voice-store';
import {
  CALIBRATION_TEXT,
  effectiveVoiceMode,
  modeLabel,
  normalizeServiceUrl,
  type VoiceMode,
} from '../lib/story/speech';
import {
  CLONE_PREVIEW_TEXT,
  audioUrlFromBytes,
  base64ToBytes,
  cancelRecording,
  clearCloneVoice,
  clearOfflineVoice,
  cloneDelete,
  cloneEnroll,
  cloneHealth,
  cloneList,
  cloneSynthesize,
  convertSystemSpeech,
  nativeTtsSpeak,
  nativeTtsStop,
  nativeTtsSynthesize,
  onNativeTtsProgress,
  readAudioFile,
  recorderSupported,
  setVoiceSettings,
  startRecording,
  stopRecording,
  trainOfflineFromAudio,
  voiceShell,
  type RecordedAudio,
} from '../data/voice';
import type { OfflineVoice } from '../lib/story/speech';

function errText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) {
    const m = String((e as { message?: string }).message || '').trim();
    if (m) return m;
  }
  const s = String(e || '').trim();
  return s || '操作没有成功，请再试一次';
}

const MODE_OPTIONS: Array<{ id: VoiceMode; title: string; sub: string }> = [
  { id: 'system', title: '系统朗读', sub: '手机 / 电脑自带的中文语音，开箱即用，完全离线' },
  {
    id: 'timbre',
    title: '我的音色 · 本机转换',
    sub: '读一段示范稿，本机估出你的音色画像（基频 · 共振峰 · 明亮度）；Android 上把系统朗读导出后在本机改造成接近你的音色，网页 / 桌面只调音高',
  },
  {
    id: 'clone',
    title: '我的声音 · 声音克隆',
    sub: '连上你自己搭的声音克隆服务，登记录音后，故事用这个声音逐段合成',
  },
];

const VOICE_STEPS: Array<{ t: string; s: string }> = [
  { t: '读一遍示范稿', s: '照下面的稿子用平时讲故事的语调读完，大约 15 秒；在安静的地方、靠近麦克风。' },
  {
    t: '本机估算音色画像',
    s: '只在本机分析平均基频、前两个共振峰的几何均值（声道尺度）与频谱质心（明亮度），不保存录音；Android 上朗读时先导出系统语音，再按画像改音高、共振峰与明亮度后播放。',
  },
  { t: '故事里听效果', s: '打开任一篇故事点「听故事」；想换声音随时回这一页，或者点故事页朗读条上的声音名字。' },
];

/* ------------------------------------------------------------------ *
 *  试听播放器：系统 TTS（原生 / Web Speech）与合成音频共用一套停止逻辑
 * ------------------------------------------------------------------ */

type PreviewKind = '' | 'offline' | 'clone';

function usePreviewer() {
  const [busy, setBusy] = useState<PreviewKind>('');
  const [last, setLast] = useState<PreviewKind>('');
  const [err, setErr] = useState('');
  const sessionRef = useRef(0);
  const stopFnRef = useRef<(() => void) | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef('');

  /** 立刻掐断本轮试听并让旧回调作废（不碰状态） */
  function kill(): void {
    sessionRef.current++;
    const fn = stopFnRef.current;
    stopFnRef.current = null;
    if (fn) {
      try {
        fn();
      } catch (e) {
        // 忽略
      }
    }
    const a = audioRef.current;
    audioRef.current = null;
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
    if (urlRef.current) {
      try {
        URL.revokeObjectURL(urlRef.current);
      } catch (e) {
        // 忽略
      }
      urlRef.current = '';
    }
  }

  function stop(): void {
    kill();
    setBusy('');
  }

  useEffect(function () {
    return function () {
      kill();
    };
  }, []);

  function speakSystem(text: string, rate: number, pitch: number): Promise<void> {
    return new Promise(function (resolve, reject) {
      if (voiceShell() === 'android') {
        const id = 'pv' + Date.now() + Math.floor(Math.random() * 1000);
        let unsub: (() => void) | null = null;
        let timer = 0;
        function finish(ok: boolean, msg?: string) {
          window.clearTimeout(timer);
          if (stopFnRef.current === cancel) stopFnRef.current = null;
          if (unsub) {
            try {
              unsub();
            } catch (e) {
              // 忽略
            }
          }
          if (ok) resolve();
          else reject(new Error(msg || '试听失败'));
        }
        function cancel() {
          finish(true);
          void nativeTtsStop();
        }
        timer = window.setTimeout(
          function () {
            finish(false, '系统朗读超时，请再试一次');
          },
          Math.max(20000, Math.round((text.length * 1000) / Math.max(0.5, rate)) + 12000)
        );
        unsub = onNativeTtsProgress(function (ev) {
          if (!ev || ev.id !== id) return;
          if (ev.status === 'done') finish(true);
          else if (ev.status === 'error') finish(false, ev.message || '系统朗读出错');
        });
        stopFnRef.current = cancel;
        nativeTtsSpeak(text, rate, pitch, id).catch(function (e) {
          finish(false, errText(e));
        });
        return;
      }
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
      function finish(ok: boolean, msg?: string) {
        if (done) return;
        done = true;
        if (stopFnRef.current === cancel) stopFnRef.current = null;
        if (ok) resolve();
        else reject(new Error(msg || '试听失败'));
      }
      function cancel() {
        finish(true);
      }
      u.onend = function () {
        finish(true);
      };
      u.onerror = function (ev: Event) {
        const code = ev && typeof ev === 'object' ? String((ev as unknown as { error?: string }).error || '') : '';
        if (code === 'interrupted' || code === 'canceled') finish(true);
        else finish(false, '系统朗读失败' + (code ? '：' + code : ''));
      };
      stopFnRef.current = cancel;
      try {
        syn.speak(u);
      } catch (e) {
        finish(false, '系统朗读失败');
      }
    });
  }

  function playBytes(bytes: Uint8Array, mime: string): Promise<void> {
    return new Promise(function (resolve, reject) {
      const url = audioUrlFromBytes(bytes, mime);
      urlRef.current = url;
      const a = new Audio(url);
      audioRef.current = a;
      let done = false;
      let cancelled = false;
      let started = false;
      let graceTimer = 0;
      let watchTimer = 0;
      let lastPos = -1;
      let stallTicks = 0;
      function clearTimers(): void {
        if (graceTimer) window.clearTimeout(graceTimer);
        if (watchTimer) window.clearInterval(watchTimer);
        graceTimer = 0;
        watchTimer = 0;
      }
      function finish(ok: boolean, msg?: string) {
        if (done) return;
        done = true;
        clearTimers();
        if (stopFnRef.current === cancel) stopFnRef.current = null;
        if (ok) resolve();
        else reject(new Error(msg || '音频放不出来'));
      }
      function cancel() {
        cancelled = true;
        try {
          a.pause();
        } catch (e) {
          // 忽略
        }
        finish(true);
      }
      a.onended = function () {
        finish(true);
      };
      a.onerror = function () {
        finish(false, '合成出来的音频放不出来，检查服务输出格式');
      };
      /* 被别的应用抢走音频焦点（如后台音乐）时，WebView 可能只把音频暂停、不触发 ended：
         暂停后等一小会儿，没自己恢复就把这轮试听收尾，按钮不至于一直停在「停止试听」 */
      a.onplaying = function () {
        started = true;
        stallTicks = 0;
        if (graceTimer) {
          window.clearTimeout(graceTimer);
          graceTimer = 0;
        }
      };
      a.onpause = function () {
        if (done || cancelled || graceTimer) return;
        graceTimer = window.setTimeout(function () {
          graceTimer = 0;
          if (done || cancelled || !a.paused) return;
          finish(false, '试听被其他声音打断了，再点一次');
        }, 700);
      };
      /* 兜底：个别机型被抢焦点时连 pause 事件都不发，播起来后进度长时间不动也收尾 */
      watchTimer = window.setInterval(function () {
        if (done || cancelled || !started || a.paused) return;
        if (a.currentTime !== lastPos) {
          lastPos = a.currentTime;
          stallTicks = 0;
          return;
        }
        stallTicks++;
        if (stallTicks < 3) return;
        try {
          a.pause();
        } catch (e) {
          // 忽略
        }
        finish(false, '试听被其他声音打断了，再点一次');
      }, 1500);
      stopFnRef.current = cancel;
      try {
        const p = a.play();
        if (p && typeof p.catch === 'function') {
          p.catch(function () {
            finish(false, '浏览器没有允许播放，再点一次试听');
          });
        }
      } catch (e) {
        finish(false, '浏览器没有允许播放，再点一次试听');
      }
    });
  }

  async function run(kind: 'offline' | 'clone', task: (alive: () => boolean) => Promise<void>): Promise<void> {
    kill();
    const session = sessionRef.current;
    setLast(kind);
    setErr('');
    setBusy(kind);
    try {
      await task(function () {
        return session === sessionRef.current;
      });
    } catch (e) {
      if (session === sessionRef.current) setErr(errText(e));
    } finally {
      if (session === sessionRef.current) setBusy('');
    }
  }

  function previewSystem(kind: 'offline', text: string, rate: number, pitch: number): void {
    void run(kind, function () {
      return speakSystem(text, rate, pitch);
    });
  }

  function previewAudio(kind: 'clone', load: () => Promise<{ base64: string; mime: string }>): void {
    void run(kind, async function (alive) {
      const clip = await load();
      if (!alive()) return;
      await playBytes(base64ToBytes(clip.base64), clip.mime);
    });
  }

  /** 试听「我的音色」：系统 TTS 导出示范稿 → 本机按画像转换 → 播放转换结果（仅 Android） */
  function previewConverted(off: OfflineVoice): void {
    void run('offline', async function (alive) {
      const synth = await nativeTtsSynthesize(CALIBRATION_TEXT, 1, 1, 'pv' + Date.now());
      if (!alive()) return;
      const conv = convertSystemSpeech(synth.bytes, off);
      if (!alive()) return;
      await playBytes(conv.wav, 'audio/wav');
    });
  }

  return {
    busy: busy,
    last: last,
    err: err,
    stop: stop,
    previewSystem: previewSystem,
    previewAudio: previewAudio,
    previewConverted: previewConverted,
  };
}

/* ------------------------------------------------------------------ *
 *  录音盒：录音 / 停止并交出音频 / 取消 / 选音频文件备用
 * ------------------------------------------------------------------ */

function RecordBox(props: {
  /** 未在录音时主按钮的文案 */
  action: string;
  /** 父级正在处理刚交出的音频 */
  busy: boolean;
  /** 前置条件没满足时锁住录入（如还没填服务地址），并给出说明 */
  blockedText?: string;
  onAudio: (a: RecordedAudio) => Promise<void>;
}) {
  const canRecord = recorderSupported();
  const [rec, setRec] = useState(false);
  const [sec, setSec] = useState(0);
  const [working, setWorking] = useState(false);
  const [err, setErr] = useState('');
  const startedRef = useRef(0);
  const recRef = useRef(false);
  recRef.current = rec;
  const fileRef = useRef<HTMLInputElement>(null);
  const locked = props.busy || working || !!props.blockedText;

  useEffect(
    function () {
      if (!rec) return;
      const t = window.setInterval(function () {
        setSec(Math.max(0, Math.floor((Date.now() - startedRef.current) / 1000)));
      }, 300);
      return function () {
        window.clearInterval(t);
      };
    },
    [rec]
  );

  /* 离开页面时还在录：掐掉并删临时文件 */
  useEffect(function () {
    return function () {
      if (recRef.current) void cancelRecording();
    };
  }, []);

  async function start(): Promise<void> {
    if (locked) return;
    setErr('');
    try {
      await startRecording();
      startedRef.current = Date.now();
      setSec(0);
      setRec(true);
    } catch (e) {
      setErr(errText(e));
    }
  }

  async function finish(): Promise<void> {
    if (!rec) return;
    setRec(false);
    setWorking(true);
    setErr('');
    try {
      const audio = await stopRecording();
      await props.onAudio(audio);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setWorking(false);
    }
  }

  async function cancel(): Promise<void> {
    setRec(false);
    setErr('');
    try {
      await cancelRecording();
    } catch (e) {
      // 忽略
    }
  }

  async function onFile(ev: ChangeEvent<HTMLInputElement>): Promise<void> {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f || locked) return;
    setErr('');
    setWorking(true);
    try {
      await props.onAudio(await readAudioFile(f));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="st-rec" data-rec={rec ? 'on' : 'idle'}>
      <div className="st-rec__acts">
        {rec ? (
          <>
            <button className="btn btn--primary st-rec__main" type="button" data-rec-stop="1" onClick={() => void finish()}>
              <Icon name="stop" size={14} />
              <span>读完了，用这段录音</span>
            </button>
            <button className="btn st-rec__side" type="button" data-rec-cancel="1" onClick={() => void cancel()}>
              取消
            </button>
          </>
        ) : (
          <>
            {canRecord ? (
              <button
                className="btn btn--primary st-rec__main"
                type="button"
                data-rec-start="1"
                disabled={locked}
                onClick={() => void start()}
              >
                <Icon name="mic" size={14} />
                <span>{props.busy || working ? '处理中…' : props.action}</span>
              </button>
            ) : null}
            <button
              className="btn st-rec__side"
              type="button"
              data-rec-file="1"
              disabled={locked}
              onClick={() => {
                if (fileRef.current) fileRef.current.click();
              }}
            >
              <Icon name="file" size={14} />
              <span>选音频文件</span>
            </button>
          </>
        )}
      </div>
      <input
        ref={fileRef}
        className="sr-only"
        type="file"
        accept="audio/*"
        tabIndex={-1}
        aria-hidden="true"
        data-rec-input="1"
        onChange={(e) => void onFile(e)}
      />
      {rec ? (
        <div className="st-rec__live" data-rec-sec={sec}>
          正在录音 {sec} 秒… 把示范稿读完，再点上面的按钮；中途退出会丢掉这段录音
        </div>
      ) : null}
      {props.blockedText && !rec ? (
        <div className="st-rec__hint" data-rec-hint="1">
          {props.blockedText}
        </div>
      ) : null}
      {err ? (
        <div className="st-rec__err" data-rec-err="1">
          {err}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 *  页面
 * ------------------------------------------------------------------ */

export function StoryVoice({ go }: { go: (path: string) => void }) {
  const settings = useVoiceSettings();
  const mode = effectiveVoiceMode(settings);
  const previewer = usePreviewer();

  const [offMsg, setOffMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [urlDraft, setUrlDraft] = useState(settings.service ? settings.service.url : '');
  const [tokenDraft, setTokenDraft] = useState(settings.service ? settings.service.token : '');
  const [nameDraft, setNameDraft] = useState(settings.clone ? settings.clone.voiceName : '我的声音');
  const [connBusy, setConnBusy] = useState(false);
  const [cloneBusy, setCloneBusy] = useState(false);
  const [cloneMsg, setCloneMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const draftUrl = normalizeServiceUrl(urlDraft);
  const draftToken = tokenDraft.trim();

  function chooseMode(m: VoiceMode): void {
    if (m === 'timbre' && !settings.offline) {
      setOffMsg({ ok: false, text: '还没有录过示范稿：先在下面完成「离线音色训练」，再切到这一档' });
      return;
    }
    if (m === 'clone' && (!settings.service || !settings.clone)) {
      setCloneMsg({ ok: false, text: '还没有登记克隆声音：先在下面连上服务并录一段示范稿，再切到这一档' });
      return;
    }
    setVoiceSettings({ mode: m });
  }

  function pitchHint(pitch: number): string {
    if (pitch < 0.98) return '比系统默认声音低一些';
    if (pitch > 1.02) return '比系统默认声音高一些';
    return '和系统默认声音接近';
  }

  async function handleOfflineAudio(audio: RecordedAudio): Promise<void> {
    setOffMsg(null);
    const r = await trainOfflineFromAudio(audio);
    setVoiceSettings({ mode: 'timbre' });
    let profile = '平均音高约 ' + r.f0 + ' Hz（音高系数 ' + r.pitch.toFixed(2) + '×）';
    if (r.formant) profile += '，共振峰约 ' + r.formant + ' Hz';
    if (r.centroid) profile += '，明亮度约 ' + r.centroid + ' Hz';
    setOffMsg({
      ok: true,
      text:
        '已记住你的音色：' +
        profile +
        '。已切到「我的音色 · 本机转换」，打开任一篇故事点「听故事」就能听' +
        (voiceShell() === 'android'
          ? '：系统朗读先导出每段语音，再在本机按你的音色画像转换后播放。'
          : '；当前环境拿不到系统语音的音频流，只按基频调音高。'),
    });
  }

  async function testConn(): Promise<void> {
    setCloneMsg(null);
    if (!draftUrl) {
      setCloneMsg({ ok: false, text: '请填写以 http:// 或 https:// 开头的服务地址' });
      return;
    }
    const cfg = { url: draftUrl, token: draftToken };
    setConnBusy(true);
    try {
      const h = await cloneHealth(cfg);
      if (!h.ok) throw new Error('服务报告还没准备好' + (h.detail ? '：' + h.detail : ''));
      /* /health 不校验令牌：再用需要令牌的 /voices 确认一次，免得把错令牌存下来到登记时才报错 */
      await cloneList(cfg);
      setVoiceSettings({ service: cfg });
      setUrlDraft(cfg.url);
      setTokenDraft(cfg.token);
      setCloneMsg({
        ok: true,
        text: '连接成功：' + (h.engine || '声音克隆服务') + (h.detail ? ' · ' + h.detail : '') + '。地址和令牌已保存在本机。',
      });
    } catch (e) {
      setCloneMsg({ ok: false, text: errText(e) });
    } finally {
      setConnBusy(false);
    }
  }

  async function handleCloneAudio(audio: RecordedAudio): Promise<void> {
    if (!draftUrl) {
      setCloneMsg({ ok: false, text: '先在上面填好声音服务地址，再录音登记' });
      return;
    }
    setCloneMsg(null);
    setCloneBusy(true);
    try {
      const cfg = { url: draftUrl, token: draftToken };
      const info = await cloneEnroll(cfg, {
        name: nameDraft.trim() || '我的声音',
        text: CALIBRATION_TEXT,
        audio: audio,
      });
      setVoiceSettings({ service: cfg, clone: info, mode: 'clone' });
      setNameDraft(info.voiceName);
      setCloneMsg({
        ok: true,
        text:
          '登记成功：「' +
          info.voiceName +
          '」现在可以用来朗读了。已切到克隆声音，打开任一篇故事点「听故事」；按段合成，开头第一段会稍等一会儿。',
      });
    } catch (e) {
      setCloneMsg({ ok: false, text: errText(e) });
    } finally {
      setCloneBusy(false);
    }
  }

  function previewOffline(): void {
    if (previewer.busy === 'offline') {
      previewer.stop();
      return;
    }
    const off = settings.offline;
    if (!off) return;
    if (voiceShell() === 'android') previewer.previewConverted(off);
    else previewer.previewSystem('offline', CALIBRATION_TEXT, 1, off.pitch);
  }

  /** 原声对比：用系统默认声线（音高 1×）念同一段示范稿，和「我的音色」对照听 */
  function previewCompare(): void {
    if (previewer.busy === 'offline') {
      previewer.stop();
      return;
    }
    previewer.previewSystem('offline', CALIBRATION_TEXT, 1, 1);
  }

  function previewClone(): void {
    if (previewer.busy === 'clone') {
      previewer.stop();
      return;
    }
    const cl = settings.clone;
    if (!cl) return;
    const url = settings.service ? settings.service.url : draftUrl;
    const token = settings.service ? settings.service.token : draftToken;
    if (!url) {
      setCloneMsg({ ok: false, text: '还没有保存声音服务地址' });
      return;
    }
    const cfg = { url: url, token: token };
    previewer.previewAudio('clone', function () {
      return cloneSynthesize(cfg, cl.voiceId, CLONE_PREVIEW_TEXT);
    });
  }

  async function removeClone(): Promise<void> {
    const cl = settings.clone;
    if (!cl) return;
    previewer.stop();
    setCloneMsg(null);
    setCloneBusy(true);
    let tail = '';
    if (settings.service) {
      try {
        await cloneDelete(settings.service, cl.voiceId);
      } catch (e) {
        tail = '；服务那边没删成功（' + errText(e) + '），本机已不再使用它';
      }
    }
    clearCloneVoice();
    setCloneBusy(false);
    setCloneMsg({ ok: true, text: '已移除克隆声音「' + cl.voiceName + '」，朗读回到系统默认声音' + tail });
  }

  return (
    <div className="page page--story page--story-voice" data-story-voice="1">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">念的人不在，也能听</div>
          <h1 className="topbar__title">朗读声音</h1>
        </div>
        <div className="topbar__actions">
          <button className="iconbtn" type="button" aria-label="回故事" data-voice-back="1" onClick={() => go('/story')}>
            <Icon name="book" size={19} />
          </button>
        </div>
      </div>

      <div className="st-voice-now" data-voice-now="1" data-voice-mode={mode}>
        <span className="st-voice-now__icon">
          <Icon name="volume" size={18} />
        </span>
        <span className="st-voice-now__body">
          <span className="st-voice-now__title">现在用：{modeLabel(settings)}</span>
          <span className="st-voice-now__sub">
            {settings.rate} 倍速 · 在故事详情页点「听故事」，就会用这个声音念
          </span>
        </span>
        <button className="btn st-voice-now__go" type="button" data-voice-go="1" onClick={() => go('/story/all')}>
          挑一篇
        </button>
      </div>

      <div className="note st-voice-note st-voice-safety" data-voice-safety="1">
        <Icon name="info" />
        <span>胎教时不要贴在肚皮上，正常说话的音量就好；单次 15–30 分钟，宝宝动得异常就停下来歇一歇。</span>
      </div>

      <div className="section">
        <SectionHead title="选一种朗读方式" sub="三档可以随时切换，设好后回故事里听" />
        <div className="st-modes" data-voice-modes="1">
          {MODE_OPTIONS.map(function (m) {
            let state = '';
            let note = '';
            if (m.id === 'timbre') {
              state = settings.offline ? '已训练 ' + settings.offline.f0 + ' Hz' : '未训练';
              note = settings.offline ? '' : '先完成下面的音色训练';
            } else if (m.id === 'clone') {
              state = settings.clone ? '已登记：' + settings.clone.voiceName : '未登记';
              note = settings.clone ? '' : '先连服务并登记录音';
            } else {
              state = '开箱即用';
            }
            const on = mode === m.id;
            let cls = 'st-mode';
            if (on) cls += ' st-mode--on';
            if (m.id !== 'system' && !(m.id === 'timbre' ? settings.offline : settings.service && settings.clone)) {
              cls += ' st-mode--todo';
            }
            return (
              <button
                key={m.id}
                type="button"
                className={cls}
                data-voice-mode-pick={m.id}
                aria-pressed={on ? 'true' : 'false'}
                onClick={() => chooseMode(m.id)}
              >
                <span className="st-mode__head">
                  <span className="st-mode__title">{m.title}</span>
                  <span className="st-mode__state">{on ? '正在使用' : state}</span>
                </span>
                <span className="st-mode__sub">{m.sub}</span>
                {note ? <span className="st-mode__note">{note}</span> : null}
              </button>
            );
          })}
        </div>
        <div className="note st-voice-note">
          <Icon name="info" />
          <span>
            「系统朗读」和「我的音色」只在本机出声，不需要联网（「我的音色」在 Android 上是系统朗读导出后本机转换；网页与桌面只调音高）；「声音克隆」需要你家里有一台跑着声音服务的设备（参考服务见项目里的
            tools/voice）。
          </span>
        </div>
      </div>

      <div className="section" id="offline">
        <SectionHead title="离线音色训练" sub="训练音色画像（基频 · 共振峰 · 明亮度）→ 系统朗读导出后本机转换 · 都在本机" />
        <div className="st-panel" data-offline-panel="1">
          <div className="st-voice-script" data-voice-script="1">
            <span className="st-voice-script__cap">示范稿（约 70 字 · 读完大约 15 秒）</span>
            <p className="st-voice-script__text">{CALIBRATION_TEXT}</p>
          </div>

          {settings.offline ? (
            <div
              className="st-voice-state"
              data-offline-state="1"
              data-offline-f0={settings.offline.f0}
              data-offline-formant={settings.offline.formant}
              data-offline-centroid={settings.offline.centroid}
            >
              <div className="st-voice-state__row">
                <span className="st-voice-state__main">平均音高约 {settings.offline.f0} Hz</span>
                <span className="st-voice-state__badge">音高系数 {settings.offline.pitch.toFixed(2)}×</span>
              </div>
              <div className="st-voice-state__sub" data-offline-profile="1">
                共振峰约 {settings.offline.formant ? settings.offline.formant + ' Hz' : '未估出'} · 明亮度约{' '}
                {settings.offline.centroid ? settings.offline.centroid + ' Hz' : '未估出'} · 训练于{' '}
                {settings.offline.at ? settings.offline.at.slice(0, 10) : '本机'} · {pitchHint(settings.offline.pitch)}
              </div>
              <div className="st-voice-state__acts">
                <button
                  className="btn btn--primary st-voice-act"
                  type="button"
                  data-offline-preview="1"
                  disabled={previewer.busy === 'clone'}
                  onClick={previewOffline}
                >
                  <Icon name={previewer.busy === 'offline' ? 'stop' : 'play'} size={14} />
                  <span>{previewer.busy === 'offline' ? '停止试听' : voiceShell() === 'android' ? '试听我的音色' : '试听（音高近似）'}</span>
                </button>
                <button
                  className="btn st-voice-act"
                  type="button"
                  data-offline-compare="1"
                  disabled={previewer.busy === 'offline' || previewer.busy === 'clone'}
                  onClick={previewCompare}
                >
                  <Icon name="volume" size={14} />
                  <span>听原声对比</span>
                </button>
                <button
                  className="btn st-voice-act"
                  type="button"
                  data-offline-clear="1"
                  disabled={previewer.busy === 'offline' || previewer.busy === 'clone'}
                  onClick={() => {
                    previewer.stop();
                    clearOfflineVoice();
                    setOffMsg({ ok: true, text: '已清除离线音色，朗读回到系统默认声音' });
                  }}
                >
                  清除
                </button>
              </div>
              {previewer.last === 'offline' && previewer.err ? (
                <div className="st-voice-msg st-voice-msg--err" data-voice-preview-err="1">
                  {previewer.err}
                </div>
              ) : null}
            </div>
          ) : null}

          <RecordBox
            action={settings.offline ? '重新录一段示范稿' : '开始录音'}
            busy={false}
            onAudio={handleOfflineAudio}
          />

          {offMsg ? (
            <div
              className={'st-voice-msg' + (offMsg.ok ? '' : ' st-voice-msg--err')}
              data-offline-msg="1"
              data-offline-ok={offMsg.ok ? '1' : '0'}
            >
              {offMsg.text}
            </div>
          ) : null}

          {settings.offline ? (
            <div className="st-voice-acts">
              <button
                className="btn st-voice-act"
                type="button"
                onClick={() => {
                  setVoiceSettings({ mode: 'timbre' });
                  setOffMsg({ ok: true, text: '已切到「我的音色 · 本机转换」' });
                }}
                data-offline-use="1"
              >
                <Icon name="check" size={14} />
                <span>{mode === 'timbre' ? '正在使用这一档' : '用这一档朗读'}</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="section" id="clone">
        <SectionHead title="声音克隆" sub="需要你自己提供声音服务 · 协议与参考实现见 tools/voice" />

        {settings.clone ? (
          <div
            className="st-voice-state st-voice-state--clone"
            data-clone-state="1"
            data-clone-id={settings.clone.voiceId}
          >
            <div className="st-voice-state__row">
              <span className="st-voice-state__main">{settings.clone.voiceName}</span>
              <span className="st-voice-state__badge">声音克隆</span>
            </div>
            <div className="st-voice-state__sub">
              编号 {settings.clone.voiceId} · 登记于 {settings.clone.at ? settings.clone.at.slice(0, 10) : '本机'}
              {settings.service ? ' · 服务 ' + settings.service.url : ''}
            </div>
            <div className="st-voice-state__acts">
              <button
                className="btn btn--primary st-voice-act"
                type="button"
                data-clone-preview="1"
                disabled={previewer.busy === 'offline' || cloneBusy}
                onClick={previewClone}
              >
                <Icon name={previewer.busy === 'clone' ? 'stop' : 'play'} size={14} />
                <span>{previewer.busy === 'clone' ? '停止试听' : '试听克隆声音'}</span>
              </button>
              <button
                className="btn st-voice-act"
                type="button"
                data-clone-clear="1"
                disabled={previewer.busy === 'offline' || cloneBusy}
                onClick={() => void removeClone()}
              >
                移除这个声音
              </button>
            </div>
            {previewer.last === 'clone' && previewer.err ? (
              <div className="st-voice-msg st-voice-msg--err" data-voice-preview-err="1">
                {previewer.err}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="st-panel st-panel--clone" data-clone-panel="1">
          <div className="st-panel__head">
            <span className="st-panel__step">1</span>
            <span className="st-panel__title">连接声音服务</span>
          </div>
          <div className="st-panel__sub">
            在电脑、家里的服务器或手机上运行 tools/voice/voice_server.py，把它打印的地址和令牌填在这里。服务由你自己提供，录音只会发到下面这个地址。
          </div>
          <div className="st-panel__form">
            <label className="field">
              <span className="field__label">服务地址</span>
              <input
                className="input"
                type="url"
                inputMode="url"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="http://192.168.1.10:8010"
                value={urlDraft}
                data-voice-svc-url="1"
                onChange={(e) => setUrlDraft(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">访问令牌（服务启动时打印的；用 --token "" 显式关闭校验才留空）</span>
              <input
                className="input"
                type="password"
                autoComplete="off"
                placeholder="没设令牌可留空"
                value={tokenDraft}
                data-voice-svc-token="1"
                onChange={(e) => setTokenDraft(e.target.value)}
              />
            </label>
          </div>
          <div className="st-panel__acts">
            <button
              className="btn btn--primary st-voice-act"
              type="button"
              data-voice-conn="1"
              disabled={connBusy || cloneBusy}
              onClick={() => void testConn()}
            >
              <Icon name="server" size={14} />
              <span>{connBusy ? '正在连接…' : '测试连接并保存'}</span>
            </button>
            {settings.service && draftUrl === settings.service.url && draftToken === settings.service.token ? (
              <span className="st-panel__saved" data-voice-svc-saved="1">
                已保存 {settings.service.url}
              </span>
            ) : null}
          </div>
        </div>

        <div className="st-panel st-panel--clone" data-clone-enroll="1">
          <div className="st-panel__head">
            <span className="st-panel__step">2</span>
            <span className="st-panel__title">录一段示范稿登记声音</span>
          </div>
          <div className="st-panel__sub">
            服务会用这段录音认识你的声音；之后每次朗读，故事会按段发给服务合成再播放。开头第一段要等合成，下一页会提前合成好。
          </div>
          <div className="st-panel__form">
            <label className="field">
              <span className="field__label">声音名称（自己认得出就行）</span>
              <input
                className="input"
                type="text"
                maxLength={20}
                placeholder="我的声音"
                value={nameDraft}
                data-voice-clone-name="1"
                onChange={(e) => setNameDraft(e.target.value)}
              />
            </label>
          </div>
          <div className="st-voice-script st-voice-script--small">
            <span className="st-voice-script__cap">示范稿（和上面同一段，读完大约 15 秒）</span>
            <p className="st-voice-script__text">{CALIBRATION_TEXT}</p>
          </div>
          <RecordBox
            action={settings.clone ? '重新录一段登记' : '开始录音登记'}
            busy={cloneBusy}
            blockedText={draftUrl ? '' : '先在上面填好声音服务地址，再录音登记'}
            onAudio={handleCloneAudio}
          />
          {cloneMsg ? (
            <div
              className={'st-voice-msg' + (cloneMsg.ok ? '' : ' st-voice-msg--err')}
              data-clone-msg="1"
              data-clone-ok={cloneMsg.ok ? '1' : '0'}
            >
              {cloneMsg.text}
            </div>
          ) : null}
        </div>

        <div className="note st-voice-note">
          <Icon name="info" />
          <span>
            网页版在 HTTPS 下连局域网 http:// 的服务可能被浏览器拦下；安卓 App 和桌面端不受这个限制，或者给服务配上 HTTPS
            地址。手机系统设置里若还没有中文语音引擎，系统朗读会提示先启用。
          </span>
        </div>
      </div>

      <div className="section">
        <SectionHead title="怎么用" />
        <div className="st-steps">
          {VOICE_STEPS.map(function (x, i) {
            return (
              <div className="st-step" key={x.t}>
                <span className="st-step__n">{i + 1}</span>
                <span className="st-step__body">
                  <span className="st-step__title">{x.t}</span>
                  <span className="st-step__sub">{x.s}</span>
                </span>
              </div>
            );
          })}
        </div>
        <div className="note st-voice-note" data-voice-privacy="1">
          <Icon name="shield" />
          <span>
            声音属于生物特征：示范录音、音色画像、克隆声音编号和访问令牌只存在这台设备的本机设置里，不随家庭账号同步，也不会发到本站服务器。离线音色分析、系统朗读和本机音色转换完全在本机完成（只保存基频 / 共振峰 / 明亮度三个统计量，不保存示范录音）；只有你主动使用「声音克隆」时，录音才会发给你自己填写的声音服务地址。请只用于自己家人的故事朗读。
          </span>
        </div>
      </div>
    </div>
  );
}
