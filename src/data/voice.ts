/**
 * 朗读声音的数据层：本机声音设置、录音、系统 TTS 桥、声音克隆服务调用。
 *
 * 三层能力，按「能不能开箱用」排序：
 *   1. 系统朗读 —— 手机走原生 TextToSpeech（StoryTtsPlugin），桌面/浏览器走 Web Speech；
 *      完全离线，不需要任何配置。
 *   2. 离线音色（我的音色 · 本机转换）—— 录一段示范稿，本机估出音色画像
 *      （平均基频 f0、前两共振峰几何均值、频谱质心，lib/story/timbre.ts）；
 *      朗读时 Android 先用系统 TTS 把一段话导出为 WAV（StoryTtsPlugin.synthesizeToFile），
 *      再在本机做音高 / 共振峰 / 明亮度转换后播放；桌面与浏览器拿不到系统语音音频流，
 *      退化为只按基频调系统 TTS 音高的近似。
 *   3. 声音克隆 —— 把示范录音提交给用户自己配置的声音服务（参考实现见
 *      tools/voice/voice_server.py，CosyVoice2 零样本），之后故事按段合成成这个声音。
 *
 * 所有设置只存在本机 localStorage（nd_voice_v1）：声音是生物特征，不跟着家庭同步走；
 * 服务令牌同样只在本机，不写进日志、不拼进 URL。
 */
import { registerPlugin } from '@capacitor/core';
import { isMobileShell } from './api';
import {
  normalizeServiceUrl,
  sanitizeVoiceSettings,
  type CloneVoiceInfo,
  type OfflineVoice,
  type VoiceServiceCfg,
  type VoiceSettings,
} from '../lib/story/speech';
import { analyzeTimbre, convertWavToProfile, type TimbreProfile } from '../lib/story/timbre';

/* ------------------------------------------------------------------ *
 *  运行环境
 * ------------------------------------------------------------------ */

export type VoiceShell = 'android' | 'desktop' | 'web';

export function voiceShell(): VoiceShell {
  try {
    if (isMobileShell()) return 'android';
    const w = window as unknown as { nurtureDesktop?: { isDesktop?: boolean } };
    if (w.nurtureDesktop && w.nurtureDesktop.isDesktop) return 'desktop';
  } catch (e) {
    // 非浏览器环境
  }
  return 'web';
}

/* ------------------------------------------------------------------ *
 *  本机设置（极简外部 store）
 * ------------------------------------------------------------------ */

const LS_KEY = 'nd_voice_v1';
let cached: VoiceSettings | null = null;
const listeners: Array<() => void> = [];

export function getVoiceSettings(): VoiceSettings {
  if (cached) return cached;
  let raw: unknown = null;
  try {
    raw = JSON.parse(window.localStorage.getItem(LS_KEY) || 'null');
  } catch (e) {
    raw = null;
  }
  cached = sanitizeVoiceSettings(raw);
  return cached;
}

export function setVoiceSettings(patch: Partial<VoiceSettings> | ((cur: VoiceSettings) => VoiceSettings)): VoiceSettings {
  const cur = getVoiceSettings();
  const merged = typeof patch === 'function' ? patch(cur) : Object.assign({}, cur, patch);
  const next = sanitizeVoiceSettings(merged);
  cached = next;
  try {
    window.localStorage.setItem(LS_KEY, JSON.stringify(next));
  } catch (e) {
    // 隐私模式 / 配额满：本次会话内存里仍生效
  }
  listeners.slice().forEach(function (fn) {
    try {
      fn();
    } catch (e) {
      // 单个订阅者出错不影响其他订阅者
    }
  });
  return next;
}

export function subscribeVoice(cb: () => void): () => void {
  listeners.push(cb);
  return function () {
    const i = listeners.indexOf(cb);
    if (i >= 0) listeners.splice(i, 1);
  };
}

/** 仅测试用：清掉内存缓存，让下一次读取重新走 localStorage */
export function resetVoiceCacheForTest(): void {
  cached = null;
}

/* ------------------------------------------------------------------ *
 *  原生插件（仅 Android）
 * ------------------------------------------------------------------ */

interface StoryTtsPlugin {
  speak(options: { text: string; rate: number; pitch: number; id: string }): Promise<{ ok?: boolean; id?: string }>;
  /** 把一段话合成到临时 WAV，base64 回传（本机音色转换用） */
  synthesizeToFile(options: {
    text: string;
    rate: number;
    pitch: number;
    id: string;
  }): Promise<{ audioBase64?: string; mime?: string }>;
  stop(): Promise<void>;
  status(): Promise<{ ready?: boolean; failed?: boolean; lang?: string }>;
  addListener(
    eventName: 'progress',
    listener: (d: { id?: string; status?: string; message?: string }) => void
  ): Promise<unknown>;
}

interface VoiceRecorderPlugin {
  start(): Promise<{ started?: boolean }>;
  stop(): Promise<{ base64?: string; mime?: string; durationMs?: number }>;
  cancel(): Promise<void>;
}

const NativeStoryTts = registerPlugin<StoryTtsPlugin>('StoryTts');
const NativeVoiceRecorder = registerPlugin<VoiceRecorderPlugin>('VoiceRecorder');

let ttsListenerBound = false;
const ttsHandlers: Array<(d: { id?: string; status?: string; message?: string }) => void> = [];

/** 订阅原生朗读进度（start / done / error）。非 Android 环境静默忽略。 */
export function onNativeTtsProgress(cb: (d: { id?: string; status?: string; message?: string }) => void): () => void {
  ttsHandlers.push(cb);
  if (!ttsListenerBound && voiceShell() === 'android') {
    ttsListenerBound = true;
    try {
      const p = NativeStoryTts.addListener('progress', function (ev) {
        if (!ev) return;
        ttsHandlers.slice().forEach(function (fn) {
          try {
            fn(ev);
          } catch (e) {
            // 忽略
          }
        });
      });
      if (p && typeof (p as Promise<unknown>).catch === 'function') (p as Promise<unknown>).catch(function () {});
    } catch (e) {
      // 非原生环境注册监听会抛错：忽略
    }
  }
  return function () {
    const i = ttsHandlers.indexOf(cb);
    if (i >= 0) ttsHandlers.splice(i, 1);
  };
}

export async function nativeTtsStatus(): Promise<{ ready: boolean; failed: boolean; lang: string }> {
  try {
    const r = await NativeStoryTts.status();
    return { ready: !!(r && r.ready), failed: !!(r && r.failed), lang: (r && r.lang) || '' };
  } catch (e) {
    return { ready: false, failed: true, lang: '' };
  }
}

export async function nativeTtsSpeak(text: string, rate: number, pitch: number, id: string): Promise<void> {
  await NativeStoryTts.speak({ text: text, rate: rate, pitch: pitch, id: id });
}

export async function nativeTtsStop(): Promise<void> {
  try {
    await NativeStoryTts.stop();
  } catch (e) {
    // 忽略
  }
}

/**
 * 让系统 TTS 把一段话导出成 WAV（仅 Android）。
 * 返回 WAV 字节；引擎未就绪 / 不支持 / 被 stop 取消时抛错，调用方据此回落系统朗读。
 */
export async function nativeTtsSynthesize(
  text: string,
  rate: number,
  pitch: number,
  id: string
): Promise<{ bytes: Uint8Array; mime: string }> {
  if (voiceShell() !== 'android') throw new Error('当前环境不能导出系统语音');
  let r: { audioBase64?: string; mime?: string };
  try {
    r = await NativeStoryTts.synthesizeToFile({ text: text, rate: rate, pitch: pitch, id: id });
  } catch (e) {
    const msg = e && typeof e === 'object' ? String((e as { message?: string }).message || '') : '';
    throw new Error(msg || '系统朗读引擎导出语音失败');
  }
  const b64 = r && typeof r.audioBase64 === 'string' ? r.audioBase64 : '';
  if (!b64) throw new Error('系统朗读引擎没有导出音频');
  return { bytes: base64ToBytes(b64), mime: (r && r.mime) || 'audio/wav' };
}

/* ------------------------------------------------------------------ *
 *  录音：Android 走原生 MediaRecorder（m4a），桌面/浏览器走 getUserMedia
 * ------------------------------------------------------------------ */

export type RecordedAudio = { base64: string; mime: string; durationMs: number };

let nativeRecording = false;
let mediaRecorder: MediaRecorder | null = null;
let mediaStream: MediaStream | null = null;
let chunks: BlobPart[] = [];
let recStartedAt = 0;

export function recorderSupported(): boolean {
  if (voiceShell() === 'android') return true;
  try {
    return !!(
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      typeof MediaRecorder !== 'undefined'
    );
  } catch (e) {
    return false;
  }
}

export function isRecording(): boolean {
  if (nativeRecording) return true;
  return !!(mediaRecorder && mediaRecorder.state !== 'inactive');
}

function recError(e: unknown): string {
  const name = e && typeof e === 'object' ? String((e as { name?: string }).name || '') : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '没有麦克风权限，请在系统设置里允许本应用使用麦克风';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '没有找到可用的麦克风';
  if (name === 'NotReadableError') return '麦克风被别的应用占用了，关掉它再试';
  const msg = e && typeof e === 'object' ? String((e as { message?: string }).message || '') : '';
  return msg || '录音没有成功';
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step) as unknown as number[]);
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 音频字节 → Blob URL（调用方用完负责 URL.revokeObjectURL） */
export function audioUrlFromBytes(bytes: Uint8Array, mime: string): string {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy as unknown as BlobPart], { type: mime || 'audio/wav' });
  return URL.createObjectURL(blob);
}

/** base64 音频 → Blob URL（调用方用完负责 URL.revokeObjectURL） */
export function audioUrlFromBase64(b64: string, mime: string): string {
  return audioUrlFromBytes(base64ToBytes(b64), mime);
}

function pickMime(): string {
  const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (let i = 0; i < list.length; i++) {
    try {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(list[i])) return list[i];
    } catch (e) {
      // 继续试下一个
    }
  }
  return '';
}

export async function startRecording(): Promise<void> {
  if (voiceShell() === 'android') {
    try {
      await NativeVoiceRecorder.start();
      nativeRecording = true;
      recStartedAt = Date.now();
      return;
    } catch (e) {
      throw new Error(recError(e));
    }
  }
  if (!recorderSupported()) throw new Error('当前环境不支持录音，可以改用「选择音频文件」');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch (e) {
    throw new Error(recError(e));
  }
  const mime = pickMime();
  let mr: MediaRecorder;
  try {
    mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  } catch (e) {
    stream.getTracks().forEach(function (t) {
      t.stop();
    });
    throw new Error('这台设备的浏览器不支持录音');
  }
  chunks = [];
  mr.ondataavailable = function (ev) {
    if (ev.data && ev.data.size) chunks.push(ev.data);
  };
  await new Promise<void>(function (resolve, reject) {
    mr.onstart = function () {
      resolve();
    };
    mr.onerror = function () {
      reject(new Error('录音启动失败'));
    };
    try {
      mr.start();
    } catch (e) {
      reject(new Error('录音启动失败'));
    }
  }).catch(function (e) {
    stream.getTracks().forEach(function (t) {
      t.stop();
    });
    throw e;
  });
  mediaRecorder = mr;
  mediaStream = stream;
  recStartedAt = Date.now();
}

export async function stopRecording(): Promise<RecordedAudio> {
  if (nativeRecording) {
    nativeRecording = false;
    let r: { base64?: string; mime?: string; durationMs?: number };
    try {
      r = await NativeVoiceRecorder.stop();
    } catch (e) {
      throw new Error(recError(e));
    }
    if (!r || !r.base64) throw new Error('没有录到声音，请靠近麦克风再试一次');
    return {
      base64: r.base64,
      mime: r.mime || 'audio/mp4',
      durationMs: r.durationMs || Date.now() - recStartedAt,
    };
  }
  const mr = mediaRecorder;
  const stream = mediaStream;
  if (!mr) throw new Error('还没有开始录音');
  const blob = await new Promise<Blob>(function (resolve, reject) {
    mr.onstop = function () {
      resolve(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }));
    };
    mr.onerror = function () {
      reject(new Error('录音结束失败'));
    };
    try {
      mr.stop();
    } catch (e) {
      reject(new Error('录音结束失败'));
    }
  });
  mediaRecorder = null;
  mediaStream = null;
  if (stream) {
    stream.getTracks().forEach(function (t) {
      t.stop();
    });
  }
  const buf = await blob.arrayBuffer();
  return {
    base64: bytesToBase64(new Uint8Array(buf)),
    mime: blob.type || 'audio/webm',
    durationMs: Date.now() - recStartedAt,
  };
}

export async function cancelRecording(): Promise<void> {
  if (nativeRecording) {
    nativeRecording = false;
    try {
      await NativeVoiceRecorder.cancel();
    } catch (e) {
      // 忽略
    }
    return;
  }
  const mr = mediaRecorder;
  const stream = mediaStream;
  mediaRecorder = null;
  mediaStream = null;
  chunks = [];
  if (mr && mr.state !== 'inactive') {
    try {
      mr.onstop = null;
      mr.stop();
    } catch (e) {
      // 忽略
    }
  }
  if (stream) {
    stream.getTracks().forEach(function (t) {
      t.stop();
    });
  }
}

/* ------------------------------------------------------------------ *
 *  基频分析：把录音解成单声道 PCM，再交给纯函数 medianF0
 * ------------------------------------------------------------------ */

export async function analyzeRecording(audio: { base64: string; mime: string }): Promise<{
  f0: number;
  formant: number;
  centroid: number;
  seconds: number;
}> {
  const bytes = base64ToBytes(audio.base64);
  if (!bytes.length) throw new Error('录音是空的，请重录');
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctx = w.AudioContext || w.webkitAudioContext;
  if (!Ctx) throw new Error('当前环境不支持音频分析');
  let ctx: AudioContext;
  try {
    ctx = new Ctx();
  } catch (e) {
    throw new Error('当前环境不支持音频分析');
  }
  try {
    const copy = bytes.slice().buffer;
    const buf = await new Promise<AudioBuffer>(function (resolve, reject) {
      let settled = false;
      function ok(b: AudioBuffer) {
        if (!settled) {
          settled = true;
          resolve(b);
        }
      }
      function bad(e: unknown) {
        if (!settled) {
          settled = true;
          reject(e || new Error('decode failed'));
        }
      }
      try {
        const p = ctx.decodeAudioData(copy, ok, bad);
        if (p && typeof (p as Promise<AudioBuffer>).then === 'function') {
          (p as Promise<AudioBuffer>).then(ok, bad);
        }
      } catch (e) {
        bad(e);
      }
    }).catch(function () {
      throw new Error('这段录音解不开（格式不支持），请重录或换一个音频文件');
    });
    const data = buf.getChannelData(0);
    const p = analyzeTimbre(data, buf.sampleRate);
    return { f0: p.f0, formant: p.formant, centroid: p.centroid, seconds: Math.round(buf.duration * 10) / 10 };
  } finally {
    try {
      ctx.close();
    } catch (e) {
      // 忽略
    }
  }
}

/** 从文件选择的音频（桌面端备用入口）：File → RecordedAudio */
export async function readAudioFile(file: File): Promise<RecordedAudio> {
  const buf = await file.arrayBuffer();
  return {
    base64: bytesToBase64(new Uint8Array(buf)),
    mime: file.type || 'audio/mpeg',
    durationMs: 0,
  };
}

/* ------------------------------------------------------------------ *
 *  离线音色训练：录音 → 估音色画像（基频 / 共振峰 / 质心）→ 存本机
 * ------------------------------------------------------------------ */

export type OfflineTrainResult = {
  f0: number;
  pitch: number;
  formant: number;
  centroid: number;
  at: string;
};

/**
 * 离线音色训练：示范录音 → 音色画像（基频 / 共振峰 / 质心）→ 存本机。
 * 只存统计量，不存原始录音；基频估不出来直接报错，共振峰 / 质心估不出来记 0（转换时跳过该项）。
 */
export async function trainOfflineFromAudio(audio: RecordedAudio): Promise<OfflineTrainResult> {
  const r = await analyzeRecording(audio);
  if (r.seconds > 0 && r.seconds < 2) throw new Error('录音太短了，请把示范稿读完（大约 15 秒）');
  if (!r.f0) throw new Error('没有识别到清晰的人声：靠近麦克风、在安静的地方，用平时讲故事的语调重录一遍');
  const s = setVoiceSettings(function (cur) {
    return {
      ...cur,
      offline: {
        f0: r.f0,
        pitch: 0,
        formant: r.formant,
        centroid: r.centroid,
        at: new Date().toISOString(),
      },
    };
  });
  const o: OfflineVoice | null = s.offline;
  return {
    f0: r.f0,
    pitch: o ? o.pitch : 1,
    formant: o ? o.formant : 0,
    centroid: o ? o.centroid : 0,
    at: o ? o.at : '',
  };
}

/** 离线画像 → 转换目标（缺项按 0 传给 DSP，自动跳过估不出来的部分） */
export function timbreTarget(offline: OfflineVoice): TimbreProfile {
  return { f0: offline.f0, formant: offline.formant || 0, centroid: offline.centroid || 0 };
}

/**
 * 系统 TTS 导出的 WAV → 按离线画像转换后的 WAV（Android 本机音色转换）。
 * 源是系统朗读原声，目标取用户画像；任一画像项缺失时只转估得出来的部分。
 */
export function convertSystemSpeech(
  wavBytes: Uint8Array,
  offline: OfflineVoice,
  speed: number = 1
): { wav: Uint8Array; factors: ReturnType<typeof convertWavToProfile>['factors'] } {
  const r = convertWavToProfile(wavBytes, timbreTarget(offline), speed);
  return { wav: r.wav, factors: r.factors };
}

export function clearOfflineVoice(): void {
  setVoiceSettings(function (cur) {
    return { ...cur, offline: null, mode: cur.mode === 'timbre' ? 'system' : cur.mode };
  });
}

export function clearCloneVoice(): void {
  setVoiceSettings(function (cur) {
    return { ...cur, clone: null, mode: cur.mode === 'clone' ? 'system' : cur.mode };
  });
}

/* ------------------------------------------------------------------ *
 *  声音克隆服务（协议见 tools/voice/README.md）
 * ------------------------------------------------------------------ */

export type CloneHealth = { ok: boolean; engine: string; detail: string };

async function cloneFetch(
  cfg: VoiceServiceCfg,
  path: string,
  init: { method?: string; body?: unknown },
  timeoutMs: number
): Promise<Record<string, unknown>> {
  const base = normalizeServiceUrl(cfg.url);
  if (!base) throw new Error('还没有填写声音服务地址');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.token) headers['Authorization'] = 'Bearer ' + cfg.token;
  let ctrl: AbortController | null = null;
  if (typeof AbortController !== 'undefined') {
    ctrl = new AbortController();
  }
  const timer = ctrl
    ? window.setTimeout(function () {
        if (ctrl) ctrl.abort();
      }, timeoutMs)
    : 0;
  let res: Response;
  try {
    res = await fetch(base + path, {
      method: init.method || 'GET',
      headers: headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: ctrl ? ctrl.signal : undefined,
    });
  } catch (e) {
    const name = e && typeof e === 'object' ? String((e as { name?: string }).name || '') : '';
    if (name === 'AbortError') throw new Error('声音服务响应超时，请稍后再试');
    throw new Error('连不上声音服务，检查地址、网络，以及服务是否已启动');
  } finally {
    if (timer) window.clearTimeout(timer);
  }
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  try {
    const parsed = text ? JSON.parse(text) : null;
    if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
  } catch (e) {
    data = null;
  }
  if (!res.ok) {
    const msg = data ? String(data.error || data.message || '') : '';
    throw new Error(msg || '声音服务返回错误（HTTP ' + res.status + '）');
  }
  if (!data) throw new Error('声音服务返回了无法识别的内容');
  return data;
}

export async function cloneHealth(cfg: VoiceServiceCfg): Promise<CloneHealth> {
  const d = await cloneFetch(cfg, '/health', {}, 8000);
  return {
    ok: d.ok !== false,
    engine: String(d.engine || ''),
    detail: String(d.detail || ''),
  };
}

/** 列出服务上登记过的声音（需要令牌；「测试连接」用它确认令牌可用） */
export async function cloneList(cfg: VoiceServiceCfg): Promise<Array<{ id: string; name: string }>> {
  const d = await cloneFetch(cfg, '/voices', {}, 8000);
  const raw = Array.isArray(d.voices) ? (d.voices as unknown[]) : [];
  const out: Array<{ id: string; name: string }> = [];
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i] && typeof raw[i] === 'object' ? (raw[i] as Record<string, unknown>) : null;
    if (it && typeof it.id === 'string' && it.id) {
      out.push({ id: it.id, name: typeof it.name === 'string' ? it.name : '' });
    }
  }
  return out;
}

/** 提交示范录音，让服务登记一个声音。返回的 id 用于后续朗读合成 */
export async function cloneEnroll(
  cfg: VoiceServiceCfg,
  input: { name: string; text: string; audio: RecordedAudio }
): Promise<CloneVoiceInfo> {
  const d = await cloneFetch(
    cfg,
    '/voices',
    {
      method: 'POST',
      body: {
        name: input.name,
        text: input.text,
        audioBase64: input.audio.base64,
        mime: input.audio.mime,
        durationMs: input.audio.durationMs,
      },
    },
    180000
  );
  const id = typeof d.id === 'string' ? d.id.trim() : '';
  if (!id) throw new Error('声音服务没有返回声音编号');
  return {
    voiceId: id,
    voiceName: typeof d.name === 'string' && d.name.trim() ? d.name.trim() : input.name || '我的声音',
    at: new Date().toISOString(),
  };
}

/** 用登记过的声音合成一段话，返回 base64 音频 */
export async function cloneSynthesize(
  cfg: VoiceServiceCfg,
  voiceId: string,
  text: string
): Promise<{ base64: string; mime: string }> {
  const d = await cloneFetch(cfg, '/tts', { method: 'POST', body: { voiceId: voiceId, text: text } }, 120000);
  const b64 = typeof d.audioBase64 === 'string' ? d.audioBase64 : '';
  if (!b64) throw new Error('声音服务没有返回音频');
  return { base64: b64, mime: typeof d.mime === 'string' && d.mime ? d.mime : 'audio/wav' };
}

export async function cloneDelete(cfg: VoiceServiceCfg, voiceId: string): Promise<void> {
  await cloneFetch(cfg, '/voices/' + encodeURIComponent(voiceId), { method: 'DELETE' }, 15000);
}

export const CLONE_PREVIEW_TEXT = '宝宝，今天也辛苦了。听我给你讲个故事吧。';
