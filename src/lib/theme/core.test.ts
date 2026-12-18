import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  BG_PRESETS,
  BLUR_MAX,
  DEFAULT_SCRIM,
  IMAGE_MAX_CHARS,
  MIN_ACCENT_CONTRAST,
  MIN_BG_CONTRAST,
  SCRIM_MAX,
  THEME_DEFAULT_ACCENT,
  THEME_DEFAULT_BG,
  THEME_TEXT,
  THEME_WHITE,
  accentColorError,
  accentPresetById,
  adoptLocalTheme,
  bgColorError,
  bgPresetById,
  cleanTheme,
  cleanThemeImage,
  cleanThemeScope,
  contrastRatio,
  emptyTheme,
  hasTheme,
  hexRgb,
  isDefaultTheme,
  mergeTheme,
  mixHex,
  needsThemePush,
  normalizeHex,
  relativeLuminance,
  resolveTheme,
  themeForAccount,
  themeScopeOf,
  themeStamp,
  themeSummary,
  themeUserKey,
  type ThemeDoc,
} from './core';

const TINY_IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

describe('主题颜色换算', function () {
  it('十六进制规整：#rgb / 省 # / 大写 / 空白都收，非法返回 null', function () {
    expect(normalizeHex('#FFF')).toBe('#ffffff');
    expect(normalizeHex('B4472B')).toBe('#b4472b');
    expect(normalizeHex('  #b4472b ')).toBe('#b4472b');
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex('#gggggg')).toBeNull();
    expect(normalizeHex('')).toBeNull();
    expect(normalizeHex(null)).toBeNull();
  });

  it('对比度与亮度：黑白 21:1，默认主色白字约 5.42:1', function () {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(contrastRatio(THEME_DEFAULT_ACCENT, THEME_WHITE)).toBeCloseTo(5.42, 1);
    expect(contrastRatio('#b4472b', '#b4472b')).toBeCloseTo(1, 5);
    expect(contrastRatio('oops', '#fff')).toBe(0);
  });

  it('混色与 RGB 拆分', function () {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#b4472b', '#000000', 0)).toBe('#b4472b');
    expect(mixHex('#b4472b', '#ffffff', 1)).toBe('#ffffff');
    expect(hexRgb('#b4472b')).toEqual([180, 71, 43]);
  });
});

describe('主题预设', function () {
  it('每个背景预设都满足正文对比度；默认与 token 一致', function () {
    expect(bgPresetById('default')?.color).toBe(THEME_DEFAULT_BG);
    expect(BG_PRESETS.length).toBeGreaterThan(4);
    for (const p of BG_PRESETS) {
      expect(contrastRatio(p.color, THEME_TEXT)).toBeGreaterThanOrEqual(MIN_BG_CONTRAST);
      expect(p.color).toBe(normalizeHex(p.color));
    }
    const ids = BG_PRESETS.map(function (p) {
      return p.id;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每个主色预设：白底与所有背景预设上都 ≥ 4.5:1，默认与 token 一致', function () {
    expect(accentPresetById('default')?.color).toBe(THEME_DEFAULT_ACCENT);
    expect(ACCENT_PRESETS.length).toBeGreaterThan(4);
    for (const a of ACCENT_PRESETS) {
      expect(contrastRatio(a.color, THEME_WHITE)).toBeGreaterThanOrEqual(MIN_ACCENT_CONTRAST);
      expect(contrastRatio(a.color, THEME_DEFAULT_BG)).toBeGreaterThanOrEqual(MIN_ACCENT_CONTRAST);
      for (const b of BG_PRESETS) {
        expect(contrastRatio(a.color, b.color)).toBeGreaterThanOrEqual(MIN_ACCENT_CONTRAST);
      }
      expect(a.color).toBe(normalizeHex(a.color));
    }
  });
});

describe('主题颜色校验（界面提示）', function () {
  it('背景色：过深被拒、合法浅色通过', function () {
    expect(bgColorError('#eef4fa')).toBe('');
    expect(bgColorError('#b4472b')).toContain('太深');
    expect(bgColorError('#000000')).toContain('太深');
    expect(bgColorError('def')).toBe('');
    expect(bgColorError('nope')).toContain('#RRGGBB');
  });

  it('背景色还要保证主色链接看得清：中等深度底色配默认主色会被拒', function () {
    expect(contrastRatio('#b4472b', '#cfe0f0')).toBeLessThan(MIN_ACCENT_CONTRAST);
    expect(bgColorError('#cfe0f0')).toContain('主色');
    // 换成很深的靛蓝做主色后，同一底色可用
    expect(contrastRatio('#22357a', '#cfe0f0')).toBeGreaterThanOrEqual(MIN_ACCENT_CONTRAST);
    expect(bgColorError('#cfe0f0', '#22357a')).toBe('');
  });

  it('主色：太浅被拒，在白底与当前背景上都要达标', function () {
    expect(accentColorError('#b23a62')).toBe('');
    expect(accentColorError('#ffee88')).toContain('太浅');
    expect(accentColorError('xyz')).toContain('#RRGGBB');
    // 极浅背景上达标的中间色，在自定义背景色上可能不够
    expect(accentColorError('#3d55a5', '#eef4fa')).toBe('');
    expect(accentColorError('#3d55a5', '#b8c0cc')).toContain('背景色');
  });
});

describe('主题清洗 cleanThemeScope', function () {
  it('垃圾输入收敛成空对象（默认主题）', function () {
    expect(cleanThemeScope(null)).toEqual({});
    expect(cleanThemeScope('x')).toEqual({});
    expect(cleanThemeScope({ bg: 'neon', accent: 'unknown', image: 'http://evil/x.png' })).toEqual({});
  });

  it('预设 id 原样保留；default 不落库', function () {
    expect(cleanThemeScope({ bg: 'rose', accent: 'forest' })).toEqual({ bg: 'rose', accent: 'forest' });
    expect(cleanThemeScope({ bg: 'default', accent: 'default' })).toEqual({});
  });

  it('自定义颜色：合法保留前导 #，不合法或对比度不够时回落默认', function () {
    expect(cleanThemeScope({ bg: 'custom', bgColor: 'EEF4FA' })).toEqual({ bg: 'custom', bgColor: '#eef4fa' });
    expect(cleanThemeScope({ bg: 'custom', bgColor: '#111111' })).toEqual({});
    expect(cleanThemeScope({ accent: 'custom', accentColor: '#22357A' })).toEqual({
      accent: 'custom',
      accentColor: '#22357a',
    });
    expect(cleanThemeScope({ accent: 'custom', accentColor: '#ffee88' })).toEqual({});
  });

  it('换预设时丢掉旧的 custom 颜色字段', function () {
    expect(cleanThemeScope({ bg: 'mint', bgColor: '#eef4fa', accent: 'plum', accentColor: '#7a3f96' })).toEqual({
      bg: 'mint',
      accent: 'plum',
    });
  });

  it('主色与背景冲突时：先把主色退回默认，默认也不行再把背景也退回默认', function () {
    // 中等深度自定义底色 #cfe0f0：浅到正文看得清，但默认暖橙链接压不住 → 背景被退回默认
    expect(cleanThemeScope({ bg: 'custom', bgColor: '#cfe0f0' })).toEqual({});
    // 同一底色配足够深的自定义主色（白底 8:1、底色 5:1）就整套保留
    expect(cleanThemeScope({ bg: 'custom', bgColor: '#cfe0f0', accent: 'custom', accentColor: '#3d55a5' })).toEqual({
      bg: 'custom',
      bgColor: '#cfe0f0',
      accent: 'custom',
      accentColor: '#3d55a5',
    });
    // 预设浅底 + 白底不达标的主色（#6a8fd8 白底仅 3.2:1）→ 只丢主色，背景保留
    expect(cleanThemeScope({ bg: 'sky', accent: 'custom', accentColor: '#6a8fd8' })).toEqual({ bg: 'sky' });
    // 只有主色自定义且合法
    expect(cleanThemeScope({ accent: 'custom', accentColor: '#22357a', bg: 'rose' })).toEqual({
      bg: 'rose',
      accent: 'custom',
      accentColor: '#22357a',
    });
  });

  it('背景图只收 data:image 且不超长；scrim / blur 夹到范围内', function () {
    expect(cleanThemeImage(TINY_IMG)).toBe(TINY_IMG);
    expect(cleanThemeImage('javascript:alert(1)')).toBe('');
    expect(cleanThemeImage('data:text/html;base64,AAAA')).toBe('');
    expect(cleanThemeImage('data:image/jpeg;base64,' + 'A'.repeat(IMAGE_MAX_CHARS))).toBe('');
    const sc = cleanThemeScope({ image: TINY_IMG, scrim: 999, blur: -3 });
    expect(sc.image).toBe(TINY_IMG);
    expect(sc.scrim).toBe(SCRIM_MAX);
    expect(sc.blur).toBe(0);
    const def = cleanThemeScope({ image: TINY_IMG });
    expect(def.scrim).toBe(DEFAULT_SCRIM);
    expect(def.blur).toBe(0);
    const hi = cleanThemeScope({ image: TINY_IMG, scrim: 12.6, blur: 99 });
    expect(hi.scrim).toBe(13);
    expect(hi.blur).toBe(BLUR_MAX);
  });

  it('没有背景图时 scrim / blur 不保留（避免残留到下一张图）', function () {
    expect(cleanThemeScope({ scrim: 50, blur: 8 })).toEqual({});
    expect(cleanThemeScope({ image: '', scrim: 50, blur: 8 })).toEqual({});
  });

  it('cleanTheme 只保留有内容的账号，丢弃超长/空键名', function () {
    const doc = cleanTheme({
      users: {
        mama: { bg: 'rose' },
        empty: {},
        ['x'.repeat(70)]: { bg: 'mint' },
        baba: { bg: 'nope' },
      },
    });
    expect(Object.keys(doc.users)).toEqual(['mama']);
    expect(doc.users.mama).toEqual({ bg: 'rose' });
    expect(cleanTheme(null)).toEqual(emptyTheme());
    expect(cleanTheme({ users: 'oops' })).toEqual(emptyTheme());
  });
});

describe('主题解析 resolveTheme', function () {
  it('默认主题：不改任何 CSS 变量，底色回默认', function () {
    const r = resolveTheme({});
    expect(r.bgId).toBe('default');
    expect(r.accentId).toBe('default');
    expect(r.bg).toBe(THEME_DEFAULT_BG);
    expect(r.accent).toBe(THEME_DEFAULT_ACCENT);
    expect(r.vars).toEqual({});
    expect(r.hasCustom).toBe(false);
    expect(r.image).toBe('');
  });

  it('背景色预设只覆写 --bg / --bg-glow', function () {
    const r = resolveTheme({ bg: 'sky' });
    expect(r.hasCustom).toBe(true);
    expect(r.vars).toEqual({ '--bg': '#eef4fa', '--bg-glow': '#eef4fa' });
    expect(r.bg).toBe('#eef4fa');
  });

  it('自定义背景色走 --bg', function () {
    const r = resolveTheme({ bg: 'custom', bgColor: '#e6f0e8' });
    expect(r.bg).toBe('#e6f0e8');
    expect(r.vars['--bg']).toBe('#e6f0e8');
  });

  it('主色预设生成一整套派生变量（主色/按压/浅底/装饰/柔和底/rgb）', function () {
    const r = resolveTheme({ accent: 'forest' });
    expect(r.vars['--primary']).toBe('#2f6b4f');
    expect(r.vars['--primary-press']).toBe(mixHex('#2f6b4f', '#000000', 0.16));
    expect(r.vars['--primary-tint']).toBe(mixHex('#ffffff', '#2f6b4f', 0.1));
    expect(r.vars['--accent']).toBe(mixHex('#2f6b4f', '#ffffff', 0.3));
    expect(r.vars['--accent-soft']).toBe(mixHex('#2f6b4f', '#ffffff', 0.78));
    expect(r.vars['--primary-rgb']).toBe('47, 107, 79');
    expect(r.vars['--bg']).toBeUndefined();
  });

  it('自定义主色自定义背景同时生效', function () {
    const r = resolveTheme({ bg: 'lilac', accent: 'custom', accentColor: '#22357a' });
    expect(r.vars['--bg']).toBe('#f4f0fa');
    expect(r.vars['--primary']).toBe('#22357a');
    expect(r.vars['--primary-rgb']).toBe('34, 53, 122');
  });

  it('背景图：解析出原图/遮罩/模糊，默认遮罩 30、模糊 0', function () {
    const r = resolveTheme({ image: TINY_IMG, bg: 'mint' });
    expect(r.image).toBe(TINY_IMG);
    expect(r.scrim).toBe(DEFAULT_SCRIM);
    expect(r.blur).toBe(0);
    expect(r.hasCustom).toBe(true);
    const r2 = resolveTheme({ image: TINY_IMG, scrim: 55, blur: 6 });
    expect(r2.scrim).toBe(55);
    expect(r2.blur).toBe(6);
  });

  it('isDefaultTheme 判断', function () {
    expect(isDefaultTheme({})).toBe(true);
    expect(isDefaultTheme({ bg: 'default' })).toBe(true);
    expect(isDefaultTheme({ bg: 'rose' })).toBe(false);
    expect(isDefaultTheme({ image: TINY_IMG })).toBe(false);
    expect(isDefaultTheme({ accent: 'plum' })).toBe(false);
  });
});

describe('主题摘要、取值与登录衔接', function () {
  it('themeSummary 写出当前底色、主色与背景图', function () {
    expect(themeSummary({})).toBe('暖白 · 暖橙 · 无背景图');
    expect(themeSummary({ bg: 'rose', accent: 'plum' })).toBe('樱花粉 · 绛紫 · 无背景图');
    expect(themeSummary({ bg: 'custom', bgColor: '#e6f0e8', image: TINY_IMG })).toBe('自定义底色 · 暖橙 · 自定义背景图');
    expect(themeSummary({ accent: 'custom', accentColor: '#22357a' })).toBe('暖白 · 自定义主色 · 无背景图');
  });

  it('themeScopeOf：没有条目时返回稳定的空对象；按账号隔离', function () {
    const doc = cleanTheme({ users: { mama: { bg: 'rose' }, baba: { accent: 'teal' } } });
    expect(themeScopeOf(doc, 'mama')).toEqual({ bg: 'rose' });
    expect(themeScopeOf(doc, 'baba')).toEqual({ accent: 'teal' });
    expect(themeScopeOf(doc, 'nobody')).toEqual({});
    expect(themeScopeOf(doc, 'nobody')).toBe(themeScopeOf(emptyTheme(), 'x'));
    expect(themeScopeOf(null, 'x')).toEqual({});
    expect(themeUserKey('')).toBe('_local');
    expect(themeUserKey('mama')).toBe('mama');
  });

  it('adoptLocalTheme：登录后把 _local 接给账号；已有条目/无 _local 时不动', function () {
    const local = cleanTheme({ users: { _local: { bg: 'mint', image: TINY_IMG, scrim: 40, blur: 3 } } });
    const r = adoptLocalTheme(local, 'mama');
    expect(r.changed).toBe(true);
    expect(r.doc.users._local).toBeUndefined();
    expect(r.doc.users.mama).toEqual({ bg: 'mint', image: TINY_IMG, scrim: 40, blur: 3 });

    const has = adoptLocalTheme({ users: { mama: { bg: 'rose' }, _local: { bg: 'mint' } } }, 'mama');
    expect(has.changed).toBe(false);
    expect(has.doc.users._local).toEqual({ bg: 'mint' });

    const none = adoptLocalTheme(emptyTheme(), 'mama');
    expect(none.changed).toBe(false);
    expect(none.doc.users).toEqual({});
  });
});

describe('主题跨设备同步（时间戳 / 墓碑 / 合并）', function () {
  it('cleanThemeScope 保留 updatedAt / by；恢复默认的空条目（墓碑）也留得住', function () {
    expect(cleanThemeScope({ bg: 'rose', updatedAt: '2026-12-18T10:00:00Z', by: 'mama' })).toEqual({
      bg: 'rose',
      updatedAt: '2026-12-18T10:00:00Z',
      by: 'mama',
    });
    const tomb = cleanThemeScope({ updatedAt: '2026-12-18T11:00:00Z', by: 'mama' });
    expect(tomb).toEqual({ updatedAt: '2026-12-18T11:00:00Z', by: 'mama' });
    expect(isDefaultTheme(tomb)).toBe(true);
    expect(resolveTheme(tomb).hasCustom).toBe(false);
    const doc = cleanTheme({ users: { mama: { bg: 'rose', updatedAt: 't1' }, baba: { updatedAt: 't2' }, empty: {} } });
    expect(Object.keys(doc.users).sort()).toEqual(['baba', 'mama']);
    expect(doc.users.baba).toEqual({ updatedAt: 't2' });
    expect(cleanThemeScope({ updatedAt: 'x'.repeat(80) }).updatedAt).toHaveLength(64);
    expect(cleanThemeScope({ updatedAt: 123 })).toEqual({});
  });

  it('themeStamp 取全部账号里最新的时间戳', function () {
    expect(themeStamp(emptyTheme())).toBe('');
    expect(
      themeStamp({
        users: {
          mama: { bg: 'rose', updatedAt: '2026-12-18T09:00:00Z' },
          baba: { accent: 'teal', updatedAt: '2026-12-18T10:00:00Z' },
        },
      })
    ).toBe('2026-12-18T10:00:00Z');
  });

  it('hasTheme 忽略墓碑，只有真改过才算有主题', function () {
    expect(hasTheme(emptyTheme())).toBe(false);
    expect(hasTheme({ users: { mama: { updatedAt: 't1' } } })).toBe(false);
    expect(hasTheme({ users: { mama: { image: TINY_IMG, updatedAt: 't1' } } })).toBe(true);
    expect(hasTheme({ users: { mama: { accent: 'forest' } } })).toBe(true);
    expect(hasTheme(null)).toBe(false);
  });

  it('mergeTheme：每个账号按 updatedAt 取新，互不影响', function () {
    const local = cleanTheme({
      users: {
        mama: { bg: 'mint', updatedAt: '2026-12-18T08:00:00Z' },
        baba: { accent: 'plum', updatedAt: '2026-12-18T12:00:00Z' },
      },
    });
    const remote = cleanTheme({
      users: {
        mama: { bg: 'sky', accent: 'forest', updatedAt: '2026-12-18T09:00:00Z' },
        baba: { accent: 'teal', updatedAt: '2026-12-18T10:00:00Z' },
        cici: { bg: 'sand', updatedAt: '2026-12-18T07:00:00Z' },
      },
    });
    const merged = mergeTheme(local, remote);
    expect(merged.users.mama).toEqual({ bg: 'sky', accent: 'forest', updatedAt: '2026-12-18T09:00:00Z' });
    expect(merged.users.baba).toEqual({ accent: 'plum', updatedAt: '2026-12-18T12:00:00Z' });
    expect(merged.users.cici).toEqual({ bg: 'sand', updatedAt: '2026-12-18T07:00:00Z' });
  });

  it('mergeTheme：远端的「恢复默认」墓碑（时间戳更新）能压过本机旧主题', function () {
    const local = cleanTheme({ users: { mama: { bg: 'rose', accent: 'plum', updatedAt: '2026-12-18T09:00:00Z' } } });
    const remote = cleanTheme({ users: { mama: { updatedAt: '2026-12-18T10:00:00Z', by: 'mama' } } });
    const merged = mergeTheme(local, remote);
    expect(isDefaultTheme(merged.users.mama)).toBe(true);
    expect(merged.users.mama.updatedAt).toBe('2026-12-18T10:00:00Z');
    /* 反过来：本机墓碑比远端旧主题新 → 本机赢 */
    const back = mergeTheme(
      { users: { mama: { updatedAt: '2026-12-18T11:00:00Z' } } },
      { users: { mama: { bg: 'rose', updatedAt: '2026-12-18T09:00:00Z' } } }
    );
    expect(isDefaultTheme(back.users.mama)).toBe(true);
  });

  it('mergeTheme：时间戳相同有内容的优先（远端优先），没时间戳时本机有内容优先', function () {
    const a = mergeTheme(
      { users: { mama: { bg: 'rose', updatedAt: 't1' } } },
      { users: { mama: { bg: 'mint', updatedAt: 't1' } } }
    );
    expect(a.users.mama.bg).toBe('mint');
    const b = mergeTheme(
      { users: { mama: { bg: 'rose', updatedAt: 't1' } } },
      { users: { mama: { updatedAt: 't1' } } }
    );
    expect(b.users.mama.bg).toBe('rose');
    const c = mergeTheme(
      { users: { mama: { bg: 'rose' } } },
      { users: { mama: { updatedAt: 't2' } } }
    );
    expect(isDefaultTheme(c.users.mama)).toBe(true);
    expect(mergeTheme(null, null)).toEqual(emptyTheme());
  });

  it('adoptLocalTheme 带着 updatedAt 接过去', function () {
    const local = cleanTheme({ users: { _local: { bg: 'mint', updatedAt: '2026-12-18T08:00:00Z' } } });
    const r = adoptLocalTheme(local, 'mama');
    expect(r.doc.users.mama).toEqual({ bg: 'mint', updatedAt: '2026-12-18T08:00:00Z' });
  });
});

describe('主题出站过滤（themeForAccount / needsThemePush）', function () {
  const both = cleanTheme({
    users: {
      mama: { bg: 'mint', accent: 'forest', image: TINY_IMG, updatedAt: '2026-12-18T09:00:00Z' },
      baba: { bg: 'rose', accent: 'plum', updatedAt: '2026-12-18T12:00:00Z' },
      _local: { bg: 'sky', updatedAt: '2026-12-18T13:00:00Z' },
    },
  });

  it('themeForAccount 只取当前账号那一份，别人的设置不混进来', function () {
    const own = themeForAccount(both, 'mama');
    expect(own).toBeDefined();
    expect(Object.keys(own!.users)).toEqual(['mama']);
    expect(own!.users.mama).toEqual({
      bg: 'mint',
      accent: 'forest',
      image: TINY_IMG,
      scrim: 30,
      blur: 0,
      updatedAt: '2026-12-18T09:00:00Z',
    });
    expect(JSON.stringify(own)).not.toContain('rose');
    expect(JSON.stringify(own)).not.toContain('plum');
    expect(JSON.stringify(own)).not.toContain('"sky"');
    const babaOwn = themeForAccount(both, 'baba');
    expect(Object.keys(babaOwn!.users)).toEqual(['baba']);
    expect(JSON.stringify(babaOwn)).not.toContain(TINY_IMG);
  });

  it('themeForAccount：_local、空账号、不存在账号与空条目都不出站；墓碑与老数据保留', function () {
    expect(themeForAccount(both, '_local')).toBeUndefined();
    expect(themeForAccount(both, '')).toBeUndefined();
    expect(themeForAccount(both, 'cici')).toBeUndefined();
    expect(themeForAccount(null, 'mama')).toBeUndefined();
    expect(themeForAccount(undefined, 'mama')).toBeUndefined();
    expect(themeForAccount({ users: null } as unknown as ThemeDoc, 'mama')).toBeUndefined();
    expect(themeForAccount({ users: { mama: {} } }, 'mama')).toBeUndefined();
    expect(themeForAccount({ users: { mama: { updatedAt: 't1' } } }, 'mama')).toEqual({
      users: { mama: { updatedAt: 't1' } },
    });
    expect(themeForAccount({ users: { mama: { bg: 'mint' } } }, 'mama')).toEqual({
      users: { mama: { bg: 'mint' } },
    });
  });

  it('needsThemePush：只比当前账号；别人更新的时间戳不触发回推', function () {
    const local = cleanTheme({
      users: {
        mama: { bg: 'mint', updatedAt: '2026-12-18T08:00:00Z' },
        baba: { bg: 'rose', updatedAt: '2026-12-18T12:00:00Z' },
      },
    });
    const remote = cleanTheme({
      users: {
        mama: { bg: 'sky', updatedAt: '2026-12-18T09:00:00Z' },
        baba: { accent: 'teal', updatedAt: '2026-12-18T11:00:00Z' },
      },
    });
    expect(needsThemePush(local, remote, 'mama')).toBe(false);
    expect(needsThemePush(local, remote, 'baba')).toBe(true);
    // 远端（老服务端）里别人的时间戳比本账号新，也不该让本账号重复上传
    const remoteBabaNewer = cleanTheme({
      users: {
        mama: { bg: 'sky', updatedAt: '2026-12-18T09:00:00Z' },
        baba: { bg: 'rose', updatedAt: '2026-12-18T23:00:00Z' },
      },
    });
    expect(needsThemePush(local, remoteBabaNewer, 'mama')).toBe(false);
    // 本机另一个账号的时间戳更新，不影响当前账号的判断
    const localBabaNewer = cleanTheme({
      users: {
        mama: { bg: 'mint', updatedAt: '2026-12-18T08:00:00Z' },
        baba: { bg: 'rose', updatedAt: '2026-12-18T23:00:00Z' },
      },
    });
    const remoteMamaOlder = cleanTheme({ users: { mama: { bg: 'sky', updatedAt: '2026-12-18T09:00:00Z' } } });
    expect(needsThemePush(localBabaNewer, remoteMamaOlder, 'mama')).toBe(false);
  });

  it('needsThemePush：远端没有/本机没有/墓碑恢复默认/时间戳相同', function () {
    const old = { users: { mama: { bg: 'mint', updatedAt: '2026-12-18T09:00:00Z' } } };
    const tomb = { users: { mama: { updatedAt: '2026-12-18T10:00:00Z' } } };
    const newer = { users: { mama: { bg: 'rose', updatedAt: '2026-12-18T11:00:00Z' } } };
    expect(needsThemePush(old, null, 'mama')).toBe(true);
    expect(needsThemePush(tomb, null, 'mama')).toBe(true);
    expect(needsThemePush(old, tomb, 'mama')).toBe(false);
    expect(needsThemePush(tomb, old, 'mama')).toBe(true);
    expect(needsThemePush(newer, old, 'mama')).toBe(true);
    expect(needsThemePush(old, old, 'mama')).toBe(false);
    expect(needsThemePush({ users: { _local: { bg: 'mint', updatedAt: 't9' } } }, null, 'mama')).toBe(false);
    expect(needsThemePush(old, null, '_local')).toBe(false);
    expect(needsThemePush(emptyTheme(), null, 'mama')).toBe(false);
  });
});
