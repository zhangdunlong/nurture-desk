/**
 * 体征（体重 / 血压 / 血糖）的取数、判读与图表取值域。
 *
 * 这里只做三件事：把事件流里的数取出来、按 OGTT 三个时点给出「是否达到切点」、
 * 把图表的纵轴范围撑开到装得下真实数据。不做诊断，也不替用户下结论。
 */

/** 只依赖事件里用得到的三个字段，避免把整个 store（含 IndexedDB）拖进单测。 */
export interface EvLike {
  id: string;
  at: string;
  payload: Record<string, unknown>;
}

export interface WeightRec {
  id: string;
  at: string;
  value: number;
}

export interface BpRec {
  id: string;
  at: string;
  sys: number;
  dia: number;
}

export interface GlucoseRec {
  id: string;
  at: string;
  /** 空腹，老记录只有这一个（payload.value） */
  fasting: number | null;
  /** 服糖后 1 小时 */
  h1: number | null;
  /** 服糖后 2 小时 */
  h2: number | null;
}

/**
 * 75 g OGTT 切点，单位 mmol/L，来源 WHO-GDM-2013 / IADPSG：
 * 三项中任一项达到或超过即为阳性，需要医生判读，不是自诊断标准。
 */
export const OGTT_CUTS = { fasting: 5.1, h1: 10.0, h2: 8.5 };

/** 常见的录入区间，超出只提示不改写——产检单上写多少就记多少。 */
export const PLAUSIBLE = {
  weight: [35, 130],
  sys: [60, 250],
  dia: [30, 160],
  glucose: [1.5, 30],
  /* 孕前体重与身高要用来算 BMI，这两个数不能歪，超出区间就不写进档案 */
  preWeight: [35, 130],
  height: [130, 200],
};

export type PlausibleKind = keyof typeof PLAUSIBLE;

/** 输入框字符串 → 数字。空串、负数、乱七八糟的输入一律给 null，宁可不存也不存错。 */
export function toNum(raw: string): number | null {
  const t = String(raw == null ? '' : raw)
    .trim()
    .replace(/，/g, '.')
    .replace(/。/g, '.');
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return isFinite(n) ? n : null;
}

export function plausible(kind: PlausibleKind, v: number | null): boolean {
  if (v === null) return false;
  const r = PLAUSIBLE[kind];
  return v >= r[0] && v <= r[1];
}

function numOf(v: unknown): number | null {
  if (typeof v === 'number') return isFinite(v) && v > 0 ? v : null;
  if (typeof v === 'string') {
    const n = Number(v.replace(',', '.').trim());
    return isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

function asc(a: { at: string }, b: { at: string }): number {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
}

export interface Vitals {
  weight: WeightRec[];
  bp: BpRec[];
  glucose: GlucoseRec[];
}

/** 一条 kind 认不出来的记录直接丢——它进不了任何一张图，留着只会让计数骗人。 */
export function vitalsOf(events: EvLike[]): Vitals {
  const weight: WeightRec[] = [];
  const bp: BpRec[] = [];
  const glucose: GlucoseRec[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const p = e.payload || {};
    if (p.kind === 'weight') {
      const v = numOf(p.value);
      if (v !== null) weight.push({ id: e.id, at: e.at, value: v });
    } else if (p.kind === 'bp') {
      const sys = numOf(p.sys);
      const dia = numOf(p.dia);
      if (sys !== null && dia !== null) bp.push({ id: e.id, at: e.at, sys: sys, dia: dia });
    } else if (p.kind === 'glucose') {
      const fasting = numOf(p.value);
      const h1 = numOf(p.f1h);
      const h2 = numOf(p.f2h);
      if (fasting !== null || h1 !== null || h2 !== null) {
        glucose.push({ id: e.id, at: e.at, fasting: fasting, h1: h1, h2: h2 });
      }
    }
  }
  weight.sort(asc);
  bp.sort(asc);
  glucose.sort(asc);
  return { weight: weight, bp: bp, glucose: glucose };
}

export type GluKey = 'fasting' | 'h1' | 'h2';
export type GluFlag = 'ok' | 'high' | 'na';

export const GLU_LABEL: Record<GluKey, string> = {
  fasting: '空腹',
  h1: '服糖后 1 小时',
  h2: '服糖后 2 小时',
};

export function gluFlag(key: GluKey, v: number | null): GluFlag {
  if (v === null) return 'na';
  return v >= OGTT_CUTS[key] ? 'high' : 'ok';
}

export interface Verdict {
  /** 有几项达到或超过切点 */
  high: number;
  /** 实际填了几项 */
  total: number;
  level: GluFlag;
  text: string;
}

/** 给整组 OGTT 一个说法：不写「正常 / 糖尿病」，只写有几项到了切点。 */
export function ogttVerdict(r: GlucoseRec): Verdict {
  const flags = [
    gluFlag('fasting', r.fasting),
    gluFlag('h1', r.h1),
    gluFlag('h2', r.h2),
  ].filter(function (f) {
    return f !== 'na';
  });
  const high = flags.filter(function (f) {
    return f === 'high';
  }).length;
  const total = flags.length;
  if (!total) return { high: 0, total: 0, level: 'na', text: '没有数值' };
  if (!high) return { high: 0, total: total, level: 'ok', text: total === 3 ? '3 项都在切点下' : total + ' 项都在切点下' };
  return { high: high, total: total, level: 'high', text: high + ' 项达到切点' };
}

/** 一行文字：空腹 4.6 · 1h 8.9 · 2h 7.4 */
export function glucoseLine(r: GlucoseRec): string {
  const out: string[] = [];
  if (r.fasting !== null) out.push('空腹 ' + r.fasting);
  if (r.h1 !== null) out.push('1h ' + r.h1);
  if (r.h2 !== null) out.push('2h ' + r.h2);
  if (!out.length) return '';
  return out.join(' · ') + ' mmol/L';
}

/**
 * 图表纵轴范围：默认区间装不下真实数据时往外撑。
 * 原来固定 55–66 kg、3.5–6.5 mmol/L，超出范围的点会画到画布外面，看起来像「没记上」。
 */
export function rangeOf(
  values: number[],
  base: { min: number; max: number },
  band?: [number, number]
): { min: number; max: number; band?: [number, number] } {
  let lo = base.min;
  let hi = base.max;
  for (let i = 0; i < values.length; i++) {
    if (values[i] < lo) lo = values[i];
    if (values[i] > hi) hi = values[i];
  }
  const pad = Math.max((hi - lo) * 0.08, 0.4);
  const min = Math.round((lo - pad) * 10) / 10;
  const max = Math.round((hi + pad) * 10) / 10;
  /* 参考带只在整个落进画布时才画，否则会出现一条贴边的怪色块 */
  const keep = band && band[0] >= min && band[1] <= max ? band : undefined;
  return { min: min, max: max, band: keep };
}

/* ---------------- 增重判读 ---------------- */

export interface GainBand {
  label: string;
  /** 全孕期推荐总增重下限 / 上限，kg */
  lo: number;
  hi: number;
}

/**
 * 按孕前 BMI 分层的全孕期推荐增重区间，数字来自指标表 m-weight（IOM-2009, Table 2-1），
 * 不在这里另起口径。中文口径（《中国妇女妊娠期体重监测与评价》）整体更窄，
 * 所以结论只写「有没有越出这条区间」，具体目标以产检医生给的为准。
 */
export const GAIN_BANDS: GainBand[] = [
  { label: '孕前低体重（BMI < 18.5）', lo: 12.5, hi: 18.0 },
  { label: '孕前正常（18.5–24.9）', lo: 11.5, hi: 16.0 },
  { label: '孕前超重（25.0–29.9）', lo: 7.0, hi: 11.5 },
  { label: '孕前肥胖（≥ 30.0）', lo: 5.0, hi: 9.0 },
];

/** BMI 保留一位；身高体重明显不合理时返回 null，别让 0 除出 Infinity。 */
export function bmiOf(weightKg: number, heightCm: number): number | null {
  if (!(weightKg > 0) || !(heightCm > 0)) return null;
  const m = heightCm / 100;
  const bmi = weightKg / (m * m);
  if (!isFinite(bmi) || bmi <= 0) return null;
  return Math.round(bmi * 10) / 10;
}

export function gainBandOf(bmi: number): GainBand {
  if (bmi < 18.5) return GAIN_BANDS[0];
  if (bmi < 25) return GAIN_BANDS[1];
  if (bmi < 30) return GAIN_BANDS[2];
  return GAIN_BANDS[3];
}

export interface GainReport {
  bmi: number;
  band: GainBand;
  /** 当前增重 = 最近一次体重 − 孕前体重，kg */
  gain: number;
  level: 'na' | 'in' | 'over' | 'under';
  /** 图表脚注那一行短句 */
  short: string;
  /** 越界时给整句，正常时为空串 */
  tip: string;
}

function one(v: number): string {
  const r = Math.round(v * 10) / 10;
  return r.toFixed(1);
}

/**
 * 增重判读。weeks 用来区分孕早期：前 12 周总增重本来就只有 0.5–2 kg，
 * 涨跌都不该拿来对照全孕期区间，否则前三个月每次称重都在「偏低」。
 */
export function gainReport(pre: number, heightCm: number, latest: number, weeks: number): GainReport | null {
  const bmi = bmiOf(pre, heightCm);
  if (bmi === null) return null;
  const band = gainBandOf(bmi);
  const gain = Math.round((latest - pre) * 10) / 10;
  const range = one(band.lo) + '–' + one(band.hi) + ' kg';
  if (weeks < 13) {
    return {
      bmi: bmi,
      band: band,
      gain: gain,
      level: 'na',
      short: '已增 ' + one(gain) + ' kg · 全孕期推荐 ' + range,
      tip: '孕早期（前 12 周）总增重通常只有 0.5–2 kg，此时涨跌都不作判断，12 周之后再看走向。',
    };
  }
  if (gain > band.hi) {
    return {
      bmi: bmi,
      band: band,
      gain: gain,
      level: 'over',
      short: '已增 ' + one(gain) + ' kg，超过 ' + range,
      tip: '增重已经超过全孕期推荐上限（' + range + '，按孕前 BMI ' + one(bmi) + ' 取「' + band.label + '」档）。不要自行节食，下次产检把这条曲线给医生看。',
    };
  }
  if (weeks >= 37 && gain < band.lo) {
    return {
      bmi: bmi,
      band: band,
      gain: gain,
      level: 'under',
      short: '已增 ' + one(gain) + ' kg，低于 ' + range,
      tip: '接近足月而增重仍低于全孕期推荐下限（' + range + '），需要评估摄入与胎儿生长，别当成「控制得好」。',
    };
  }
  return {
    bmi: bmi,
    band: band,
    gain: gain,
    level: 'in',
    short: '已增 ' + one(gain) + ' kg · 全孕期推荐 ' + range,
    tip: '',
  };
}
