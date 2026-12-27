/**
 * 故事朗读与声音训练的纯函数部分：基频分析、音色画像形状、设置收敛。
 *
 * 离线层分两步：
 *   1. 训练（分析）：从示范录音里估出平均基频、共振峰几何均值、频谱质心，
 *      组成「音色画像」（OfflineVoice）。
 *   2. 转换：朗读时先用系统 TTS 把一段话导出成 WAV（Android 原生插件），
 *      再由 lib/story/timbre.ts 把音高、共振峰、明亮度调到画像附近再播放。
 * 网页 / 桌面拿不到系统语音的音频流，只保留音高旋钮近似；
 * 要逐字像本人（神经克隆），走 clone 模式（声音克隆服务）。
 *
 * 这里不碰 DOM、不碰 localStorage，方便单测钉住算法边界。
 */

export type VoiceMode = 'system' | 'timbre' | 'clone';

/**
 * 离线音色画像：
 *   f0       平均基频（Hz）
 *   pitch    由 f0 换算的音高系数（系统朗读 / 转换共用）
 *   formant  前两个共振峰的几何均值（Hz），0 表示没估出来（旧画像或噪声）
 *   centroid 有声帧频谱质心的均值（Hz），0 表示没估出来
 */
export type OfflineVoice = {
  f0: number;
  pitch: number;
  formant: number;
  centroid: number;
  at: string;
};

/** 声音克隆服务地址与令牌（令牌只存本机，不进家庭同步） */
export type VoiceServiceCfg = { url: string; token: string };

/** 服务端登记过的克隆声音 */
export type CloneVoiceInfo = { voiceId: string; voiceName: string; at: string };

export type VoiceSettings = {
  mode: VoiceMode;
  /** 朗读倍速：只允许几个离散档，避免出现 0.73 这种没人说得清的值 */
  rate: number;
  offline: OfflineVoice | null;
  service: VoiceServiceCfg | null;
  clone: CloneVoiceInfo | null;
};

export const VOICE_MODES: VoiceMode[] = ['system', 'timbre', 'clone'];
export const SPEECH_RATES: number[] = [0.8, 1, 1.2, 1.5];

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  mode: 'system',
  rate: 1,
  offline: null,
  service: null,
  clone: null,
};

/** 录音训练时照着读的示范稿：约 70 字，正常语速 15–20 秒；多用开口音，基频估得稳 */
export const CALIBRATION_TEXT =
  '天上有颗小星星，它困了。它把光收得小小的，像一盏快要睡着的灯。' +
  '月亮从云的后面慢慢出来，说：来，到我这儿来。小星星飘过去，落在月亮的臂弯里。';

/** 基频搜索区间：成年人说话大致落在这里，超出的一律当噪声 */
export const MIN_F0 = 70;
export const MAX_F0 = 420;
/** 参考基频：普通话成年女性的平均说话音高附近；TTS 默认声线也大致在这 */
export const REF_F0 = 190;

/** 音色画像里共振峰 / 频谱质心的合理范围（超出当没估出来） */
export const MIN_FORMANT = 250;
export const MAX_FORMANT = 3800;
export const MIN_CENTROID = 250;
export const MAX_CENTROID = 5500;

export function clampPitch(scale: number): number {
  if (!isFinite(scale) || scale <= 0) return 1;
  const v = Math.min(1.35, Math.max(0.72, scale));
  return Math.round(v * 100) / 100;
}

/** 平均基频 → 系统 TTS 的音高系数（pitch 1.0 = 原声线） */
export function pitchFromF0(f0: number): number {
  if (!isFinite(f0) || f0 <= 0) return 1;
  return clampPitch(f0 / REF_F0);
}

/** 服务地址规整：去空白与末尾斜杠，只接受 http/https；不合法返回空串 */
export function normalizeServiceUrl(raw: string): string {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(s)) return '';
  return s;
}

export function isValidRate(rate: unknown): boolean {
  return typeof rate === 'number' && SPEECH_RATES.indexOf(rate) >= 0;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/**
 * 把 localStorage / 外部传入的任意对象收敛成合法设置。
 * 规则：任何一项不合法就退回默认（或置空），绝不让坏数据把朗读页弄崩。
 */
export function sanitizeVoiceSettings(raw: unknown): VoiceSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode = VOICE_MODES.indexOf(src.mode as VoiceMode) >= 0 ? (src.mode as VoiceMode) : 'system';
  const rate = isValidRate(src.rate) ? (src.rate as number) : 1;

  let offline: OfflineVoice | null = null;
  const ro = src.offline && typeof src.offline === 'object' ? (src.offline as Record<string, unknown>) : null;
  if (ro) {
    const f0 = Number(ro.f0);
    if (isFinite(f0) && f0 >= MIN_F0 && f0 <= MAX_F0) {
      const fm = Number(ro.formant);
      const ce = Number(ro.centroid);
      offline = {
        f0: Math.round(f0),
        pitch: pitchFromF0(f0),
        formant: isFinite(fm) && fm >= MIN_FORMANT && fm <= MAX_FORMANT ? Math.round(fm) : 0,
        centroid: isFinite(ce) && ce >= MIN_CENTROID && ce <= MAX_CENTROID ? Math.round(ce) : 0,
        at: str(ro.at),
      };
    }
  }

  let service: VoiceServiceCfg | null = null;
  const rs = src.service && typeof src.service === 'object' ? (src.service as Record<string, unknown>) : null;
  if (rs) {
    const url = normalizeServiceUrl(str(rs.url));
    if (url) service = { url: url, token: str(rs.token).trim() };
  }

  let clone: CloneVoiceInfo | null = null;
  const rc = src.clone && typeof src.clone === 'object' ? (src.clone as Record<string, unknown>) : null;
  if (rc && typeof rc.voiceId === 'string' && rc.voiceId.trim()) {
    clone = { voiceId: rc.voiceId.trim(), voiceName: str(rc.voiceName).trim() || '我的声音', at: str(rc.at) };
  }

  return { mode: mode, rate: rate, offline: offline, service: service, clone: clone };
}

/** 设置里选的模式不一定跑得起来（没录过音 / 没配服务）：回落到系统朗读 */
export function effectiveVoiceMode(s: VoiceSettings): VoiceMode {
  if (s.mode === 'clone' && s.service && s.clone) return 'clone';
  if (s.mode === 'timbre' && s.offline) return 'timbre';
  return 'system';
}

export function modeLabel(s: VoiceSettings): string {
  const m = effectiveVoiceMode(s);
  if (m === 'clone') return '我的声音 · ' + (s.clone ? s.clone.voiceName : '克隆');
  if (m === 'timbre') return '我的音色 · 本机转换';
  return '系统朗读';
}

export function voiceSummary(s: VoiceSettings): string {
  return modeLabel(s) + ' · ' + s.rate + ' 倍速';
}

/** 一维采样按区间平均降到目标采样率（如 48k → 16k）；不够长返回空数组 */
export function downsample(
  samples: Float32Array,
  sampleRate: number,
  target: number
): { samples: Float32Array; rate: number } {
  if (!samples || !samples.length || !(sampleRate > 0) || !(target > 0)) {
    return { samples: new Float32Array(0), rate: target || 0 };
  }
  if (sampleRate <= target) return { samples: samples, rate: sampleRate };
  const factor = sampleRate / target;
  const n = Math.floor(samples.length / factor);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * factor);
    const b = Math.min(samples.length, Math.max(a + 1, Math.floor((i + 1) * factor)));
    let sum = 0;
    for (let j = a; j < b; j++) sum += samples[j];
    out[i] = sum / (b - a);
  }
  return { samples: out, rate: target };
}

/**
 * 一段录音的平均基频（Hz）。估不出来返回 0。
 *
 * 做法：降到 16kHz → 去直流 → 40ms 分析窗（跳 32ms）→ 归一化自相关，
 * 取第一个达到最高峰 92% 的局部峰（不取最高峰本身，因为它常落在 2 倍周期上，
 * 那会把女声判低一个八度）→ 抛物线插值细化 → 所有有声帧取中位数。
 * 用中位数不用均值：开头结尾的咳嗽、翻纸、静音不会把结果拖偏。
 */
export function medianF0(samples: Float32Array, sampleRate: number): number {
  if (!samples || samples.length < 2048 || !(sampleRate > 0)) return 0;
  const ds = downsample(samples, sampleRate, 16000);
  const x = ds.samples;
  const sr = ds.rate;
  const n = x.length;
  const frame = Math.round(sr * 0.04);
  const hop = Math.round(sr * 0.032);
  const minLag = Math.max(2, Math.floor(sr / MAX_F0));
  const maxLag = Math.ceil(sr / MIN_F0);
  if (n < frame || minLag >= maxLag) return 0;

  // 去直流 + 整体能量门槛
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  const y = new Float32Array(n);
  let totalSq = 0;
  for (let i = 0; i < n; i++) {
    y[i] = x[i] - mean;
    totalSq += y[i] * y[i];
  }
  const rmsAll = Math.sqrt(totalSq / n);
  if (rmsAll < 1e-4) return 0;
  const gate = rmsAll * 0.35;

  const count = maxLag - minLag + 1;
  const vals = new Float32Array(count);
  const f0s: number[] = [];
  for (let start = 0; start + frame <= n; start += hop) {
    let sq = 0;
    for (let i = 0; i < frame; i++) sq += y[start + i] * y[start + i];
    if (Math.sqrt(sq / frame) < gate) continue;

    let best = -1;
    let bestIdx = -1;
    for (let k = 0; k < count; k++) {
      const lag = minLag + k;
      const lim = frame - lag;
      let num = 0;
      let e1 = 0;
      let e2 = 0;
      for (let i = 0; i < lim; i++) {
        const a = y[start + i];
        const b = y[start + i + lag];
        num += a * b;
        e1 += a * a;
        e2 += b * b;
      }
      const denom = Math.sqrt(e1 * e2);
      const v = denom > 1e-12 ? num / denom : 0;
      vals[k] = v;
      if (v > best) {
        best = v;
        bestIdx = k;
      }
    }
    if (best < 0.6 || bestIdx < 0) continue;

    // 取第一个不低于最高峰 92% 的局部峰：避开 2 倍周期上的倍频峰
    const floor = best * 0.92;
    let pick = bestIdx;
    for (let k = 1; k < count - 1; k++) {
      if (vals[k] >= floor && vals[k] >= vals[k - 1] && vals[k] >= vals[k + 1]) {
        pick = k;
        break;
      }
    }
    // 抛物线插值
    let lagF = minLag + pick;
    if (pick > 0 && pick < count - 1) {
      const y0 = vals[pick - 1];
      const y1 = vals[pick];
      const y2 = vals[pick + 1];
      const den = y0 - 2 * y1 + y2;
      if (Math.abs(den) > 1e-9) {
        const d = Math.max(-1, Math.min(1, (0.5 * (y0 - y2)) / den));
        lagF += d;
      }
    }
    const f0 = sr / lagF;
    if (f0 >= MIN_F0 && f0 <= MAX_F0) f0s.push(f0);
  }
  if (f0s.length < 8) return 0;
  f0s.sort(function (a, b) {
    return a - b;
  });
  const mid = Math.floor(f0s.length / 2);
  const med = f0s.length % 2 ? f0s[mid] : (f0s[mid - 1] + f0s[mid]) / 2;
  return Math.round(med);
}
