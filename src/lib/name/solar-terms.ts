/**
 * 二十四节气时刻（天文计算，不查表）
 *
 * 口径：节气 = 太阳视黄经到达 15° 整数倍的瞬间（定气，1645 年《时宪历》之后通行）。
 * 算法：截断 VSOP87 地球日心黄经 + 月球章动 + 光行差，牛顿/二分求到达时刻；
 *      力学时 → 世界时用 ΔT 修正；输出按东经 120°（UTC+8）的钟表时刻。
 *
 * 校准（2026-12-06 实测）：对香港天文台公布的 2026 年 24 个节气时刻，
 * 23 个完全一致、1 个差 1 分钟（大雪 10:52 vs 10:53），max |diff| = 1 min。
 * 天文台注明其数据来自英国皇家航海历书局与美国海军天文台。
 * 因此统一按「1 分钟精度」展示，并在临界时刻给出提醒（见 bazi.ts）。
 */

const RAD = Math.PI / 180;

/** 截断 VSOP87D 地球日心黄经，单位 1e-8 弧度；t = 儒略千年 */
type Series = number[][];

const L0: Series = [
  [175347046, 0, 0], [3341656, 4.6692568, 6283.07585], [34894, 4.6261, 12566.1517],
  [3497, 2.7441, 5753.3849], [3418, 2.8289, 3.5231], [3136, 3.6277, 77713.7715],
  [2676, 4.4181, 7860.4194], [2343, 6.1352, 3930.2097], [1324, 0.7425, 11506.7698],
  [1273, 2.0371, 529.691], [1199, 1.1096, 1577.3435], [990, 5.233, 5884.927],
  [902, 2.045, 26.298], [857, 3.508, 398.149], [780, 1.179, 5223.694],
  [753, 2.533, 5507.553], [505, 4.583, 18849.228], [492, 4.205, 775.523],
  [357, 2.92, 0.067], [317, 5.849, 11790.629], [284, 1.899, 796.298],
  [271, 0.315, 10977.079], [243, 0.345, 5486.778], [206, 4.806, 2544.314],
  [205, 1.869, 5573.143], [202, 2.458, 6069.777], [156, 0.833, 213.299],
  [132, 3.411, 2942.463], [126, 1.083, 20.775], [115, 0.645, 0.98],
  [103, 0.636, 4694.003], [102, 0.976, 15720.839], [102, 4.267, 7.114],
  [99, 6.21, 2146.17], [98, 0.68, 155.42], [86, 5.98, 161000.69],
  [85, 1.3, 6275.96], [85, 3.67, 71430.7], [80, 1.81, 17260.15],
  [79, 3.04, 12036.46], [75, 1.76, 5088.63], [74, 3.5, 3154.69],
  [74, 4.68, 801.82], [70, 0.83, 9437.76], [62, 3.98, 8827.39],
  [61, 1.82, 7084.9], [57, 2.78, 6286.6], [56, 4.39, 14143.5],
  [56, 3.47, 6279.55], [52, 0.19, 12139.55], [52, 1.33, 1748.02],
  [51, 0.28, 5856.48], [49, 0.49, 1194.45], [41, 5.37, 8429.24],
  [41, 2.4, 19651.05], [39, 6.17, 10447.39], [37, 6.04, 10213.29],
  [37, 2.57, 1059.38], [36, 1.71, 2352.87], [36, 1.78, 6812.77],
  [33, 0.59, 17789.85], [30, 0.44, 83996.85], [30, 2.74, 1349.87],
  [25, 3.16, 4690.48],
];

const L1: Series = [
  [628331966747, 0, 0], [206059, 2.678235, 6283.07585], [4303, 2.6351, 12566.1517],
  [425, 1.59, 3.523], [119, 5.796, 26.298], [109, 2.966, 1577.344],
  [93, 2.59, 18849.23], [72, 1.14, 529.69], [68, 1.87, 398.15],
  [67, 4.41, 5507.55], [59, 2.89, 5223.69], [56, 2.17, 155.42],
  [45, 0.4, 796.3], [36, 0.47, 775.52], [29, 2.65, 7.11],
  [21, 5.34, 0.98], [19, 1.85, 5486.78], [19, 4.97, 213.3],
  [17, 2.99, 6275.96], [16, 0.03, 2544.31], [16, 1.43, 2146.17],
  [15, 1.21, 10977.08], [12, 2.83, 1748.02], [12, 3.26, 5088.63],
  [12, 5.27, 1194.45], [12, 2.08, 4694], [11, 0.77, 553.57],
  [10, 1.3, 6286.6], [10, 4.24, 1349.87], [9, 2.7, 242.73],
  [9, 5.64, 951.72], [8, 5.3, 2352.87], [6, 2.65, 9437.76],
  [6, 4.67, 4690.48],
];

const L2: Series = [
  [52919, 0, 0], [8720, 1.0721, 6283.0758], [309, 0.867, 12566.152],
  [27, 0.05, 3.52], [16, 5.19, 26.3], [16, 3.68, 155.42],
  [10, 0.76, 18849.23], [9, 2.06, 77713.77], [7, 0.83, 775.52],
  [5, 4.66, 1577.34], [4, 1.03, 7.11], [4, 3.44, 5573.14],
  [3, 5.14, 796.3], [3, 6.05, 5507.55], [3, 1.19, 242.73],
  [3, 6.12, 529.69], [3, 0.31, 398.15], [3, 2.28, 553.57],
  [2, 4.38, 5223.69], [2, 3.75, 0.98],
];

const L3: Series = [
  [289, 5.844, 6283.076], [35, 0, 0], [17, 5.49, 12566.15],
  [3, 5.2, 155.42], [1, 4.72, 3.52], [1, 5.3, 18849.23], [1, 5.97, 242.73],
];

const L4: Series = [[114, 3.142, 0], [8, 4.13, 6283.08], [1, 3.84, 12566.15]];
const L5: Series = [[1, 3.14, 0]];
const SERIES: Series[] = [L0, L1, L2, L3, L4, L5];

function sumSeries(terms: Series, t: number): number {
  let s = 0;
  for (let i = 0; i < terms.length; i++) {
    s += terms[i][0] * Math.cos(terms[i][1] + terms[i][2] * t);
  }
  return s;
}

export function norm360(x: number): number {
  const v = x % 360;
  return v < 0 ? v + 360 : v;
}

/** 归一化到 (-180, 180]，用于判断是否跨过目标黄经 */
export function norm180(x: number): number {
  const v = norm360(x);
  return v > 180 ? v - 360 : v;
}

/** 太阳视黄经（度），入参为力学时儒略日 JDE */
export function sunApparentLongitude(jde: number): number {
  const t = (jde - 2451545.0) / 365250;
  let sum = 0;
  let tp = 1;
  for (let i = 0; i < SERIES.length; i++) {
    sum += sumSeries(SERIES[i], t) * tp;
    tp *= t;
  }
  // 日心黄经 → 地心几何黄经（+180°）
  const theta = norm360((sum / 1e8) * (180 / Math.PI) + 180);

  const T = 10 * t;
  const om = (125.04452 - 1934.136261 * T) * RAD;
  const ls = (280.4665 + 36000.7698 * T) * RAD;
  const lm = (218.3165 + 481267.8813 * T) * RAD;
  // 章动（简化四项，Meeus 22.x，角秒）
  const dPsi = -17.2 * Math.sin(om) - 1.32 * Math.sin(2 * ls) - 0.23 * Math.sin(2 * lm) + 0.21 * Math.sin(2 * om);
  // 光行差（按平均日地距离，误差 < 0.7″ ≈ 1.7 秒）
  const aberration = -20.4898;
  return norm360(theta + (dPsi + aberration) / 3600);
}

/* ---------------- 儒略日 ---------------- */

/** 公历 → 儒略日（0h 起算，即 xx.5） */
export function julianDay(y: number, m: number, d: number): number {
  let yy = y;
  let mm = m;
  if (m <= 2) {
    yy -= 1;
    mm += 12;
  }
  const A = Math.floor(yy / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (yy + 4716)) + Math.floor(30.6001 * (mm + 1)) + d + B - 1524.5;
}

/** 该日期的儒略日数（整数 JDN，正午锚定） */
export function jdnOf(y: number, m: number, d: number): number {
  return Math.round(julianDay(y, m, d) + 0.5);
}

/* ---------------- ΔT（TT − UT，秒） ---------------- */

/** 十年锚点（IERS / Espenak 公开序列，插值误差 < 1 秒，对本用途可忽略） */
const DT_ANCHOR: number[][] = [
  [1900, -2.8], [1910, 10.4], [1920, 21.2], [1930, 24.0], [1940, 24.3],
  [1950, 29.1], [1960, 33.2], [1970, 40.2], [1980, 50.5], [1990, 56.9],
  [2000, 63.8], [2010, 66.1], [2015, 67.6], [2020, 69.4], [2025, 69.2],
];

export function deltaTSeconds(year: number): number {
  if (year <= 1900) return DT_ANCHOR[0][1];
  if (year >= 2025) {
    // 2025 年后地球自转变化不可预测；近年实测稳定在 69 秒附近
    return 69.2;
  }
  for (let i = 1; i < DT_ANCHOR.length; i++) {
    if (year <= DT_ANCHOR[i][0]) {
      const a = DT_ANCHOR[i - 1];
      const b = DT_ANCHOR[i];
      const k = (year - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * k;
    }
  }
  return 69.2;
}

/* ---------------- 节气求解 ---------------- */

export const TERM_NAMES = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
];

/** 各节气对应的太阳黄经（小寒 285° 起，每 15° 一个） */
export const TERM_DEGREES = [
  285, 300, 315, 330, 345, 0, 15, 30, 45, 60, 75, 90,
  105, 120, 135, 150, 165, 180, 195, 210, 225, 240, 255, 270,
];

/** 12 个「节」（换月的边界）：立春→寅、惊蛰→卯 … 小寒→丑 */
export const JIE_NAMES = ['立春', '惊蛰', '清明', '立夏', '芒种', '小暑', '立秋', '白露', '寒露', '立冬', '大雪', '小寒'];
export const JIE_ZHI = ['寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥', '子', '丑'];
const JIE_DEGREES = [315, 345, 15, 45, 75, 105, 135, 165, 195, 225, 255, 285];

/** 粗略日期锚点（月, 日），仅用于给二分法一个初值，不参与结果 */
const ANCHOR: number[][] = [
  [1, 5], [1, 20], [2, 4], [2, 19], [3, 5], [3, 20], [4, 5], [4, 20],
  [5, 5], [5, 21], [6, 5], [6, 21], [7, 7], [7, 23], [8, 7], [8, 23],
  [9, 7], [9, 23], [10, 8], [10, 23], [11, 7], [11, 22], [12, 7], [12, 22],
];

/** 求太阳视黄经到达 targetDeg 的 JDE（guess ± 5 天内二分） */
export function solveTermJde(targetDeg: number, guessJde: number): number {
  let lo = guessJde - 5;
  let hi = guessJde + 5;
  let flo = norm180(sunApparentLongitude(lo) - targetDeg);
  let fhi = norm180(sunApparentLongitude(hi) - targetDeg);
  let grow = 1;
  while (!(flo < 0 && fhi > 0) && grow <= 6) {
    grow += 1;
    lo = guessJde - 5 * grow;
    hi = guessJde + 5 * grow;
    flo = norm180(sunApparentLongitude(lo) - targetDeg);
    fhi = norm180(sunApparentLongitude(hi) - targetDeg);
  }
  if (!(flo < 0 && fhi > 0)) return NaN;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (norm180(sunApparentLongitude(mid) - targetDeg) < 0) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-8) break;
  }
  return (lo + hi) / 2;
}

export interface TermInstant {
  name: string;
  deg: number;
  /** UTC+8 的本地日期 YYYY-MM-DD */
  ymd: string;
  /** UTC+8 的本地时刻 HH:MM */
  hhmm: string;
  /** 对应的 Unix 毫秒（UTC 绝对时刻） */
  ms: number;
  /** 是否为「节」（换月边界） */
  isJie: boolean;
}

const DAY_MS = 86400000;

function toLocal(ms: number): { ymd: string; hhmm: string } {
  const d = new Date(ms + 8 * 3600000);
  const p = function (n: number) {
    return n < 10 ? '0' + n : String(n);
  };
  return {
    ymd: d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()),
    hhmm: p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()),
  };
}

/** 某一公历年的 24 个节气（含时刻），按时间先后排列：小寒 → 冬至 */
export function termsOfYear(year: number): TermInstant[] {
  const out: TermInstant[] = [];
  const dt = deltaTSeconds(year);
  for (let i = 0; i < TERM_NAMES.length; i++) {
    const guess = julianDay(year, ANCHOR[i][0], ANCHOR[i][1]);
    const jde = solveTermJde(TERM_DEGREES[i], guess);
    if (Number.isNaN(jde)) continue;
    const ms = Math.round((jde - dt / 86400 - 2440587.5) * DAY_MS / 60000) * 60000;
    const loc = toLocal(ms);
    out.push({
      name: TERM_NAMES[i],
      deg: TERM_DEGREES[i],
      ymd: loc.ymd,
      hhmm: loc.hhmm,
      ms: ms,
      isJie: JIE_NAMES.indexOf(TERM_NAMES[i]) >= 0,
    });
  }
  return out;
}

/** 跨年取节：返回 year-1 … year+1 的所有「节」，按时间升序 */
export function jieAround(year: number): TermInstant[] {
  const all: TermInstant[] = [];
  for (let y = year - 1; y <= year + 1; y++) {
    const list = termsOfYear(y);
    for (let i = 0; i < list.length; i++) if (list[i].isJie) all.push(list[i]);
  }
  all.sort(function (a, b) {
    return a.ms - b.ms;
  });
  return all;
}

/** 求某个绝对时刻（Unix ms）之前最近的一个「节」 */
export function jieBefore(ms: number, year: number): TermInstant | null {
  const list = jieAround(year);
  let hit: TermInstant | null = null;
  for (let i = 0; i < list.length; i++) if (list[i].ms <= ms) hit = list[i];
  return hit;
}

/** 求某个绝对时刻之前最近的「立春」 */
export function lichunBefore(ms: number, year: number): TermInstant | null {
  let hit: TermInstant | null = null;
  for (let y = year - 1; y <= year; y++) {
    const list = termsOfYear(y);
    for (let i = 0; i < list.length; i++) {
      if (list[i].name !== '立春') continue;
      if (list[i].ms <= ms) hit = list[i];
    }
  }
  return hit;
}

/** JIE_DEGREES 供测试与说明使用 */
export const JIE_DEGREE_LIST = JIE_DEGREES;
