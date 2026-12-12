/** 新生儿喂养模块的计算层：纯函数，无副作用，可直接单测。 */

export interface NbBirth {
  bornAt: string;
  birthWeightG: number;
  deliveryMode: 'vaginal' | 'csection';
  birthLengthCm?: number;
  gestWeeks?: number;
}

export type FeedMethod = 'breast' | 'bottle_ebm' | 'formula' | 'mixed';
export type Side = 'L' | 'R' | 'both';
export type Latch = 'good' | 'fair' | 'poor';

export interface FeedLike {
  at: string;
  endAt?: string;
  method?: FeedMethod;
  side?: Side;
  leftMin?: number;
  rightMin?: number;
  volumeMl?: number;
  burped?: boolean;
  latch?: Latch;
  cues?: string[];
}

export interface DiaperLike {
  at: string;
  kind?: 'urine' | 'stool' | 'mixed';
  wet?: boolean;
  stoolColor?: string;
}

export type JaundiceSite = 'face' | 'chest' | 'abdomen' | 'limbs' | 'palms_soles';

export interface JaundiceLike {
  at: string;
  site: JaundiceSite;
  valueMgDl?: number;
}

export const SIDE_LABEL: Record<Side, string> = { L: '左', R: '右', both: '两侧' };
export const METHOD_LABEL: Record<FeedMethod, string> = {
  breast: '亲喂',
  bottle_ebm: '瓶喂母乳',
  formula: '配方奶',
  mixed: '混合',
};

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

export function dayKeyOf(at: string): string {
  return at.slice(0, 10);
}

export function timeOf(at: string): string {
  const i = at.indexOf('T');
  return i >= 0 ? at.slice(i + 1, i + 6) : '';
}

/** 现在时刻的本地 ISO（分钟精度），用作记录时间。
 *  实现在 lib/date 里：孕期（宫缩/胎动）和新生儿（喂养/体温）要的是同一个格式，
 *  两处各写一份迟早会一处改成 UTC、另一处没改。这里只做转发。 */
export { nowISO } from '../date';

export function ageOf(bornAt: string, now?: Date): { days: number; hours: number; minutes: number; totalHours: number } {
  const t0 = new Date(bornAt).getTime();
  if (!isFinite(t0)) return { days: 0, hours: 0, minutes: 0, totalHours: 0 };
  const ms = Math.max(0, (now ? now.getTime() : Date.now()) - t0);
  const totalHours = Math.floor(ms / HOUR);
  return {
    days: Math.floor(ms / DAY),
    hours: Math.floor((ms % DAY) / HOUR),
    minutes: Math.floor((ms % HOUR) / 60000),
    totalHours: totalHours,
  };
}

/** 日龄（自然日，出生当天为第 0 天） */
export function dayAge(bornAt: string, ymd: string): number {
  const a = bornAt.slice(0, 10);
  if (!a || !ymd) return 0;
  return Math.max(0, Math.round((new Date(ymd + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / DAY));
}

/* ---------------- 体重 ---------------- */

export type WeightBand = 'gain' | 'ok' | 'above7' | 'above10';

export interface WeightTrend {
  currentG: number;
  lossPct: number;
  band: WeightBand;
  nadirG: number;
  nadirAt: string;
  recovered: boolean;
  recoveryPct: number;
}

export function weightTrend(items: { at: string; grams: number }[], birthG: number): WeightTrend | null {
  if (!items.length || !birthG) return null;
  const sorted = items.slice().sort(function (a, b) {
    return a.at < b.at ? -1 : 1;
  });
  const last = sorted[sorted.length - 1];
  let nadir = sorted[0];
  for (let i = 1; i < sorted.length; i++) if (sorted[i].grams < nadir.grams) nadir = sorted[i];
  const lossPct = ((birthG - last.grams) / birthG) * 100;
  let band: WeightBand = 'ok';
  if (last.grams >= birthG) band = 'gain';
  else if (lossPct > 10) band = 'above10';
  else if (lossPct > 7) band = 'above7';
  return {
    currentG: last.grams,
    lossPct: Math.round(lossPct * 10) / 10,
    band: band,
    nadirG: nadir.grams,
    nadirAt: nadir.at,
    recovered: last.grams >= birthG,
    recoveryPct: Math.max(0, Math.round(((last.grams - nadir.grams) / Math.max(1, birthG - nadir.grams)) * 100)),
  };
}

/* ---------------- 喂养 ---------------- */

export interface FeedStats {
  count: number;
  totalMin: number;
  leftMin: number;
  rightMin: number;
  volumeMl: number;
  formulaMl: number;
  lastAt: string;
  sinceLastMin: number;
  longestGapMin: number;
  cues: Record<string, number>;
}

function minutesOf(f: FeedLike): number {
  if (f.leftMin || f.rightMin) return (f.leftMin || 0) + (f.rightMin || 0);
  if (f.at && f.endAt) {
    const d = new Date(f.endAt).getTime() - new Date(f.at).getTime();
    return d > 0 ? Math.round(d / 60000) : 0;
  }
  return 0;
}

export function feedStats(items: FeedLike[], day: string, now?: Date): FeedStats {
  const today = items
    .filter(function (f) {
      return dayKeyOf(f.at) === day;
    })
    .sort(function (a, b) {
      return a.at < b.at ? -1 : 1;
    });
  let totalMin = 0;
  let leftMin = 0;
  let rightMin = 0;
  let volume = 0;
  let formula = 0;
  const cues: Record<string, number> = {};
  for (let i = 0; i < today.length; i++) {
    const f = today[i];
    totalMin += minutesOf(f);
    leftMin += f.leftMin || 0;
    rightMin += f.rightMin || 0;
    volume += f.volumeMl || 0;
    if (f.method === 'formula') formula += f.volumeMl || 0;
    const c = f.cues || [];
    for (let j = 0; j < c.length; j++) cues[c[j]] = (cues[c[j]] || 0) + 1;
  }
  let longest = 0;
  for (let i = 1; i < today.length; i++) {
    const gap = (new Date(today[i].at).getTime() - new Date(today[i - 1].at).getTime()) / 60000;
    if (gap > longest) longest = Math.round(gap);
  }
  const last = today.length ? today[today.length - 1].at : '';
  const since = last ? Math.round(((now ? now.getTime() : Date.now()) - new Date(last).getTime()) / 60000) : -1;
  return {
    count: today.length,
    totalMin: totalMin,
    leftMin: leftMin,
    rightMin: rightMin,
    volumeMl: volume,
    formulaMl: formula,
    lastAt: last,
    sinceLastMin: since,
    longestGapMin: longest,
    cues: cues,
  };
}

/* ---------------- 睡眠 ---------------- */

export type SleepKind = 'nap' | 'night';

export const SLEEP_LABEL: Record<SleepKind, string> = {
  nap: '小睡',
  night: '夜间睡眠',
};

export interface SleepLike {
  at: string;
  endAt?: string;
  kind?: string;
}

export interface SleepStats {
  /** 记录了几段（含正在睡的也只是一段） */
  sessions: number;
  /** 总睡眠分钟数 */
  totalMin: number;
  napMin: number;
  nightMin: number;
  /** 最长一段 */
  longestMin: number;
  /** 最近一次醒来时刻（没有结束时间的段不算） */
  lastWakeAt: string;
  /** 距上次醒来多少分钟；没有记录时为 -1 */
  sinceWakeMin: number;
}

/** 一段睡眠的分钟数。没有结束时间的不算时长——宁可不统计，也不假装它在睡。 */
export function sleepMinutes(s: SleepLike): number {
  if (!s.at || !s.endAt) return 0;
  const d = new Date(s.endAt).getTime() - new Date(s.at).getTime();
  return d > 0 ? Math.round(d / 60000) : 0;
}

/**
 * 睡眠按「入睡那天」归属。
 * 夜里 23:00 睡到第二天 7:00，整段记在 23:00 那天——按天切段会让一晚被拆成两行，
 * 父母复盘「昨晚睡了几小时」时反而要自己加。这是婴儿睡眠记录的通行做法。
 */
export function sleepStats(items: SleepLike[], day: string, now?: Date): SleepStats {
  const today = items.filter(function (s) {
    return dayKeyOf(s.at) === day;
  });
  let totalMin = 0;
  let napMin = 0;
  let nightMin = 0;
  let longestMin = 0;
  let lastWake = '';
  for (let i = 0; i < today.length; i++) {
    const s = today[i];
    const min = sleepMinutes(s);
    totalMin += min;
    if (s.kind === 'night') nightMin += min;
    else napMin += min;
    if (min > longestMin) longestMin = min;
    if (s.endAt && (!lastWake || s.endAt > lastWake)) lastWake = s.endAt;
  }
  const since = lastWake
    ? Math.max(0, Math.round(((now ? now.getTime() : Date.now()) - new Date(lastWake).getTime()) / 60000))
    : -1;
  return {
    sessions: today.length,
    totalMin: totalMin,
    napMin: napMin,
    nightMin: nightMin,
    longestMin: longestMin,
    lastWakeAt: lastWake,
    sinceWakeMin: since,
  };
}

/** 分钟数转「X 小时 Y 分」，0 返回「0 分」 */
export function fmtMin(min: number): string {
  if (min <= 0) return '0 分';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return m + ' 分';
  return m ? h + ' 小时 ' + m + ' 分' : h + ' 小时';
}

/* ---------------- 尿便 ---------------- */

export interface DiaperStats {
  wet: number;
  stool: number;
  lastStoolAt: string;
  firstStoolAt: string;
  hasMeconium: boolean;
  paleStool: boolean;
}

export function diaperStats(items: DiaperLike[], day: string): DiaperStats {
  const today = items.filter(function (d) {
    return dayKeyOf(d.at) === day;
  });
  let wet = 0;
  let stool = 0;
  let lastStool = '';
  let pale = false;
  for (let i = 0; i < today.length; i++) {
    const d = today[i];
    if (d.wet || d.kind === 'urine' || d.kind === 'mixed') wet += 1;
    if (d.kind === 'stool' || d.kind === 'mixed') {
      stool += 1;
      if (!lastStool || d.at > lastStool) lastStool = d.at;
      if (d.stoolColor === 'pale') pale = true;
    }
  }
  const allStool = items
    .filter(function (d) {
      return d.kind === 'stool' || d.kind === 'mixed';
    })
    .sort(function (a, b) {
      return a.at < b.at ? -1 : 1;
    });
  return {
    wet: wet,
    stool: stool,
    lastStoolAt: lastStool,
    firstStoolAt: allStool.length ? allStool[0].at : '',
    hasMeconium: allStool.some(function (d) {
      return d.stoolColor === 'meconium';
    }),
    paleStool: pale,
  };
}

/* ---------------- 黄疸 ---------------- */

export type JaundiceStage = 'too-early' | 'rising' | 'peak' | 'fading' | 'prolonged';

export const STAGE_LABEL: Record<JaundiceStage, string> = {
  'too-early': '过早出现（需立即评估）',
  rising: '上升期',
  peak: '高峰期',
  fading: '消退期',
  prolonged: '持续偏久',
};

export const SITE_LABEL: Record<JaundiceSite, string> = {
  face: '面部',
  chest: '胸部',
  abdomen: '腹部',
  limbs: '四肢',
  palms_soles: '手心脚心',
};

const SITE_ORDER: JaundiceSite[] = ['face', 'chest', 'abdomen', 'limbs', 'palms_soles'];

/**
 * 部位显示名。记录可能是旧版本写入、从别处导入或字段缺失，
 * 直接取表会得到 undefined 并原样打进界面（实测出现过「今日已记：undefined」）。
 */
export function siteLabel(site?: string | null): string {
  if (site && SITE_LABEL[site as JaundiceSite]) return SITE_LABEL[site as JaundiceSite];
  return '未记录部位';
}

export function siteRank(site: JaundiceSite): number {
  return SITE_ORDER.indexOf(site);
}

export function jaundiceStage(age: number): JaundiceStage {
  if (age <= 1) return 'too-early';
  if (age <= 3) return 'rising';
  if (age <= 5) return 'peak';
  if (age <= 13) return 'fading';
  return 'prolonged';
}

/* ---------------- 黄疸走势 ---------------- */

export interface JaundiceLike {
  at: string;
  site: JaundiceSite;
  valueMgDl?: number;
}

export interface JaundicePoint {
  at: string;
  site: JaundiceSite;
  /** 出生第几天（当天为 0） */
  ageDay: number;
  /** 部位深浅：面部 0 → 手心脚心 4 */
  rank: number;
  valueMgDl?: number;
}

export interface JaundiceTrend {
  points: JaundicePoint[];
  /** 数据跨到第几天，画图定 x 轴用 */
  maxAge: number;
  /** 到过的最深部位 */
  worst?: JaundicePoint;
  /** 最近一次比上一次更深（方向不对） */
  worsening: boolean;
  /** 是否到过手心脚心 */
  reachedPalms: boolean;
  /** 是否在出生 24 小时内出现 */
  tooEarly: boolean;
  note: string;
}

/**
 * 事件里的时间有两种：完整时间（出生信息、体重）和纯日期（黄疸打卡只存 YYYY-MM-DD）。
 * 纯日期 `new Date('2026-12-02')` 按 UTC 零点解析，在 +8 时区等于当天 08:00，
 * 会让「09:30 出生」的宝宝日龄整整少一天。这里统一按当天 12:00 折算。
 */
function timeOfDay(at: string): number {
  if (!at) return NaN;
  const s = at.trim();
  if (s.length <= 10) return new Date(s + 'T12:00').getTime();
  return new Date(s).getTime();
}

/**
 * 黄疸走势只描述「部位往哪个方向走」，不推算胆红素数值。
 * 黄染由面部向胸腹四肢蔓延是「变深」，反向是「消退」；部位比大小比单次判断可靠。
 */
export function jaundiceTrend(items: JaundiceLike[], bornAt: string): JaundiceTrend {
  const t0 = timeOfDay(bornAt);
  const points: JaundicePoint[] = items
    .filter(function (x) {
      return Boolean(x && x.at && x.site);
    })
    .map(function (x) {
      const ms = timeOfDay(x.at) - t0;
      const ageDay = isNaN(ms) ? 0 : Math.max(0, Math.floor(ms / 86400000));
      return { at: x.at, site: x.site, ageDay: ageDay, rank: siteRank(x.site), valueMgDl: x.valueMgDl };
    })
    .sort(function (a, b) {
      return a.ageDay < b.ageDay ? -1 : a.ageDay > b.ageDay ? 1 : 0;
    });

  let maxAge = 0;
  let worst: JaundicePoint | undefined;
  points.forEach(function (p) {
    if (p.ageDay > maxAge) maxAge = p.ageDay;
    if (!worst || p.rank > worst.rank) worst = p;
  });

  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  const worsening = Boolean(prev && last && last.rank > prev.rank);
  const reachedPalms = points.some(function (p) {
    return p.site === 'palms_soles';
  });
  const tooEarly = points.some(function (p) {
    return p.ageDay <= 0;
  });

  let note = '部位没有再往深处走，方向符合「先脸后胸、再逐步消退」。';
  if (reachedPalms) note = '黄染已到过手心脚心，这是需要尽快就诊的信号，不要等下次打卡。';
  else if (tooEarly) note = '出生 24 小时内就出现黄染，需要立即评估，不能按常规节奏观察。';
  else if (worsening) note = '最近一次比上一次更深，方向不是「逐日变浅」，建议当天联系儿科。';
  else if (points.length === 1) note = '只有一次记录，看不出走势；在同一光线下每天固定时间看一次。';

  return {
    points: points,
    maxAge: maxAge,
    worst: worst,
    worsening: worsening,
    reachedPalms: reachedPalms,
    tooEarly: tooEarly,
    note: note,
  };
}

/* ---------------- 体温 ---------------- */

export interface TempLike {
  at: string;
  celsius: number;
}

export type TempBand = 'low' | 'normal' | 'warm' | 'fever';

export const TEMP_BAND_LABEL: Record<TempBand, string> = {
  low: '偏低',
  normal: '正常',
  warm: '偏高',
  fever: '发热',
};

/**
 * 3 月龄内按腋温计：36–37.4 是常见范围，37.5 起偏高（复测），38 起按发热处理。
 * 不区分测量部位（腋/耳/肛）会让阈值失真，界面上要求统一测腋温。
 */
export function tempBand(c: number): TempBand {
  if (c < 36) return 'low';
  if (c >= 38) return 'fever';
  if (c >= 37.5) return 'warm';
  return 'normal';
}

export interface TempStat {
  /** 最近一次（不限日期） */
  last?: TempLike;
  /** 今日最后一次 */
  todayLast?: TempLike;
  todayCount: number;
  maxToday: number;
}

export function tempStats(temps: TempLike[], today: string): TempStat {
  const list = temps.slice().sort(function (a, b) {
    return a.at < b.at ? -1 : 1;
  });
  const todays = list.filter(function (t) {
    return dayKeyOf(t.at) === today;
  });
  return {
    last: list.length ? list[list.length - 1] : undefined,
    todayLast: todays.length ? todays[todays.length - 1] : undefined,
    todayCount: todays.length,
    maxToday: todays.reduce(function (m, t) {
      return Math.max(m, t.celsius);
    }, 0),
  };
}

/* ---------------- 红线 ---------------- */

export type FlagLevel = 1 | 2 | 3;

export interface FlagHit {
  id: string;
  label: string;
  action: '呼叫急救' | '立即就医' | '当日就诊';
  level: FlagLevel;
}

export const MANUAL_SYMPTOMS: { id: string; label: string; action: '呼叫急救' | '立即就医' | '当日就诊'; level: FlagLevel }[] = [
  { id: 'ns-temp-high', label: '体温 ≥38℃（3 月龄内）', action: '立即就医', level: 3 },
  { id: 'ns-temp-low', label: '体温 <36℃', action: '立即就医', level: 3 },
  { id: 'ns-breath', label: '呼吸 >60 次/分或鼻翼扇动、呻吟', action: '立即就医', level: 3 },
  { id: 'ns-sleepy', label: '嗜睡、难以唤醒', action: '立即就医', level: 3 },
  { id: 'ns-refuse', label: '拒奶（超过一个喂养周期不吃）', action: '立即就医', level: 3 },
  { id: 'ns-vomit', label: '胆汁性呕吐（黄绿色）或反复呕吐', action: '立即就医', level: 3 },
  { id: 'ns-choke', label: '呛奶后呼吸费力、口唇发绀或反复呛咳', action: '立即就医', level: 3 },
  { id: 'ns-mottle', label: '皮肤苍白、花斑、发灰', action: '呼叫急救', level: 3 },
  { id: 'ns-seizure', label: '抽搐', action: '呼叫急救', level: 3 },
  { id: 'ns-apnea', label: '口唇青紫或呼吸暂停', action: '呼叫急救', level: 3 },
  { id: 'ns-pale-stool', label: '大便灰白（陶土色）', action: '当日就诊', level: 2 },
  { id: 'ns-dark-urine', label: '尿色深茶色、尿量明显减少', action: '当日就诊', level: 2 },
];

/**
 * 今日页「出现这些，立刻走」只列这四条。
 * 挑的是「在家最容易犹豫」的：体温两条、呛奶、呼吸。
 * 完整清单仍在 /nb/red，这里做的是提醒而不是穷举。
 */
/**
 * 今日页只放四条最容易在家犹豫的信号（完整清单仍在 /nb/red）。
 * 顺序显式写死，不跟着 MANUAL_SYMPTOMS 的书写顺序漂——原来按 id 过滤时
 * 「呛奶」被追加在末尾，界面顺序就成了随机的。
 */
const TOP_IDS = ['ns-temp-high', 'ns-temp-low', 'ns-choke', 'ns-breath'];

export const TOP_SIGNALS = TOP_IDS.map(function (id) {
  return MANUAL_SYMPTOMS.filter(function (m) {
    return m.id === id;
  })[0];
}).filter(function (m) {
  return Boolean(m);
});

export interface FlagContext {
  ageDays: number;
  wet: number;
  firstStoolAt: string;
  bornAt: string;
  weightLossPct: number;
  jaundiceSite?: JaundiceSite;
  jaundiceAt?: string;
  /** 手动勾选的症状 id；缺省按「未勾选」处理 */
  symptoms?: string[];
  /** 最近一次体温（℃，腋温）；超过 24 小时的旧记录不参与判断 */
  tempC?: number;
  tempAt?: string;
}

export type FlagSeverity = 0 | FlagLevel;

export function evalRedFlags(ctx: FlagContext): { level: FlagSeverity; hits: FlagHit[] } {
  const hits: FlagHit[] = [];
  const byId: Record<string, boolean> = {};
  const symptoms = ctx.symptoms || [];
  for (let i = 0; i < symptoms.length; i++) byId[symptoms[i]] = true;

  for (let i = 0; i < MANUAL_SYMPTOMS.length; i++) {
    const s = MANUAL_SYMPTOMS[i];
    if (byId[s.id]) hits.push({ id: s.id, label: s.label, action: s.action, level: s.level });
  }

  // 湿尿布不足（生后第 4 天起才有意义）
  if (ctx.ageDays >= 4 && ctx.wet < 3) {
    hits.push({ id: 'nrf-wet', label: '24 小时湿尿布少于 3 片', action: '立即就医', level: 3 });
  }
  // 48 小时无胎便
  if (!ctx.firstStoolAt && ctx.bornAt) {
    const h = (Date.now() - new Date(ctx.bornAt).getTime()) / 3600000;
    if (h >= 48) hits.push({ id: 'nrf-poop', label: '出生 48 小时仍未排胎便', action: '立即就医', level: 3 });
  }
  // 体重下降
  if (ctx.weightLossPct > 10) {
    hits.push({ id: 'nrf-weight', label: '体重下降超过出生体重 10%', action: '当日就诊', level: 2 });
  } else if (ctx.weightLossPct > 7) {
    hits.push({ id: 'nrf-weight7', label: '体重下降超过 7%（另一口径上限为 10%）', action: '当日就诊', level: 1 });
  }
  // 黄疸
  if (ctx.jaundiceSite === 'palms_soles') {
    hits.push({ id: 'nrf-jaundice-severe', label: '黄染蔓延至手心脚心', action: '立即就医', level: 3 });
  }
  if (ctx.jaundiceAt && ctx.bornAt) {
    const h = (new Date(ctx.jaundiceAt).getTime() - new Date(ctx.bornAt).getTime()) / 3600000;
    if (h > 0 && h < 24) {
      hits.push({ id: 'nrf-jaundice-early', label: '出生 24 小时内出现黄疸', action: '立即就医', level: 3 });
    }
  }
  if (ctx.ageDays > 14 && ctx.jaundiceSite) {
    hits.push({ id: 'nrf-jaundice-late', label: '足月儿黄疸持续超过 2 周', action: '当日就诊', level: 2 });
  }

  /**
   * 体温：只认 24 小时内的记录。
   * 昨天半夜 38℃ 已经就诊处理过，不该今天还挂在横幅上；但也不能因为跨了零点就忽略，
   * 所以按「距现在多少小时」算，而不是按「是不是今天」算。
   */
  if (typeof ctx.tempC === 'number' && ctx.tempC > 0 && ctx.tempAt) {
    const h = (Date.now() - new Date(ctx.tempAt).getTime()) / 3600000;
    const v = ctx.tempC.toFixed(1);
    if (h >= 0 && h <= 24) {
      if (ctx.tempC >= 38) {
        hits.push({ id: 'nrf-temp-fever', label: '体温 ' + v + '℃，达到 38℃ 发热线（3 月龄内）', action: '立即就医', level: 3 });
      } else if (ctx.tempC < 36) {
        hits.push({ id: 'nrf-temp-low', label: '体温 ' + v + '℃，低于 36℃（低体温）', action: '立即就医', level: 3 });
      } else if (ctx.tempC >= 37.5) {
        hits.push({ id: 'nrf-temp-warm', label: '体温 ' + v + '℃，偏高；2 小时后复测，仍高则当日就诊', action: '当日就诊', level: 1 });
      }
    }
  }

  let level: FlagSeverity = 0;
  for (let i = 0; i < hits.length; i++) if (hits[i].level > level) level = hits[i].level;
  return { level: level, hits: hits };
}

/* ---------------- 提醒 ---------------- */

export interface ReminderItem {
  id: string;
  label: string;
  sub: string;
  done: boolean;
  level: 'due' | 'today' | 'later';
}

export function reminders(input: {
  ageDays: number;
  ageHoursTotal: number;
  vitdDoneToday: boolean;
  jaundiceDoneToday: boolean;
  hepb1Done: boolean;
  bcgDone: boolean;
  hepb2Done: boolean;
  checkDoneToday: boolean;
}): ReminderItem[] {
  const out: ReminderItem[] = [];
  out.push({
    id: 'rm-vitd',
    label: '维生素 D3 400IU',
    sub: '生后数日起每日一次；部分机构习惯 2 周后开始，以儿科医嘱为准',
    done: input.vitdDoneToday,
    level: input.vitdDoneToday ? 'later' : 'today',
  });
  if (input.ageDays <= 1 && !input.hepb1Done) {
    out.push({ id: 'rm-hepb1', label: '乙肝疫苗第 1 剂', sub: '出生 24 小时内，院内完成', done: false, level: 'due' });
  }
  if (input.ageDays <= 1 && !input.bcgDone) {
    out.push({ id: 'rm-bcg', label: '卡介苗', sub: '出生后尽早接种，院内完成', done: false, level: 'due' });
  }
  if (input.ageDays >= 28 && !input.hepb2Done) {
    out.push({ id: 'rm-hepb2', label: '乙肝疫苗第 2 剂', sub: '1 月龄；时点以接种单位与免疫程序为准', done: false, level: 'due' });
  }
  if (input.ageDays >= 2 && input.ageDays <= 14 && !input.jaundiceDoneToday) {
    out.push({ id: 'rm-jaundice', label: '今日黄疸打卡', sub: '自然光下看黄染最远到达部位', done: false, level: 'today' });
  }
  if (!input.checkDoneToday) {
    out.push({ id: 'rm-check', label: '今日「吃够了吗」核查', sub: '湿尿布、胎便、体重趋势、精神状态', done: false, level: 'today' });
  }
  return out;
}

/* ---------------- 清单 ---------------- */

export const HOSPITAL_LIST: { id: string; text: string }[] = [
  { id: 'h1', text: '生后 1 小时内肌肤接触并开始吸吮，记录首次哺乳时间' },
  { id: 'h2', text: '确认维生素 K1 1mg 肌注已执行' },
  { id: 'h3', text: '确认乙肝第 1 剂与卡介苗已接种（或已预约）' },
  { id: 'h4', text: '母婴同室，夜间也按需喂，不送新生儿室' },
  { id: 'h5', text: '学会手挤奶：拇指与食指在乳晕外 2–3cm 相对按压' },
  { id: 'h6', text: '记录第一次排尿与第一次胎便的时间' },
  { id: 'h7', text: '出院前确认黄疸复查时间与儿保随访安排' },
];

export const HOME_LIST: { id: string; text: string }[] = [
  { id: 'm1', text: '安全睡眠：仰卧、硬床、同房不同床、床内清空' },
  { id: 'm2', text: '每天同一台秤、同一时间称体重并记录' },
  { id: 'm3', text: '每天自然光下看一次黄疸，记录到达部位' },
  { id: 'm4', text: '维生素 D3 400IU 每日一次，固定时段' },
  { id: 'm5', text: '脐部保持干燥，不涂撒任何粉末；渗液红肿就医' },
  { id: 'm6', text: '每次便后温水清洗、晾干、涂护臀霜预防红臀' },
  { id: 'm7', text: '拍嗝：竖抱靠肩，空心掌自下而上，5–10 分钟' },
  { id: 'm8', text: '夜间哺乳准备：小夜灯、温水、靠垫，减少起身' },
  { id: 'm9', text: '把「找哺乳门诊」的电话存进手机' },
];
