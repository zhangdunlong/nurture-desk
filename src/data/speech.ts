/**
 * 语音识别桥（语音记录用）：把「说的一句话」变成文字，交给 lib/voice-record/parse 翻成记录。
 *
 * 两条路：
 *  - Android 壳：走原生 VoiceInput 插件（系统 SpeechRecognizer）。WebView 83 没有 Web Speech，
 *    只能靠系统识别服务；系统没有可用识别引擎时 available() 返回 false，界面退回文字输入。
 *  - 浏览器 / 桌面：有 SpeechRecognition（webkitSpeechRecognition）就用，没有就返回不支持。
 *
 * 本模块不保存任何录音，也不把识别结果写进日志；识别出的文字只回到调用方手里。
 */
import { registerPlugin } from '@capacitor/core';
import { isMobileShell } from './api';

interface VoiceInputPlugin {
  available(): Promise<{ available?: boolean }>;
  start(options?: { lang?: string }): Promise<{ started?: boolean }>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  addListener(eventName: string, cb: (d: Record<string, unknown>) => void): Promise<{ remove?: () => Promise<void> } | void>;
}

const NativeVoiceInput = registerPlugin<VoiceInputPlugin>('VoiceInput');

/* ------------------------------------------------------------------ *
 *  环境判断
 * ------------------------------------------------------------------ */

interface WebSpeechResultItem {
  isFinal?: boolean;
  0?: { transcript?: string };
}
interface WebSpeechEvent {
  resultIndex?: number;
  results?: ArrayLike<WebSpeechResultItem> & { length: number };
  error?: string;
}
interface WebSpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: WebSpeechEvent) => void) | null;
  onerror: ((e: WebSpeechEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type WebSpeechCtor = new () => WebSpeechRec;

function webSpeechCtor(): WebSpeechCtor | null {
  try {
    const w = window as unknown as { SpeechRecognition?: WebSpeechCtor; webkitSpeechRecognition?: WebSpeechCtor };
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  } catch (e) {
    return null;
  }
}

/** 'android' 走原生插件；'web' 走浏览器 SpeechRecognition；'none' 两者都没有 */
export function speechShell(): 'android' | 'web' | 'none' {
  if (isMobileShell()) return 'android';
  if (webSpeechCtor()) return 'web';
  return 'none';
}

/** 当前设备是否真的能语音识别（Android 还要问系统有没有识别服务） */
export async function speechAvailable(): Promise<boolean> {
  if (isMobileShell()) {
    try {
      const r = await NativeVoiceInput.available();
      return Boolean(r && r.available);
    } catch (e) {
      return false;
    }
  }
  return Boolean(webSpeechCtor());
}

/* ------------------------------------------------------------------ *
 *  错误文案
 * ------------------------------------------------------------------ */

/** Android SpeechRecognizer 错误码 → 人话（见 android.speech.SpeechRecognizer 常量） */
export function nativeSpeechError(code: unknown): string {
  const c = Number(code);
  if (c === 2 || c === 3 || c === 4) return '语音识别连不上服务，可能是网络或系统语音服务不可用；可以直接打字，或用输入法自带的语音输入。';
  if (c === 6) return '没有听到声音，靠近麦克风再说一次。';
  if (c === 7) return '没听清，再说一次试试。';
  if (c === 8) return '语音识别正忙，等一秒再点。';
  if (c === 9) return '没有麦克风权限，请在系统设置里允许本应用使用麦克风。';
  if (c === 5) return '系统语音服务没启动起来；可以直接打字，或用输入法自带的语音输入。';
  return '语音识别没有成功，再说一次，或直接打字。';
}

function webSpeechError(err: unknown): string {
  const s = String(err || '');
  if (s === 'not-allowed' || s === 'service-not-allowed') return '没有麦克风权限，请在浏览器或系统设置里允许使用麦克风。';
  if (s === 'no-speech') return '没有听到声音，靠近麦克风再说一次。';
  if (s === 'audio-capture') return '找不到麦克风设备。';
  if (s === 'network') return '浏览器语音识别连不上服务（通常需要联网或 Chrome）；可以直接打字，或用输入法自带的语音输入。';
  if (s === 'aborted') return '';
  return '语音识别没有成功，再说一次，或直接打字。';
}

/* ------------------------------------------------------------------ *
 *  会话
 * ------------------------------------------------------------------ */

export interface SpeechCallbacks {
  /** 说话过程中的临时文字（可能反复覆盖） */
  onPartial?: (text: string) => void;
  /** 最终识别文字（只会回调一次） */
  onResult: (text: string) => void;
  /** 失败文案；空串表示用户主动取消，不必提示 */
  onError: (message: string) => void;
  /** 识别结束（成功、失败或取消都会走到） */
  onEnd?: () => void;
}

export interface SpeechHandle {
  /** 说完了，让引擎收尾并给出最终结果 */
  stop: () => Promise<void>;
  /** 不要结果了，立刻放弃 */
  cancel: () => Promise<void>;
}

/**
 * 开始一次识别。返回的 handle 用来结束或取消。
 * 启动失败（没权限、没服务）会 reject，带人话的 Error.message。
 */
export async function startSpeech(cb: SpeechCallbacks): Promise<SpeechHandle> {
  if (isMobileShell()) return startNativeSpeech(cb);
  return startWebSpeech(cb);
}

function startNativeSpeech(cb: SpeechCallbacks): Promise<SpeechHandle> {
  return new Promise(function (resolve, reject) {
    let settled = false;
    let ended = false;
    const handles: Array<{ remove?: () => Promise<void> } | void> = [];
    function finish() {
      if (ended) return;
      ended = true;
      try {
        cb.onEnd && cb.onEnd();
      } catch (e) {
        // 回调出错不影响清理
      }
      for (let i = 0; i < handles.length; i++) {
        const h = handles[i];
        if (h && typeof h.remove === 'function') void h.remove();
      }
      handles.length = 0;
    }
    Promise.all([
      NativeVoiceInput.addListener('partial', function (d) {
        const t = d && typeof d.text === 'string' ? d.text : '';
        if (t && cb.onPartial) cb.onPartial(t);
      }),
      NativeVoiceInput.addListener('result', function (d) {
        const t = d && typeof d.text === 'string' ? d.text : '';
        if (t) cb.onResult(t);
        finish();
      }),
      NativeVoiceInput.addListener('error', function (d) {
        const msg = nativeSpeechError(d ? d.code : 0);
        cb.onError(msg);
        finish();
      }),
    ])
      .then(function (list) {
        for (let i = 0; i < list.length; i++) handles.push(list[i]);
        return NativeVoiceInput.start({ lang: 'zh-CN' });
      })
      .then(function () {
        if (settled) return;
        settled = true;
        resolve({
          stop: function () {
            return NativeVoiceInput.stop().catch(function () {});
          },
          cancel: function () {
            return NativeVoiceInput.cancel()
              .catch(function () {})
              .then(function () {
                finish();
              });
          },
        });
      })
      .catch(function (e) {
        if (settled) return;
        settled = true;
        for (let i = 0; i < handles.length; i++) {
          const h = handles[i];
          if (h && typeof h.remove === 'function') void h.remove();
        }
        handles.length = 0;
        const m = e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message : '';
        reject(new Error(m || '语音识别启动失败'));
      });
  });
}

function startWebSpeech(cb: SpeechCallbacks): Promise<SpeechHandle> {
  return new Promise(function (resolve, reject) {
    const Ctor = webSpeechCtor();
    if (!Ctor) {
      reject(new Error('当前环境不支持语音识别'));
      return;
    }
    let rec: WebSpeechRec;
    try {
      rec = new Ctor();
    } catch (e) {
      reject(new Error('当前环境不支持语音识别'));
      return;
    }
    let ended = false;
    rec.lang = 'zh-CN';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    function finish() {
      if (ended) return;
      ended = true;
      try {
        cb.onEnd && cb.onEnd();
      } catch (e) {
        // 忽略
      }
    }
    rec.onresult = function (e) {
      let finalText = '';
      let interim = '';
      const list = e && e.results ? e.results : null;
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || !item[0]) continue;
        const t = String(item[0].transcript || '');
        if (item.isFinal) finalText += t;
        else interim += t;
      }
      if (interim && cb.onPartial) cb.onPartial(interim);
      if (finalText) {
        cb.onResult(finalText);
      }
    };
    rec.onerror = function (e) {
      const msg = webSpeechError(e ? e.error : '');
      if (msg) cb.onError(msg);
    };
    rec.onend = function () {
      finish();
    };
    try {
      rec.start();
    } catch (e) {
      reject(new Error('语音识别启动失败，请稍后再试'));
      return;
    }
    resolve({
      stop: function () {
        try {
          rec.stop();
        } catch (e) {
          // 已经结束
        }
        return Promise.resolve();
      },
      cancel: function () {
        try {
          rec.abort();
        } catch (e) {
          // 已经结束
        }
        finish();
        return Promise.resolve();
      },
    });
  });
}
