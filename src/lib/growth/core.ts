/**
 * 婴儿喂养与成长（S5–S8，产后 42 天—3 岁）的月龄与阶段定位。
 *
 * 口径：
 *  - 月龄按「自然月」累计，不用 30 天近似 —— 6 月龄辅食、12 月龄奶量这些分界点
 *    差几天就会给出不同结论，用 30 天凑会在月底月初抖动。
 *  - 早产儿里程碑一律用矫正月龄对照（矫正到 24 月龄），这是儿保的通行做法；
 *    生长与喂养则同时给出实际月龄，避免家长把「矫正」当成不发育的借口。
 */
import { addDays, addMonths, diffDays, type YMD } from '../date';

export interface MonthAge {
  /** 足月龄（自然月） */
  months: number;
  /** 满 N 月后的余天数 */
  days: number;
  /** 出生到今天的天数（未出生为负） */
  totalDays: number;
  /** 还没出生 / 日期缺失 */
  invalid: boolean;
}

/** 出生时刻（'YYYY-MM-DDTHH:mm'）或日期字符串 → 月龄 */
export function monthAgeOf(bornAt: string, today: YMD): MonthAge {
  const birth = (bornAt || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) {
    return { months: 0, days: 0, totalDays: 0, invalid: true };
  }
  const totalDays = diffDays(birth, today);
  if (totalDays < 0) return { months: 0, days: 0, totalDays: totalDays, invalid: true };

  let months = 0;
  while (months < 60 && diffDays(addMonths(birth, months + 1), today) >= 0) months += 1;
  const days = diffDays(addMonths(birth, months), today);
  return { months: months, days: days, totalDays: totalDays, invalid: false };
}

/**
 * 矫正月龄（仅早产儿有意义）。
 * 早产周数 = 40 - 出生孕周；每 4.345 周折 1 个月，超过 24 月龄不再矫正。
 */
export function correctedMonths(months: number, gestWeeks?: number): number {
  if (!gestWeeks || gestWeeks >= 37 || gestWeeks < 24) return months;
  if (months >= 24) return months;
  const shortWeeks = 40 - gestWeeks;
  const shift = shortWeeks / 4.345;
  return Math.max(0, Math.round((months - shift) * 10) / 10);
}

export type StageKey = 'S5' | 'S6' | 'S7' | 'S8';

export interface StageSpan {
  key: StageKey;
  name: string;
  /** 月龄下界（含） */
  fromMonth: number;
  /** 月龄上界（不含） */
  toMonth: number;
  span: string;
}

/** 产后 42 天 ≈ 1.4 月龄；S5 从 42 天算起，因此单独用天数判断 */
const S5_START_DAYS = 42;

export const STAGE_SPANS: StageSpan[] = [
  { key: 'S5', name: '产后 42 天 — 6 月龄', fromMonth: 0, toMonth: 6, span: '42 天—6 月' },
  { key: 'S6', name: '6 — 12 月龄', fromMonth: 6, toMonth: 12, span: '6—12 月' },
  { key: 'S7', name: '12 — 24 月龄', fromMonth: 12, toMonth: 24, span: '12—24 月' },
  { key: 'S8', name: '24 — 36 月龄', fromMonth: 24, toMonth: 36, span: '24—36 月' },
];

export type StagePick =
  | { kind: 'stage'; stage: StageKey; age: MonthAge }
  | { kind: 'newborn'; stage: null; age: MonthAge }
  | { kind: 'over'; stage: null; age: MonthAge }
  | { kind: 'unknown'; stage: null; age: MonthAge };

/**
 * 定位当前阶段。
 * - 42 天以内 → 'newborn'：这里只做指路（去新生儿模块），不重复它的内容。
 * - 36 月龄以上 → 'over'：本模块只到 3 岁，之后交给幼儿园与儿保。
 */
export function pickStage(bornAt: string, today: YMD): StagePick {
  const age = monthAgeOf(bornAt, today);
  if (age.invalid) return { kind: 'unknown', stage: null, age: age };
  if (age.totalDays < S5_START_DAYS) return { kind: 'newborn', stage: null, age: age };
  if (age.months >= 36) return { kind: 'over', stage: null, age: age };
  for (let i = 0; i < STAGE_SPANS.length; i++) {
    const s = STAGE_SPANS[i];
    if (age.months >= s.fromMonth && age.months < s.toMonth) return { kind: 'stage', stage: s.key, age: age };
  }
  return { kind: 'over', stage: null, age: age };
}

/** 月龄人话：4 月 12 天 */
export function ageLabel(age: MonthAge): string {
  if (age.invalid) return '未登记出生日期';
  if (age.months < 1) return age.totalDays + ' 天';
  // 整月时不必带「0 天」，标题栏更干净
  if (age.days === 0) return age.months + ' 月龄';
  return age.months + ' 月 ' + age.days + ' 天';
}

/** 下一阶段开始的日期（用于「还有几天」提醒） */
export function nextStageDate(bornAt: string, stage: StageKey): YMD | null {
  const birth = (bornAt || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return null;
  const target = STAGE_SPANS.filter(function (s) {
    return s.key === stage;
  })[0];
  if (!target) return null;
  if (target.toMonth >= 36) return null;
  return addDays(addMonths(birth, target.toMonth), 0);
}
