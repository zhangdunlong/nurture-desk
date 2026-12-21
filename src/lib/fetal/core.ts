/**
 * 胎动计数：纯函数与口径。
 *
 * 交互与记录方式参照常用孕期 App 的「数胎动」模块：早/中/晚各数 1 小时、
 * 大圆「开始 / 停止」、60:00 倒计时、宝宝动一下点一下、同一轮里区分
 * 「实际点击」和「胎动次数（有效次数，连续动作 5 分钟内合并为 1 次）」、
 * 按轮次列出「开始时间 / 胎动次数 / 实际点击」，并给出 12 小时胎动数与预测胎动。
 *
 * 但**不写任何绝对次数门槛**：
 *   - 本站知识库（k-fetal-movement）反复强调「只和自己平日比」，不设「<4 次/小时」这类统一切点；
 *   - 因此这里只做计数、计时与自身历史汇总，不给“异常/警告”判定；
 *   - 12 小时胎动数 / 预测胎动只是按常见公式的参考估算，界面注明不设合格线、
 *     具体数法以产检医院要求为准。
 *
 * 数据仍写 fetal_movement 事件，payload.count 保持原样（实际点击）；新增字段（effective / durationSec /
 * period / windowMin 等）均为可选，老数据只有 count 也能照常统计与显示（有效次数按 count 计）。
 */
import type { Ev } from '../../data/db';
import { addDays, ymdOf } from '../date';

export type FetalPeriod = 'morning' | 'noon' | 'evening';
export const FETAL_PERIODS: FetalPeriod[] = ['morning', 'noon', 'evening'];
export const FETAL_PERIOD_LABEL: Record<FetalPeriod, string> = {
  morning: '早上',
  noon: '中午',
  evening: '晚上',
};

export type FetalWindowMin = 0 | 30 | 60;
export const FETAL_WINDOWS: FetalWindowMin[] = [0, 30, 60];
export const FETAL_WINDOW_LABEL: Record<FetalWindowMin, string> = {
  0: '不限时',
  30: '30 分钟',
  60: '1 小时',
};

/** 连续动作合并的参考间隔：间隔不超过 5 分钟按同一串连续动作估算 */
export const FETAL_MERGE_GAP_MIN = 5;
export const FETAL_MERGE_GAP_MS = FETAL_MERGE_GAP_MIN * 60 * 1000;

export interface FetalDraft {
  /** 本轮原始点击次数 */
  count: number;
  /** 连续动作合并后的估计有效次数（仅参考） */
  effective: number;
  /** 本轮第一次点击时刻（epoch ms）；null 表示尚未开始 */
  startAt: number | null;
  /** 最近一次点击时刻（epoch ms） */
  lastAt: number | null;
  /** 本轮时段：早 / 中 / 晚 */
  period: FetalPeriod;
  /** 计时窗口：0 不限时 / 30 分钟 / 1 小时 */
  windowMin: FetalWindowMin;
}

export function clampFetalCount(n: number): number {
  const v = Math.floor(Number(n) || 0);
  return v < 0 ? 0 : v > 9999 ? 9999 : v;
}

export function isFetalPeriod(v: unknown): v is FetalPeriod {
  return v === 'morning' || v === 'noon' || v === 'evening';
}

export function isFetalWindowMin(v: unknown): v is FetalWindowMin {
  return v === 0 || v === 30 || v === 60;
}

/** 按本地小时自动给时段默认值：5–10 早、11–16 中、其余晚 */
export function fetalPeriodFromHour(hour: number): FetalPeriod {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 17) return 'noon';
  return 'evening';
}

export function fetalPeriodOf(ms: number): FetalPeriod {
  const d = new Date(ms);
  return fetalPeriodFromHour(isFinite(d.getTime()) ? d.getHours() : 12);
}

/** 默认按「1 小时」数一轮（与常见数胎动流程一致，倒计时从 60:00 开始） */
export const FETAL_DEFAULT_WINDOW: FetalWindowMin = 60;

export function emptyFetalDraft(nowMs: number = Date.now()): FetalDraft {
  return {
    count: 0,
    effective: 0,
    startAt: null,
    lastAt: null,
    period: fetalPeriodOf(nowMs),
    windowMin: FETAL_DEFAULT_WINDOW,
  };
}

/** 点大圆「开始」：记下本轮开始时刻，倒计时开始走；尚未点过时不重置已有计数与时段 */
export function startFetalDraft(d: FetalDraft, nowMs: number): FetalDraft {
  if (d.startAt && isFinite(d.startAt) && d.startAt > 0) return d;
  return {
    count: clampFetalCount(d.count),
    effective: clampFetalCount(d.effective),
    startAt: nowMs,
    lastAt: d.lastAt,
    period: isFetalPeriod(d.period) ? d.period : fetalPeriodOf(nowMs),
    windowMin: isFetalWindowMin(d.windowMin) ? d.windowMin : FETAL_DEFAULT_WINDOW,
  };
}

/**
 * 从本机持久化里恢复草稿：只接受结构完整、次数 > 0 的记录；
 * 旧版本 / 被改坏的字段一律回落默认值，不抛出异常。
 */
export function normalizeFetalDraft(raw: unknown): FetalDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const count = clampFetalCount(Number(r.count));
  const startAt = typeof r.startAt === 'number' && isFinite(r.startAt) && r.startAt > 0 ? r.startAt : null;
  /* 允许「已经点了开始、还没点第一下」的 0 次草稿续接；既没次数也没开始的空草稿不恢复 */
  if (count <= 0 && startAt === null) return null;
  const effNum = Number(r.effective);
  const effective =
    count <= 0 ? 0 : isFinite(effNum) && effNum >= 1 ? Math.min(count, Math.floor(effNum)) : count;
  const lastAt = typeof r.lastAt === 'number' && isFinite(r.lastAt) && r.lastAt > 0 ? r.lastAt : null;
  const period = isFetalPeriod(r.period) ? r.period : fetalPeriodOf(startAt || Date.now());
  const windowMin = isFetalWindowMin(r.windowMin) ? r.windowMin : FETAL_DEFAULT_WINDOW;
  return { count: count, effective: effective, startAt: startAt, lastAt: lastAt, period: period, windowMin: windowMin };
}

/** 记一次：第一次点击自动开始计时；与上一击间隔超过 5 分钟才算新的有效胎动 */
export function tapFetalDraft(d: FetalDraft, nowMs: number): FetalDraft {
  const count = clampFetalCount(d.count + 1);
  if (count === d.count) return d;
  const last = d.lastAt;
  const newGroup =
    d.count === 0 || last === null || !isFinite(last) || nowMs < last || nowMs - last > FETAL_MERGE_GAP_MS;
  const effBase = Math.max(0, Math.floor(Number(d.effective) || 0));
  /* 已点「开始」时保留那个开始时刻；直接点「记一次」则自动以这一下为开始 */
  const startAt = d.startAt !== null && isFinite(d.startAt) && d.startAt > 0 ? d.startAt : nowMs;
  return {
    count: count,
    effective: Math.min(count, effBase + (newGroup ? 1 : 0)),
    startAt: startAt,
    lastAt: nowMs,
    period: d.period,
    windowMin: d.windowMin,
  };
}

/** 减一次：清零时把本轮计时一起归零；有效次数不超过剩余原始次数 */
export function untapFetalDraft(d: FetalDraft): FetalDraft {
  if (d.count <= 0) return d;
  const count = clampFetalCount(d.count - 1);
  if (count === 0) {
    return { ...d, count: 0, effective: 0, startAt: null, lastAt: null };
  }
  const eff = Math.max(1, Math.min(Math.floor(Number(d.effective) || count), count));
  return { ...d, count: count, effective: eff };
}

export function setFetalPeriod(d: FetalDraft, period: FetalPeriod): FetalDraft {
  return d.period === period ? d : { ...d, period: period };
}

export function setFetalWindow(d: FetalDraft, windowMin: FetalWindowMin): FetalDraft {
  return d.windowMin === windowMin ? d : { ...d, windowMin: windowMin };
}

export function fetalElapsedSec(d: { startAt: number | null }, nowMs: number): number {
  if (!d.startAt || !isFinite(d.startAt)) return 0;
  return Math.max(0, Math.floor((nowMs - d.startAt) / 1000));
}

export function fetalWindowReached(d: Pick<FetalDraft, 'startAt' | 'windowMin'>, nowMs: number): boolean {
  if (!d.windowMin) return false;
  return fetalElapsedSec(d, nowMs) >= d.windowMin * 60;
}

export function fetalWindowRemainSec(d: Pick<FetalDraft, 'startAt' | 'windowMin'>, nowMs: number): number | null {
  if (!d.windowMin) return null;
  return Math.max(0, d.windowMin * 60 - fetalElapsedSec(d, nowMs));
}

/** 计时显示：不足一小时 m:ss，超过一小时 h:mm:ss（与宫缩 / 睡眠计时同格式） */
export function formatFetalClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = function (x: number): string {
    return x < 10 ? '0' + x : String(x);
  };
  return h > 0 ? p(h) + ':' + p(m) + ':' + p(r) : p(m) + ':' + p(r);
}

/** 剩余时间倒计时：始终 mm:ss（1 小时窗口显示 60:00，不写成 01:00:00） */
export function formatFetalRemain(sec: number): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return (m < 10 ? '0' + m : String(m)) + ':' + (r < 10 ? '0' + r : String(r));
}

export function formatFetalDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  if (s < 60) return s + ' 秒';
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ' 分' + (r ? ' ' + r + ' 秒' : '');
}

/** 保存一轮时的 payload：保留 count，附加有效次数 / 时长 / 时段 / 窗口（均可选兼容） */
export function buildFetalPayload(d: FetalDraft, nowMs: number): Record<string, unknown> {
  const count = clampFetalCount(d.count);
  const effective = Math.max(1, Math.min(count || 1, Math.floor(Number(d.effective) || count || 1)));
  const payload: Record<string, unknown> = { count: count, effective: effective };
  const dur = fetalElapsedSec(d, nowMs);
  if (dur > 0) payload.durationSec = dur;
  if (isFetalPeriod(d.period)) payload.period = d.period;
  if (d.windowMin > 0) payload.windowMin = d.windowMin;
  return payload;
}

/** 保存时刻：从第一次点击开始算本轮；异常（未来时间）回落到保存时刻 */
export function fetalSessionAtMs(d: Pick<FetalDraft, 'startAt'>, nowMs: number): number {
  return d.startAt && isFinite(d.startAt) && d.startAt > 0 && d.startAt <= nowMs ? d.startAt : nowMs;
}

/* ============================ 补记 ============================ */

export type FetalBackfillResult =
  | { ok: true; at: string; count: number; period: FetalPeriod; payload: Record<string, unknown> }
  | { ok: false; err: string };

/** 补记一轮：日期不晚于今天、时间为 HH:MM、次数 1–999；时段按补记时刻自动带出 */
export function buildFetalBackfill(input: {
  date: string;
  time: string;
  count: number;
  today: string;
}): FetalBackfillResult {
  const date = String(input.date || '').trim();
  const time = String(input.time || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    return { ok: false, err: '请填完整的日期和时间' };
  }
  const check = new Date(date + 'T00:00:00');
  if (!isFinite(check.getTime())) return { ok: false, err: '请填完整的日期和时间' };
  const y = check.getFullYear();
  const m = check.getMonth() + 1;
  const d = check.getDate();
  const back = y + '-' + (m < 10 ? '0' + m : String(m)) + '-' + (d < 10 ? '0' + d : String(d));
  if (back !== date) return { ok: false, err: '请填完整的日期和时间' };
  if (input.today && date > input.today) return { ok: false, err: '补记日期不能晚于今天' };
  const n = Math.floor(Number(input.count));
  if (!isFinite(n) || n < 1 || n > 999) return { ok: false, err: '请填 1–999 之间的次数' };
  const hour = Number(time.slice(0, 2));
  const period = fetalPeriodFromHour(hour);
  return {
    ok: true,
    at: date + 'T' + time,
    count: n,
    period: period,
    payload: { count: n, period: period, backfill: true },
  };
}

/* ============================ 历史与自身基线 ============================ */

export interface FetalEventLike {
  id?: string;
  at: string;
  payload?: unknown;
  deletedAt?: string | null;
}

export interface FetalDayStat {
  date: string;
  sessions: number;
  total: number;
  effectiveTotal: number;
}

export interface FetalSummary {
  /** 今天（用于高亮与文案） */
  today: string;
  /** 近 N 天，从最早到今天 */
  days: FetalDayStat[];
  todaySessions: number;
  todayTotal: number;
  /** 近 N 天里除今天外有记录的天数 */
  pastDays: number;
  /** 那些有记录日的日均总次数（取整）；没有往日记录时为 null */
  baselineAvgTotal: number | null;
  /** 那些有记录日的日均轮数（取整） */
  baselineAvgSessions: number | null;
  /** 单日最高总次数（至少 1，用于柱高归一） */
  maxDayTotal: number;
  /** 近 N 天内总轮数 */
  totalSessions: number;
}

function payloadOf(e: FetalEventLike): Record<string, unknown> {
  return e && e.payload && typeof e.payload === 'object' ? (e.payload as Record<string, unknown>) : {};
}

function countOfEvent(e: FetalEventLike): number | null {
  const n = Number(payloadOf(e).count);
  if (!isFinite(n) || n <= 0) return null;
  const v = Math.floor(n);
  return v > 9999 ? 9999 : v;
}

/** 汇总近 N 天（默认 7 天）的轮数与次数，并给出「自己平日」的日均；老数据只有 count 也能统计 */
export function fetalSummary(events: FetalEventLike[], today: string, windowDays: number = 7): FetalSummary {
  const n = Math.max(1, Math.min(31, Math.floor(Number(windowDays) || 7)));
  const days: FetalDayStat[] = [];
  const index: Record<string, number> = {};
  for (let i = n - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    index[date] = days.length;
    days.push({ date: date, sessions: 0, total: 0, effectiveTotal: 0 });
  }
  const list = events || [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || e.deletedAt) continue;
    const date = ymdOf(String(e.at || ''));
    const at = index[date];
    if (at === undefined) continue;
    const count = countOfEvent(e);
    if (count === null) continue;
    const p = payloadOf(e);
    const effRaw = Number(p.effective);
    const eff =
      isFinite(effRaw) && effRaw >= 1 && effRaw <= count ? Math.floor(effRaw) : count;
    days[at].sessions += 1;
    days[at].total += count;
    days[at].effectiveTotal += eff;
  }
  const todayStat = days[days.length - 1];
  const past = days.slice(0, days.length - 1).filter(function (d) {
    return d.sessions > 0;
  });
  let sumTotal = 0;
  let sumSessions = 0;
  let maxDayTotal = 1;
  let totalSessions = 0;
  days.forEach(function (d) {
    totalSessions += d.sessions;
    if (d.total > maxDayTotal) maxDayTotal = d.total;
  });
  past.forEach(function (d) {
    sumTotal += d.total;
    sumSessions += d.sessions;
  });
  return {
    today: today,
    days: days,
    todaySessions: todayStat ? todayStat.sessions : 0,
    todayTotal: todayStat ? todayStat.total : 0,
    pastDays: past.length,
    baselineAvgTotal: past.length ? Math.round(sumTotal / past.length) : null,
    baselineAvgSessions: past.length ? Math.round(sumSessions / past.length) : null,
    maxDayTotal: maxDayTotal,
    totalSessions: totalSessions,
  };
}

/** 最近记录里的附加说明：时段 · 补记 · 有效约 N 次 · 数了多少（老数据返回空串） */
export function fetalEventTag(e: FetalEventLike): string {
  const p = payloadOf(e);
  const parts: string[] = [];
  if (isFetalPeriod(p.period)) parts.push(FETAL_PERIOD_LABEL[p.period]);
  if (p.backfill === true) parts.push('补记');
  const count = Number(p.count);
  const eff = Number(p.effective);
  if (isFinite(count) && isFinite(eff) && eff >= 1 && eff < count) parts.push('有效约 ' + Math.floor(eff) + ' 次');
  const dur = Number(p.durationSec);
  if (isFinite(dur) && dur >= 1) parts.push('数了 ' + formatFetalDuration(dur));
  return parts.join(' · ');
}

/* ============================ 按轮次与按天汇总（列表 + 12 小时估算） ============================ */

export interface FetalSessionRow {
  id: string;
  at: string;
  /** 开始时间 HH:MM（数据精度到分钟） */
  hm: string;
  /** 胎动次数：连续动作合并后的有效次数 */
  effective: number;
  /** 实际点击次数 */
  clicks: number;
  period: FetalPeriod;
  durationSec: number | null;
  backfill: boolean;
}

export interface FetalDayReport {
  date: string;
  /** 当日各轮，最新在前 */
  rows: FetalSessionRow[];
  rounds: number;
  totalEffective: number;
  totalClicks: number;
  /** 早/中/晚各自有效次数最高的一轮 */
  periodBest: Record<FetalPeriod, number>;
  /** 12 小时胎动数估算 =（早 + 中 + 晚各自最高一轮）× 4；只作参考，不是合格判定 */
  estimated12h: number;
  /** 预测胎动估算 = 今日有效次数和 ÷ 今日轮数 × 12；只作参考 */
  predicted12h: number;
}

function periodOfEvent(e: FetalEventLike, at: string): FetalPeriod {
  const p = payloadOf(e);
  if (isFetalPeriod(p.period)) return p.period;
  const ms = new Date(at).getTime();
  return fetalPeriodOf(isFinite(ms) ? ms : 12 * 3600 * 1000);
}

function effectiveOfEvent(e: FetalEventLike, count: number): number {
  const p = payloadOf(e);
  const effRaw = Number(p.effective);
  return isFinite(effRaw) && effRaw >= 1 && effRaw <= count ? Math.floor(effRaw) : count;
}

/** 某一天的轮次明细与估算；老数据只有 count / 分钟级 at 也能列入（有效次数按 count 计） */
export function fetalDayReport(events: FetalEventLike[], date: string): FetalDayReport {
  const rows: FetalSessionRow[] = [];
  const periodBest: Record<FetalPeriod, number> = { morning: 0, noon: 0, evening: 0 };
  const list = events || [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || e.deletedAt) continue;
    const at = String(e.at || '');
    if (!date || ymdOf(at) !== date) continue;
    const clicks = countOfEvent(e);
    if (clicks === null) continue;
    const p = payloadOf(e);
    const effective = effectiveOfEvent(e, clicks);
    const period = periodOfEvent(e, at);
    const durNum = Number(p.durationSec);
    const durationSec = isFinite(durNum) && durNum > 0 ? Math.floor(durNum) : null;
    rows.push({
      id: String(e.id || at + ':' + i),
      at: at,
      hm: at.length >= 16 ? at.slice(11, 16) : '',
      effective: effective,
      clicks: clicks,
      period: period,
      durationSec: durationSec,
      backfill: p.backfill === true,
    });
    if (effective > periodBest[period]) periodBest[period] = effective;
  }
  rows.sort(function (a, b) {
    return a.at < b.at ? 1 : a.at > b.at ? -1 : 0;
  });
  let totalEffective = 0;
  let totalClicks = 0;
  rows.forEach(function (r) {
    totalEffective += r.effective;
    totalClicks += r.clicks;
  });
  return {
    date: date,
    rows: rows,
    rounds: rows.length,
    totalEffective: totalEffective,
    totalClicks: totalClicks,
    periodBest: periodBest,
    estimated12h: (periodBest.morning + periodBest.noon + periodBest.evening) * 4,
    predicted12h: rows.length ? Math.round((totalEffective / rows.length) * 12) : 0,
  };
}

/** 所有有胎动记录的日期，最新在前 */
export function fetalDayReports(events: FetalEventLike[]): FetalDayReport[] {
  const seen: Record<string, boolean> = {};
  const dates: string[] = [];
  const list = events || [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || e.deletedAt) continue;
    const at = String(e.at || '');
    if (countOfEvent(e) === null) continue;
    const d = ymdOf(at);
    if (!d || seen[d]) continue;
    seen[d] = true;
    dates.push(d);
  }
  dates.sort(function (a, b) {
    return a < b ? 1 : a > b ? -1 : 0;
  });
  return dates.map(function (d) {
    return fetalDayReport(list, d);
  });
}

/** 传 Ev[]（eventsOf 的返回）也满足结构类型 */
export type FetalEvent = Ev;
