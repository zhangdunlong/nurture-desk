/**
 * 取名页的排盘依据判定。
 *
 * 这里只回答一个问题：这次排盘用的时间，是真实出生、预产期预演，还是用户手动填的？
 * 抽成纯函数是为了能单测「出生后自动切回」这条关键路径 —— 它靠肉眼几乎看不出来：
 * 页面照常显示四柱，只是悄悄从假设值换成了真值（或反过来），错了也没人发现。
 *
 * 约定：
 *  - 有真实出生记录时，绝不能拿预产期的旧假设值排盘（假的日柱时柱会被当成真的用）；
 *  - 用户明确手动填过的时间要保留，那是他的选择，不用出生记录覆盖；
 *  - status 只影响页面上怎么说，八字算法完全不看它。
 */

export type Basis = 'birth' | 'edd' | 'manual';

export type SavedInput = {
  ymd?: unknown;
  hhmm?: unknown;
  basis?: unknown;
};

export type ResolvedInput = {
  ymd: string;
  hhmm: string;
  basis: Basis;
};

const isYMD = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const isHHMM = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{2}:\d{2}$/.test(s);

function readBasis(v: unknown): Basis {
  return v === 'birth' || v === 'edd' || v === 'manual' ? v : 'manual';
}

/**
 * 依据存档决定用哪个时间。
 * @param saved     上次存在本地的表单值（可能不存在或已损坏）
 * @param fallback  本次的真实出生时间；没有出生记录时传预产期 + '12:00'
 * @param hasBirth  档案里是否已有真实出生时间
 */
export function resolveBasis(
  saved: SavedInput | null | undefined,
  fallback: { ymd: string; hhmm: string },
  hasBirth: boolean
): ResolvedInput {
  if (!saved || !isYMD(saved.ymd)) {
    return { ymd: fallback.ymd, hhmm: fallback.hhmm, basis: hasBirth ? 'birth' : 'edd' };
  }
  const basis = readBasis(saved.basis);
  // 出生后才登记的那一刻，本地还留着预演期的假设值：必须丢弃，不能拿去排真八字。
  if (hasBirth && basis === 'edd') {
    return { ymd: fallback.ymd, hhmm: fallback.hhmm, basis: 'birth' };
  }
  return {
    ymd: saved.ymd,
    hhmm: isHHMM(saved.hhmm) ? saved.hhmm : '12:00',
    basis: basis,
  };
}
