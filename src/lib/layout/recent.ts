/**
 * 「最近使用」——每个家庭成员各自的入口使用习惯。
 *
 * 为什么按账号分开记、而且只存本机：
 *  - 一家人共用一个账号的情形几乎没有，但共用一台设备的情形不少（妈妈、爸爸、月嫂
 *    轮流拿同一台平板记）。谁刚打开过哪个入口，只说明这个人的习惯，不能拿去
 *    重排别人的首页，更不能写进家庭布局。
 *  - 每次翻页都写一次记录，如果随 `ui` 一起推云端，等于每点一个页面就多一次全量推送；
 *    这只是「这台设备上顺手与否」的提示，存在本机 IndexedDB 的 kv 里就够了，
 *    账号切换时按 `users[username]` 各自取，换账号不串。
 *
 * 只放纯函数（不碰 DOM / store）：清洗、记录、置顶排序都在这里，方便单测。
 */
import { LAYOUT_MODULES, moduleOf } from './core';

/** 每人最多记多少个入口（再多就记不住，也排不出先后） */
export const RECENT_MAX = 12;

export interface RecentScope {
  /** 最近打开的入口 id，最新在前 */
  ids: string[];
  /** 个人开关：首页与侧栏按最近使用优先排（默认关闭） */
  first?: boolean;
}

export interface RecentDoc {
  users: Record<string, RecentScope>;
}

export function emptyRecent(): RecentDoc {
  return { users: {} };
}

/** 未登录（游客 / 仅本机）用 `_local`，登录后接过去（见 adoptLocalRecent） */
export function recentUserKey(username?: string | null): string {
  return username || '_local';
}

const EMPTY_IDS: string[] = [];
const EMPTY_SCOPE: RecentScope = { ids: EMPTY_IDS };

/** 只认已知且非固定底栏的入口：底栏 5 个页面固定，不进最近使用 */
export function cleanRecentIds(raw: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < raw.length && out.length < RECENT_MAX; i++) {
    const id = raw[i];
    if (typeof id !== 'string') continue;
    const m = moduleOf(id);
    if (!m || m.locked) continue;
    if (out.indexOf(id) >= 0) continue;
    out.push(id);
  }
  return out;
}

export function cleanRecent(raw: unknown): RecentDoc {
  const out = emptyRecent();
  if (!raw || typeof raw !== 'object') return out;
  const users = (raw as { users?: unknown }).users;
  if (!users || typeof users !== 'object') return out;
  const names = Object.keys(users as Record<string, unknown>);
  for (let i = 0; i < names.length && i < 100; i++) {
    const n = names[i];
    if (!n || n.length > 64) continue;
    const r = (users as Record<string, unknown>)[n];
    if (!r || typeof r !== 'object') continue;
    const rec = r as { ids?: unknown; first?: unknown };
    const ids = cleanRecentIds(rec.ids);
    const first = rec.first === true;
    if (!ids.length && !first) continue;
    const scope: RecentScope = { ids: ids };
    if (first) scope.first = true;
    out.users[n] = scope;
  }
  return out;
}

export function recentScopeOf(doc: RecentDoc | null | undefined, key: string): RecentScope {
  const u = doc && doc.users ? doc.users[key] : undefined;
  return u || EMPTY_SCOPE;
}

/** 从路由反查入口 id：最长前缀匹配（/nb/feed → nb-feed，/story/xxx → story）；未知/固定底栏返回 '' */
export function moduleIdOfPath(path: string): string {
  const base = String(path || '').split('?')[0] || '/';
  if (base === '/') return '';
  let best = '';
  let bestLen = -1;
  for (let i = 0; i < LAYOUT_MODULES.length; i++) {
    const m = LAYOUT_MODULES[i];
    if (m.locked) continue;
    const hit = base === m.path || base.indexOf(m.path + '/') === 0;
    if (hit && m.path.length > bestLen) {
      best = m.id;
      bestLen = m.path.length;
    }
  }
  return best;
}

const HOME_KEYS: string[] = [];
for (let i = 0; i < LAYOUT_MODULES.length; i++) {
  if (LAYOUT_MODULES[i].home) HOME_KEYS.push(LAYOUT_MODULES[i].id);
}

/** 某个入口属于首页「更多功能」里的哪一格（最长前缀：/nb/feed → nb，/birth/nanny → birth-nanny） */
export function homeKeyOfModule(id: string): string {
  const m = moduleOf(id);
  if (!m) return '';
  if (m.home) return m.id;
  let best = '';
  let bestLen = -1;
  for (let i = 0; i < HOME_KEYS.length; i++) {
    const h = moduleOf(HOME_KEYS[i]);
    if (!h) continue;
    const hit = m.path === h.path || m.path.indexOf(h.path + '/') === 0;
    if (hit && h.path.length > bestLen) {
      best = h.id;
      bestLen = h.path.length;
    }
  }
  return best;
}

/** 最近使用列表换算成首页入口 key 序列（去重、保持最近顺序） */
export function recentHomeKeys(recent: string[]): string[] {
  const out: string[] = [];
  if (!recent || !recent.length) return out;
  for (let i = 0; i < recent.length; i++) {
    const h = homeKeyOfModule(recent[i]);
    if (h && out.indexOf(h) < 0) out.push(h);
  }
  return out;
}

/**
 * 最近使用优先：在 `recent` 里出现过的条目按最近顺序前置，其余保持原有相对顺序。
 * 关闭或没有记录时原样返回（不改调用方数组）。
 */
export function applyRecent<T extends { key?: string; id?: string }>(
  items: T[],
  recent: string[],
  on: boolean
): T[] {
  if (!on || !recent || !recent.length) return items;
  const rank: Record<string, number> = {};
  for (let i = 0; i < recent.length; i++) rank[recent[i]] = i;
  const used: { it: T; r: number; i: number }[] = [];
  const rest: T[] = [];
  let any = false;
  for (let i = 0; i < items.length; i++) {
    const k = items[i].key || items[i].id || '';
    const r = rank[k];
    if (r !== undefined) {
      used.push({ it: items[i], r: r, i: i });
      any = true;
    } else {
      rest.push(items[i]);
    }
  }
  if (!any) return items;
  used.sort(function (a, b) {
    return a.r !== b.r ? a.r - b.r : a.i - b.i;
  });
  return used
    .map(function (x) {
      return x.it;
    })
    .concat(rest);
}

/** 记一次访问：最新置顶、去重、截断到 RECENT_MAX；已在首位则原样返回（不产生无谓写库） */
export function visitRecent(doc: RecentDoc, key: string, id: string): RecentDoc {
  const m = moduleOf(id);
  if (!m || m.locked) return doc;
  const cur = recentScopeOf(doc, key);
  if (cur.ids[0] === id) return doc;
  const ids = [id].concat(
    cur.ids.filter(function (x) {
      return x !== id;
    })
  );
  if (ids.length > RECENT_MAX) ids.length = RECENT_MAX;
  const scope: RecentScope = { ids: ids };
  if (cur.first) scope.first = true;
  const users: Record<string, RecentScope> = { ...doc.users };
  users[key] = scope;
  return { users: users };
}

/** 个人开关：最近使用优先开/关 */
export function setRecentFirstDoc(doc: RecentDoc, key: string, on: boolean): RecentDoc {
  const cur = recentScopeOf(doc, key);
  if (Boolean(cur.first) === on) return doc;
  if (!cur.ids.length && !on) return doc;
  const scope: RecentScope = { ids: cur.ids };
  if (on) scope.first = true;
  const users: Record<string, RecentScope> = { ...doc.users };
  users[key] = scope;
  return { users: users };
}

/** 清掉这个账号的使用记录（开关状态不动） */
export function clearRecentOf(doc: RecentDoc, key: string): RecentDoc {
  const cur = doc.users[key];
  if (!cur || !cur.ids.length) return doc;
  const users: Record<string, RecentScope> = { ...doc.users };
  if (cur.first) users[key] = { ids: [], first: true };
  else delete users[key];
  return { users: users };
}

/** 登录前 `_local` 下的记录：这个账号还没有自己的条目时接过去（同 adoptLocalUi） */
export function adoptLocalRecent(docRaw: unknown, username: string): { doc: RecentDoc; changed: boolean } {
  const doc = cleanRecent(docRaw);
  if (!username || doc.users[username] || !doc.users['_local']) return { doc: doc, changed: false };
  const src = doc.users['_local'];
  const users: Record<string, RecentScope> = { ...doc.users };
  users[username] = { ids: src.ids.slice(), ...(src.first ? { first: true } : {}) };
  delete users['_local'];
  return { doc: { users: users }, changed: true };
}
