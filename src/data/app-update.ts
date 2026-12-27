/**
 * 应用内自动检测更新（Android 手机壳 / 桌面壳）。
 *
 * 和「网页版有新版本」是两件事（那个走 src/ui/update.tsx：刷新页面换 HTML 就行）：
 *   - 装进手机 / 电脑的 App 是一份打包产物，刷新页面换不掉壳子本身，
 *     必须去 GitHub Release 取新版本安装包。
 *   - 检测走 GitHub 的「最新发布」接口（releases/latest），拿 tag 和当前
 *     __APP_VERSION__ 按数字逐段比较；只看正式发布，草稿 / 预发布接口本身就不返回。
 *   - 自动检查有节流（6 小时一次），并缓存上一次结果：启动时如果缓存里就写着
 *     「有新版」，不用等网络直接显示提示条；手动点「检查更新」不受节流限制。
 *   - 仓库地址不写死在源码里，复用全站唯一出口 REPO_URL（构建期 VITE_REPO_URL 注入）；
 *     桌面壳没有构建期地址时再读主进程设置里的 repo。没配地址就当作「不支持」。
 *
 * 更新动作按壳子分流：
 *   Android —— 调原生插件 AppUpdate（android/.../AppUpdatePlugin.java）：系统
 *              DownloadManager 下载 APK，完成后拉起系统安装器覆盖安装；
 *              Android 8+ 需先给本应用「安装未知应用」权限，没给就打开设置页，
 *              用户回来（visibilitychange）后自动接着装。
 *   桌面    —— 打开浏览器到该版本的发布页，用户自行下载对应系统的安装包。
 *   网页    —— 不支持（返回 unsupported），网页更新由 UpdateBar 负责。
 */
import { registerPlugin } from '@capacitor/core';
import { isMobileShell } from './api';
import { REPO_URL } from '../lib/repo';

export type AppShell = 'android' | 'desktop' | 'web';

export type UpdateAsset = { name: string; url: string; size: number };

export type UpdateInfo = {
  current: string;
  latest: string;
  notes: string;
  publishedAt: string;
  pageUrl: string;
  asset: UpdateAsset | null;
};

export type UpdateStatus = 'idle' | 'checking' | 'latest' | 'available' | 'error' | 'unsupported';

export type UpdateAction = 'idle' | 'working' | 'need_permission' | 'installing' | 'opened';

export type UpdateState = {
  status: UpdateStatus;
  info: UpdateInfo | null;
  error: string;
  checkedAt: number;
  sheetOpen: boolean;
  action: UpdateAction;
  actionMsg: string;
  /** 用户点了「先不更新」的版本号：同一个版本不再显示提示条 */
  dismissed: string;
};

/** 当前应用版本（package.json 的 version，构建期注入） */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

const LS_CACHE = 'nd_update_cache';
const LS_DISMISS = 'nd_update_dismiss';
/** 「发现新版本」的结论 6 小时内不用重查（不想更新由 dismissed 按版本单独记） */
const THROTTLE_MS = 6 * 60 * 60 * 1000;
/**
 * 「已是最新」只信 30 分钟。
 * 实测（2026-12-27）：v0.2.2 发布后真机上的 v0.2.1 一小时都没自动弹提示条——
 * 6 小时节流把发版前查到的「已是最新 0.2.1」一直当成有效结论。
 * 发版后下一次启动 / 回前台（距上次检查 ≥ 30 分钟）就会重新查并弹提示条。
 */
const RECHECK_LATEST_MS = 30 * 60 * 1000;

export type Cache = {
  at: number;
  status: 'latest' | 'available';
  latest: string;
  notes?: string;
  publishedAt?: string;
  pageUrl?: string;
  asset?: UpdateAsset | null;
};

type RawAsset = { name?: string; browser_download_url?: string; size?: number };
type RawRelease = {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: RawAsset[];
};

/* ------------------------------------------------------------------ *
 *  纯函数：版本号比较 / 接口地址 / 资产挑选
 * ------------------------------------------------------------------ */

/** "v0.2.1" / "0.2.1-beta" → [0, 2, 1]；解析不出返回空数组 */
export function parseVer(raw: string): number[] {
  const m = /^v?(\d+(?:\.\d+)*)/i.exec(String(raw == null ? '' : raw).trim());
  if (!m) return [];
  return m[1].split('.').map(function (x) {
    return Number(x) || 0;
  });
}

/** a > b 返回 1，相等 0，a < b 返回 -1；解析失败按相等处理（宁可不提示更新） */
export function compareVer(a: string, b: string): number {
  const x = parseVer(a);
  const y = parseVer(b);
  if (!x.length || !y.length) return 0;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** https://github.com/owner/repo → https://api.github.com/repos/owner/repo/releases/latest */
export function releaseApiUrl(repo: string): string {
  const m = /^https?:\/\/github\.com\/([^/]+)\/([^/#?]+)/i.exec(String(repo || '').trim());
  if (!m) return '';
  return 'https://api.github.com/repos/' + m[1] + '/' + m[2].replace(/\.git$/i, '') + '/releases/latest';
}

/** 从发布的资产里挑 Android 通用包：优先 universal，其次名字带 android，最后任意 APK */
export function pickAndroidAsset(assets: RawAsset[] | undefined): UpdateAsset | null {
  const list = Array.isArray(assets) ? assets : [];
  const apks = list.filter(function (a) {
    return /\.apk$/i.test(String(a && a.name ? a.name : '')) && /^https?:\/\//i.test(String(a && a.browser_download_url ? a.browser_download_url : ''));
  });
  const pick =
    apks.filter(function (a) { return /universal/i.test(String(a.name)); })[0] ||
    apks.filter(function (a) { return /android/i.test(String(a.name)); })[0] ||
    apks[0];
  if (!pick) return null;
  return { name: String(pick.name), url: String(pick.browser_download_url), size: Number(pick.size) || 0 };
}

/* ------------------------------------------------------------------ *
 *  备用通道：GitHub 网页版（API 被限流 / 跨域读不到时）
 *
 *  api.github.com 的未登录接口按出口 IP 限 60 次/小时：公司网、共享 VPN
 *  这类出口很容易直接 403（2026-12-25 真机实测就撞上了）。这时改读两个
 *  普通网页地址（不占 API 配额）：
 *    - releases.atom                —— 最新发布的 tag、时间、更新说明（HTML）
 *    - releases/expanded_assets/<tag> —— 资产文件名与下载链接
 *  浏览器里跨域读不到，Android 由原生插件、桌面壳由主进程代取文本。
 * ------------------------------------------------------------------ */

export function decodeEntities(raw: string): string {
  return String(raw == null ? '' : raw).replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,
    function (m, code) {
      const c = String(code).toLowerCase();
      if (c === 'amp') return '&';
      if (c === 'lt') return '<';
      if (c === 'gt') return '>';
      if (c === 'quot') return '"';
      if (c === 'apos') return "'";
      if (c === 'nbsp') return ' ';
      const n = c.charAt(1) === 'x' ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
      if (!isFinite(n) || n <= 0 || n > 0x10ffff) return m;
      try {
        return String.fromCodePoint(n);
      } catch (e) {
        return m;
      }
    }
  );
}

/** HTML → 纯文本：段落 / 列表 / 表格行之间保留换行，标签全部去掉 */
export function htmlToText(html: string): string {
  const s = String(html == null ? '' : html)
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|ul|ol|blockquote|pre)\s*>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, '  ')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(s)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type FeedRelease = { tag: string; notes: string; pageUrl: string; publishedAt: string };

/** releases.atom 取第一条（最新）发布；解析不出返回 null */
export function parseAtomLatest(xml: string): FeedRelease | null {
  const raw = String(xml == null ? '' : xml);
  const m = /<entry\b[^>]*>([\s\S]*?)<\/entry>/i.exec(raw);
  if (!m) return null;
  const entry = m[1];
  const link = /<link\b[^>]*href="([^"]+)"[^>]*>/i.exec(entry);
  const href = link ? decodeEntities(link[1]) : '';
  const tm = /\/releases\/tag\/([^"?#]+)/i.exec(href);
  if (!tm) return null;
  let tag = tm[1];
  try {
    tag = decodeURIComponent(tag);
  } catch (e) {
    // 保持原样
  }
  if (!tag) return null;
  const updated = /<updated>([^<]+)<\/updated>/i.exec(entry);
  const content = /<content\b[^>]*>([\s\S]*?)<\/content>/i.exec(entry);
  const notes = content ? htmlToText(decodeEntities(content[1])) : '';
  return {
    tag,
    notes,
    pageUrl: /^https?:\/\//i.test(href) ? href : 'https://github.com' + (href.charAt(0) === '/' ? href : '/' + href),
    publishedAt: updated ? updated[1].trim() : '',
  };
}

/** releases/expanded_assets/<tag> 片段 → 资产列表（只认指向本仓库该 tag 的下载链接） */
export function parseExpandedAssets(html: string, repoSlug: string, tag: string): RawAsset[] {
  const slug = String(repoSlug || '').replace(/^\/+|\/+$/g, '');
  const prefix = '/' + slug + '/releases/download/' + tag + '/';
  const out: RawAsset[] = [];
  const seen: Record<string, boolean> = {};
  const re = /<a\b[^>]*href="([^"]*\/releases\/download\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(html == null ? '' : html)))) {
    const href = decodeEntities(m[1]);
    const name = htmlToText(m[2]);
    if (!href || !name) continue;
    const path = href.replace(/^https?:\/\/[^/]+/i, '');
    let decoded = path;
    try {
      decoded = decodeURIComponent(path);
    } catch (e) {
      // 保持原样
    }
    if (decoded.indexOf(prefix) !== 0) continue;
    if (seen[name]) continue;
    seen[name] = true;
    out.push({
      name: name,
      browser_download_url: /^https?:\/\//i.test(href) ? href : 'https://github.com' + href,
      size: 0,
    });
  }
  return out;
}

export type BridgeText = { status: number; body: string };
export type FeedFetcher = (url: string) => Promise<BridgeText>;

/** 让原生壳代取文本：Android 走 AppUpdate.httpText，桌面走主进程 nd:fetch-text */
async function fetchTextViaBridge(url: string): Promise<BridgeText> {
  if (appShell() === 'android') {
    try {
      const r = await NativeAppUpdate.httpText({ url });
      return { status: Number(r && r.status) || 0, body: String((r && r.body) || '') };
    } catch (e) {
      return { status: 0, body: '' };
    }
  }
  try {
    const w = window as unknown as {
      nurtureDesktop?: { fetchText?: (u: string) => Promise<{ status?: number; body?: string }> };
    };
    if (w.nurtureDesktop && typeof w.nurtureDesktop.fetchText === 'function') {
      const r = await w.nurtureDesktop.fetchText(url);
      return { status: Number(r && r.status) || 0, body: String((r && r.body) || '') };
    }
  } catch (e) {
    // 桌面桥不可用
  }
  return { status: 0, body: '' };
}

/** 走 GitHub 网页版（atom + 资产片段）取最新发布；fetcher 便于测试注入 */
export async function checkReleaseViaFeed(
  repo: string,
  fetcher?: FeedFetcher
): Promise<{ latest: string; notes: string; pageUrl: string; publishedAt: string; assets: RawAsset[] }> {
  const m = /^https?:\/\/github\.com\/([^/]+)\/([^/#?]+)/i.exec(String(repo || '').trim());
  if (!m) throw new Error('这个安装包没有内置开源仓库地址，无法自动检查更新。');
  const slug = m[1] + '/' + m[2].replace(/\.git$/i, '');
  const f = fetcher || fetchTextViaBridge;
  const feed = await f('https://github.com/' + slug + '/releases.atom');
  if (!feed || feed.status !== 200) {
    throw new Error(feed && feed.status ? '检查更新失败（HTTP ' + feed.status + '）' : '网络不通，稍后再试');
  }
  const parsed = parseAtomLatest(feed.body || '');
  if (!parsed) throw new Error('发布信息格式不对');
  const latest = parsed.tag.replace(/^v/i, '');
  if (!parseVer(latest).length) throw new Error('发布信息格式不对');
  let assets: RawAsset[] = [];
  try {
    const ex = await f('https://github.com/' + slug + '/releases/expanded_assets/' + encodeURIComponent(parsed.tag));
    if (ex && ex.status === 200) assets = parseExpandedAssets(ex.body || '', slug, parsed.tag);
  } catch (e) {
    // 资产列表拿不到只影响「一键安装」，版本提示照常
  }
  return { latest, notes: parsed.notes, pageUrl: parsed.pageUrl, publishedAt: parsed.publishedAt, assets };
}

/* ------------------------------------------------------------------ *
 *  运行环境
 * ------------------------------------------------------------------ */

export function appShell(): AppShell {
  try {
    if (isMobileShell()) return 'android';
    const w = window as unknown as { nurtureDesktop?: { isDesktop?: boolean } };
    if (w.nurtureDesktop && w.nurtureDesktop.isDesktop) return 'desktop';
  } catch (e) {
    // 非浏览器环境
  }
  return 'web';
}

async function resolveRepo(): Promise<string> {
  if (REPO_URL) return REPO_URL;
  try {
    const w = window as unknown as {
      nurtureDesktop?: { getSettings?: () => Promise<{ repo?: string }> };
    };
    if (w.nurtureDesktop && typeof w.nurtureDesktop.getSettings === 'function') {
      const s = await w.nurtureDesktop.getSettings();
      if (s && typeof s.repo === 'string' && /^https?:\/\//i.test(s.repo)) {
        return s.repo.replace(/\/+$/, '');
      }
    }
  } catch (e) {
    // 桌面桥不可用：当作没有地址
  }
  return '';
}

function openExternalUrl(url: string): boolean {
  const u = String(url || '');
  if (!/^https?:\/\//i.test(u)) return false;
  try {
    const w = window as unknown as { nurtureDesktop?: { openExternal?: (x: string) => void } };
    if (w.nurtureDesktop && typeof w.nurtureDesktop.openExternal === 'function') {
      w.nurtureDesktop.openExternal(u);
      return true;
    }
    window.open(u, '_blank', 'noopener,noreferrer');
    return true;
  } catch (e) {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 *  原生插件（只在 Android 壳里可用）
 * ------------------------------------------------------------------ */

type NativeInstallResult = { status?: string };

interface AppUpdatePlugin {
  status(): Promise<{ canInstall?: boolean; downloading?: boolean }>;
  install(options: { url: string; fileName: string }): Promise<NativeInstallResult>;
  httpText(options: { url: string }): Promise<{ status?: number; body?: string }>;
  addListener(
    eventName: 'update',
    listener: (d: { status?: string; message?: string }) => void
  ): Promise<unknown>;
}

const NativeAppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate');
let nativeBound = false;
let pendingAndroid: { url: string; fileName: string } | null = null;

function bindNative(): void {
  if (nativeBound) return;
  nativeBound = true;
  try {
    const p = NativeAppUpdate.addListener('update', function (ev) {
      if (!ev) return;
      if (ev.status === 'installing') {
        set({ action: 'installing', actionMsg: '下载完成，请在系统弹出的安装界面点「安装」。' });
      } else if (ev.status === 'failed') {
        set({ action: 'idle', actionMsg: '更新没有成功：' + (ev.message || '请稍后再试') });
      }
    });
    if (p && typeof p.catch === 'function') p.catch(function () {});
  } catch (e) {
    // 非 Android 环境注册监听会抛错：忽略
  }
}

/* ------------------------------------------------------------------ *
 *  状态仓库（极简外部 store，组件用 useSyncExternalStore 订阅）
 * ------------------------------------------------------------------ */

function readCache(): Cache | null {
  try {
    const raw = window.localStorage.getItem(LS_CACHE);
    if (!raw) return null;
    const j = JSON.parse(raw) as Cache;
    if (!j || typeof j !== 'object' || typeof j.at !== 'number' || typeof j.latest !== 'string') return null;
    return j;
  } catch (e) {
    return null;
  }
}

function writeCache(c: Cache): void {
  try {
    window.localStorage.setItem(LS_CACHE, JSON.stringify(c));
  } catch (e) {
    // 存不下只是下次启动要重新联网查，不影响功能
  }
}

function readDismiss(): string {
  try {
    return window.localStorage.getItem(LS_DISMISS) || '';
  } catch (e) {
    return '';
  }
}

function writeDismiss(v: string): void {
  try {
    window.localStorage.setItem(LS_DISMISS, v);
  } catch (e) {
    // 忽略
  }
}

/* 待安装任务（开始下载前落盘，30 分钟内有效）：Activity 被系统重建后仍能续上 */
const LS_PENDING = 'nd_update_pending';
const PENDING_TTL_MS = 30 * 60 * 1000;

type PendingInstall = { at: number; url: string; fileName: string };

function readPending(): PendingInstall | null {
  try {
    const raw = window.localStorage.getItem(LS_PENDING);
    if (!raw) return null;
    const j = JSON.parse(raw) as PendingInstall;
    if (!j || typeof j.at !== 'number' || typeof j.url !== 'string' || typeof j.fileName !== 'string') {
      return null;
    }
    if (!/^https?:\/\//i.test(j.url) || Date.now() - j.at > PENDING_TTL_MS) {
      clearPending();
      return null;
    }
    return { at: j.at, url: j.url, fileName: j.fileName };
  } catch (e) {
    return null;
  }
}

function writePending(p: { url: string; fileName: string }): void {
  try {
    window.localStorage.setItem(
      LS_PENDING,
      JSON.stringify({ at: Date.now(), url: p.url, fileName: p.fileName })
    );
  } catch (e) {
    // 存不下就只在本次会话里有效
  }
}

function clearPending(): void {
  try {
    window.localStorage.removeItem(LS_PENDING);
  } catch (e) {
    // 忽略
  }
}

let state: UpdateState = {
  status: 'idle',
  info: null,
  error: '',
  checkedAt: 0,
  sheetOpen: false,
  action: 'idle',
  actionMsg: '',
  dismissed: readDismiss(),
};

const subs = new Set<() => void>();

function set(patch: Partial<UpdateState>): void {
  state = Object.assign({}, state, patch);
  subs.forEach(function (fn) {
    try {
      fn();
    } catch (e) {
      // 单个订阅者出错不影响其他
    }
  });
}

export function subscribeUpdate(fn: () => void): () => void {
  subs.add(fn);
  return function () {
    subs.delete(fn);
  };
}

export function getUpdateState(): UpdateState {
  return state;
}

/* ------------------------------------------------------------------ *
 *  检查更新
 * ------------------------------------------------------------------ */

let inflight: Promise<UpdateState> | null = null;
let lastRepo = '';

/**
 * 缓存是否仍算数（nowMs 可传，方便单测）：
 *   - 「发现新版本」：6 小时内有效，且版本号仍高于当前版本（升级后旧缓存自动失效）；
 *   - 「已是最新」：只信 30 分钟，避免刚发布的新版本被旧结论压 6 小时。
 */
export function cacheApplies(c: Cache | null, nowMs?: number): c is Cache {
  if (!c || !c.at) return false;
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const age = now - c.at;
  if (c.status === 'available') {
    if (age > THROTTLE_MS) return false;
    return compareVer(c.latest, APP_VERSION) > 0;
  }
  if (age > RECHECK_LATEST_MS) return false;
  return c.latest === APP_VERSION;
}

function infoFromCache(c: Cache): UpdateInfo {
  return {
    current: APP_VERSION,
    latest: c.latest,
    notes: c.notes || '',
    publishedAt: c.publishedAt || '',
    pageUrl: c.pageUrl || '',
    asset: c.asset || null,
  };
}

/** 启动 / 回到前台时调用：有新鲜缓存直接用，否则联网查（6 小时一次） */
export async function autoCheckUpdate(): Promise<void> {
  if (appShell() === 'web') return;
  if (state.status === 'checking') return;
  const c = readCache();
  if (cacheApplies(c)) {
    if (c.status === 'available') {
      set({ status: 'available', info: infoFromCache(c), checkedAt: c.at, error: '' });
    } else {
      set({ status: 'latest', checkedAt: c.at, error: '' });
    }
    return;
  }
  await checkForUpdate(false);
}

/** 联网检查最新发布；force=true 时忽略进行中的请求？不 —— 复用同一次请求即可 */
export async function checkForUpdate(force?: boolean): Promise<UpdateState> {
  const shell = appShell();
  if (shell === 'web') {
    set({ status: 'unsupported', error: '网页版跟随站点发布，不需要检查更新。' });
    return state;
  }
  if (inflight) return inflight;
  set({ status: 'checking', error: '' });
  if (force) set({ actionMsg: '' });

  inflight = (async function (): Promise<UpdateState> {
    try {
      const repo = await resolveRepo();
      lastRepo = repo;
      const api = releaseApiUrl(repo);
      if (!api) {
        set({
          status: 'unsupported',
          error: '这个安装包没有内置开源仓库地址，无法自动检查更新。',
          checkedAt: Date.now(),
        });
        return state;
      }
      // 先走 GitHub API（数据最全）；403/429 限流或网络失败时，手机 / 桌面改走网页版备用通道
      let data: RawRelease | null = null;
      let apiErr = '';
      try {
        const res = await fetch(api, {
          headers: { Accept: 'application/vnd.github+json' },
          cache: 'no-store',
        });
        if (!res.ok) {
          apiErr =
            res.status === 403 || res.status === 429
              ? '查询太频繁，请稍后再试'
              : res.status === 404
                ? '还没找到已发布的版本'
                : '检查更新失败（HTTP ' + res.status + '）';
        } else {
          data = (await res.json()) as RawRelease;
        }
      } catch (e) {
        apiErr = '';
      }
      if (!data) {
        if (shell === 'android' || shell === 'desktop') {
          try {
            const fb = await checkReleaseViaFeed(repo);
            data = {
              tag_name: fb.latest,
              body: fb.notes,
              html_url: fb.pageUrl,
              published_at: fb.publishedAt,
              assets: fb.assets,
            };
          } catch (e2) {
            const m2 =
              e2 && typeof e2 === 'object' && 'message' in e2
                ? String((e2 as { message?: string }).message || '')
                : '';
            throw new Error(m2 || apiErr || '网络不通，稍后再试');
          }
        } else {
          throw new Error(apiErr || '网络不通，稍后再试');
        }
      }
      const latest = String(data.tag_name || data.name || '').trim().replace(/^v/i, '');
      if (!parseVer(latest).length) throw new Error('发布信息格式不对');
      const available = compareVer(latest, APP_VERSION) > 0;
      const info: UpdateInfo = {
        current: APP_VERSION,
        latest,
        notes: String(data.body || '').trim(),
        publishedAt: String(data.published_at || ''),
        pageUrl: String(data.html_url || (repo ? repo + '/releases/latest' : '')),
        asset: available && shell === 'android' ? pickAndroidAsset(data.assets) : null,
      };
      const at = Date.now();
      writeCache({
        at,
        status: available ? 'available' : 'latest',
        latest,
        notes: info.notes,
        publishedAt: info.publishedAt,
        pageUrl: info.pageUrl,
        asset: info.asset,
      });
      set({
        status: available ? 'available' : 'latest',
        info,
        checkedAt: at,
        error: '',
      });
    } catch (e) {
      const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message?: string }).message || '') : '';
      set({
        status: 'error',
        error: msg || '网络不通，稍后再试',
        checkedAt: Date.now(),
      });
    } finally {
      inflight = null;
    }
    return state;
  })();

  return inflight;
}

/* ------------------------------------------------------------------ *
 *  弹层 / 提示条 / 执行更新
 * ------------------------------------------------------------------ */

export function openUpdateSheet(): void {
  set({ sheetOpen: true });
}

export function closeUpdateSheet(): void {
  // 从「安装未知应用」设置页回来却还没授权就关掉弹层：当作放弃这次待装任务
  if (state.action === 'need_permission') {
    pendingAndroid = null;
    clearPending();
    set({ sheetOpen: false, action: 'idle', actionMsg: '' });
    return;
  }
  set({ sheetOpen: false });
}

export function dismissUpdateBar(): void {
  const latest = state.info ? state.info.latest : '';
  set({ dismissed: latest });
  writeDismiss(latest);
}

export async function startUpdate(): Promise<void> {
  const info = state.info;
  if (!info) return;
  const shell = appShell();
  if (shell === 'desktop') {
    const url = info.pageUrl || (lastRepo || REPO_URL ? (lastRepo || REPO_URL) + '/releases/latest' : '');
    const ok = openExternalUrl(url);
    set(
      ok
        ? { action: 'opened', actionMsg: '已打开浏览器下载页：下载对应系统的安装包，覆盖安装即可，本机数据不动。' }
        : { action: 'idle', actionMsg: '没能打开浏览器，请手动前往发布页下载。' }
    );
    return;
  }
  if (shell !== 'android') return;
  if (!info.asset) {
    set({ action: 'idle', actionMsg: '这个版本还没有发布手机安装包，请稍后再试或到发布页查看。' });
    return;
  }
  if (state.action === 'working') return;
  bindNative();
  pendingAndroid = { url: info.asset.url, fileName: info.asset.name };
  // 同时落盘：打开「安装未知应用」设置页时部分系统（实测 ColorOS）会重建 Activity，
  // 内存里的 pendingAndroid 随之丢失，靠这份记录回来后续上
  writePending(pendingAndroid);
  set({ action: 'working', actionMsg: '正在准备下载…' });
  try {
    const r = await NativeAppUpdate.install(pendingAndroid);
    if (r && r.status === 'need_permission') {
      set({
        action: 'need_permission',
        actionMsg: '请在系统设置里允许本应用「安装未知应用」，返回后会自动接着下载。',
      });
    } else {
      pendingAndroid = null;
      clearPending();
      set({ action: 'installing', actionMsg: '正在下载新版本，下载完成后会弹出安装提示。' });
    }
  } catch (e) {
    pendingAndroid = null;
    clearPending();
    const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message?: string }).message || '') : '';
    set({ action: 'idle', actionMsg: '没能开始下载：' + (msg || '请稍后再试') });
  }
}

/** 从「安装未知应用」权限页回到应用时调用（启动时也调一次）：拿到权限就自动接着下载 */
export async function resumePendingUpdate(): Promise<void> {
  if (appShell() !== 'android') return;
  if (state.action === 'working' || state.action === 'installing') return;
  // Activity 没被重建时用内存里的目标；被重建过（模块状态清空）就从上一次落盘的记录恢复
  const target =
    state.action === 'need_permission' && pendingAndroid ? pendingAndroid : readPending();
  if (!target) return;
  try {
    bindNative();
    const st = await NativeAppUpdate.status();
    if (!st || !st.canInstall) return;
    pendingAndroid = target;
    set({ action: 'working', actionMsg: '正在准备下载…' });
    const r = await NativeAppUpdate.install(target);
    if (r && r.status === 'need_permission') {
      set({
        action: 'need_permission',
        actionMsg: '还没拿到「安装未知应用」权限：请在系统设置里允许后再回来。',
      });
    } else {
      pendingAndroid = null;
      clearPending();
      set({ action: 'installing', actionMsg: '正在下载新版本，下载完成后会弹出安装提示。' });
    }
  } catch (e) {
    // 留在 need_permission，下一次回前台再试
  }
}
