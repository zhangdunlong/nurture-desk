import { describe, expect, it } from 'vitest';
import { APP_ICONS, appIconDef, appIconName, normalizeAppIconId } from './app-icon';

describe('app-icon 桌面图标目录', () => {
  it('四套配色齐全且 id 唯一，默认排第一', () => {
    expect(APP_ICONS.map((x) => x.id)).toEqual(['default', 'sakura', 'night', 'matcha']);
    expect(APP_ICONS[0].name).toBe('暖橙');
    const ids = APP_ICONS.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('normalizeAppIconId 容错：大小写、首尾空格、非法值回默认', () => {
    expect(normalizeAppIconId('sakura')).toBe('sakura');
    expect(normalizeAppIconId('  Night ')).toBe('night');
    expect(normalizeAppIconId('MATCHA')).toBe('matcha');
    expect(normalizeAppIconId('default')).toBe('default');
    expect(normalizeAppIconId('')).toBe('default');
    expect(normalizeAppIconId(null)).toBe('default');
    expect(normalizeAppIconId(undefined)).toBe('default');
    expect(normalizeAppIconId('neon')).toBe('default');
    expect(normalizeAppIconId({ id: 'sakura' })).toBe('default');
  });

  it('appIconName / appIconDef 认不出的 id 回退到默认套', () => {
    expect(appIconName('night')).toBe('霓虹夜');
    expect(appIconDef('matcha').bg.length).toBe(3);
    expect(appIconName('oops' as never)).toBe('暖橙');
    expect(appIconDef('oops' as never).id).toBe('default');
  });
});
