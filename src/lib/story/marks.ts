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
 */
import type { Ev } from '../../data/db';

/** 结构上只要求这几个字段：单测里可以造最简对象，不必凑齐整条 Ev */
export type StoryEv = Pick<Ev, 'type' | 'at' | 'deletedAt'> & { payload?: Record<string, unknown> };

export const STORY_TOLD = 'story_told';
export const STORY_FAV = 'story_fav';

export interface Told {
  /** 一共讲过几次 */
  n: number;
  /** 最近一次是哪天（YYYY-MM-DD） */
  last: string;
}

function idOf(e: StoryEv): string {
  const id = e.payload && e.payload.id;
  return typeof id === 'string' ? id : '';
}

/** 每篇的讲述统计。at 写的是真实今天（不受预览日期影响），所以 last 可以直接比字符串。 */
export function toldOf(evs: StoryEv[]): Record<string, Told> {
  const out: Record<string, Told> = {};
  evs.forEach(function (e) {
    if (e.deletedAt || e.type !== STORY_TOLD) return;
    const id = idOf(e);
    if (!id) return;
    const at = String(e.at || '');
    const prev = out[id];
    if (!prev) {
      out[id] = { n: 1, last: at };
      return;
    }
    prev.n += 1;
    // 备份导入或双亲同步会打乱事件顺序，取最大值而不是「最后一条」
    if (at > prev.last) prev.last = at;
  });
  return out;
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

/** 今天已经讲过这一篇了吗：今日页用它决定要不要提示「换一批」 */
export function toldToday(told: Record<string, Told>, id: string, today: string): boolean {
  const hit = told[id];
  return !!hit && hit.last === today;
}
