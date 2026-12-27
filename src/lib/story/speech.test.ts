import { describe, expect, it } from 'vitest';
import {
  CALIBRATION_TEXT,
  DEFAULT_VOICE_SETTINGS,
  downsample,
  effectiveVoiceMode,
  medianF0,
  modeLabel,
  normalizeServiceUrl,
  pitchFromF0,
  sanitizeVoiceSettings,
  SPEECH_RATES,
  voiceSummary,
  type VoiceSettings,
} from './speech';

/** 造一段带 40ms 淡入淡出的正弦波，模拟持续元音 */
function tone(freq: number, seconds: number, sampleRate: number, amp = 0.3): Float32Array {
  const n = Math.floor(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, i / (sampleRate * 0.04), (n - i) / (sampleRate * 0.04));
    out[i] = amp * env * Math.sin(2 * Math.PI * freq * t);
  }
  return out;
}

function silence(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.floor(seconds * sampleRate));
}

function concatParts(parts: Float32Array[]): Float32Array {
  let n = 0;
  parts.forEach(function (p) {
    n += p.length;
  });
  const out = new Float32Array(n);
  let at = 0;
  parts.forEach(function (p) {
    out.set(p, at);
    at += p.length;
  });
  return out;
}

describe('基频估计', () => {
  it('150Hz 的男声基频在 48k 采样下估得出来', function () {
    const f0 = medianF0(tone(150, 1.5, 48000), 48000);
    expect(Math.abs(f0 - 150)).toBeLessThanOrEqual(4);
  });

  it('240Hz 的女声基频不会掉一个八度（120Hz）', function () {
    const f0 = medianF0(tone(240, 1.5, 48000), 48000);
    expect(Math.abs(f0 - 240)).toBeLessThanOrEqual(5);
  });

  it('44.1k 采样也走同一套降采样', function () {
    const f0 = medianF0(tone(190, 1.5, 44100), 44100);
    expect(Math.abs(f0 - 190)).toBeLessThanOrEqual(5);
  });

  it('前后有静音、中间有声：静音不拖偏结果', function () {
    const mixed = concatParts([silence(0.5, 48000), tone(210, 1.2, 48000), silence(0.8, 48000)]);
    const f0 = medianF0(mixed, 48000);
    expect(Math.abs(f0 - 210)).toBeLessThanOrEqual(5);
  });

  it('纯静音返回 0', function () {
    expect(medianF0(silence(1.5, 48000), 48000)).toBe(0);
  });

  it('太短的片段返回 0', function () {
    expect(medianF0(new Float32Array(1000), 48000)).toBe(0);
  });

  it('超出人声范围的低频不硬凑结果', function () {
    const f0 = medianF0(tone(40, 1.5, 48000), 48000);
    expect(f0 === 0 || f0 >= 70).toBe(true);
  });

  it('downsample 把 48k 降到 16k 且时长不变', function () {
    const src = tone(150, 1, 48000);
    const ds = downsample(src, 48000, 16000);
    expect(ds.rate).toBe(16000);
    expect(Math.abs(ds.samples.length - 16000)).toBeLessThanOrEqual(1);
  });
});

describe('声线系数', () => {
  it('参考基频 190Hz 对应音高 1.0', function () {
    expect(pitchFromF0(190)).toBe(1);
  });

  it('男声低基频往下压、女声高基频往上抬', function () {
    expect(pitchFromF0(130)).toBeLessThan(1);
    expect(pitchFromF0(250)).toBeGreaterThan(1);
  });

  it('系数夹在 0.72–1.35，避免调成怪声', function () {
    expect(pitchFromF0(70)).toBe(0.72);
    expect(pitchFromF0(400)).toBe(1.35);
    expect(pitchFromF0(0)).toBe(1);
    expect(pitchFromF0(NaN)).toBe(1);
  });
});

describe('声音设置', () => {
  it('默认是系统朗读、1 倍速', function () {
    expect(DEFAULT_VOICE_SETTINGS).toEqual({ mode: 'system', rate: 1, offline: null, service: null, clone: null });
    expect(sanitizeVoiceSettings(null)).toEqual(DEFAULT_VOICE_SETTINGS);
    expect(sanitizeVoiceSettings('oops')).toEqual(DEFAULT_VOICE_SETTINGS);
  });

  it('规整服务地址：去末尾斜杠，只收 http/https', function () {
    expect(normalizeServiceUrl(' http://192.168.3.70:8765/ ')).toBe('http://192.168.3.70:8765');
    expect(normalizeServiceUrl('https://voice.example.com/base//')).toBe('https://voice.example.com/base');
    expect(normalizeServiceUrl('ftp://x')).toBe('');
    expect(normalizeServiceUrl('')).toBe('');
  });

  it('合法设置原样保留，音高系数由基频重算（不信外部写入的值）', function () {
    const raw = {
      mode: 'timbre',
      rate: 1.2,
      offline: { f0: 150, pitch: 9, formant: 920, centroid: 1750, at: '2026-12-27T00:00:00Z' },
      service: { url: 'http://192.168.3.70:8765/', token: ' tok ' },
      clone: { voiceId: 'v1', voiceName: '妈妈的声音', at: '2026-12-27T00:00:00Z' },
    };
    const s = sanitizeVoiceSettings(raw);
    expect(s.mode).toBe('timbre');
    expect(s.rate).toBe(1.2);
    expect(s.offline).toEqual({
      f0: 150,
      pitch: pitchFromF0(150),
      formant: 920,
      centroid: 1750,
      at: '2026-12-27T00:00:00Z',
    });
    expect(s.service).toEqual({ url: 'http://192.168.3.70:8765', token: 'tok' });
    expect(s.clone && s.clone.voiceId).toBe('v1');
  });

  it('越界的共振峰 / 质心当没估出来（记 0），基频合法就保留画像', function () {
    const s = sanitizeVoiceSettings({
      mode: 'timbre',
      rate: 1,
      offline: { f0: 160, pitch: 1, formant: 60, centroid: 99999, at: 'x' },
    });
    expect(s.offline).toEqual({ f0: 160, pitch: pitchFromF0(160), formant: 0, centroid: 0, at: 'x' });
    const p = sanitizeVoiceSettings({
      mode: 'timbre',
      rate: 1,
      offline: { f0: 160, formant: 880, centroid: 1500 },
    });
    expect(p.offline && p.offline.formant).toBe(880);
    expect(p.offline && p.offline.centroid).toBe(1500);
  });

  it('不认识的倍速、越界的基频、空服务地址都被丢掉', function () {
    const s = sanitizeVoiceSettings({
      mode: 'clone',
      rate: 2.5,
      offline: { f0: 20, pitch: 1, formant: 900, centroid: 1800, at: '' },
      service: { url: 'not a url', token: 'x' },
      clone: { voiceId: '  ', voiceName: 'x' },
    });
    expect(s.rate).toBe(1);
    expect(s.offline).toBeNull();
    expect(s.service).toBeNull();
    expect(s.clone).toBeNull();
    expect(SPEECH_RATES.indexOf(s.rate) >= 0).toBe(true);
  });

  it('选了跑不起来的模式就回落系统朗读，并如实写出名字', function () {
    const noOffline: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, mode: 'timbre' };
    expect(effectiveVoiceMode(noOffline)).toBe('system');
    expect(modeLabel(noOffline)).toBe('系统朗读');

    const withOffline: VoiceSettings = {
      ...DEFAULT_VOICE_SETTINGS,
      mode: 'timbre',
      offline: { f0: 160, pitch: pitchFromF0(160), formant: 0, centroid: 0, at: '' },
    };
    expect(effectiveVoiceMode(withOffline)).toBe('timbre');
    expect(modeLabel(withOffline)).toBe('我的音色 · 本机转换');

    const cloneNoService: VoiceSettings = {
      ...DEFAULT_VOICE_SETTINGS,
      mode: 'clone',
      clone: { voiceId: 'v1', voiceName: '爸爸的声音', at: '' },
    };
    expect(effectiveVoiceMode(cloneNoService)).toBe('system');

    const cloneReady: VoiceSettings = {
      ...cloneNoService,
      service: { url: 'http://127.0.0.1:8765', token: '' },
    };
    expect(effectiveVoiceMode(cloneReady)).toBe('clone');
    expect(modeLabel(cloneReady)).toBe('我的声音 · 爸爸的声音');
    expect(voiceSummary({ ...cloneReady, rate: 1.2 })).toBe('我的声音 · 爸爸的声音 · 1.2 倍速');
  });

  it('示范稿长度适合 15–20 秒读完', function () {
    expect(CALIBRATION_TEXT.length).toBeGreaterThanOrEqual(55);
    expect(CALIBRATION_TEXT.length).toBeLessThanOrEqual(100);
  });
});
