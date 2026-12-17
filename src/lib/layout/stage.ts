/**
 * 当前阶段判定（孕期 / 产褥期 / 婴儿期），给布局解析与「我的」页配置用。
 *
 * 与首页 `homePhase` 同一口径：有真实出生记录按出生记录算，没有但预览已过预产期
 * 按预产期预演。这里只做「从 store 的 profile/日期里取参数」这一件事，判定本身
 * 复用 `lib/home/phase.ts`，免得两处口径漂移。
 */
import type { Profile } from '../../data/db';
import { gestationOf } from '../derive';
import { homePhase } from '../home/phase';
import type { StageKey } from './core';

function ymdLike(v: string | undefined | null): string {
  return /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v) : '';
}

export function bornAtOfProfile(p: Profile): string {
  const list = p.babies;
  if (list && list.length) {
    const id = p.activeBabyId || list[0].id;
    let active = list[0];
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        active = list[i];
        break;
      }
    }
    const b = active.birth ? active.birth.bornAt : active.bornAt;
    if (ymdLike(b)) return String(b);
  }
  if (p.nbBirth && ymdLike(p.nbBirth.bornAt)) return p.nbBirth.bornAt;
  if (p.birth && ymdLike(p.birth.at)) return p.birth.at;
  return '';
}

export function stageFor(
  profile: Profile,
  today: string,
  realToday: string,
  previewDate: string | null | undefined,
): StageKey {
  const bornAt = bornAtOfProfile(profile);
  let edd = '';
  if (!bornAt) {
    try {
      const hasInput =
        (profile.eddSource === 'edd' && Boolean(profile.customEdd)) ||
        (profile.eddSource === 'us' && Boolean(profile.usDate)) ||
        /^\d{4}-\d{2}-\d{2}$/.test(profile.lmp || '');
      if (hasInput) edd = gestationOf(profile, realToday || today).edd || '';
    } catch {
      edd = '';
    }
  }
  return homePhase({
    bornAt: bornAt,
    edd: edd,
    today: today,
    previewDate: previewDate || null,
  }).kind;
}
