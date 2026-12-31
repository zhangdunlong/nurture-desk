/**
 * 语音识别桥（语音记录用）：把「说的一句话」变成文字，交给 lib/voice-record/parse 翻成记录。
 *
 * 三条路：
 *  - Android 壳 · 离线引擎（默认）：随包内置 sherpa-onnx 中文流式模型 + 原生 16kHz 录音，
 *    不依赖系统语音服务、不联网。国内多数 ROM 没有向第三方应用暴露 RecognitionService，
 *    只靠系统 SpeechRecognizer 在这些手机上用不了。
 *  - Android 壳 · 系统引擎：手机带可用系统语音识别服务时才会用到（由原生侧自动选择）。
 *  - 浏览器 / 桌面：有 SpeechRecognition（webkitSpeechRecognition）就试一下，没有或识别失败
 *    都直接提示「请用 Android 应用」（国内浏览器里 Web Speech 大多本来就不可用）。
 *
 * 权限：Android 上原生插件会返回 granted / prompt / denied / blocked 四档。
 * blocked 表示系统已经记住「拒绝」，再点麦克风也不会弹授权框，只能引导用户去系统设置打开。
 *
 * 本模块不保存任何录音，也不把识别结果写进日志；识别出的文字只回到调用方手里。
 */
import { registerPlugin } from '@capacitor/core';
import { isMobileShell } from './api';

interface NativeStartResult {
  started?: boolean;
  engine?: string;
  reason?: string;
  message?: string;
}

interface VoiceInputPlugin {
  available(): Promise<{ available?: boolean; system?: boolean; offline?: boolean }>;
  status(): Promise<{ permission?: string; system?: boolean; offline?: boolean; modelReady?: boolean }>;
  start(options?: { lang?: string; engine?: string }): Promise<NativeStartResult>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  openSettings(): Promise<void>;
  warmup(): Promise<{ ready?: boolean; message?: string }>;
  addListener(eventName: string, cb: (d: Record<string, unknown>) => void): Promise<{ remove?: () => Promise<void> } | void>;
}

const NativeVoiceInput = registerPlugin<VoiceInputPlugin>('VoiceInput');

export type SpeechPermission = 'granted' | 'prompt' | 'denied' | 'blocked' | 'unknown';

export interface SpeechStatus {
  shell: 'android' | 'web' | 'none';
  /** android-system：系统识别服务；android-offline：内置离线引擎；web：浏览器识别；none：不可用 */
  engine: 'android-system' | 'android-offline' | 'web' | 'none';
  permission: SpeechPermission;
  system?: boolean;
  offline?: boolean;
  modelReady?: boolean;
}

const PERMISSION_VALUES: SpeechPermission[] = ['granted', 'prompt', 'denied', 'blocked'];

/** 把原生 status() 的返回值归一成前端用的结构（单测直接覆盖） */
export function normalizeNativeStatus(raw: Record<string, unknown> | null | undefined): SpeechStatus {
  const r = raw || {};
  const permRaw = typeof r.permission === 'string' ? r.permission : '';
  const permission: SpeechPermission =
    PERMISSION_VALUES.indexOf(permRaw as SpeechPermission) >= 0 ? (permRaw as SpeechPermission) : 'unknown';
  const system = Boolean(r.system);
  const offline = r.offline !== false;
  // 原生侧 auto 模式只要有内置离线模型就走离线引擎（不少 ROM 的系统语音服务看着存在、
  // 一调用就报错），所以这里也按「离线优先」显示，和实际走的引擎保持一致。
  const engine: SpeechStatus['engine'] = offline ? 'android-offline' : system ? 'android-system' : 'none';
  return {
    shell: 'android',
    engine: engine,
    permission: permission,
    system: system,
    offline: offline,
    modelReady: Boolean(r.modelReady),
  };
}

/**
 * 浏览器 / 桌面没有可用语音识别时的统一说明：直接告诉用户「请用 Android 应用」，
 * 不把「没有麦克风权限」当成原因（国内浏览器里 Web Speech 多数本来就不可用）。
 */
export const NO_SPEECH_MSG =
  '当前环境没有可用的语音识别，请用 Android 应用「暖橙育儿台」记一条；也可以直接在下面打字。';

export interface SpeechFailure extends Error {
  /** 'permission_denied' | 'permission_blocked' | 'model_failed' | 'web_unavailable' | ...（原生 start 返回的 reason） */
  code?: string;
}

function speechFailure(message: string, code: string): SpeechFailure {
  const err = new Error(message) as SpeechFailure;
  err.code = code;
  return err;
}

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

/**
 * 当前设备的语音识别状态：走哪条引擎、麦克风权限到哪一步。
 * 浏览器不支持查询麦克风权限时，权限按 prompt 处理，等点麦克风时由浏览器自己弹窗。
 */
export async function speechStatus(): Promise<SpeechStatus> {
  if (isMobileShell()) {
    try {
      const raw = await NativeVoiceInput.status();
      return normalizeNativeStatus(raw as unknown as Record<string, unknown>);
    } catch (e) {
      // 插件调用失败时按「离线引擎可用、权限未知」处理，点麦克风时还会再试一次
      return { shell: 'android', engine: 'android-offline', permission: 'unknown', offline: true };
    }
  }
  if (webSpeechCtor()) {
    let permission: SpeechPermission = 'prompt';
    try {
      const nav = (typeof navigator !== 'undefined' ? navigator : null) as unknown as {
        permissions?: { query?: (o: { name: string }) => Promise<{ state?: string }> };
      };
      if (nav && nav.permissions && typeof nav.permissions.query === 'function') {
        const st = await nav.permissions.query({ name: 'microphone' });
        if (st && st.state === 'granted') permission = 'granted';
        else if (st && st.state === 'denied') permission = 'denied';
      }
    } catch (e) {
      // 旧浏览器不认识 microphone 权限名：按 prompt
    }
    return { shell: 'web', engine: 'web', permission: permission };
  }
  return { shell: 'none', engine: 'none', permission: 'unknown' };
}

/** 当前设备是否真的能语音识别 */
export async function speechAvailable(): Promise<boolean> {
  const st = await speechStatus();
  return st.engine !== 'none';
}

/** 打开本应用的系统设置页（仅 Android 壳生效）；返回是否成功唤起 */
export async function openMicSettings(): Promise<boolean> {
  if (!isMobileShell()) return false;
  try {
    await NativeVoiceInput.openSettings();
    return true;
  } catch (e) {
    return false;
  }
}

/** 提前解包 / 加载离线模型（Android 壳，不阻塞；失败也不吵，点麦克风时还会报） */
export function warmupSpeech(): void {
  if (!isMobileShell()) return;
  try {
    void NativeVoiceInput.warmup().catch(function () {});
  } catch (e) {
    // 插件不可用时忽略
  }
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

/**
 * 浏览器 Web Speech 的错误 → 人话。
 * 除了「没听到声音」与「主动取消」，其余（没权限、服务不可用、连不上、未知错误）
 * 都按「浏览器里没有可用的语音识别」处理，直接提示请用 Android 应用。
 */
export function webSpeechErrorText(err: unknown): string {
  const s = String(err || '');
  if (s === 'aborted') return '';
  if (s === 'no-speech') return '没有听到声音，靠近麦克风再说一次。';
  if (s === 'audio-capture') return '找不到麦克风设备，请检查麦克风是否被占用。';
  return NO_SPEECH_MSG;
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
    function dropListeners() {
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
        if (t) {
          cb.onResult(t);
        } else {
          // 一句话都没识别出来（没说话 / 太小声）：给一句人话，不要静默回到空白
          cb.onError('没有听到声音，靠近麦克风再说一次。');
        }
        finish();
      }),
      NativeVoiceInput.addListener('error', function (d) {
        const custom = d && typeof d.message === 'string' ? d.message : '';
        const msg = custom || nativeSpeechError(d ? d.code : 0);
        cb.onError(msg);
        finish();
      }),
    ])
      .then(function (list) {
        for (let i = 0; i < list.length; i++) handles.push(list[i]);
        return NativeVoiceInput.start({ lang: 'zh-CN' });
      })
      .then(function (res) {
        if (settled) return;
        if (!res || !res.started) {
          settled = true;
          dropListeners();
          const reason = res && typeof res.reason === 'string' ? res.reason : 'start_failed';
          const m = res && typeof res.message === 'string' ? res.message : '';
          reject(speechFailure(m || '语音识别启动失败', reason));
          return;
        }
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
        dropListeners();
        const m = e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message : '';
        const code = e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string' ? (e as { code: string }).code : '';
        reject(speechFailure(m || '语音识别启动失败', code || 'start_failed'));
      });
  });
}

function startWebSpeech(cb: SpeechCallbacks): Promise<SpeechHandle> {
  return new Promise(function (resolve, reject) {
    const Ctor = webSpeechCtor();
    if (!Ctor) {
      reject(speechFailure(NO_SPEECH_MSG, 'web_unavailable'));
      return;
    }
    let rec: WebSpeechRec;
    try {
      rec = new Ctor();
    } catch (e) {
      reject(speechFailure(NO_SPEECH_MSG, 'web_unavailable'));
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
      const msg = webSpeechErrorText(e ? e.error : '');
      if (msg) cb.onError(msg);
    };
    rec.onend = function () {
      finish();
    };
    try {
      rec.start();
    } catch (e) {
      reject(speechFailure(NO_SPEECH_MSG, 'web_unavailable'));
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
