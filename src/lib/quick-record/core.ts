/**
 * 首页 / 时间轴共用的快捷记录：纯函数与文案表。
 *
 * 数据写入仍然走 store 的 addEvent + toastSaved，不另建记录库；
 * 这里只放「按阶段选哪四项」「计时/间隔/校验怎么算」这类可单测的口径。
 */
import type { HomePhaseKind } from '../home/phase';
import type { FetalDraft } from '../fetal/core';

export type QuickKind =
  | 'fetal'
  | 'contraction'
  | 'weight'
  | 'bp'
  | 'lochia'
  | 'temp'
  | 'mood'
  | 'feed'
  | 'sleep'
  | 'diaper'
  | 'babyWeight';

export type SleepDraftKind = 'nap' | 'night';

export interface QuickDraft {
  /** 本轮胎动计数草稿（收起保留，保存后清空；只在本机按范围持久化） */
  fetal?: FetalDraft | null;
  /** 宫缩计时开始时刻（epoch ms）；null/undefined 表示没在计时 */
  contraction?: number | null;
  /** 睡眠计时（按真实开始时刻恢复） */
  sleep?: { startAt: string; kind: SleepDraftKind } | null;
}

export interface QuickMeta {
  /** 四格上的短标签 */
  label: string;
  /** 打开面板后的标题与按钮 aria-label */
  title: string;
  icon: string;
  tone: string;
  /** 面板顶部说明（写清对象与阶段，避免把妈妈和宝宝记混） */
  intro: string;
}

export const QUICK_SETS: Record<HomePhaseKind, QuickKind[]> = {
  pregnancy: ['fetal', 'contraction', 'weight', 'bp'],
  postpartum: ['lochia', 'temp', 'mood', 'feed'],
  infant: ['feed', 'sleep', 'diaper', 'babyWeight'],
};

export const QUICK_META: Record<QuickKind, QuickMeta> = {
  fetal: {
    label: '胎动',
    title: '胎动计数',
    icon: 'heart',
    tone: 'rose',
    intro: '孕期 · 妈妈记录 · 点一次记一次，自动计时；连续动作合并后的有效次数只作参考',
  },
  contraction: {
    label: '宫缩',
    title: '宫缩计时',
    icon: 'timer',
    tone: 'iris',
    intro: '孕期 · 妈妈记录 · 点开始才计时，结束记录时长与间隔',
  },
  weight: {
    label: '体重',
    title: '记一次体重',
    icon: 'scale',
    tone: 'sage',
    intro: '孕期 · 妈妈体重（kg）· 单位 kg',
  },
  bp: {
    label: '血压',
    title: '记一次血压',
    icon: 'activity',
    tone: 'iris',
    intro: '孕期 · 妈妈血压（mmHg）· 收缩压 / 舒张压',
  },
  lochia: {
    label: '恶露',
    title: '记录恶露',
    icon: 'drop',
    tone: 'iris',
    intro: '产褥期 · 妈妈记录 · 颜色与量',
  },
  temp: {
    label: '体温',
    title: '记体温',
    icon: 'activity',
    tone: 'rose',
    intro: '产褥期 · 妈妈体温（℃）· 腋温',
  },
  mood: {
    label: '心情',
    title: '记心情',
    icon: 'heart',
    tone: 'rose',
    intro: '产褥期 · 妈妈自评 · 只做情绪记录，不是量表',
  },
  feed: {
    label: '喂养',
    title: '记一次喂养',
    icon: 'baby',
    tone: '',
    intro: '宝宝 · 与「喂养」页同一份记录：含接、拍嗝、饥饿信号都会写入',
  },
  sleep: {
    label: '睡眠',
    title: '记睡眠',
    icon: 'moon',
    tone: 'iris',
    intro: '宝宝 · 睡眠计时或补记一段',
  },
  diaper: {
    label: '尿便',
    title: '记尿便',
    icon: 'drop',
    tone: 'blue',
    intro: '宝宝 · 今日尿或便（颜色会一并记录）',
  },
  babyWeight: {
    label: '体重',
    title: '记宝宝体重',
    icon: 'scale',
    tone: 'sage',
    intro: '宝宝体重（g）· 与妈妈体重分开记录',
  },
};

/** 未完成草稿按「账号 + 当前宝宝 + 阶段」隔离，切换后互不相见。 */
export function quickScopeKey(username: string, babyKey: string, phase: HomePhaseKind): string {
  return (username || '_local') + '|' + (babyKey || 'single') + '|' + phase;
}

export function clampFetal(n: number): number {
  const v = Math.floor(Number(n) || 0);
  return v < 0 ? 0 : v > 9999 ? 9999 : v;
}

export function elapsedSeconds(startMs: number, nowMs: number): number {
  if (!startMs || !isFinite(startMs)) return 0;
  return Math.max(0, Math.floor((nowMs - startMs) / 1000));
}

/** 语气：宫缩 / 睡眠计时用 m:ss，长于一小时补小时位。 */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = function (x: number): string {
    return x < 10 ? '0' + x : String(x);
  };
  return h > 0 ? p(h) + ':' + p(m) + ':' + p(r) : p(m) + ':' + p(r);
}

/** 距上一次宫缩结束超过整分钟才写间隔；不足 1 分钟当没有（同一次误点两下）。 */
export function contractionGapMin(startAtMs: number, prevEndAt?: string | null): number | undefined {
  if (!prevEndAt) return undefined;
  const t = new Date(prevEndAt).getTime();
  if (!isFinite(t)) return undefined;
  const min = Math.floor((startAtMs - t) / 60000);
  return min > 0 ? min : undefined;
}

export function sleepMinutes(startAt: string, endAt: string): number {
  const a = new Date(startAt).getTime();
  const b = new Date(endAt).getTime();
  if (!isFinite(a) || !isFinite(b) || b <= a) return 0;
  return Math.max(1, Math.round((b - a) / 60000));
}

export type SleepRangeResult =
  | { ok: true; at: string; endAt: string; min: number }
  | { ok: false; err: string };

/** 补记睡眠：只接受 HH:MM，结束必须晚于开始（与 NbSleep 同口径）。 */
export function parseSleepRange(from: string, to: string, today: string): SleepRangeResult {
  if (!/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) {
    return { ok: false, err: '请填完整的起止时间' };
  }
  if (to <= from) return { ok: false, err: '结束时间要晚于开始时间' };
  const a = today + 'T' + from;
  const b = today + 'T' + to;
  const min = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
  if (!(min > 0)) return { ok: false, err: '请填完整的起止时间' };
  return { ok: true, at: a, endAt: b, min: min };
}

/** 尿便选项：与 NbDiaper 的颜色表保持一致（含异常色提示）。 */
export const STOOL_COLORS: { key: string; label: string; cls: string }[] = [
  { key: 'meconium', label: '墨绿（胎便）', cls: 'sw-meconium' },
  { key: 'transitional', label: '黄绿（过渡）', cls: 'sw-transitional' },
  { key: 'yellow', label: '金黄（母乳便）', cls: 'sw-yellow' },
  { key: 'green', label: '绿色', cls: 'sw-green' },
  { key: 'pale', label: '灰白（异常）', cls: 'sw-pale' },
  { key: 'bloody', label: '带血', cls: 'sw-bloody' },
];

export type FeedMethodInput = 'breast' | 'bottle' | 'mixed';

export interface FeedFormInput {
  method: FeedMethodInput;
  leftMin: number;
  rightMin: number;
  volumeMl: number;
  latch: 'good' | 'fair' | 'poor';
  cues: string[];
  burped: boolean;
}

export interface FeedPayload {
  payload: Record<string, unknown>;
  note?: string;
  /** 用于提示条的短标签，如「亲喂 · 左 12 / 右 8 分」 */
  label: string;
}

/**
 * 喂养表单 → nb_feed 事件体：与 NbFeed 的正式保存同字段（method / side / 左右分钟 /
 * 瓶喂量 / 含接 / 拍嗝 / 饥饿信号），不把正式流程缩成单一瓶喂量。
 */
export function buildFeedPayload(input: FeedFormInput): { ok: true; data: FeedPayload } | { ok: false; err: string } {
  const l = Math.max(0, Math.round(Number(input.leftMin) || 0));
  const r = Math.max(0, Math.round(Number(input.rightMin) || 0));
  const vol = Math.max(0, Math.round(Number(input.volumeMl) || 0));
  if (input.method === 'bottle' && vol <= 0) return { ok: false, err: '瓶喂请填写奶量（ml）' };
  if (input.method !== 'bottle' && l + r <= 0 && vol <= 0) return { ok: false, err: '请填左侧/右侧分钟数，或补充瓶喂量' };
  if (vol > 1000) return { ok: false, err: '单次奶量看起来过大，请确认单位是 ml' };
  const method = input.method === 'bottle' ? 'formula' : vol > 0 ? 'mixed' : 'breast';
  const side = l > 0 && r > 0 ? 'both' : l > 0 ? 'L' : r > 0 ? 'R' : '';
  const payload: Record<string, unknown> = {
    method: method,
    ...(side ? { side: side } : {}),
    leftMin: l,
    rightMin: r,
    ...(vol > 0 ? { volumeMl: vol } : {}),
    burped: Boolean(input.burped),
    latch: input.latch,
    cues: input.cues.slice(),
  };
  let label = '';
  if (method === 'breast') label = '亲喂 · 左 ' + l + ' / 右 ' + r + ' 分';
  else if (method === 'mixed') label = '混合 · ' + vol + ' ml';
  else label = '瓶喂 · ' + vol + ' ml';
  const note = l + r > 0 ? '左 ' + l + ' 分 / 右 ' + r + ' 分' : undefined;
  return { ok: true, data: { payload: payload, note: note, label: label } };
}
