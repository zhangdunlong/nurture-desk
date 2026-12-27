/**
 * 本机音色训练与转换（纯 TypeScript，不依赖 DOM / WebAudio，单测可直接跑）。
 *
 * 训练：从一段人声里估三样东西，组成「音色画像」：
 *   - 平均基频 f0（复用 speech.ts 的 medianF0）；
 *   - 共振峰：逐帧做真包络（true envelope，倒谱反复截断、贴着谐波峰）→ 跨帧
 *     平均对数包络 → 找显著峰，前两个（F1 / F2）取几何均值当「声道尺度」；
 *   - 频谱质心：有声帧幅度谱的重心均值，代表明亮度。
 *
 * 转换：把系统 TTS 导出的一段 WAV（PCM）按目标画像改造，三步：
 *   1. 音高：WSOLA 时间伸缩 p 倍 → 三次插值重采样 p 倍，时长不变、音高 ×p
 *      （同时共振峰也被带到 ×p）；
 *   2. 共振峰：用真包络（true envelope，倒谱截断、贴着谐波峰）提取频谱包络，按 k = 目标共振峰/p 沿频率轴
 *      伸缩（只在幅度谱上改包络、保留相位与原谐波间距），把共振峰单独拉回目标；
 *   3. 明亮度：目标质心与「包络伸缩后的预期质心」的残差换算成一个温和的一阶
 *      高频提升 / 衰减（有界，避免发尖或发闷）。
 *
 * 边界：这是信号处理层面的音色近似（改音高、声道共振、明亮度），不是神经网络
 * 声音克隆；神经网络克隆走 clone 模式（tools/voice 参考服务 + CosyVoice2）。
 */

import {
  MAX_CENTROID,
  MAX_FORMANT,
  MAX_F0,
  MIN_CENTROID,
  MIN_FORMANT,
  MIN_F0,
  downsample,
  medianF0,
} from './speech';

/* ------------------------------------------------------------------ *
 *  类型与常量
 * ------------------------------------------------------------------ */

export type TimbreProfile = { f0: number; formant: number; centroid: number };

export type TimbreFactors = {
  /** 音高倍率（目标 f0 / 源 f0） */
  pitch: number;
  /** 共振峰倍率（目标声道尺度 / 源声道尺度） */
  formant: number;
  /** 明亮度微调系数（一阶高频搁架，正=更亮） */
  tilt: number;
};

export const PITCH_FACTOR_MIN = 0.68;
export const PITCH_FACTOR_MAX = 1.5;
export const FORMANT_FACTOR_MIN = 0.75;
export const FORMANT_FACTOR_MAX = 1.4;
export const TILT_LIMIT = 0.35;

const SR = 16000;

function clamp(v: number, lo: number, hi: number): number {
  if (!isFinite(v)) return lo <= 0 && hi >= 0 ? 0 : (lo + hi) / 2;
  return Math.min(hi, Math.max(lo, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/* ------------------------------------------------------------------ *
 *  基函数：FFT（原位 radix-2）
 * ------------------------------------------------------------------ */

/** 原位基 2 快速傅里叶变换；inverse=true 时做逆变换并除以 n。n 必须是 2 的幂。 */
export function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  if (n <= 1 || (n & (n - 1)) !== 0 || im.length !== n) return;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  const half = n >> 1;
  const cosT = new Float64Array(half);
  const sinT = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    const a = (2 * Math.PI * k) / n;
    cosT[k] = Math.cos(a);
    sinT[k] = Math.sin(a);
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len;
    const h = len >> 1;
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < h; j++) {
        const c = cosT[j * step];
        const s = inverse ? sinT[j * step] : -sinT[j * step];
        const a = i + j;
        const b = a + h;
        const vr = re[b] * c - im[b] * s;
        const vi = re[b] * s + im[b] * c;
        re[b] = re[a] - vr;
        im[b] = im[a] - vi;
        re[a] += vr;
        im[a] += vi;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

/* ------------------------------------------------------------------ *
 *  WAV 编解码（PCM）
 * ------------------------------------------------------------------ */

function tagOf(bytes: Uint8Array, o: number): string {
  return String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
}

/**
 * 解析 PCM WAV（8/16/24/32 位，单声道或多声道混合成单声道）。
 * 不是 RIFF/WAVE 或不是 PCM 时抛错（调用方据此回落到系统朗读）。
 */
export function decodeWav(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } {
  if (!bytes || bytes.length < 44) throw new Error('音频数据太短，不是完整的 WAV');
  if (tagOf(bytes, 0) !== 'RIFF' || tagOf(bytes, 8) !== 'WAVE') throw new Error('不是 WAV 音频');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 12;
  let fmt = -1;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let dataOff = -1;
  let dataLen = 0;
  while (pos + 8 <= bytes.length) {
    const id = tagOf(bytes, pos);
    const size = dv.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      fmt = dv.getUint16(body, true);
      channels = dv.getUint16(body + 2, true);
      rate = dv.getUint32(body + 4, true);
      bits = dv.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataOff = body;
      dataLen = Math.min(size, bytes.length - body);
      break;
    }
    pos = body + size + (size % 2);
  }
  if (dataOff < 0 || !channels || !rate) throw new Error('WAV 缺少格式或数据块');
  if (fmt !== 1 && fmt !== 0xfffe) throw new Error('只支持 PCM 编码的 WAV');
  if (bits !== 8 && bits !== 16 && bits !== 24 && bits !== 32) throw new Error('不支持的 WAV 位深：' + bits);
  const bytesPer = bits / 8;
  const frameSize = bytesPer * channels;
  const frames = Math.floor(dataLen / frameSize);
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const o = dataOff + i * frameSize + c * bytesPer;
      let v: number;
      if (bits === 16) v = dv.getInt16(o, true) / 32768;
      else if (bits === 8) v = (bytes[o] - 128) / 128;
      else if (bits === 24) {
        let x = bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
        if (x & 0x800000) x -= 0x1000000;
        v = x / 8388608;
      } else v = dv.getInt32(o, true) / 2147483648;
      sum += v;
    }
    samples[i] = sum / channels;
  }
  return { samples: samples, sampleRate: rate };
}

/** 单声道 16bit PCM WAV 编码（采样率保持传入值） */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const rate = Math.max(1, Math.round(sampleRate || SR));
  const n = samples.length;
  const out = new Uint8Array(44 + n * 2);
  const dv = new DataView(out.buffer);
  const wr = function (o: number, s: string) {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
  wr(0, 'RIFF');
  dv.setUint32(4, 36 + n * 2, true);
  wr(8, 'WAVE');
  wr(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  wr(36, 'data');
  dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    dv.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 *  采样率归一到 16k（分析 / 转换统一在这个采样率上做）
 * ------------------------------------------------------------------ */

function toAnalysis(samples: Float32Array, sampleRate: number): Float32Array {
  if (!samples || !samples.length || !(sampleRate > 0)) return new Float32Array(0);
  if (sampleRate === SR) return samples;
  if (sampleRate > SR) return downsample(samples, sampleRate, SR).samples;
  const n = Math.max(1, Math.floor((samples.length * SR) / sampleRate));
  const out = new Float32Array(n);
  const step = sampleRate / SR;
  for (let i = 0; i < n; i++) {
    const p = i * step;
    const a = Math.floor(p);
    const f = p - a;
    const x0 = samples[Math.min(a, samples.length - 1)];
    const x1 = samples[Math.min(a + 1, samples.length - 1)];
    out[i] = x0 * (1 - f) + x1 * f;
  }
  return out;
}

function removeMean(x: Float32Array): Float32Array {
  let mean = 0;
  for (let i = 0; i < x.length; i++) mean += x[i];
  mean /= x.length || 1;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] - mean;
  return out;
}

/* ------------------------------------------------------------------ *
 *  分析：音色画像
 * ------------------------------------------------------------------ */

/*
 * 共振峰（声道尺度）：逐帧真包络（true envelope）→ 跨帧平均对数包络 → 找显著峰
 * → 前两个峰（F1 / F2）的几何均值。
 * 真包络反复用「实测对数谱与当前包络取大、再倒谱截断」，让平滑包络贴着谐波峰走、
 * 不被谐波间的深谷拉低；跨帧平均后再找峰，比逐帧取极点稳（稀疏谐波下不会跳峰）。
 */
function estimateFormant(x: Float32Array): number {
  const n = x.length;
  const N = 512;
  const hop = 256;
  const half = N >> 1;
  const q = Math.max(10, Math.round(SR * 0.0016)); // 16000 → 26
  if (n < N * 2) return 0;
  let totalSq = 0;
  for (let i = 0; i < n; i++) totalSq += x[i] * x[i];
  if (!(totalSq > 1e-9)) return 0;
  const gate = Math.max(1e-4, Math.sqrt(totalSq / n) * 0.25);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const cep = new Float64Array(N);
  const envRe = new Float64Array(N);
  const envIm = new Float64Array(N);
  const env = new Float64Array(half + 1);
  const logm = new Float64Array(half + 1);
  const avg = new Float64Array(half + 1);
  const raw = new Float64Array(half + 1);

  let used = 0;
  for (let start = 0; start + N <= n; start += hop) {
    let sq = 0;
    for (let i = 0; i < N; i++) sq += x[start + i] * x[start + i];
    if (Math.sqrt(sq / N) < gate) continue;
    for (let i = 0; i < N; i++) {
      re[i] = x[start + i] * win[i];
      im[i] = 0;
    }
    fft(re, im, false);
    for (let j = 0; j <= half; j++) {
      const m = Math.sqrt(re[j] * re[j] + im[j] * im[j]);
      logm[j] = Math.log(m + 1e-5);
      env[j] = logm[j];
    }
    for (let iter = 0; iter < 4; iter++) {
      cep[0] = Math.max(logm[0], env[0]);
      for (let j = 1; j <= half; j++) {
        const v = Math.max(logm[j], env[j]);
        cep[j] = v;
        if (j < half) cep[N - j] = v;
      }
      for (let j = 0; j < N; j++) envIm[j] = 0;
      fft(cep, envIm, true);
      for (let j = 0; j < N; j++) {
        envRe[j] = 0;
        envIm[j] = 0;
      }
      envRe[0] = cep[0];
      for (let j = 1; j <= q; j++) {
        envRe[j] = cep[j];
        envRe[N - j] = cep[j];
      }
      fft(envRe, envIm, false);
      for (let j = 0; j <= half; j++) env[j] = envRe[j];
    }
    for (let j = 0; j <= half; j++) {
      avg[j] += env[j];
      raw[j] += logm[j];
    }
    used++;
  }
  if (used < 4) return 0;
  let rawMax = -Infinity;
  for (let j = 2; j <= half; j++) {
    avg[j] /= used;
    raw[j] /= used;
    if (raw[j] > rawMax) rawMax = raw[j];
  }

  /* 找局部峰并算「显著度」= 峰高 − 两侧谷底中较高者；谐波纹波峰显著度低，滤掉 */
  let f1 = 0;
  let f2 = 0;
  for (let j = 2; j < half - 1; j++) {
    if (!(avg[j] > avg[j - 1] && avg[j] >= avg[j + 1])) continue;
    const hz = (j * SR) / N;
    if (hz <= 180 || hz >= 3600) continue;
    let lm = avg[j];
    let li = j;
    while (li > 0 && avg[li - 1] <= avg[li] && avg[li - 1] < avg[j]) {
      li--;
      if (avg[li] < lm) lm = avg[li];
    }
    let rm = avg[j];
    let ri = j;
    while (ri < half && avg[ri + 1] <= avg[ri] && avg[ri + 1] < avg[j]) {
      ri++;
      if (avg[ri] < rm) rm = avg[ri];
    }
    if (avg[j] - Math.max(lm, rm) < 0.25) continue;
    if (!f1 && hz >= 200 && hz <= 1150) {
      f1 = hz;
      continue;
    }
    if (f1 && !f2 && hz >= Math.max(550, f1 * 1.12) && hz <= 3400) {
      /* 该频段要真有能量（纯音 / 单峰信号不会有第二个共振峰） */
      const lo = Math.max(2, Math.floor(j * 0.85));
      const hi = Math.min(half, Math.ceil(j * 1.15));
      let hasEnergy = false;
      for (let k = lo; k <= hi; k++) if (raw[k] >= rawMax - 6) hasEnergy = true;
      if (hasEnergy) f2 = hz;
    }
  }
  if (!f1 || !f2) return 0;
  return Math.round(Math.sqrt(f1 * f2));
}

function estimateCentroid(x: Float32Array): number {
  const n = x.length;
  const N = 512;
  const hop = 256;
  if (n < N * 2) return 0;
  let totalSq = 0;
  for (let i = 0; i < n; i++) totalSq += x[i] * x[i];
  const gate = Math.max(1e-4, Math.sqrt(totalSq / n) * 0.3);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const maxBin = Math.min(N / 2 - 1, Math.floor((6000 * N) / SR));
  let sum = 0;
  let used = 0;
  for (let start = 0; start + N <= n; start += hop) {
    let sq = 0;
    for (let i = 0; i < N; i++) sq += x[start + i] * x[start + i];
    if (Math.sqrt(sq / N) < gate) continue;
    for (let i = 0; i < N; i++) {
      re[i] = x[start + i] * win[i];
      im[i] = 0;
    }
    fft(re, im, false);
    let num = 0;
    let den = 0;
    for (let j = 2; j <= maxBin; j++) {
      const m = Math.sqrt(re[j] * re[j] + im[j] * im[j]);
      num += ((j * SR) / N) * m;
      den += m;
    }
    if (den > 1e-9) {
      sum += num / den;
      used++;
    }
  }
  if (used < 4) return 0;
  return Math.round(sum / used);
}

/**
 * 一段人声（任意采样率、单声道）的音色画像。
 * 空闲、太短或纯噪声时各项可能为 0，调用方按 0 当「没估出来」处理。
 */
export function analyzeTimbre(samples: Float32Array, sampleRate: number): TimbreProfile {
  const x = removeMean(toAnalysis(samples, sampleRate));
  if (x.length < 2048) return { f0: 0, formant: 0, centroid: 0 };
  const f0 = medianF0(x, SR);
  const formant = f0 > 0 ? estimateFormant(x) : 0;
  const centroid = f0 > 0 ? estimateCentroid(x) : 0;
  const okF0 = f0 >= MIN_F0 && f0 <= MAX_F0 ? f0 : 0;
  const okFm = formant >= MIN_FORMANT && formant <= MAX_FORMANT ? formant : 0;
  const okCe = centroid >= MIN_CENTROID && centroid <= MAX_CENTROID ? centroid : 0;
  return { f0: okF0, formant: okFm, centroid: okCe };
}

/* ------------------------------------------------------------------ *
 *  从「源画像 → 目标画像」算转换系数
 * ------------------------------------------------------------------ */

export function deriveTimbreFactors(source: TimbreProfile, target: TimbreProfile): TimbreFactors {
  let pitch = 1;
  if (source.f0 >= MIN_F0 && target.f0 >= MIN_F0) {
    pitch = clamp(target.f0 / source.f0, PITCH_FACTOR_MIN, PITCH_FACTOR_MAX);
  }
  let formant = 1;
  if (source.formant > 0 && target.formant > 0) {
    formant = clamp(target.formant / source.formant, FORMANT_FACTOR_MIN, FORMANT_FACTOR_MAX);
  }
  let tilt = 0;
  if (source.centroid > 0 && target.centroid > 0) {
    /* 共振峰伸缩本身会把质心带上 ×formant；把这部分扣掉，剩下的才是明亮度差 */
    const ratio = target.centroid / (source.centroid * formant);
    tilt = clamp((ratio - 1) * 0.8, -TILT_LIMIT, TILT_LIMIT);
  }
  return { pitch: round3(pitch), formant: round3(formant), tilt: round3(tilt) };
}

/* ------------------------------------------------------------------ *
 *  转换：WSOLA 时间伸缩 + 重采样 + 频谱包络变形 + 明亮度
 * ------------------------------------------------------------------ */

/** WSOLA：输出时长 ×factor，音高与共振峰保持不变；对齐自然延续，避免叠相 */
function wsola(x: Float32Array, sr: number, factor: number): Float32Array {
  const inLen = x.length;
  const outLen = Math.max(1, Math.round(inLen * factor));
  let N = Math.round(sr * 0.03);
  N += N % 2;
  if (N < 64) N = 64;
  const hs = N >> 1;
  const delta = Math.max(4, Math.round(sr * 0.01));
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const out = new Float32Array(outLen + N);
  const maxPos = Math.max(0, inLen - N);
  let prev = 0;
  const frames = Math.ceil(outLen / hs);
  for (let k = 0; k < frames; k++) {
    let pos = 0;
    if (k > 0) {
      const ideal = Math.round((k * hs) / factor);
      const target = Math.min(prev + hs, maxPos);
      const lo = Math.max(0, Math.min(maxPos, ideal - delta));
      const hi = Math.max(0, Math.min(maxPos, ideal + delta));
      pos = lo;
      let best = -Infinity;
      for (let c = lo; c <= hi; c++) {
        let dot = 0;
        let e1 = 0;
        let e2 = 0;
        for (let t = 0; t < N; t += 2) {
          const a = x[target + t];
          const b = x[c + t];
          dot += a * b;
          e1 += a * a;
          e2 += b * b;
        }
        const score = dot / Math.sqrt(e1 * e2 + 1e-9);
        if (score > best) {
          best = score;
          pos = c;
        }
      }
    }
    const base = k * hs;
    for (let t = 0; t < N; t++) out[base + t] += x[pos + t] * win[t];
    prev = pos;
  }
  return out.subarray(0, outLen);
}

/** 重采样：速度 ×speed（音高和共振峰一起 ×speed，时长 ÷speed）；三次插值 */
function resampleSpeed(x: Float32Array, speed: number): Float32Array {
  const outLen = Math.max(1, Math.floor(x.length / speed));
  const out = new Float32Array(outLen);
  const n = x.length;
  for (let i = 0; i < outLen; i++) {
    const p = i * speed;
    const i0 = Math.floor(p);
    const f = p - i0;
    const xm1 = x[i0 > 0 ? i0 - 1 : 0];
    const x0 = x[i0 < n ? i0 : n - 1];
    const x1 = x[i0 + 1 < n ? i0 + 1 : n - 1];
    const x2 = x[i0 + 2 < n ? i0 + 2 : n - 1];
    const a0 = -0.5 * xm1 + 1.5 * x0 - 1.5 * x1 + 0.5 * x2;
    const a1 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
    const a2 = -0.5 * xm1 + 0.5 * x1;
    out[i] = ((a0 * f + a1) * f + a2) * f + x0;
  }
  return out;
}

/**
 * 频谱包络沿频率轴伸缩 k 倍（共振峰整体 ×k），谐波间距（音高）保持不动。
 * 做法：STFT → 对数幅度谱 → 倒谱低阶截断得包络 → 包络按 k 采样 → 乘回残差 → ISTFT。
 */
function warpEnvelope(x: Float32Array, sr: number, k: number): Float32Array {
  const n = x.length;
  let N = 256;
  while (N < Math.round(sr * 0.03)) N <<= 1;
  const hop = N >> 2;
  const half = N >> 1;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const q = Math.min(half - 2, Math.max(8, Math.round(sr * 0.0018)));
  const out = new Float64Array(n + N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const mag = new Float64Array(half + 1);
  const res = new Float64Array(half + 1);
  const env = new Float64Array(half + 1);
  const logm = new Float64Array(half + 1);
  const gain = new Float64Array(half + 1);
  const cep = new Float64Array(N);
  const envRe = new Float64Array(N);
  const envIm = new Float64Array(N);
  const frames = Math.ceil(n / hop);
  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    for (let i = 0; i < N; i++) {
      const idx = start + i;
      re[i] = (idx < n ? x[idx] : 0) * win[i];
      im[i] = 0;
    }
    fft(re, im, false);
    for (let j = 0; j <= half; j++) {
      const m = Math.sqrt(re[j] * re[j] + im[j] * im[j]);
      mag[j] = m;
      logm[j] = Math.log(m + 1e-6);
      env[j] = logm[j];
    }
    /*
     * 真包络（true envelope）：普通倒谱平滑会被谐波间的深谷拉低包络，
     * 一伸缩就在谐波上产生梳状偏差；这里反复用「包络与实测谱取大再倒谱截断」，
     * 让平滑包络贴着谐波峰走，谷底不参与。
     */
    for (let iter = 0; iter < 4; iter++) {
      cep[0] = Math.max(logm[0], env[0]);
      for (let j = 1; j <= half; j++) {
        const v = Math.max(logm[j], env[j]);
        cep[j] = v;
        if (j < half) cep[N - j] = v;
      }
      for (let j = 0; j < N; j++) envIm[j] = 0;
      fft(cep, envIm, true);
      for (let j = 0; j < N; j++) {
        envRe[j] = 0;
        envIm[j] = 0;
      }
      envRe[0] = cep[0];
      for (let j = 1; j <= q; j++) {
        envRe[j] = cep[j];
        envRe[N - j] = cep[j];
      }
      fft(envRe, envIm, false);
      for (let j = 0; j <= half; j++) env[j] = envRe[j];
    }
    for (let j = 0; j <= half; j++) res[j] = mag[j] / Math.exp(env[j]);
    for (let j = 0; j <= half; j++) {
      const src = j / k;
      let e: number;
      if (src >= half) e = env[half];
      else {
        const a = Math.floor(src);
        const fr = src - a;
        e = env[a] * (1 - fr) + env[Math.min(half, a + 1)] * fr;
      }
      const nm = res[j] * Math.exp(e);
      gain[j] = mag[j] > 1e-9 ? nm / mag[j] : 1;
    }
    /* 重建频谱：逐频点乘幅度增益（对称），相位保留 */
    for (let j = 0; j <= half; j++) {
      const g = gain[j];
      re[j] *= g;
      im[j] *= g;
      if (j > 0 && j < half) {
        const mj = N - j;
        re[mj] *= g;
        im[mj] *= g;
      }
    }
    fft(re, im, true);
    for (let i = 0; i < N; i++) out[start + i] += re[i] * win[i];
  }
  /* 周期汉宁窗 75% 重叠：分析窗 × 合成窗的累加和 = 1.5 */
  const result = new Float32Array(n);
  for (let i = 0; i < n; i++) result[i] = out[i] / 1.5;
  return result;
}

/** 一阶高频搁架（约 800Hz 以上提升 / 衰减）：tilt>0 更亮、tilt<0 更闷 */
function tiltFilter(x: Float32Array, sr: number, tilt: number): Float32Array {
  const out = new Float32Array(x.length);
  if (!x.length) return out;
  const beta = 1 - Math.exp((-2 * Math.PI * 800) / sr);
  const norm = 1 / (1 + Math.abs(tilt) * 0.8);
  let lp = x[0];
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    lp += beta * (v - lp);
    out[i] = (v + 2.2 * tilt * (v - lp)) * norm;
  }
  return out;
}

function fitLength(x: Float32Array, want: number): Float32Array {
  if (x.length === want) return x;
  const out = new Float32Array(want);
  out.set(x.subarray(0, Math.min(want, x.length)));
  return out;
}

function normalizeAndFade(x: Float32Array, sr: number): void {
  let peak = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > peak) peak = a;
  }
  if (peak > 0.98) {
    const g = 0.95 / peak;
    for (let i = 0; i < x.length; i++) x[i] *= g;
  }
  const f = Math.min(Math.floor(x.length / 2), Math.round(sr * 0.008));
  for (let i = 0; i < f; i++) {
    const w = i / f;
    x[i] *= w;
    x[x.length - 1 - i] *= w;
  }
}

/**
 * 把一段话的声音按系数改造；采样率建议 16k（convertWavToProfile 会先归一到 16k）。
 * 系数全接近 1 且语速为 1 时直接返回原音频的拷贝；输出时长与输入相同（±1 个采样点）。
 * speed 是朗读语速（1 = 原速，1.5 = 快 50%）：只做 WSOLA 时间伸缩，音高与共振峰保持不变。
 * 之所以在本机做语速而不是交给系统 TTS：不少机型的 TTS 引擎导出时会忽略 rate 参数（实测 ColorOS/讯飞）。
 */
export function convertVoice(
  samples: Float32Array,
  sampleRate: number,
  factors: TimbreFactors,
  speed: number = 1
): Float32Array {
  const n = samples.length;
  if (!n) return new Float32Array(0);
  const p = clamp(factors.pitch, PITCH_FACTOR_MIN, PITCH_FACTOR_MAX);
  const fm = clamp(factors.formant, FORMANT_FACTOR_MIN, FORMANT_FACTOR_MAX);
  const tilt = clamp(factors.tilt, -TILT_LIMIT, TILT_LIMIT);
  const sp = clamp(Number.isFinite(speed) && speed > 0 ? speed : 1, 0.5, 2);
  if (
    Math.abs(p - 1) <= 0.015 &&
    Math.abs(fm - 1) <= 0.02 &&
    Math.abs(tilt) <= 0.02 &&
    Math.abs(sp - 1) <= 0.02
  ) {
    return new Float32Array(samples);
  }
  let cur: Float32Array = new Float32Array(samples);
  if (Math.abs(p - 1) > 0.015) {
    const stretched = wsola(cur, sampleRate, p);
    cur = resampleSpeed(stretched, p);
  }
  const k = fm / p;
  if (Math.abs(k - 1) > 0.02 && cur.length >= 1024) cur = warpEnvelope(cur, sampleRate, k);
  if (Math.abs(tilt) > 0.02) cur = tiltFilter(cur, sampleRate, tilt);
  if (cur.length !== n) cur = fitLength(cur, n);
  if (Math.abs(sp - 1) > 0.02) cur = wsola(cur, sampleRate, 1 / sp);
  normalizeAndFade(cur, sampleRate);
  return cur;
}

/**
 * 一段导出的系统朗读 WAV → 按目标画像转换后的 WAV（16k 单声道 16bit）。
 * 源/目标任一画像项缺失时自动退化为只转换估得出来的部分；speed 同 convertVoice。
 */
export function convertWavToProfile(
  wavBytes: Uint8Array,
  target: TimbreProfile,
  speed: number = 1
): { wav: Uint8Array; factors: TimbreFactors; source: TimbreProfile } {
  const dec = decodeWav(wavBytes);
  const a = toAnalysis(dec.samples, dec.sampleRate);
  const source = analyzeTimbre(a, SR);
  const factors = deriveTimbreFactors(source, target);
  const conv = convertVoice(a, SR, factors, speed);
  return { wav: encodeWav(conv, SR), factors: factors, source: source };
}
