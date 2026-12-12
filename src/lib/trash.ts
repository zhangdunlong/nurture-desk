/**
 * 回收站：软删事件的「墓碑」怎么存、怎么列、怎么算过期。
 *
 * 为什么要有这一层：
 *  - `deleteEvent` 只删内存、库里留 `deletedAt`，所以刷新一次数据还在——这些墓碑
 *    以前既不进内存也不进同步，等于「删了但删不掉」：另一台设备下次拉全量会把这条
 *    又带回来。墓碑必须被当成一等公民：进内存（回收站能列出）、进推送（别的设备
 *    才知道它被删了）。
 *  - 界面只列最近 30 天。更早的墓碑继续留在库里做同步用，但不再打扰人——回收站
 *    如果攒了 800 条，「恢复」这件事本身就变成了负担。
 */
import type { Ev } from '../data/db';

/** 列表只列最近这些天；更早的墓碑留在库里，只是不显示 */
export const TRASH_DAYS = 30;

/** 内存里最多留多少条墓碑：够覆盖 30 天回看，也不至于把首屏拖慢 */
export const TRASH_MAX = 300;

/**
 * 这些类型不进回收站列表：故事收藏、故事已读是**标记**不是记录，
 * 列出来只会让人以为故事本身丢了。墓碑本身照样存（同步要用）。
 */
export const TRASH_HIDDEN_TYPES = ['story_fav', 'story_told'];

function deletedAtOf(e: Ev): string {
  return String(e.deletedAt || '');
}

/** 把库里读出来的行分成「还在用的」与「墓碑」；墓碑按删除时间倒序 */
export function splitTrash(rows: Ev[]): { events: Ev[]; trash: Ev[] } {
  const events: Ev[] = [];
  const trash: Ev[] = [];
  for (let i = 0; i < rows.length; i++) {
    const e = rows[i];
    if (!e || !e.id) continue;
    if (e.deletedAt) trash.push(e);
    else events.push(e);
  }
  trash.sort(function (a, b) {
    const d = deletedAtOf(b).localeCompare(deletedAtOf(a));
    return d !== 0 ? d : a.id.localeCompare(b.id);
  });
  return { events: events, trash: trash.slice(0, TRASH_MAX) };
}

/** 记一条墓碑：同 id 只留最新一条，倒序排，超上限截断 */
export function addTombstone(trash: Ev[], ev: Ev): Ev[] {
  if (!ev || !ev.id) return trash;
  const rest = trash.filter(function (t) {
    return t.id !== ev.id;
  });
  return [ev].concat(rest).slice(0, TRASH_MAX);
}

/** 从回收站拿回一条（用户点了「恢复」）：墓碑出队 */
export function removeTombstone(trash: Ev[], id: string): Ev[] {
  return trash.filter(function (t) {
    return t.id !== id;
  });
}

/** 删了几天：今天删的算 0 天前，昨天的算 1 天前（按自然日，不按小时取整） */
export function deletedDaysAgo(ev: Ev, nowYmd: string): number {
  const day = deletedAtOf(ev).slice(0, 10);
  if (!day) return 0;
  const a = Date.parse(day + 'T00:00:00Z');
  const b = Date.parse(nowYmd.slice(0, 10) + 'T00:00:00Z');
  if (!isFinite(a) || !isFinite(b)) return 0;
  const d = Math.round((b - a) / 86400000);
  return d > 0 ? d : 0;
}

/** 列表用的那一份：只要最近 30 天，且删得掉时间戳坏了的脏数据 */
export function recentTrash(trash: Ev[], nowYmd: string, days: number = TRASH_DAYS): Ev[] {
  return trash.filter(function (t) {
    if (!deletedAtOf(t)) return false;
    return deletedDaysAgo(t, nowYmd) <= days;
  });
}
