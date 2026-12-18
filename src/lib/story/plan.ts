/**
 * 故事单的纯函数：首批、追加、换一批、选下一篇、总时长。
 *
 * 所有函数同一输入给同一结果（不读时间、不读随机数），日期只从传入的 ymd 取。
 * 规则（2026-12 故事升级）：
 *  - 首批：无历史时仍用 dailyPicks 的日期批次当种子；已有实际记录时按记录重新过滤
 *    （同日讲过的剔除，昨天讲过的在候选足够时换掉），不能只把 offset 加一。
 *  - 追加：先排除本轮已排入 + 同日实际讲过的 ID；候选足够时避开昨天实讲；
 *    再优先从未讲过、其次最久没讲过，平局按稳定日期顺序；候选足够时也避开明日基础三篇。
 *  - 同天不足三篇就给剩下的 1–2 篇；没有新候选返回空数组，由界面明确显示
 *    「本段今天已经选完了」，绝不静默重播或自动跨段。
 *  - 主动重听（relistenPicks）可以循环，记录与次数由 marks 保留，不由这里处理。
 */
import { addDays } from '../date';
import { batchCount, charCount, dailyPicks, dayNumber } from './core';
import { dayCount, type Told } from './marks';

export const PER_ROUND = 3;

interface Item {
  id: string;
  paras?: string[];
}

/** 按日期旋转的稳定顺序：同一天固定，换一天才换起点；用来给平局排序 */
function dateRank(pool: Item[], ymd: string): Record<string, number> {
  const n = pool.length;
  const rank: Record<string, number> = {};
  if (!n) return rank;
  const d = ((dayNumber(ymd) % n) + n) % n;
  for (let i = 0; i < n; i++) {
    const item = pool[(i + d) % n];
    if (rank[item.id] === undefined) rank[item.id] = i;
  }
  return rank;
}

/**
 * 排序口径：从未讲过优先；讲过的按最近一次时间从早到晚（最久没讲先讲）；
 * 平局用稳定日期顺序。传给 Array.sort 前复制数组，不改输入。
 */
function rankByHistory<T extends Item>(pool: T[], ymd: string, told: Record<string, Told>, list: T[]): T[] {
  const rank = dateRank(pool, ymd);
  return list.slice().sort(function (a, b) {
    const ta = told[a.id];
    const tb = told[b.id];
    const na = !ta || ta.n === 0;
    const nb = !tb || tb.n === 0;
    if (na !== nb) return na ? -1 : 1;
    if (!na && !nb) {
      const la = ta.last || '';
      const lb = tb.last || '';
      if (la !== lb) return la < lb ? -1 : 1;
    }
    return (rank[a.id] || 0) - (rank[b.id] || 0);
  });
}

/**
 * 追加候选（内部通用）：先排除本轮已排入与同日实讲；
 * 候选足够时避开昨天实讲；候选足够时再避开明日基础三篇。
 */
function pickNext<T extends Item>(
  pool: T[],
  ymd: string,
  told: Record<string, Told>,
  excludedIds: string[],
  count: number
): T[] {
  if (!pool.length || count <= 0) return [];
  const excluded: Record<string, true> = {};
  excludedIds.forEach(function (id) {
    excluded[id] = true;
  });
  const remaining = pool.filter(function (st) {
    return !excluded[st.id] && dayCount(told, st.id, ymd) === 0;
  });
  if (!remaining.length) return [];
  const prev = addDays(ymd, -1);
  const next = addDays(ymd, 1);
  const noYesterday = remaining.filter(function (st) {
    return dayCount(told, st.id, prev) === 0;
  });
  const tomorrowIds: Record<string, true> = {};
  dailyPicks(pool, next, count, 0).forEach(function (st) {
    tomorrowIds[st.id] = true;
  });
  const noBoth = noYesterday.filter(function (st) {
    return !tomorrowIds[st.id];
  });
  /* 「候选足够」按能不能补满这一批算：不够补满就退一步，只避开昨天 */
  const candidates = noBoth.length >= count ? noBoth : noYesterday.length >= count ? noYesterday : remaining;
  return rankByHistory(pool, ymd, told, candidates).slice(0, count);
}

/**
 * 今日首批（默认三篇）。
 * 无任何历史时就是 dailyPicks 的当天基础三篇（保持老用户看到的顺序）；
 * 已有记录时按实际记录过滤：同日讲过的剔除，昨天讲过的在候选足够时换掉；
 * 不够补满再用追加规则补齐。新的一天必须重新走这里，不能沿用昨天的 offset。
 */
export function firstPicks<T extends Item>(pool: T[], ymd: string, told: Record<string, Told>, count: number = PER_ROUND): T[] {
  const n = pool.length;
  if (!n || count <= 0) return [];
  const want = Math.min(count, n);
  const base = dailyPicks(pool, ymd, want, 0);
  const day = ymd;
  const prev = addDays(ymd, -1);
  const baseIds: string[] = [];
  base.forEach(function (st) {
    baseIds.push(st.id);
  });

  /* 同日已讲过的剔除；昨天讲过的先标记，下面统一换 */
  const fresh = base.filter(function (st) {
    return dayCount(told, st.id, day) === 0;
  });
  const good = fresh.filter(function (st) {
    return dayCount(told, st.id, prev) === 0;
  });

  let out = good;
  if (out.length < want) {
    /* 排除所有基础批次里的 id（包括被换掉的），避免把它们又选回来 */
    const exclude = baseIds.concat(
      out.map(function (st) {
        return st.id;
      })
    );
    const fill = pickNext(pool, ymd, told, exclude, want - out.length);
    out = out.concat(fill);
  }
  return out;
}

/**
 * 追加一批（默认三篇）。current 是本轮故事单里已经排入的所有 id。
 * 同一天不足三篇就返回剩余的 1–2 篇；没有新候选返回空数组。
 */
export function appendPicks<T extends Item>(
  pool: T[],
  ymd: string,
  told: Record<string, Told>,
  current: string[],
  count: number = PER_ROUND
): T[] {
  return pickNext(pool, ymd, told, current || [], count);
}

/**
 * 主动重听：用户明确点「再讲一轮」时才调用。
 * 从未讲过的优先，其次最久没讲过的先轮回来；当天次数与历史不动。
 */
export function relistenPicks<T extends Item>(
  pool: T[],
  ymd: string,
  told: Record<string, Told>,
  count: number = PER_ROUND
): T[] {
  if (!pool.length || count <= 0) return [];
  return rankByHistory(pool, ymd, told, pool).slice(0, Math.min(count, pool.length));
}

/**
 * 换一批：只替换尚未开始的候选，不清掉已讲和正在讲的内容。
 * 「已讲」= 同日实际讲过；「正在讲」= 当前篇 cur。
 * 从 batch+1 开始往后找候选（不自动回卷）；走完所有批次给出 exhausted，
 * 由用户明确选择「再讲一轮」重听。
 */
export function replaceUnstarted<T extends Item>(input: {
  pool: T[];
  ymd: string;
  told: Record<string, Told>;
  items: T[];
  cur: string;
  batch: number;
  count?: number;
}): { items: T[]; batch: number; changed: number; exhausted: boolean } {
  const count = input.count || PER_ROUND;
  const items = input.items || [];
  const batches = batchCount(input.pool.length, count);
  const locked: Record<string, true> = {};
  items.forEach(function (st) {
    if (st.id === input.cur || dayCount(input.told, st.id, input.ymd) > 0) locked[st.id] = true;
  });
  const lockedItems = items.filter(function (st) {
    return !!locked[st.id];
  });
  const slots = items.length - lockedItems.length;
  if (slots <= 0) return { items: items, batch: input.batch, changed: 0, exhausted: true };
  if (!input.pool.length || batches <= 0) return { items: items, batch: input.batch, changed: 0, exhausted: true };

  const takenIds: Record<string, true> = {};
  items.forEach(function (st) {
    takenIds[st.id] = true;
  });
  const picked: T[] = [];
  let batch = input.batch;
  for (let i = input.batch + 1; i < batches && picked.length < slots; i++) {
    batch = i;
    const batchItems = dailyPicks(input.pool, input.ymd, count, i);
    for (let j = 0; j < batchItems.length && picked.length < slots; j++) {
      const st = batchItems[j];
      if (locked[st.id] || takenIds[st.id]) continue;
      if (dayCount(input.told, st.id, input.ymd) > 0) continue;
      takenIds[st.id] = true;
      picked.push(st);
    }
  }
  if (!picked.length) {
    return { items: items, batch: input.batch, changed: 0, exhausted: true };
  }
  let pi = 0;
  const out: T[] = [];
  items.forEach(function (st) {
    if (locked[st.id]) out.push(st);
    else if (pi < picked.length) out.push(picked[pi++]);
  });
  return {
    items: out,
    batch: batch,
    changed: picked.length,
    exhausted: picked.length < slots && batch >= batches - 1,
  };
}

/**
 * 一组故事的总时长：正文合计字数 ÷ 200 后统一取整（向上），界面标「约」。
 * 不累加每篇向上取整的分钟数 —— 三篇各 1.2 分钟会被加成 6 分钟，实际只要 4 分钟。
 */
export function planTotalMinutes(stories: Item[]): number {
  if (!stories || !stories.length) return 0;
  let chars = 0;
  stories.forEach(function (st) {
    if (st.paras) chars += charCount(st.paras);
  });
  if (chars <= 0) return 0;
  return Math.max(1, Math.ceil(chars / 200));
}
