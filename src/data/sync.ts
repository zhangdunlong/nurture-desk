/**
 * 服务端同步：手机文件系统持久化 + 换设备同步（现由账号体系保护）。
 * 所有方法在离线/非同源环境下静默降级，不影响本地 IndexedDB 使用。
 * 合并策略与 importBackup 一致：按 id + updatedAt 取新。
 */
import type { Ev, Profile } from './db';
import { authHeader, type AuthUser } from './auth';
import { apiUrl, demoteLane, laneOf } from './api';
import type { UiDoc } from '../lib/layout/core';
import { themeForAccount, type ThemeDoc } from '../lib/theme/core';

export interface RemoteState {
  format: string;
  schemaVersion: number;
  profile: Profile | null;
  events: Ev[];
  /** 界面布局：家庭布局 + 每用户覆盖（老服务端没有这个字段） */
  ui?: UiDoc | null;
  /** 主题与背景：按账号各一份（服务端只回调用者自己的；老服务端没有这个字段） */
  theme?: ThemeDoc | null;
  updatedAt: string;
}

const API = '/api/state';

/** 401 时由 store 注册的回调：清 token、退回登录页 */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

/**
 * 当前页面是否有可用的数据后端（file:// 或纯静态预览时返回 false）。
 *
 * 只看协议这一条改造后仍然成立：CF 上的页面也是 https，后端在别处，
 * 照样算「有后端」。真正的「这个域上没有后端」由调用方从响应里认——
 * 拿到 text/html 而不是 JSON 时，auth.ts 的 call() 会报 no-server。
 */
export function remoteAvailable(): boolean {
  return typeof location !== 'undefined' && location.protocol.indexOf('http') === 0;
}

export async function pullRemote(): Promise<RemoteState | null> {
  if (!remoteAvailable()) return null;
  const url = apiUrl(API);
  try {
    const resp = await fetch(url, { cache: 'no-store', headers: authHeader() });
    if (resp.status === 401) {
      if (onUnauthorized) onUnauthorized();
      return null;
    }
    if (!resp.ok) return null;
    const d = await resp.json();
    if (!d || !Array.isArray(d.events)) return null;
    return d as RemoteState;
  } catch {
    /* 拉取是只读的，换条链路重试最划算：启动时正好撞上「IPv6 没了」
       的用户，会因此多等一次超时然后一切正常，而不是进本机模式。 */
    if (demoteLane(laneOf(url))) return pullRemote();
    return null;
  }
}

/** 推送本地全量状态；服务端做 id+updatedAt 合并，返回合并后的总数。 */
export async function pushRemote(
  session: { user: AuthUser | null; token: string },
  profile: Profile,
  events: Ev[],
  replace = false,
  ui?: UiDoc,
  theme?: ThemeDoc
): Promise<{ ok: boolean; total?: number; added?: number; updated?: number; unauthorized?: boolean; status?: number }> {
  // 防抖期间可能已登出、换号或降为只读。校验与实际发送使用同一份请求头。
  const { user, token } = session;
  const headers = authHeader();
  if (!remoteAvailable() || !user || user.role === 'viewer' || !token || headers.Authorization !== 'Bearer ' + token) {
    return { ok: false };
  }
  const path = API + (replace ? '?mode=replace' : '');
  const url = apiUrl(path);
  try {
    const body: Record<string, unknown> = { profile: profile, events: events };
    if (ui) body.ui = ui;
    // 普通推送和 replace 都在序列化前过滤，绝不能直接发送本机多账号文档。
    const ownTheme = themeForAccount(theme, user.username);
    if (ownTheme) body.theme = ownTheme;
    const resp = await fetch(url, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
      body: JSON.stringify(body),
    });
    if (resp.status === 401) {
      if (onUnauthorized) onUnauthorized();
      return { ok: false, unauthorized: true };
    }
    if (!resp.ok) return { ok: false, status: resp.status };
    const d = await resp.json();
    return { ok: Boolean(d.ok), total: d.total, added: d.added, updated: d.updated };
  } catch {
    /* 推送不自动重试：服务端按 id+updatedAt 合并，重放无害但没必要，
       而且这一份就是刚失败的这份，store 的防抖定时器下次还会再推一次。
       这里只把坏掉的链路降级，让下一次推送走另一条。 */
    demoteLane(laneOf(url));
    return { ok: false };
  }
}

/** 合并远端与本地事件：同 id 取 updatedAt 较新者。 */
export function mergeEvents(local: Ev[], remote: Ev[]): { events: Ev[]; added: number; updated: number } {
  const byId: Record<string, Ev> = {};
  let i;
  for (i = 0; i < local.length; i++) {
    if (local[i] && local[i].id) byId[local[i].id] = local[i];
  }
  let added = 0;
  let updated = 0;
  for (i = 0; i < remote.length; i++) {
    const e = remote[i];
    if (!e || !e.id) continue;
    const old = byId[e.id];
    if (!old) {
      byId[e.id] = e;
      added += 1;
    } else if (String(e.updatedAt || '') > String(old.updatedAt || '')) {
      byId[e.id] = e;
      updated += 1;
    }
  }
  const events = Object.keys(byId).map(function (k) { return byId[k]; });
  return { events: events, added: added, updated: updated };
}
