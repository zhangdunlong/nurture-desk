import type { Profile } from './db';

/**
 * 空档案：不含任何真实日期。
 *
 * 早期版本把某一组「LMP / EDD」写死在这里当作演示默认值，
 * 结果任何人拿到这个站点都会看到这一份预产期——那不是演示数据，是某一个人的真实信息。
 * 现在一律留空，由「建档」页让使用者自己填，填完才写进档案并同步给同一家庭的另一位。
 */
export function defaultProfile(): Profile {
  return {
    lmp: '',
    eddSource: 'lmp',
    eddHistory: [],
    deviceName: 'device-' + Math.floor(Math.random() * 1e6).toString(36),
  };
}

/** 档案是否已经建好（有可用的孕周口径） */
export function hasProfile(p: Profile | null | undefined): boolean {
  if (!p) return false;
  if (p.eddSource === 'edd' && p.customEdd) return true;
  if (p.eddSource === 'us' && p.usDate) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(p.lmp || '');
}
