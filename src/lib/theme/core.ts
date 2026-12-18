/**
 * 主题与背景：背景色、主色、自定义背景图。
 *
 * 跟着账号同步（随 /api/state 一起拉取与推送，按账号 + updatedAt 合并）：
 *  - 本机 IndexedDB kv 仍存一份（key='theme'），离线/游客/只读成员照常可用；
 *  - 登录后本机与云端按账号各自取新，换设备登录同一个账号自动带上；
 *  - 背景图比较大（压完最多约 660KB），所以推送时只在主题改过才带它，
 *    读取时服务端也只回调用者自己那一份（别的账号的图不占流量）。
 *  - 登录前记在 `_local` 下的，登录后接到当前账号名下（adoptLocalTheme）。
 *
 * 只放纯函数（颜色换算、对比度校验、清洗、合并、解析成 CSS 变量），单测直接跑；
 * 碰 DOM 的写入在 apply.ts，图片压缩在 image.ts。
 */

/** 与 tokens.css 的 --text / 默认底色 / 默认主色保持一致 */
export const THEME_TEXT = '#2a1d18';
export const THEME_WHITE = '#ffffff';
export const THEME_DEFAULT_BG = '#fbf7f3';
export const THEME_DEFAULT_ACCENT = '#b4472b';

/** 背景色与正文的对比度下限：卡片底色始终是白的，只有画布换色，文字不能糊 */
export const MIN_BG_CONTRAST = 7;
/** 主色在白底（按钮白字）与背景色（链接文字）上的对比度下限 */
export const MIN_ACCENT_CONTRAST = 4.5;

/** 背景图 data URL 的最大字符数（约 660KB 原图）。再大就不该塞进 IndexedDB 的 kv */
export const IMAGE_MAX_CHARS = 900000;
export const SCRIM_MAX = 80;
export const BLUR_MAX = 16;
export const DEFAULT_SCRIM = 30;

export interface ThemeColorPreset {
  id: string;
  label: string;
  color: string;
}

/** 背景色预设：全部为浅色（已按 MIN_BG_CONTRAST 校验），自定义只收达标的浅色 */
export const BG_PRESETS: ThemeColorPreset[] = [
  { id: 'default', label: '暖白', color: '#fbf7f3' },
  { id: 'rose', label: '樱花粉', color: '#fdf1f4' },
  { id: 'mint', label: '薄荷绿', color: '#eef7f1' },
  { id: 'sky', label: '天青', color: '#eef4fa' },
  { id: 'cream', label: '奶油黄', color: '#fcf6e3' },
  { id: 'lilac', label: '丁香紫', color: '#f4f0fa' },
  { id: 'sand', label: '燕麦', color: '#f3efe9' },
];

/** 主色预设：全部通过白底 ≥ 4.5:1 与全部背景预设 ≥ 4.5:1 */
export const ACCENT_PRESETS: ThemeColorPreset[] = [
  { id: 'default', label: '暖橙', color: '#b4472b' },
  { id: 'rose', label: '玫红', color: '#b23a62' },
  { id: 'indigo', label: '靛蓝', color: '#3d55a5' },
  { id: 'forest', label: '松绿', color: '#2f6b4f' },
  { id: 'plum', label: '绛紫', color: '#7a3f96' },
  { id: 'teal', label: '黛青', color: '#1f6a73' },
  { id: 'cocoa', label: '可可', color: '#7a4a2a' },
];

/** 一个账号的主题设置；字段缺省即默认 */
export interface ThemeScope {
  /** 背景色预设 id；'custom' 时用 bgColor */
  bg?: string;
  /** 自定义背景色 #rrggbb */
  bgColor?: string;
  /** 主色预设 id；'custom' 时用 accentColor */
  accent?: string;
  /** 自定义主色 #rrggbb */
  accentColor?: string;
  /** 自定义背景图（压缩后的 data URL） */
  image?: string;
  /** 背景图上的白色遮罩浓度 0..80（百分比） */
  scrim?: number;
  /** 背景图模糊 0..16（px） */
  blur?: number;
  /** 最后修改时间（ISO）；跨设备按它取新。「恢复默认」也留一条带时间戳的空条目当墓碑 */
  updatedAt?: string;
  /** 最后修改人（服务端补） */
  by?: string;
}

export interface ThemeDoc {
  users: Record<string, ThemeScope>;
}

export function emptyTheme(): ThemeDoc {
  return { users: {} };
}

/** 未登录（游客 / 仅本机）用 `_local`，登录后接过去（见 adoptLocalTheme） */
export function themeUserKey(username?: string | null): string {
  return username || '_local';
}

const EMPTY_SCOPE: ThemeScope = {};

export function themeScopeOf(doc: ThemeDoc | null | undefined, key: string): ThemeScope {
  const u = doc && doc.users ? doc.users[key] : undefined;
  return u || EMPTY_SCOPE;
}

export function bgPresetById(id: string): ThemeColorPreset | undefined {
  for (let i = 0; i < BG_PRESETS.length; i++) {
    if (BG_PRESETS[i].id === id) return BG_PRESETS[i];
  }
  return undefined;
}

export function accentPresetById(id: string): ThemeColorPreset | undefined {
  for (let i = 0; i < ACCENT_PRESETS.length; i++) {
    if (ACCENT_PRESETS[i].id === id) return ACCENT_PRESETS[i];
  }
  return undefined;
}

/* ---------------------------------------------------------------- 颜色换算 */

/** 把 #rgb / #rrggbb（可省 #、大小写随意）规整成小写 #rrggbb；不合法返回 null */
export function normalizeHex(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().toLowerCase();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
  return '#' + h;
}

export function hexRgb(hex: string): [number, number, number] {
  const h = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function pad2(n: number): string {
  let v = Math.max(0, Math.min(255, Math.round(n)));
  let s = v.toString(16);
  if (s.length < 2) s = '0' + s;
  return s;
}

/** 混色：weightB 是 b 占的比例（0 = 全 a，1 = 全 b） */
export function mixHex(a: string, b: string, weightB: number): string {
  const ca = normalizeHex(a) || '#000000';
  const cb = normalizeHex(b) || '#000000';
  const w = Math.max(0, Math.min(1, weightB));
  const ra = hexRgb(ca);
  const rb = hexRgb(cb);
  return (
    '#' +
    pad2(ra[0] * (1 - w) + rb[0] * w) +
    pad2(ra[1] * (1 - w) + rb[1] * w) +
    pad2(ra[2] * (1 - w) + rb[2] * w)
  );
}

export function relativeLuminance(hex: string): number {
  const c = normalizeHex(hex);
  if (!c) return 0;
  const rgb = hexRgb(c);
  const lin: number[] = [];
  for (let i = 0; i < 3; i++) {
    const v = rgb[i] / 255;
    lin.push(v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  }
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/** WCAG 对比度；任一颜色不合法返回 0（当作不达标） */
export function contrastRatio(a: string, b: string): number {
  const ca = normalizeHex(a);
  const cb = normalizeHex(b);
  if (!ca || !cb) return 0;
  const l1 = relativeLuminance(ca);
  const l2 = relativeLuminance(cb);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/* ---------------------------------------------------------------- 校验（界面提示用） */

/** 背景色不能太深：返回空串表示可用，否则返回给用户看的原因 */
export function bgColorError(hex: string, accent?: string): string {
  const c = normalizeHex(hex);
  if (!c) return '颜色要写成 #RRGGBB，例如 #eef4fa。';
  if (contrastRatio(c, THEME_TEXT) < MIN_BG_CONTRAST) {
    return '背景色太深了：深色文字会看不清，请选浅一些的颜色。';
  }
  const ac = normalizeHex(accent) || THEME_DEFAULT_ACCENT;
  if (contrastRatio(ac, c) < MIN_ACCENT_CONTRAST) {
    return '这个底色上主色链接会看不清：把底色选浅一点，或换一个更深的主色。';
  }
  return '';
}

/** 主色要同时压得住白底按钮（白字）和背景色上的链接文字 */
export function accentColorError(hex: string, bg?: string): string {
  const c = normalizeHex(hex);
  if (!c) return '颜色要写成 #RRGGBB，例如 #b4472b。';
  if (contrastRatio(c, THEME_WHITE) < MIN_ACCENT_CONTRAST) {
    return '主色太浅了：按钮上的白字会看不清，请选深一点的颜色。';
  }
  const background = normalizeHex(bg) || THEME_DEFAULT_BG;
  if (contrastRatio(c, background) < MIN_ACCENT_CONTRAST) {
    return '主色在这个背景色上会看不清，请换更深一点的颜色。';
  }
  return '';
}

/* ---------------------------------------------------------------- 清洗 */

export function cleanThemeImage(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return '';
  if (raw.length > IMAGE_MAX_CHARS) return '';
  if (!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw)) return '';
  return raw;
}

function cleanScrim(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !isFinite(raw)) return fallback;
  return Math.max(0, Math.min(SCRIM_MAX, Math.round(raw)));
}

function cleanBlur(raw: unknown): number {
  if (typeof raw !== 'number' || !isFinite(raw)) return 0;
  return Math.max(0, Math.min(BLUR_MAX, Math.round(raw)));
}

/** 把任意输入收敛成合法的 ThemeScope；未知键、不达标颜色、超大/非图片串一律丢弃 */
export function cleanThemeScope(raw: unknown): ThemeScope {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;

  let bgId = 'default';
  if (typeof r.bg === 'string' && (r.bg === 'custom' || bgPresetById(r.bg))) bgId = r.bg;
  let bgColor = '';
  if (bgId === 'custom') {
    const c = normalizeHex(r.bgColor);
    if (c && contrastRatio(c, THEME_TEXT) >= MIN_BG_CONTRAST) bgColor = c;
    else bgId = 'default';
  }

  let accentId = 'default';
  if (typeof r.accent === 'string' && (r.accent === 'custom' || accentPresetById(r.accent))) accentId = r.accent;
  let accentColor = '';
  if (accentId === 'custom') {
    const c = normalizeHex(r.accentColor);
    if (c && contrastRatio(c, THEME_WHITE) >= MIN_ACCENT_CONTRAST) accentColor = c;
    else accentId = 'default';
  }

  /* 主色在最终背景上也要看得清：不满足先把主色退回默认，再不行把背景退回默认 */
  let bg = bgId === 'custom' ? bgColor : (bgPresetById(bgId) || BG_PRESETS[0]).color;
  let accent = accentId === 'custom' ? accentColor : (accentPresetById(accentId) || ACCENT_PRESETS[0]).color;
  if (contrastRatio(accent, bg) < MIN_ACCENT_CONTRAST) {
    accentId = 'default';
    accentColor = '';
    accent = THEME_DEFAULT_ACCENT;
    if (contrastRatio(accent, bg) < MIN_ACCENT_CONTRAST) {
      bgId = 'default';
      bgColor = '';
      bg = THEME_DEFAULT_BG;
    }
  }

  const out: ThemeScope = {};
  if (bgId !== 'default') {
    out.bg = bgId;
    if (bgId === 'custom') out.bgColor = bgColor;
  }
  if (accentId !== 'default') {
    out.accent = accentId;
    if (accentId === 'custom') out.accentColor = accentColor;
  }
  const image = cleanThemeImage(r.image);
  if (image) {
    out.image = image;
    out.scrim = cleanScrim(r.scrim, DEFAULT_SCRIM);
    out.blur = cleanBlur(r.blur);
  }
  if (typeof r.updatedAt === 'string' && r.updatedAt) out.updatedAt = r.updatedAt.slice(0, 64);
  if (typeof r.by === 'string' && r.by) out.by = r.by.slice(0, 64);
  return out;
}

export function cleanTheme(raw: unknown): ThemeDoc {
  const out = emptyTheme();
  if (!raw || typeof raw !== 'object') return out;
  const users = (raw as { users?: unknown }).users;
  if (!users || typeof users !== 'object') return out;
  const names = Object.keys(users as Record<string, unknown>);
  for (let i = 0; i < names.length && i < 100; i++) {
    const n = names[i];
    if (!n || n.length > 64) continue;
    const sc = cleanThemeScope((users as Record<string, unknown>)[n]);
    /* 有内容才留；「恢复默认」留下的墓碑（只有 updatedAt）也要留，否则同步时
       别的设备不知道这边已经清空了 */
    if (Object.keys(sc).length) out.users[n] = sc;
  }
  return out;
}

/** 这个账号是不是真改过主题（忽略 updatedAt/by 这类元字段） */
function hasThemeContent(raw: unknown): boolean {
  const sc = cleanThemeScope(raw);
  return Boolean(sc.bg || sc.accent || sc.image);
}

/** 本机可有多份主题，出站只取已登录账号自己的条目，包括恢复默认的墓碑。 */
export function themeForAccount(doc: ThemeDoc | null | undefined, username: string): ThemeDoc | undefined {
  if (
    !username ||
    username === '_local' ||
    !doc ||
    !doc.users ||
    !Object.prototype.hasOwnProperty.call(doc.users, username)
  ) {
    return undefined;
  }
  const own = doc.users[username];
  if (!own || (!own.updatedAt && !hasThemeContent(own))) return undefined;
  return { users: { [username]: own } };
}

/** 比较同一账号，避免其他账号的新时间戳触发回推，或盖住本账号的更新。 */
export function needsThemePush(local: ThemeDoc, remote: ThemeDoc | null, username: string): boolean {
  const own = themeForAccount(local, username);
  if (!own) return false;
  const cloud = themeForAccount(remote, username);
  return !cloud || themeStamp(own) > themeStamp(cloud);
}

/** 文档里所有主题条目的最大时间戳（含墓碑） */
export function themeStamp(doc: ThemeDoc | null | undefined): string {
  if (!doc || !doc.users) return '';
  let max = '';
  const names = Object.keys(doc.users);
  for (let i = 0; i < names.length; i++) {
    const t = String((doc.users[names[i]] && doc.users[names[i]].updatedAt) || '');
    if (t > max) max = t;
  }
  return max;
}

/** 文档里有没有任何账号设过主题（用于判断要不要把本机主题推上去） */
export function hasTheme(doc: ThemeDoc | null | undefined): boolean {
  if (!doc || !doc.users) return false;
  const names = Object.keys(doc.users);
  for (let i = 0; i < names.length; i++) {
    if (hasThemeContent(doc.users[names[i]])) return true;
  }
  return false;
}

/**
 * 合并本机与远端的主题：每个账号各自按 updatedAt 取新。
 * 时间戳相同：远端有内容就用远端，否则用本机；都没有时间戳时本机有内容优先。
 */
export function mergeTheme(localRaw: unknown, remoteRaw: unknown): ThemeDoc {
  const local = cleanTheme(localRaw);
  const remote = cleanTheme(remoteRaw);
  const out = emptyTheme();
  const names: Record<string, boolean> = {};
  Object.keys(local.users).forEach(function (n) {
    names[n] = true;
  });
  Object.keys(remote.users).forEach(function (n) {
    names[n] = true;
  });
  const keys = Object.keys(names);
  for (let i = 0; i < keys.length && i < 100; i++) {
    const n = keys[i];
    const a = local.users[n];
    const b = remote.users[n];
    if (!a) {
      if (b) out.users[n] = b;
      continue;
    }
    if (!b) {
      out.users[n] = a;
      continue;
    }
    const at = String(a.updatedAt || '');
    const bt = String(b.updatedAt || '');
    if (bt > at) out.users[n] = b;
    else if (at > bt) out.users[n] = a;
    else if (hasThemeContent(b) || !hasThemeContent(a)) out.users[n] = b;
    else out.users[n] = a;
  }
  return out;
}

/* ---------------------------------------------------------------- 解析 */

export interface ResolvedTheme {
  /** 生效的背景预设 id：'default' | 预设 id | 'custom' */
  bgId: string;
  /** 生效的背景色 #rrggbb */
  bg: string;
  /** 生效的主色预设 id：'default' | 预设 id | 'custom' */
  accentId: string;
  /** 生效的主色 #rrggbb */
  accent: string;
  image: string;
  scrim: number;
  blur: number;
  /** 是否改过任何一项（全默认时为 false） */
  hasCustom: boolean;
  /** 要写到 <html> 上的 CSS 变量覆盖；默认主题为空对象，回落到 tokens.css */
  vars: Record<string, string>;
}

export function resolveTheme(raw: unknown): ResolvedTheme {
  const scope = cleanThemeScope(raw);
  const bgId = scope.bg || 'default';
  const bg =
    bgId === 'custom' && scope.bgColor
      ? scope.bgColor
      : (bgPresetById(bgId) || BG_PRESETS[0]).color;
  const accentId = scope.accent || 'default';
  const accent =
    accentId === 'custom' && scope.accentColor
      ? scope.accentColor
      : (accentPresetById(accentId) || ACCENT_PRESETS[0]).color;

  const vars: Record<string, string> = {};
  if (bgId !== 'default') {
    vars['--bg'] = bg;
    vars['--bg-glow'] = bg;
  }
  if (accentId !== 'default') {
    /* 与 tokens.css 默认暖橙同一套关系：
       按压更深、浅底是主色 10% 混白、装饰色 30% 混白、柔和底 78% 混白、装饰描边用 rgb 变量 */
    vars['--primary'] = accent;
    vars['--primary-press'] = mixHex(accent, '#000000', 0.16);
    vars['--primary-tint'] = mixHex('#ffffff', accent, 0.1);
    vars['--accent'] = mixHex(accent, '#ffffff', 0.3);
    vars['--accent-soft'] = mixHex(accent, '#ffffff', 0.78);
    const rgb = hexRgb(accent);
    vars['--primary-rgb'] = rgb[0] + ', ' + rgb[1] + ', ' + rgb[2];
  }
  const image = scope.image || '';
  const hasCustom = bgId !== 'default' || accentId !== 'default' || Boolean(image);
  return {
    bgId: bgId,
    bg: bg,
    accentId: accentId,
    accent: accent,
    image: image,
    scrim: image ? (scope.scrim !== undefined ? scope.scrim : DEFAULT_SCRIM) : 0,
    blur: image ? scope.blur || 0 : 0,
    hasCustom: hasCustom,
    vars: vars,
  };
}

export function isDefaultTheme(raw: unknown): boolean {
  const sc = cleanThemeScope(raw);
  return !sc.bg && !sc.accent && !sc.image;
}

/** 「我的」页入口副标题：当前主题一句话摘要 */
export function themeSummary(raw: unknown): string {
  const scope = cleanThemeScope(raw);
  const bgId = scope.bg || 'default';
  const accentId = scope.accent || 'default';
  const bgLabel = bgId === 'custom' ? '自定义底色' : (bgPresetById(bgId) || BG_PRESETS[0]).label;
  const accentLabel = accentId === 'custom' ? '自定义主色' : (accentPresetById(accentId) || ACCENT_PRESETS[0]).label;
  return bgLabel + ' · ' + accentLabel + ' · ' + (scope.image ? '自定义背景图' : '无背景图');
}

/** 登录前 `_local` 下的主题：当前账号还没有自己的条目时接过去（同 adoptLocalRecent） */
export function adoptLocalTheme(docRaw: unknown, username: string): { doc: ThemeDoc; changed: boolean } {
  const doc = cleanTheme(docRaw);
  if (!username || doc.users[username] || !doc.users['_local']) return { doc: doc, changed: false };
  const src = doc.users['_local'];
  const users: Record<string, ThemeScope> = { ...doc.users };
  const next: ThemeScope = {};
  if (src.bg) next.bg = src.bg;
  if (src.bgColor) next.bgColor = src.bgColor;
  if (src.accent) next.accent = src.accent;
  if (src.accentColor) next.accentColor = src.accentColor;
  if (src.image) next.image = src.image;
  if (src.scrim !== undefined) next.scrim = src.scrim;
  if (src.blur !== undefined) next.blur = src.blur;
  if (src.updatedAt) next.updatedAt = src.updatedAt;
  users[username] = next;
  delete users['_local'];
  return { doc: { users: users }, changed: true };
}
