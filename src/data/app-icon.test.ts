import { describe, expect, it } from 'vitest';
import { APP_ICONS, appIconDef, appIconName, normalizeAppIconId } from './app-icon';

describe('app-icon 桌面图标目录', () => {
  it('六款功能图标齐全且 id 唯一，默认排第一', () => {
    expect(APP_ICONS.map((x) => x.id)).toEqual(['default', 'sakura', 'night', 'matcha', 'book', 'sunrise']);
    expect(APP_ICONS[0].name).toBe('暖怀');
    expect(APP_ICONS.map((x) => x.name)).toEqual(['暖怀', '小脚印', '晚安曲', '新芽', '绘本', '晨光']);
    const ids = APP_ICONS.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const it of APP_ICONS) expect(it.hint.length).toBeGreaterThan(4);
  });

  it('normalizeAppIconId 容错：大小写、首尾空格、非法值回默认', () => {
    expect(normalizeAppIconId('sakura')).toBe('sakura');
    expect(normalizeAppIconId('  Night ')).toBe('night');
    expect(normalizeAppIconId('MATCHA')).toBe('matcha');
    expect(normalizeAppIconId('book')).toBe('book');
    expect(normalizeAppIconId('Sunrise')).toBe('sunrise');
    expect(normalizeAppIconId('default')).toBe('default');
    expect(normalizeAppIconId('')).toBe('default');
    expect(normalizeAppIconId(null)).toBe('default');
    expect(normalizeAppIconId(undefined)).toBe('default');
    expect(normalizeAppIconId('neon')).toBe('default');
    expect(normalizeAppIconId({ id: 'sakura' })).toBe('default');
  });

  it('appIconName / appIconDef 认不出的 id 回退到默认款', () => {
    expect(appIconName('night')).toBe('晚安曲');
    expect(appIconName('book')).toBe('绘本');
    expect(appIconDef('sunrise').hint).toContain('太阳');
    expect(appIconName('oops' as never)).toBe('暖怀');
    expect(appIconDef('oops' as never).id).toBe('default');
  });
});
