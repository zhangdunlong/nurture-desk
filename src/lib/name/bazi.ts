/**
 * 四柱（八字）排盘 —— 民俗域，仅作文化参考，不做命运判断
 *
 * 规则来源（均为公开通行规则，不是本站自创）：
 * - 年柱：以「立春」为界（不是正月初一）；干支按 (年序 − 4) mod 60
 * - 月柱：以 12 个「节」为界（立春→寅月、惊蛰→卯月 …）；月干用五虎遁
 * - 日柱：儒略日数 → (JDN + 49) mod 60。锚点已核对：2000-01-01 = 戊午日
 *   （三家独立万年历一致），2000-01-07 = 甲子日
 * - 时柱：两小时一辰；时干用五鼠遁（甲己还加甲…）
 *
 * 两处存在流派差异，本站不替用户选，全部做成开关并在界面写清楚：
 * 1) 晚子时：23:00–23:59 算次日（换日派，默认）还是算当日（不换日派）
 * 2) 真太阳时：用钟表时间（默认）还是按出生地经度 + 均时差换算
 */

import {
  deltaTSeconds,
  JIE_NAMES,
  JIE_ZHI,
  jdnOf,
  jieBefore,
  norm180,
  norm360,
  sunApparentLongitude,
  termsOfYear,
  type TermInstant,
} from './solar-terms';

/** 某一公历年的立春（该年 2 月那个） */
function lichunOfYear(year: number): TermInstant | null {
  const list = termsOfYear(year);
  for (let i = 0; i < list.length; i++) if (list[i].name === '立春') return list[i];
  return null;
}

export const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
export const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];

export type Wx = '木' | '火' | '土' | '金' | '水';
export const WX_LIST: Wx[] = ['木', '火', '土', '金', '水'];

export const GAN_WX: Wx[] = ['木', '木', '火', '火', '土', '土', '金', '金', '水', '水'];
/** 地支五行按本气计 */
export const ZHI_WX: Wx[] = ['水', '土', '木', '木', '土', '火', '火', '土', '金', '金', '土', '水'];

/** 地支藏干与权重（本气 / 中气 / 余气，常见简化取法，各家略有出入） */
export const CANG_GAN: Record<string, { gan: string; w: number }[]> = {
  子: [{ gan: '癸', w: 1 }],
  丑: [{ gan: '己', w: 0.6 }, { gan: '癸', w: 0.3 }, { gan: '辛', w: 0.1 }],
  寅: [{ gan: '甲', w: 0.6 }, { gan: '丙', w: 0.3 }, { gan: '戊', w: 0.1 }],
  卯: [{ gan: '乙', w: 1 }],
  辰: [{ gan: '戊', w: 0.6 }, { gan: '乙', w: 0.3 }, { gan: '癸', w: 0.1 }],
  巳: [{ gan: '丙', w: 0.6 }, { gan: '戊', w: 0.3 }, { gan: '庚', w: 0.1 }],
  午: [{ gan: '丁', w: 0.7 }, { gan: '己', w: 0.3 }],
  未: [{ gan: '己', w: 0.6 }, { gan: '丁', w: 0.3 }, { gan: '乙', w: 0.1 }],
  申: [{ gan: '庚', w: 0.6 }, { gan: '壬', w: 0.3 }, { gan: '戊', w: 0.1 }],
  酉: [{ gan: '辛', w: 1 }],
  戌: [{ gan: '戊', w: 0.6 }, { gan: '辛', w: 0.3 }, { gan: '丁', w: 0.1 }],
  亥: [{ gan: '壬', w: 0.7 }, { gan: '甲', w: 0.3 }],
};

/** 五行相生：木→火→土→金→水→木 */
const SHENG: Record<Wx, Wx> = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' };
/** 五行相克：木→土→水→火→金→木 */
const KE: Record<Wx, Wx> = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' };

/** a 生 b？ */
export function generates(a: Wx, b: Wx): boolean {
  return SHENG[a] === b;
}
/** a 克 b？ */
export function controls(a: Wx, b: Wx): boolean {
  return KE[a] === b;
}

export interface Pillar {
  gan: string;
  zhi: string;
}

export interface BaziInput {
  /** 本地日历日 YYYY-MM-DD（东八区钟表日期） */
  ymd: string;
  /** 本地钟表时间 HH:MM */
  hhmm: string;
  /** 出生地经度，东经为正；仅真太阳时模式用 */
  lng: number;
  /** 是否按真太阳时换算 */
  trueSolar: boolean;
  /** 晚子时（23:00–23:59）是否算次日 */
  lateZiNextDay: boolean;
}

export interface BaziResult {
  /** 实际参与排盘的本地日期与时刻（真太阳时模式下已换算） */
  usedYmd: string;
  usedHhmm: string;
  /** 本次换算的时间偏移（分钟），真太阳时模式下 = 经度差 + 均时差 */
  shiftMin: number;
  eotMin: number;
  lngMin: number;
  pillars: { year: Pillar; month: Pillar; day: Pillar; hour: Pillar };
  /** 年柱是否跨过立春（true 表示按上一年的年柱） */
  yearBeforeLichun: boolean;
  /** 立春与所用「节」的信息 */
  lichun: TermInstant | null;
  jie: TermInstant | null;
  /** 距离最近节气的分钟数与名称，用于提示「临界」 */
  nearestBoundary: { name: string; diffMin: number } | null;
  wuxing: Record<Wx, number>;
  /** 日主（日干）与其五行 */
  dayMaster: { gan: string; wx: Wx };
  /** 粗略旺衰：仅按藏干加权估算，各家判法不同 */
  strength: { label: '偏强' | '中和' | '偏弱'; support: number; drain: number };
  /** 需要留意的口径提醒 */
  notes: string[];
}

const DAY_MS = 86400000;

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

/** 均时差（分钟）：真太阳时 − 平太阳时 */
export function equationOfTime(ms: number): number {
  const jde = ms / DAY_MS + 2440587.5;
  // 世界时 → 力学时（均时差对 ΔT 极不敏感，直接加上即可）
  const year = 2000 + (jde - 2451545) / 365.25;
  const jdeTT = jde + deltaTSeconds(year) / 86400;
  const t = (jdeTT - 2451545) / 36525;
  const L0 = norm360(
    // 注意系数是「每儒略世纪」36000.7698 度（不是 360007.698，那是每千年的量级）
    280.4664567 + 36000.76982779 * t + 0.03032028 * t * t + (t * t * t) / 49931 - (t * t * t * t) / 15300
  );
  const lambda = sunApparentLongitude(jdeTT) * (Math.PI / 180);
  const eps = (23.43929111 - 0.0130042 * t) * (Math.PI / 180);
  let alpha = norm360(
    Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) * (180 / Math.PI)
  );
  return 4 * norm180(L0 - 0.0057183 - alpha);
}

function localOf(ms: number): { ymd: string; hhmm: string; y: number; m: number; d: number; h: number; min: number } {
  const dt = new Date(ms + 8 * 3600000);
  const y = dt.getUTCFullYear();
  const m = dt.getUTCMonth() + 1;
  const d = dt.getUTCDate();
  const h = dt.getUTCHours();
  const min = dt.getUTCMinutes();
  return { ymd: y + '-' + pad(m) + '-' + pad(d), hhmm: pad(h) + ':' + pad(min), y: y, m: m, d: d, h: h, min: min };
}

/** 本地钟表时间（东八区）→ Unix 毫秒 */
export function beijingMs(ymd: string, hhmm: string): number {
  const a = ymd.split('-').map(Number);
  const b = hhmm.split(':').map(Number);
  return Date.UTC(a[0], (a[1] || 1) - 1, a[2] || 1, b[0] || 0, b[1] || 0) - 8 * 3600000;
}

function gz(index: number): Pillar {
  const i = ((index % 60) + 60) % 60;
  return { gan: GAN[i % 10], zhi: ZHI[i % 12] };
}

/** 日柱：儒略日数 → 六十甲子序号（+49 的锚点见文件头说明） */
export function dayIndex(y: number, m: number, d: number): number {
  return (((jdnOf(y, m, d) + 49) % 60) + 60) % 60;
}

/** 五虎遁：由年干得寅月月干 */
function yinMonthGan(yearGanIdx: number): number {
  return ((yearGanIdx % 5) * 2 + 2) % 10;
}

/** 五鼠遁：由日干得子时时干 */
function ziHourGan(dayGanIdx: number): number {
  return (dayGanIdx % 5) * 2;
}

export function bazi(input: BaziInput): BaziResult {
  const notes: string[] = [];
  const lng = Number.isFinite(input.lng) ? input.lng : 120;
  const baseMs = beijingMs(input.ymd, input.hhmm);

  const eotMin = input.trueSolar ? equationOfTime(baseMs) : 0;
  const lngMin = input.trueSolar ? (lng - 120) * 4 : 0;
  const shiftMin = Math.round((lngMin + eotMin) * 10) / 10;
  const ms = baseMs + shiftMin * 60000;

  const loc = localOf(ms);
  if (input.trueSolar) {
    notes.push(
      '已按真太阳时换算：经度差 ' + (lngMin >= 0 ? '+' : '') + Math.round(lngMin) + ' 分钟、均时差 ' +
        (eotMin >= 0 ? '+' : '') + eotMin.toFixed(1) + ' 分钟，合计 ' + (shiftMin >= 0 ? '+' : '') + shiftMin + ' 分钟。'
    );
  }

  /* 年柱：以立春为界（用出生公历年的立春做比较，跨年情形由年序 −1 处理） */
  const lichun = lichunOfYear(loc.y);
  let yearNum = loc.y;
  let yearBeforeLichun = false;
  if (lichun && ms < lichun.ms) {
    yearNum = loc.y - 1;
    yearBeforeLichun = true;
  }
  const yearIdx = (((yearNum - 4) % 60) + 60) % 60;
  const yearP = gz(yearIdx);

  /* 月柱：以「节」为界 */
  const jie = jieBefore(ms, loc.y);
  let monthP: Pillar;
  if (jie) {
    const order = JIE_NAMES.indexOf(jie.name);
    const zhi = order >= 0 ? JIE_ZHI[order] : '寅';
    const zhiIdx = ZHI.indexOf(zhi);
    const offset = (((zhiIdx - 2) % 12) + 12) % 12;
    const mGan = (yinMonthGan(GAN.indexOf(yearP.gan)) + offset) % 10;
    monthP = { gan: GAN[mGan], zhi: zhi };
  } else {
    monthP = { gan: GAN[0], zhi: '寅' };
    notes.push('未能定位出生前的节气边界，月柱暂按寅月起算，请核对出生时间。');
  }

  /* 日柱：晚子时是否算次日 */
  let dY = loc.y;
  let dM = loc.m;
  let dD = loc.d;
  if (input.lateZiNextDay && loc.h >= 23) {
    const next = new Date(Date.UTC(loc.y, loc.m - 1, loc.d) + DAY_MS);
    dY = next.getUTCFullYear();
    dM = next.getUTCMonth() + 1;
    dD = next.getUTCDate();
    notes.push('出生在 23:00 之后，按「晚子时算次日」口径，日柱已顺延一天（可在设置里改成算当日）。');
  }
  const dIdx = dayIndex(dY, dM, dD);
  const dayP = gz(dIdx);

  /* 时柱：两小时一辰 */
  const hourZhi = Math.floor(((loc.h + 1) % 24) / 2);
  const hGan = (ziHourGan(GAN.indexOf(dayP.gan)) + hourZhi) % 10;
  const hourP = { gan: GAN[hGan], zhi: ZHI[hourZhi] };

  /* 五行统计 */
  const wuxing: Record<Wx, number> = { 木: 0, 火: 0, 土: 0, 金: 0, 水: 0 };
  const all: Pillar[] = [yearP, monthP, dayP, hourP];
  for (let i = 0; i < all.length; i++) {
    wuxing[GAN_WX[GAN.indexOf(all[i].gan)]] += 1;
    const cang = CANG_GAN[all[i].zhi];
    for (let j = 0; j < cang.length; j++) {
      wuxing[GAN_WX[GAN.indexOf(cang[j].gan)]] += cang[j].w;
    }
  }

  /* 粗略旺衰：帮身（同我 + 生我）与耗身（我生 + 我克 + 克我）之比，月令额外加权 */
  const meWx = GAN_WX[GAN.indexOf(dayP.gan)];
  let support = 0;
  let drain = 0;
  const keys = WX_LIST;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = wuxing[k];
    if (k === meWx || generates(k, meWx)) support += v;
    else drain += v;
  }
  const monthMainGan = CANG_GAN[monthP.zhi][0].gan;
  const monthMainWx = GAN_WX[GAN.indexOf(monthMainGan)];
  if (monthMainWx === meWx || generates(monthMainWx, meWx)) support += 1.5;
  else drain += 1.5;
  const ratio = support / (support + drain || 1);
  const label: '偏强' | '中和' | '偏弱' = ratio > 0.56 ? '偏强' : ratio < 0.44 ? '偏弱' : '中和';

  /* 最近节气提醒：交界前后 30 分钟内提示核对 */
  let nearestBoundary: { name: string; diffMin: number } | null = null;
  if (jie) {
    const diff = Math.round((ms - jie.ms) / 60000);
    if (Math.abs(diff) <= 30) nearestBoundary = { name: jie.name, diffMin: diff };
  }
  if (lichun) {
    const diff = Math.round((ms - lichun.ms) / 60000);
    if (Math.abs(diff) <= 30 && (!nearestBoundary || Math.abs(diff) < Math.abs(nearestBoundary.diffMin))) {
      nearestBoundary = { name: '立春', diffMin: diff };
    }
  }

  return {
    usedYmd: loc.ymd,
    usedHhmm: loc.hhmm,
    shiftMin: shiftMin,
    eotMin: eotMin,
    lngMin: lngMin,
    pillars: { year: yearP, month: monthP, day: dayP, hour: hourP },
    yearBeforeLichun: yearBeforeLichun,
    lichun: lichun,
    jie: jie,
    nearestBoundary: nearestBoundary,
    wuxing: wuxing,
    dayMaster: { gan: dayP.gan, wx: meWx },
    strength: { label: label, support: Math.round(support * 10) / 10, drain: Math.round(drain * 10) / 10 },
    notes: notes,
  };
}

export function pillarText(p: Pillar): string {
  return p.gan + p.zhi;
}

/** 生肖（按立春分界的年支） */
const ZODIAC = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];
export function zodiacOf(yearP: Pillar): string {
  return ZODIAC[ZHI.indexOf(yearP.zhi)] + '年';
}
