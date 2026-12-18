/**
 * 「讲过了」「收藏」这两笔记录的形状与统计。
 *
 * 为什么放在 lib 而不写在 store 里：同一篇讲了两遍怎么算、取消收藏算不算删、
 * 收藏重复同步过来怎么办 —— 这些都是口径问题，是纯函数，可以单测；
 * store 只负责写事件。两者分开，以后改界面（加个「再讲一遍」按钮）不会动到数据口径。
 *
 * 事件类型沿用全站约定（见 data/store.ts 的 appointmentsOf）：
 *  - 讲过一次就追加一条 story_told，不合并 —— 「讲过几次」本身就是家长想知道的信息；
 *  - 收藏用「写一条 / 软删那条」的开关式写法，和 node_done 一致，
 *    这样取消收藏也会同步到另一半手机上，而不是只在本机消失。
 *
 * 2026-12 故事升级：讲述统计按「事件日期」累计（days），不再只看 last。
 * 旧实现「last === today」只能回答「最近一次是不是今天」，同一篇今天讲两遍、
 * 或今天讲完昨天又讲，都算不准；而且不能拿最后一次日期反推整段历史。
 * 收藏口径不变：仍是家庭共享，不按宝宝拆。
 */
import type { Ev } from '../../data/db';

/** 结构上只要求这几个字段：单测里可以造最简对象，不必凑齐整条 Ev */
export type StoryEv = Pick<Ev, 'type' | 'at' | 'deletedAt'> & { payload?: Record<string, unknown> };

export const STORY_TOLD = 'story_told';
export const STORY_FAV = 'story_fav';

export interface Told {
  /** 一共讲过几次（有效事件，按天累计） */
  n: number;
  /** 最近一次是哪天（YYYY-MM-DD），仅作历史展示 */
  last: string;
  /** 每一天各讲了几次：days['2026-12-19'] = 2 表示当天讲了两遍 */
  days: Record<string, number>;
}

function idOf(e: StoryEv): string {
  const id = e.payload && e.payload.id;
  return typeof id === 'string' ? id.trim() : '';
}

/** 事件上的日期（取前 10 位）。非法日期返回空串 —— 异常记录直接跳过，不污染统计 */
function dayOf(e: StoryEv): string {
  const d = String(e.at || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
}

/** 每篇的讲述统计。按事件日期过滤软删与异常记录，同步乱序也只认日期本身。 */
export function toldOf(evs: StoryEv[]): Record<string, Told> {
  const out: Record<string, Told> = {};
  evs.forEach(function (e) {
    if (e.deletedAt || e.type !== STORY_TOLD) return;
    const id = idOf(e);
    if (!id) return;
    const day = dayOf(e);
    if (!day) return;
    const prev = out[id];
    if (!prev) {
      const days: Record<string, number> = {};
      days[day] = 1;
      out[id] = { n: 1, last: day, days: days };
      return;
    }
    prev.n += 1;
    prev.days[day] = (prev.days[day] || 0) + 1;
    // 备份导入或双亲同步会打乱事件顺序，取最大值而不是「最后一条」
    if (day > prev.last) prev.last = day;
  });
  return out;
}

/** 某一篇在某一天实际讲了几次（0 = 当天没讲过） */
export function dayCount(told: Record<string, Told>, id: string, ymd: string): number {
  const hit = told[id];
  return hit && hit.days && hit.days[ymd] ? hit.days[ymd] : 0;
}

/** 当天讲过的篇数 / 总次数：同一篇讲两遍显示「1 篇 · 2 次」 */
export function tallyOn(told: Record<string, Told>, ymd: string): { stories: number; times: number } {
  let stories = 0;
  let times = 0;
  Object.keys(told).forEach(function (id) {
    const n = dayCount(told, id, ymd);
    if (n > 0) {
      stories += 1;
      times += n;
    }
  });
  return { stories: stories, times: times };
}

/** 收藏的 id，按第一次收藏的先后排；重复收藏（两台设备各存一份）只留一个。 */
export function favIds(evs: StoryEv[]): string[] {
  const first: Record<string, string> = {};
  evs.forEach(function (e) {
    if (e.deletedAt || e.type !== STORY_FAV) return;
    const id = idOf(e);
    if (!id) return;
    const at = String(e.at || '');
    if (!first[id] || at < first[id]) first[id] = at;
  });
  return Object.keys(first).sort(function (a, b) {
    return first[a] < first[b] ? -1 : first[a] > first[b] ? 1 : 0;
  });
}

/** 今天已经讲过这一篇了吗：按事件日期判断，昨天讲过不算今天 */
export function toldToday(told: Record<string, Told>, id: string, today: string): boolean {
  return dayCount(told, id, today) > 0;
}
