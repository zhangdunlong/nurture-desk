import { describe, expect, it } from 'vitest';
import {
  FORMANT_FACTOR_MAX,
  FORMANT_FACTOR_MIN,
  PITCH_FACTOR_MAX,
  PITCH_FACTOR_MIN,
  TILT_LIMIT,
  analyzeTimbre,
  convertVoice,
  convertWavToProfile,
  decodeWav,
  deriveTimbreFactors,
  encodeWav,
  fft,
} from './timbre';

/**
 * 合成「元音」：等间隔谐波（基频 f0），每个谐波幅度由 2 极点共振峰包络加权，
 * 再叠一点声门倾斜（越高频越弱）。用来验证基频 / 共振峰 / 质心估得准、改得动。
 */
function vowel(
  sr: number,
  f0: number,
  formants: number[],
  seconds: number,
  gains?: number[]
): Float32Array {
  const n = Math.floor(sr * seconds);
  const out = new Float32Array(n);
  const g = gains || [1, 0.75, 0.5];
  const bw = 130;
  const K = Math.min(50, Math.floor(5200 / f0));
  const amps: number[] = [];
  for (let k = 1; k <= K; k++) {
    const f = k * f0;
    let a = 0;
    for (let j = 0; j < formants.length; j++) {
      const F = formants[j];
      a += g[j] * ((F * F) / Math.sqrt((F * F - f * f) * (F * F - f * f) + f * bw * f * bw));
    }
    /* 低端 90Hz 高通（像真实录音 / 唇辐射，避免直流附近被倾斜项抬成假峰） */
    amps.push((a * (f * f) / (f * f + 8100)) / Math.pow(f / f0, 0.55));
  }
  let maxA = 0;
  for (let k = 0; k < amps.length; k++) maxA = Math.max(maxA, amps[k]);
  const w = (2 * Math.PI) / sr;
  const fade = Math.min(Math.floor(n / 2), Math.round(sr * 0.03));
  let peak = 1e-9;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 1; k <= K; k++) s += (amps[k - 1] / maxA) * Math.sin(w * k * f0 * i);
    const env = Math.min(1, i / fade, (n - 1 - i) / fade);
    out[i] = env * s;
    if (Math.abs(out[i]) > peak) peak = Math.abs(out[i]);
  }
  /* 峰值归一到 0.3：各谐波同相叠加时可能超过 1，不归一会在 16bit 编码时削波 */
  const norm = 0.3 / peak;
  for (let i = 0; i < n; i++) out[i] *= norm;
  return out;
}

function maxAbsDiff(a: Float32Array, b: Float32Array): number {
  let m = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

function rms(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / (x.length || 1));
}

/* 参考「男声」：f0=180，共振峰 500 / 1400 / 2400 → 前两峰几何均值 ≈ 837Hz */
const SRC_F0 = 180;
const SRC_FM = [500, 1400, 2400];
/* 目标「女声」：f0=240，共振峰 650 / 1800 / 2900 → 前两峰几何均值 ≈ 1082Hz */
const TGT_F0 = 240;
const TGT_FM = [650, 1800, 2900];
const GEOM_SRC = Math.sqrt(SRC_FM[0] * SRC_FM[1]);
const GEOM_TGT = Math.sqrt(TGT_FM[0] * TGT_FM[1]);

describe('FFT 与 WAV 编解码', () => {
  it('FFT 正反变换还原原信号', function () {
    const n = 64;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    const orig: number[] = [];
    for (let i = 0; i < n; i++) {
      const v = Math.sin((2 * Math.PI * 3 * i) / n) + 0.5 * Math.cos((2 * Math.PI * 11 * i) / n);
      re[i] = v;
      orig.push(v);
    }
    fft(re, im, false);
    fft(re, im, true);
    for (let i = 0; i < n; i++) expect(Math.abs(re[i] - orig[i])).toBeLessThan(1e-9);
  });

  it('WAV 编码再解码：长度、采样率与波形都在 16bit 精度内', function () {
    const sr = 16000;
    const src = vowel(sr, 180, SRC_FM, 0.4);
    const wav = encodeWav(src, sr);
    expect(String.fromCharCode(wav[0], wav[1], wav[2], wav[3])).toBe('RIFF');
    const dec = decodeWav(wav);
    expect(dec.sampleRate).toBe(sr);
    expect(dec.samples.length).toBe(src.length);
    expect(maxAbsDiff(dec.samples, src)).toBeLessThan(0.001);
  });

  it('立体声 16bit 解码时混成单声道', function () {
    /* 手工拼一个双声道 wav：左声道 +0.5，右声道 -0.25 → 混合后 +0.125 */
    const frames = 100;
    const bytes = new Uint8Array(44 + frames * 4);
    const dv = new DataView(bytes.buffer);
    const wr = function (o: number, s: string) {
      for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i);
    };
    wr(0, 'RIFF');
    dv.setUint32(4, 36 + frames * 4, true);
    wr(8, 'WAVE');
    wr(12, 'fmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 2, true);
    dv.setUint32(24, 16000, true);
    dv.setUint32(28, 16000 * 4, true);
    dv.setUint16(32, 4, true);
    dv.setUint16(34, 16, true);
    wr(36, 'data');
    dv.setUint32(40, frames * 4, true);
    for (let i = 0; i < frames; i++) {
      dv.setInt16(44 + i * 4, Math.round(0.5 * 32767), true);
      dv.setInt16(44 + i * 4 + 2, Math.round(-0.25 * 32767), true);
    }
    const dec = decodeWav(bytes);
    expect(dec.sampleRate).toBe(16000);
    expect(dec.samples.length).toBe(frames);
    expect(Math.abs(dec.samples[10] - 0.125)).toBeLessThan(0.001);
  });

  it('不是 WAV 的数据直接报错（调用方好回落系统朗读）', function () {
    expect(function () {
      decodeWav(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    }).toThrow();
    const fake = new Uint8Array(60);
    fake[0] = 0x4d;
    fake[1] = 0x50;
    expect(function () {
      decodeWav(fake);
    }).toThrow();
  });
});

describe('音色画像分析', () => {
  it('180Hz 男声元音：基频、前两共振峰几何均值估得出来', function () {
    const p = analyzeTimbre(vowel(16000, SRC_F0, SRC_FM, 1.2), 16000);
    expect(Math.abs(p.f0 - SRC_F0)).toBeLessThanOrEqual(6);
    expect(p.formant).toBeGreaterThan(GEOM_SRC * 0.82);
    expect(p.formant).toBeLessThan(GEOM_SRC * 1.22);
    expect(p.centroid).toBeGreaterThan(400);
    expect(p.centroid).toBeLessThan(3000);
  });

  it('240Hz 女声元音：共振峰尺度明显大于男声，基频不掉八度', function () {
    const m = analyzeTimbre(vowel(16000, SRC_F0, SRC_FM, 1.2), 16000);
    const f = analyzeTimbre(vowel(16000, TGT_F0, TGT_FM, 1.2), 16000);
    expect(Math.abs(f.f0 - TGT_F0)).toBeLessThanOrEqual(8);
    /* 稀疏谐波下估读偏保守（女声 F1 更高、谐波更稀），但必须明显高于男声 */
    expect(f.formant).toBeGreaterThan(GEOM_TGT * 0.78);
    expect(f.formant).toBeLessThan(GEOM_TGT * 1.22);
    expect(f.formant).toBeGreaterThan(m.formant * 1.1);
    expect(f.centroid).toBeGreaterThan(m.centroid);
  });

  it('48k 采样与 16k 采样估出来的画像一致', function () {
    const a = analyzeTimbre(vowel(16000, SRC_F0, SRC_FM, 1.0), 16000);
    const b = analyzeTimbre(vowel(48000, SRC_F0, SRC_FM, 1.0), 48000);
    expect(Math.abs(a.f0 - b.f0)).toBeLessThanOrEqual(6);
    if (a.formant > 0 && b.formant > 0) {
      expect(Math.abs(a.formant - b.formant) / a.formant).toBeLessThan(0.15);
    }
  });

  it('纯静音或太短：各项为 0，不硬凑', function () {
    expect(analyzeTimbre(new Float32Array(16000), 16000)).toEqual({ f0: 0, formant: 0, centroid: 0 });
    expect(analyzeTimbre(new Float32Array(500), 16000)).toEqual({ f0: 0, formant: 0, centroid: 0 });
  });

  it('纯 220Hz 正弦（只能用音高）：基频准，共振峰不硬凑', function () {
    const sr = 16000;
    const x = new Float32Array(sr * 1.5);
    for (let i = 0; i < x.length; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr);
    const p = analyzeTimbre(x, sr);
    expect(Math.abs(p.f0 - 220)).toBeLessThanOrEqual(8);
    expect(p.formant).toBe(0);
  });
});

describe('转换系数', () => {
  it('目标基频 / 共振峰更高时系数 >1，并夹在安全范围内', function () {
    const src = { f0: 160, formant: 840, centroid: 1400 };
    const tgt = { f0: 240, formant: 1100, centroid: 2200 };
    const f = deriveTimbreFactors(src, tgt);
    expect(f.pitch).toBe(1.5);
    expect(f.formant).toBeCloseTo(1100 / 840, 2);
    expect(f.tilt).toBeGreaterThan(0);
    expect(f.tilt).toBeLessThanOrEqual(TILT_LIMIT);

    const extreme = deriveTimbreFactors({ f0: 80, formant: 400, centroid: 600 }, { f0: 400, formant: 3200, centroid: 5200 });
    expect(extreme.pitch).toBe(PITCH_FACTOR_MAX);
    expect(extreme.formant).toBe(FORMANT_FACTOR_MAX);
    const low = deriveTimbreFactors({ f0: 400, formant: 3200, centroid: 5200 }, { f0: 80, formant: 400, centroid: 600 });
    expect(low.pitch).toBe(PITCH_FACTOR_MIN);
    expect(low.formant).toBe(FORMANT_FACTOR_MIN);
    expect(low.tilt).toBeGreaterThanOrEqual(-TILT_LIMIT);
  });

  it('目标或源缺少共振峰 / 质心时只转估得出来的部分', function () {
    const f = deriveTimbreFactors({ f0: 160, formant: 0, centroid: 0 }, { f0: 200, formant: 1000, centroid: 2000 });
    expect(f).toEqual({ pitch: 1.25, formant: 1, tilt: 0 });
    const none = deriveTimbreFactors({ f0: 0, formant: 0, centroid: 0 }, { f0: 0, formant: 0, centroid: 0 });
    expect(none).toEqual({ pitch: 1, formant: 1, tilt: 0 });
  });
});

describe('本机音色转换', () => {
  it('系数全为 1：原样返回（长度与波形不变）', function () {
    const src = vowel(16000, SRC_F0, SRC_FM, 0.6);
    const out = convertVoice(src, 16000, { pitch: 1, formant: 1, tilt: 0 });
    expect(out.length).toBe(src.length);
    expect(maxAbsDiff(out, src)).toBeLessThan(0.002);
  });

  it('只改音高 1.25×：基频跟着变，共振峰基本不动，时长不变', function () {
    const sr = 16000;
    const src = vowel(sr, 160, SRC_FM, 1.0);
    const base = analyzeTimbre(src, sr);
    const out = convertVoice(src, sr, { pitch: 1.25, formant: 1, tilt: 0 });
    expect(Math.abs(out.length - src.length)).toBeLessThanOrEqual(2);
    const got = analyzeTimbre(out, sr);
    expect(Math.abs(got.f0 - 200)).toBeLessThanOrEqual(12);
    if (base.formant > 0 && got.formant > 0) {
      const ratio = got.formant / base.formant;
      expect(ratio).toBeGreaterThan(0.88);
      expect(ratio).toBeLessThan(1.12);
    }
  });

  it('只改共振峰 1.2×：基频不动，共振峰跟着变，时长不变', function () {
    const sr = 16000;
    const src = vowel(sr, 160, SRC_FM, 1.0);
    const base = analyzeTimbre(src, sr);
    const out = convertVoice(src, sr, { pitch: 1, formant: 1.2, tilt: 0 });
    expect(Math.abs(out.length - src.length)).toBeLessThanOrEqual(2);
    const got = analyzeTimbre(out, sr);
    expect(Math.abs(got.f0 - base.f0)).toBeLessThanOrEqual(8);
    expect(base.formant).toBeGreaterThan(0);
    expect(got.formant).toBeGreaterThan(0);
    const ratio = got.formant / base.formant;
    expect(ratio).toBeGreaterThan(1.2 * 0.86);
    expect(ratio).toBeLessThan(1.2 * 1.16);
  });

  it('音高与共振峰一起改（男声 → 女声）：时长不变，两项都跟过去', function () {
    const sr = 16000;
    const src = vowel(sr, SRC_F0, SRC_FM, 1.0);
    const base = analyzeTimbre(src, sr);
    const tgt = analyzeTimbre(vowel(sr, TGT_F0, TGT_FM, 1.0), sr);
    const f = deriveTimbreFactors(base, tgt);
    const out = convertVoice(src, sr, f);
    expect(Math.abs(out.length - src.length)).toBeLessThanOrEqual(2);
    const got = analyzeTimbre(out, sr);
    expect(Math.abs(got.f0 - TGT_F0)).toBeLessThanOrEqual(14);
    expect(got.formant).toBeGreaterThan(tgt.formant * 0.82);
    expect(got.formant).toBeLessThan(tgt.formant * 1.2);
    expect(rms(out)).toBeGreaterThan(0.01);
  });

  it('明亮度：正 tilt 让质心上移、负 tilt 让质心下移', function () {
    const sr = 16000;
    const src = vowel(sr, 180, SRC_FM, 0.8);
    const base = analyzeTimbre(src, sr);
    const up = analyzeTimbre(convertVoice(src, sr, { pitch: 1, formant: 1, tilt: 0.3 }), sr);
    const down = analyzeTimbre(convertVoice(src, sr, { pitch: 1, formant: 1, tilt: -0.3 }), sr);
    expect(up.centroid).toBeGreaterThan(base.centroid * 1.05);
    expect(down.centroid).toBeLessThan(base.centroid * 0.95);
  });

  it('语速：speed=1.5 时长缩到 2/3、speed=0.8 拉长，基频与共振峰不动', function () {
    const sr = 16000;
    const src = vowel(sr, 160, SRC_FM, 1.2);
    const base = analyzeTimbre(src, sr);
    const out = convertVoice(src, sr, { pitch: 1, formant: 1, tilt: 0 }, 1.5);
    expect(Math.abs(out.length - Math.round(src.length / 1.5))).toBeLessThanOrEqual(4);
    const got = analyzeTimbre(out, sr);
    expect(Math.abs(got.f0 - base.f0)).toBeLessThanOrEqual(8);
    if (base.formant > 0 && got.formant > 0) {
      const ratio = got.formant / base.formant;
      expect(ratio).toBeGreaterThan(0.88);
      expect(ratio).toBeLessThan(1.12);
    }
    const slow = convertVoice(src, sr, { pitch: 1, formant: 1, tilt: 0 }, 0.8);
    expect(Math.abs(slow.length - Math.round(src.length / 0.8))).toBeLessThanOrEqual(4);
  });

  it('全零静音输入不崩、长度不变', function () {
    const sr = 16000;
    const src = new Float32Array(sr);
    const out = convertVoice(src, sr, { pitch: 1.3, formant: 0.8, tilt: 0.2 });
    expect(out.length).toBe(src.length);
    expect(rms(out)).toBe(0);
  });
});

describe('WAV → 画像 → 转换 全链路', () => {
  it('男声 WAV 按女声画像转换：输出仍是 WAV，基频与共振峰都接近女声', function () {
    const sr = 16000;
    const srcWav = encodeWav(vowel(sr, SRC_F0, SRC_FM, 1.0), sr);
    const target = analyzeTimbre(vowel(sr, TGT_F0, TGT_FM, 1.0), sr);
    expect(target.f0).toBeGreaterThan(0);
    expect(target.formant).toBeGreaterThan(0);
    const r = convertWavToProfile(srcWav, target);
    expect(r.factors.pitch).toBeGreaterThan(1.15);
    expect(r.factors.formant).toBeGreaterThan(1.1);
    const dec = decodeWav(r.wav);
    expect(dec.sampleRate).toBe(16000);
    expect(dec.samples.length).toBe(srcWav.length / 2 - 22);
    const got = analyzeTimbre(dec.samples, dec.sampleRate);
    expect(Math.abs(got.f0 - target.f0)).toBeLessThanOrEqual(16);
    expect(got.formant).toBeGreaterThan(target.formant * 0.8);
    expect(got.formant).toBeLessThan(target.formant * 1.22);
  });

  it('源是静音或目标画像缺失：原样输出、不抛错', function () {
    const sr = 16000;
    const silent = encodeWav(new Float32Array(sr / 2), sr);
    const r = convertWavToProfile(silent, { f0: 240, formant: 1100, centroid: 2000 });
    expect(r.factors).toEqual({ pitch: 1, formant: 1, tilt: 0 });
    expect(decodeWav(r.wav).samples.length).toBe(sr / 2);

    const voice = encodeWav(vowel(sr, 180, SRC_FM, 0.6), sr);
    const r2 = convertWavToProfile(voice, { f0: 0, formant: 0, centroid: 0 });
    expect(r2.factors).toEqual({ pitch: 1, formant: 1, tilt: 0 });
  });
});
