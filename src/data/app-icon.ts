/**
 * 手机桌面图标（仅 Android 壳）：六款功能图标的目录、当前选择与切换。
 *
 * 图标资源（mipmap-xxxhdpi/ic_launcher、ic_launcher_sakura、ic_launcher_night、
 * ic_launcher_matcha、ic_launcher_book、ic_launcher_sunrise 及自适应背景与单色剪影）
 * 由 tools/icons/gen_icons.py 生成；应用内预览图在 src/assets/app-icons/<id>.png（同一脚本输出）。
 * Android 端每款对应一个 <activity-alias>，由 AppIconPlugin 启停来换桌面图标，这里只负责：
 *   - 保存每款的展示信息（名称、一句话说明）；
 *   - 调原生插件查询 / 切换当前样式；
 *   - 在 localStorage 里留一份缓存（nd_app_icon），原生读不到时兜底显示。
 * 只影响本机桌面图标，不涉及账号、不推云端。
 */
import { registerPlugin } from '@capacitor/core';
import { appShell } from './app-update';

export type AppIconId = 'default' | 'sakura' | 'night' | 'matcha' | 'book' | 'sunrise';

export type AppIconDef = {
  id: AppIconId;
  name: string;
  /** 一句话说明：画的是什么、对应哪项功能（用于无障碍标签与提示） */
  hint: string;
};

/** 顺序与 AndroidManifest 的六个 activity-alias、AppIconPlugin 的 IDS、gen_icons.py 的 ORDER 一致 */
export const APP_ICONS: AppIconDef[] = [
  { id: 'default', name: '暖怀', hint: '暖橙 · 准妈妈侧影里一颗小心：守护与陪伴（默认）' },
  { id: 'sakura', name: '小脚印', hint: '樱粉紫 · 一对小脚印：胎动与成长记录' },
  { id: 'night', name: '晚安曲', hint: '夜空 · 月牙与星：胎教故事和睡前陪伴' },
  { id: 'matcha', name: '新芽', hint: '抹茶绿 · 两片嫩叶：一天天长大' },
  { id: 'book', name: '绘本', hint: '晴空蓝 · 翻开的书与星：故事和知识库' },
  { id: 'sunrise', name: '晨光', hint: '蜜桃金 · 地平线上的太阳：等待相见的日子' },
];

export const APP_ICON_DEFAULT: AppIconId = 'default';

/** 把任意输入（原生返回值 / 本地缓存 / 脏数据）收敛成合法 id，认不出回默认 */
export function normalizeAppIconId(v: unknown): AppIconId {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  for (let i = 0; i < APP_ICONS.length; i++) {
    if (APP_ICONS[i].id === s) return APP_ICONS[i].id;
  }
  return APP_ICON_DEFAULT;
}

export function appIconName(id: AppIconId): string {
  for (let i = 0; i < APP_ICONS.length; i++) {
    if (APP_ICONS[i].id === id) return APP_ICONS[i].name;
  }
  return APP_ICONS[0].name;
}

export function appIconDef(id: AppIconId): AppIconDef {
  for (let i = 0; i < APP_ICONS.length; i++) {
    if (APP_ICONS[i].id === id) return APP_ICONS[i];
  }
  return APP_ICONS[0];
}

const LS_KEY = 'nd_app_icon';

/** 读本地缓存（原生调用失败或尚未返回时先显示它） */
export function cachedAppIcon(): AppIconId {
  try {
    return normalizeAppIconId(window.localStorage.getItem(LS_KEY));
  } catch (e) {
    return APP_ICON_DEFAULT;
  }
}

function saveCached(id: AppIconId): void {
  try {
    window.localStorage.setItem(LS_KEY, id);
  } catch (e) {
    // 隐私模式 / 配额满：不影响原生里的选择
  }
}

interface AppIconPlugin {
  getCurrent(): Promise<{ ok?: boolean; current?: string }>;
  setIcon(options: { id: string }): Promise<{ ok?: boolean; current?: string }>;
  pinCustomIcon(options: { dataUrl: string }): Promise<{ ok?: boolean }>;
}

const NativeAppIcon = registerPlugin<AppIconPlugin>('AppIcon');

/** 桌面图标切换只在 Android 壳里可用（网页 / 桌面端不显示这一节） */
export function appIconAvailable(): boolean {
  return appShell() === 'android';
}

/** 查询当前桌面图标样式：以系统里生效的 alias 为准，失败时回退到本地缓存 */
export async function getAppIcon(): Promise<AppIconId> {
  if (!appIconAvailable()) return cachedAppIcon();
  try {
    const r = await NativeAppIcon.getCurrent();
    const id = normalizeAppIconId(r && r.current);
    saveCached(id);
    return id;
  } catch (e) {
    return cachedAppIcon();
  }
}

export type SetAppIconResult = { ok: boolean; current: AppIconId; error?: string };

function errText(e: unknown): string {
  if (e && typeof e === 'object') {
    const m = (e as { message?: unknown }).message;
    if (typeof m === 'string' && m.trim()) return m.trim();
  }
  if (typeof e === 'string' && e.trim()) return e.trim();
  return '';
}

/** 切换桌面图标：成功返回 ok=true 与原生确认后的当前样式；失败时 current 仍是原来的 */
export async function setAppIcon(id: AppIconId): Promise<SetAppIconResult> {
  const want = normalizeAppIconId(id);
  const cur = cachedAppIcon();
  if (!appIconAvailable()) {
    return { ok: false, current: cur, error: '桌面图标只能在 Android 手机端切换' };
  }
  try {
    const r = await NativeAppIcon.setIcon({ id: want });
    const got = normalizeAppIconId(r && r.current ? r.current : want);
    const ok = !r || r.ok !== false;
    if (ok) saveCached(got);
    return ok ? { ok: true, current: got } : { ok: false, current: cur };
  } catch (e) {
    const msg = errText(e);
    return { ok: false, current: cur, error: msg || '切换失败，请稍后再试' };
  }
}

/* ------------------------------------------------------------------------- */
/* 自定义图片图标（上传一张图 → 钉成桌面快捷方式）                              */
/* ------------------------------------------------------------------------- */

const CUSTOM_KEY = 'nd_app_icon_custom';
const CUSTOM_RE = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;
const CUSTOM_MAX_CHARS = 400000;

/** 收敛自定义图标：只认 data:image 的 base64 图片（前端压好的 256px JPG），其余返回空串 */
export function cleanCustomIcon(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > CUSTOM_MAX_CHARS || !CUSTOM_RE.test(s)) return '';
  return s;
}

/** 读上次选好的自定义图标（本机缓存，只用于弹层里回显预览；不参与桌面图标切换） */
export function cachedCustomIcon(): string {
  try {
    return cleanCustomIcon(window.localStorage.getItem(CUSTOM_KEY));
  } catch (e) {
    return '';
  }
}

/** 保存 / 清空自定义图标的本地缓存（传空串即清空） */
export function saveCachedCustomIcon(dataUrl: string): void {
  try {
    const c = cleanCustomIcon(dataUrl);
    if (c) window.localStorage.setItem(CUSTOM_KEY, c);
    else window.localStorage.removeItem(CUSTOM_KEY);
  } catch (e) {
    // 隐私模式 / 配额满：不影响桌面上的快捷方式
  }
}

export type PinCustomIconResult = { ok: boolean; error?: string };

/**
 * 把上传的图片钉成桌面快捷方式（Android 桌面图标只能是应用内资源，改不了任意图片）。
 * 原生弹系统确认框，确认后桌面多一个用这张图的快捷方式，原应用图标保留。
 */
export async function pinCustomIcon(dataUrl: string): Promise<PinCustomIconResult> {
  if (!appIconAvailable()) {
    return { ok: false, error: '自定义图标只能添加到 Android 手机的桌面' };
  }
  const url = cleanCustomIcon(dataUrl);
  if (!url) return { ok: false, error: '图片数据不对，请重新选一张图' };
  try {
    const r = await NativeAppIcon.pinCustomIcon({ dataUrl: url });
    if (r && r.ok === false) return { ok: false, error: '添加没有成功，请稍后再试' };
    saveCachedCustomIcon(url);
    return { ok: true };
  } catch (e) {
    const msg = errText(e);
    return { ok: false, error: msg || '添加没有成功，请稍后再试' };
  }
}
