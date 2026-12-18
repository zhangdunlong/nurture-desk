/**
 * 名称与图标（品牌自定义）：桌面侧栏顶部 / 登录页 / 介绍页 / 浏览器标题 / 分享文案里的
 * 「育 + 暖橙育儿台」可以换成自己的名字与图片。
 *
 * 和主题（跟着账号同步）不同：名称与图标只存在这台设备（kv key='brand'），
 * 不推云端、不进家庭布局；换设备或家人换账号各用各的。登录前设在 `_local` 下的，
 * 登录后接到当前账号名下。
 *
 * 只放纯函数（清洗、解析、摘要），碰 DOM 的写入在 apply.ts，图片压缩在 image.ts。
 */

export const BRAND_DEFAULT_NAME = '暖橙育儿台';
export const BRAND_DEFAULT_MARK = '育';
/** 没改过名字时浏览器标题保持原来的产品名 */
export const BRAND_DEFAULT_TITLE = '暖橙育儿工作台';

/** 名称上限：侧栏牌子 236px 宽里放得下 12 个汉字左右（允许换行） */
export const BRAND_NAME_MAX = 12;
/** 图标压成 256px 方形 JPEG 后通常 10~30KB；上限留足余量但仍远小于背景图 */
export const BRAND_IMAGE_MAX_CHARS = 240000;

export interface BrandScope {
  /** 自定义名称；缺省即默认「暖橙育儿台」 */
  name?: string;
  /** 自定义图标（方形压缩后的 JPEG data URL）；缺省用「育」字块 */
  image?: string;
}

export interface BrandDoc {
  users: Record<string, BrandScope>;
}

export function emptyBrand(): BrandDoc {
  return { users: {} };
}

/** 未登录（游客 / 仅本机）用 `_local`，登录后接过去（见 adoptLocalBrand） */
export function brandUserKey(username?: string | null): string {
  return username || '_local';
}

const EMPTY_BRAND: BrandScope = {};

export function brandScopeOf(doc: BrandDoc | null | undefined, key: string): BrandScope {
  const u = doc && doc.users ? doc.users[key] : undefined;
  return u || EMPTY_BRAND;
}

/** 名称清洗：去首尾空白、把连续空白收成一个、去掉控制字符，按字符（不按 UTF-16 码元）截断 */
export function cleanBrandName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const chars = Array.from(s);
  if (chars.length > BRAND_NAME_MAX) s = chars.slice(0, BRAND_NAME_MAX).join('');
  return s.trim();
}

/** 名称输入校验：返回空串表示可用，否则返回给用户看的原因 */
export function brandNameError(raw: string): string {
  const s = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim() : '';
  if (!s) return '';
  if (Array.from(s).length > BRAND_NAME_MAX) {
    return '名称最多 ' + BRAND_NAME_MAX + ' 个字，现在是 ' + Array.from(s).length + ' 个。';
  }
  return '';
}

/** 图标只收压缩后的图片 data URL，且不能超过体积上限 */
export function cleanBrandImage(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return '';
  if (raw.length > BRAND_IMAGE_MAX_CHARS) return '';
  if (!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw)) return '';
  return raw;
}

/** 把任意输入收敛成合法的 BrandScope；未知键、空名称、非法/超大图片一律丢弃 */
export function cleanBrandScope(raw: unknown): BrandScope {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const out: BrandScope = {};
  const name = cleanBrandName(r.name);
  if (name && name !== BRAND_DEFAULT_NAME) out.name = name;
  const image = cleanBrandImage(r.image);
  if (image) out.image = image;
  return out;
}

export function cleanBrand(raw: unknown): BrandDoc {
  const out = emptyBrand();
  if (!raw || typeof raw !== 'object') return out;
  const users = (raw as { users?: unknown }).users;
  if (!users || typeof users !== 'object') return out;
  const names = Object.keys(users as Record<string, unknown>);
  for (let i = 0; i < names.length && i < 100; i++) {
    const n = names[i];
    if (!n || n.length > 64) continue;
    const sc = cleanBrandScope((users as Record<string, unknown>)[n]);
    if (Object.keys(sc).length) out.users[n] = sc;
  }
  return out;
}

export interface ResolvedBrand {
  /** 实际显示的名称（没改过就是默认「暖橙育儿台」） */
  name: string;
  /** 实际显示的图标 data URL；空串则显示「育」字块 */
  image: string;
  /** 是否改过名称或图标 */
  hasCustom: boolean;
}

export function resolveBrand(raw: unknown): ResolvedBrand {
  const sc = cleanBrandScope(raw);
  return {
    name: sc.name || BRAND_DEFAULT_NAME,
    image: sc.image || '',
    hasCustom: Boolean(sc.name || sc.image),
  };
}

export function isDefaultBrand(raw: unknown): boolean {
  const sc = cleanBrandScope(raw);
  return !sc.name && !sc.image;
}

/** 「我的」页入口副标题：当前名称一句话摘要 */
export function brandSummary(raw: unknown): string {
  const sc = cleanBrandScope(raw);
  return (sc.name || BRAND_DEFAULT_NAME) + ' · ' + (sc.image ? '自定义图标' : '默认图标');
}

/** 浏览器标签标题：默认保持产品名，自定义过名称就用自定义名称 */
export function brandDocumentTitle(raw: unknown): string {
  const sc = cleanBrandScope(raw);
  return sc.name || BRAND_DEFAULT_TITLE;
}

/** 登录前 `_local` 下的品牌设置：当前账号还没有自己的条目时接过去（同 adoptLocalTheme） */
export function adoptLocalBrand(docRaw: unknown, username: string): { doc: BrandDoc; changed: boolean } {
  const doc = cleanBrand(docRaw);
  if (!username || doc.users[username] || !doc.users['_local']) return { doc: doc, changed: false };
  const src = doc.users['_local'];
  const next: BrandScope = {};
  if (src.name) next.name = src.name;
  if (src.image) next.image = src.image;
  const users: Record<string, BrandScope> = { ...doc.users };
  users[username] = next;
  delete users['_local'];
  return { doc: { users: users }, changed: true };
}
