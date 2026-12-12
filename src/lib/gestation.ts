import { addDays, diffDays, parseYMD, todayYMD, type YMD } from './date';

export const TOTAL_DAYS = 280; // 40 周

/** 孕月换算：4 周 = 1 个孕月（40 周 = 10 个月），即产科口语「怀了几个月的」常用口径 */
export const WEEKS_PER_MONTH = 4;
const DAYS_PER_MONTH = WEEKS_PER_MONTH * 7;

export interface Gestation {
  /** 采用的推算方式 */
  method: 'lmp' | 'edd' | 'us';
  lmp: YMD;
  edd: YMD;
  /** 已孕天数 */
  days: number;
  weeks: number;
  dayInWeek: number;
  /** 已满几个孕月（4 周 = 1 月），如 25 周 → 6 */
  monthsFilled: number;
  /** 处于第几个孕月（1 起），如 25 周 → 第 7 个月 */
  monthIndex: number;
  /** 「第 7 个月」 */
  monthLabel: string;
  /** 按自然日历月计的整月数（口径与孕月不同，通常相差 0–1 个月） */
  calendarMonths: number;
  /** 距预产期剩余天数（负数=已过预产期） */
  remaining: number;
  /** 0..1 */
  progress: number;
  trimester: 1 | 2 | 3;
  label: string;
  /** 三种口径是否互相冲突（>7 天差异视为冲突） */
  conflict: boolean;
  notes: string[];
}

/** 自然日历月差（不足整月不进位），与孕月口径并列给出以免误解 */
function calendarMonthDiff(a: YMD, b: YMD): number {
  const x = parseYMD(a);
  const y = parseYMD(b);
  let m = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + (y.getUTCMonth() - x.getUTCMonth());
  if (y.getUTCDate() < x.getUTCDate()) m -= 1;
  return m;
}

function build(lmp: YMD, edd: YMD, today: YMD, method: Gestation['method']): Gestation {
  const days = diffDays(lmp, today);
  const weeks = Math.floor(days / 7);
  const dayInWeek = days % 7;
  const remaining = diffDays(today, edd);
  const progress = Math.min(1, Math.max(0, days / TOTAL_DAYS));
  const trimester: 1 | 2 | 3 = weeks < 14 ? 1 : weeks < 28 ? 2 : 3;
  const monthsFilled = Math.max(0, Math.min(10, Math.floor(days / DAYS_PER_MONTH)));
  const monthIndex = Math.min(10, monthsFilled + 1);
  const notes: string[] = [];

  if (days < 0) notes.push('所选末次月经晚于今天，日期可能有误，请核对。');
  if (days > TOTAL_DAYS + 14) notes.push('已超出 42 周，数据异常，请核对末次月经或预产期。');

  return {
    method,
    lmp,
    edd,
    days,
    weeks,
    dayInWeek,
    monthsFilled: monthsFilled,
    monthIndex,
    monthLabel: `第 ${monthIndex} 个月`,
    calendarMonths: Math.max(0, calendarMonthDiff(lmp, today)),
    remaining,
    progress,
    trimester,
    label: `${weeks} 周 ${dayInWeek} 天`,
    conflict: false,
    notes,
  };
}

/** 末次月经法：EDD = LMP + 280 天（Naegele 规则，月经周期 28 天为前提） */
export function fromLMP(lmp: YMD, today: YMD = todayYMD()): Gestation {
  return build(lmp, addDays(lmp, TOTAL_DAYS), today, 'lmp');
}

/** 已知预产期反推末次月经 */
export function fromEDD(edd: YMD, today: YMD = todayYMD()): Gestation {
  return build(addDays(edd, -TOTAL_DAYS), edd, today, 'edd');
}

/**
 * 早孕 B 超法：以报告单给出的孕周（而非公式换算 CRL）为准。
 * EDD = 检查日 + (280 − 报告孕龄天数)
 * 说明：不在此处用 CRL 公式自行换算，避免与报告单口径不一致。
 */
export function fromUltrasound(
  scanDate: YMD,
  gaWeeks: number,
  gaDays: number,
  today: YMD = todayYMD()
): Gestation {
  const gaTotal = gaWeeks * 7 + gaDays;
  const edd = addDays(scanDate, TOTAL_DAYS - gaTotal);
  const g = build(addDays(edd, -TOTAL_DAYS), edd, today, 'us');
  g.lmp = addDays(scanDate, -gaTotal);
  return g;
}

/** 两种口径的预产期相差天数（正值 = b 晚于 a） */
export function eddGapDays(a: YMD, b: YMD): number {
  return diffDays(a, b);
}

/** 孕周标签：25 周 6 天 */
export function weekLabel(weeks: number, dayInWeek: number): string {
  return `${weeks} 周 ${dayInWeek} 天`;
}

/** 第 w 周第 d 天对应的绝对日期 */
export function dateOfGA(edd: YMD, weeks: number, dayInWeek = 0): YMD {
  return addDays(edd, -(TOTAL_DAYS - (weeks * 7 + dayInWeek)));
}

/** 某日期处于孕几周几天 */
export function gaOfDate(edd: YMD, date: YMD): { weeks: number; dayInWeek: number; days: number } {
  const days = TOTAL_DAYS - diffDays(date, edd);
  return { weeks: Math.floor(days / 7), dayInWeek: ((days % 7) + 7) % 7, days };
}
