/**
 * 取名页的「已知信息」：从档案里读、往档案里写。
 *
 * 这一层单独抽出来的原因：
 *  - 档案里存的是服务端来的任意 JSON（旧客户端、备份导入、手改过的数据都可能不规整），
 *    页面直接读会拿到 undefined / 超长字符串 / 重复项，然后崩在不可预测的地方；
 *  - 「用户清空了姓氏」和「从来没填过」在数据上都长成空字符串，只能靠时间戳区分，
 *    这条判断错了就是「清掉又长回来」，肉眼很难发现，必须能单测。
 */

import type { NamePrefs } from '../../data/db';
import type { Gender } from './naming';

/** 备选名字条数上限：再多就没人往下看了，也会把档案撑大 */
export const MAX_PICKS = 12;
/** 姓氏上限：常见复姓两个字；更长的不是姓 */
export const MAX_SURNAME = 2;

export type Prefs = NamePrefs & { surname: string; gender: Gender; gen: string; picks: string[] };

export const EMPTY: Prefs = { surname: '', gender: 'any', gen: '', picks: [] };

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function genderOf(v: unknown): Gender {
  return v === 'boy' || v === 'girl' ? v : 'any';
}

/** 只留汉字；姓氏取前两个字（含复姓） */
export function cleanSurname(v: unknown): string {
  return Array.from(str(v).replace(/[^\u4e00-\u9fa5]/g, '')).slice(0, MAX_SURNAME).join('');
}

/** 辈分字只取第一个汉字 */
export function cleanGen(v: unknown): string {
  return Array.from(str(v).replace(/[^\u4e00-\u9fa5]/g, '')).slice(0, 1).join('');
}

/**
 * 备选名字（不含姓）：只收一两个汉字、去重、去掉空值，按加入顺序保留前 MAX_PICKS 条。
 * 乱序/损坏的数据不至于把整份偏好判为不可用，能救的救回来。
 */
export function cleanPicks(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (let i = 0; i < v.length && out.length < MAX_PICKS; i++) {
    const given = Array.from(str(v[i]).replace(/[^\u4e00-\u9fa5]/g, '')).slice(0, 2).join('');
    if (!given || out.indexOf(given) >= 0) continue;
    out.push(given);
  }
  return out;
}

/** 把档案里的任意值归一成一份可用偏好；不是对象就返回 null（等于「没写过」） */
export function readPrefs(raw: unknown): Prefs | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  return {
    surname: cleanSurname(o.surname),
    gender: genderOf(o.gender),
    gen: cleanGen(o.gen),
    picks: cleanPicks(o.picks),
    at: typeof o.at === 'string' ? o.at : undefined,
  };
}

/** 有没有实质内容（时间戳不算内容） */
export function hasContent(p: Prefs): boolean {
  return Boolean(p.surname || p.gen || p.picks.length);
}

/**
 * 决定这一页该用哪一份偏好。
 *
 * 优先级：
 *  1. 档案里写过（有时间戳）→ 只用它，哪怕三样都是空的（那是用户自己清掉的）；
 *  2. 档案里没时间戳但有内容（旧版本 / 备份带来的）→ 用它；
 *  3. 档案里什么都没有 → 退回本机旧值，并标记需要迁移进档案。
 *
 * 第 3 条是给老用户留的路：姓氏以前只存在 localStorage，直接丢掉等于让人重填。
 */
export function resolvePrefs(profileRaw: unknown, localRaw: unknown): { prefs: Prefs; migrated: boolean } {
  const fromProfile = readPrefs(profileRaw);
  if (fromProfile && (fromProfile.at || hasContent(fromProfile))) {
    return { prefs: fromProfile, migrated: false };
  }
  const fromLocal = readPrefs(localRaw);
  if (fromLocal && hasContent(fromLocal)) {
    return { prefs: fromLocal, migrated: true };
  }
  return { prefs: EMPTY, migrated: false };
}

/** 备选清单的增 / 删：同一个名字再点一次就是取消 */
export function togglePick(picks: string[], given: string): string[] {
  const at = picks.indexOf(given);
  if (at >= 0) return picks.filter(function (_x, i) {
    return i !== at;
  });
  if (picks.length >= MAX_PICKS) return picks;
  return picks.concat([given]);
}
