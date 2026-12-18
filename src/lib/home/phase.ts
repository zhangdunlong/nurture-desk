/**
 * 首页阶段判定：孕期 / 产褥期（产后 42 天内）/ 婴儿期。
 *
 * 为什么单独抽一层：
 *  - 首页原来把「孕期第几周、距预产期几天、下次产检」写死在模板里，一旦有了出生记录
 *    或者把预览日期挪到产后，页面还在报孕周 —— 阶段判断散在五个地方，改一处漏四处。
 *  - 判据只认客观数据：有没有出生记录、出生到今天多少天、预产期到了没。
 *    不猜「用户可能已经生了」这种状态，猜错比不猜更糟。
 *
 * 口径：
 *  - 产后第 N 天按「分娩当天 = 第 1 天」计，与分娩产褥页一致；所以 42 天产褥期的
 *    最后一天是分娩日 + 41 天。
 *  - 没有真实出生记录、但预览日期已经过了预产期时，按预产期「预演」产后视图，
 *    并全程标注 `demo`，避免把预演的日龄当成真实记录。
 */
import { addDays, diffDays } from '../date';
import { gestationOf } from '../derive';
import { ageLabel, monthAgeOf, type MonthAge } from '../growth/core';
import type { Profile } from '../../data/db';

export type HomePhaseKind = 'pregnancy' | 'postpartum' | 'infant';

/** 产褥期 42 天（分娩当日记第 1 天） */
export const PUERPERIUM_DAYS = 42;
/** 42 天复查窗口：42 天前后各一周都算，不逼着当天去 */
export const CHECKUP_FROM = 35;
export const CHECKUP_TO = 49;

export interface HomePhaseInput {
  /** 真实出生记录（出生信息优先于分娩记录），没有就传空 */
  bornAt?: string;
  /** 预产期，用于没登记出生时按预演推算 */
  edd?: string;
  today: string;
  previewDate?: string | null;
}

export interface HomePhase {
  kind: HomePhaseKind;
  /** 没有真实出生记录、按预产期预演出来的产后视图 */
  demo: boolean;
  /** 生效的出生日；孕期为空 */
  bornAt: string;
  /** 产后第几天：分娩当天 = 1；孕期 = 0 */
  postDay: number;
  /** 距产褥期结束还有几天，负数表示已过 */
  toEnd: number;
  /** 产后第几周（1~6） */
  week: number;
  age: MonthAge;
  /** 42 天复查窗口状态：还没到 / 正好在窗口 / 已经过了 */
  checkup: 'before' | 'due' | 'late' | '';
  /** 首页 hero 眉标；孕期返回空，由页面用孕周自己拼 */
  label: string;
  /** 首页 hero 副说明 */
  note: string;
}

const EMPTY_AGE: MonthAge = { months: 0, days: 0, totalDays: 0, invalid: true };

function isYMD(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function ymd(s?: string | null): string {
  const v = (s || '').slice(0, 10);
  return isYMD(v) ? v : '';
}

export function homePhase(input: HomePhaseInput): HomePhase {
  const today = ymd(input.today);
  const real = ymd(input.bornAt);
  const edd = ymd(input.edd);
  const preview = ymd(input.previewDate);

  let bornAt = real;
  let demo = false;

  /* 预览日期被挪回出生之前：按孕期显示。不这么处理的话，产后第 N 天会算出负数，
     首页会出现「产后第 -3 天」这种没人能看懂的东西。 */
  if (bornAt && today && diffDays(bornAt, today) < 0) bornAt = '';

  /* 没登记过出生、但预览已过预产期 → 按预产期预演。真实记录存在时不预演，
     否则预览一挪到预产期之后就分不清是真实日龄还是猜的。 */
  if (!bornAt && !real && edd && preview && diffDays(edd, preview) >= 0) {
    bornAt = edd;
    demo = true;
  }

  if (!bornAt) {
    return {
      kind: 'pregnancy',
      demo: false,
      bornAt: '',
      postDay: 0,
      toEnd: PUERPERIUM_DAYS,
      week: 0,
      age: EMPTY_AGE,
      checkup: '',
      label: '',
      note: '',
    };
  }

  const postDay = diffDays(bornAt, today) + 1;
  const toEnd = PUERPERIUM_DAYS - postDay;
  const week = Math.min(6, Math.max(1, Math.ceil(postDay / 7)));
  const age = monthAgeOf(bornAt, today);
  const checkup = postDay < CHECKUP_FROM ? 'before' : postDay <= CHECKUP_TO ? 'due' : 'late';
  const tail = demo ? '（按预产期预演，不是真实记录）' : '';

  if (postDay <= PUERPERIUM_DAYS) {
    return {
      kind: 'postpartum',
      demo,
      bornAt,
      postDay,
      toEnd,
      week,
      age,
      checkup,
      label: '产褥期 · 第 ' + week + ' 周',
      note:
        '宝宝出生第 ' + postDay + ' 天 · ' +
        (toEnd > 0 ? '距 42 天还有 ' + toEnd + ' 天' : '42 天产褥期今天结束') +
        tail,
    };
  }

  return {
    kind: 'infant',
    demo,
    bornAt,
    postDay,
    toEnd,
    week,
    age,
    checkup,
    label: '婴儿期 · ' + ageLabel(age),
    note: '出生第 ' + age.totalDays + ' 天 · 出生日 ' + bornAt.replace(/-/g, '.') + tail,
  };
}

/** 当前宝宝的真实出生日：与 store 的 birthOf 同口径（多宝取 activeBaby，单宝宝走 nbBirth，最后兜底分娩记录）。 */
export function realBornAtOfProfile(p: Profile): string {
  const list = p.babies;
  let active: { birth?: { bornAt?: string } } | null = null;
  if (list && list.length) {
    const id = p.activeBabyId || list[0].id;
    active = list[0];
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        active = list[i];
        break;
      }
    }
  }
  const b = active ? active.birth && active.birth.bornAt : p.nbBirth && p.nbBirth.bornAt;
  const v = ymd(b) || ymd(p.birth && p.birth.at);
  return v;
}

/**
 * 首页 / 快捷记录 / 时间轴共用的阶段判定：直接吃 store 的 profile + 日期，
 * 统一走 `homePhase`，不要在页面里各拼一套 bornAt / edd。
 */
export function homePhaseOfProfile(
  profile: Profile,
  today: string,
  realToday: string,
  previewDate?: string | null
): HomePhase {
  const born = realBornAtOfProfile(profile);
  let edd = '';
  if (!born && /^\d{4}-\d{2}-\d{2}$/.test(profile.lmp || '')) {
    try {
      edd = gestationOf(profile, realToday || today).edd || '';
    } catch {
      edd = '';
    }
  }
  return homePhase({ bornAt: born, edd: edd, today: today, previewDate: previewDate || null });
}

/** 42 天复查窗口的人话（首页只用来做一行提示，详细卡片在分娩产褥页） */
export function checkupHint(ph: HomePhase): string {
  if (ph.kind === 'pregnancy') return '';
  if (ph.checkup === 'before') return '距 42 天复查还有 ' + (CHECKUP_FROM - ph.postDay) + ' 天';
  if (ph.checkup === 'due') return '现在正是 42 天复查窗口';
  return '42 天复查已过，尽快补上';
}

/**
 * 短版本，给三宫格那种窄格子用。
 * 长句在 1/3 屏宽里会折成两行，把同一排的三个格子撑成不同高度。
 */
export function checkupShort(ph: HomePhase): string {
  if (ph.kind === 'pregnancy') return '';
  if (ph.checkup === 'before') return '距复查 ' + (CHECKUP_FROM - ph.postDay) + ' 天';
  if (ph.checkup === 'due') return '复查窗口内';
  return '复查已过';
}

/** 婴儿期本月进度（用于首页圆环）：本月已过天数 / 本月天数 */
export function monthProgress(ph: HomePhase): number {
  if (ph.kind !== 'infant' || ph.age.invalid) return 0;
  const p = ph.age.days / 30;
  return Math.max(0, Math.min(1, p));
}

/** 产褥期进度：产后第几天 / 42 */
export function puerperiumProgress(ph: HomePhase): number {
  if (ph.kind !== 'postpartum') return 0;
  return Math.max(0, Math.min(1, ph.postDay / PUERPERIUM_DAYS));
}

/** 产褥期结束日（用于提示「还有几天」时做日期换算） */
export function puerperiumEnd(bornAt: string): string {
  const b = ymd(bornAt);
  return b ? addDays(b, PUERPERIUM_DAYS - 1) : '';
}
