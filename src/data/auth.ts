/**
 * 账号与协作：本地只存 token，密码只走一次 HTTPS/局域网请求，服务端 PBKDF2 存哈希。
 *
 * 三种运行状态：
 *  - user   ：已登录，数据在服务端，双亲共享同一份
 *  - anon   ：服务端在、但没登录 → 全站挡在登录页
 *  - local  ：服务端不可用（离线/静态预览）→ 自动降级为本机模式，数据只在 IndexedDB
 *
 * 「仅本机使用」是显式选择，会写 localStorage 的 nd_mode=local，登录成功后自动清掉。
 *
 * 这里的路径全部是**相对的**，由 call() 交给 api.ts 拼上真实基址。
 * 网页可以从 CF 边缘来、数据仍在家里那台手机上，两件事从此分开；
 * 换线路不改这个文件里的任何一行。
 */

import { apiUrl, demoteLane, laneOf, timeoutSignal } from './api';

export type AuthUser = {
  username: string;
  displayName: string;
  role: 'owner' | 'member' | 'viewer';
  createdAt: string;
  lastSeenAt: string;
};

export type HouseholdState = {
  events: number;
  updatedAt: string;
  hasProfile: boolean;
};

export type Household = {
  /** 家 id：最早那个家是空串（老数据不迁移），后开的新家各不相同 */
  id?: string;
  name: string;
  code: string;
  createdAt: string;
  members: AuthUser[];
  me?: string;
  /** 服务器主人（最早那个家的发起人）：只有他能发「新家」名额 */
  isHost?: boolean;
  state?: HouseholdState;
};

export type AuthState = {
  status: 'loading' | 'anon' | 'user' | 'local';
  user: AuthUser | null;
  household: Household | null;
  /** 服务端是否可达（false 时只能是 local 模式） */
  serverAvailable: boolean;
  /** 首次使用：还没有任何账号 */
  hasUsers: boolean;
  error: string;
};

const TOKEN_KEY = 'nd_token';
const MODE_KEY = 'nd_mode';

export function getToken(): string {
  try {
    return window.localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(t: string): void {
  try {
    if (t) window.localStorage.setItem(TOKEN_KEY, t);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // 隐私模式：仅本会话有效由调用方内存兜底
  }
}

export function clearToken(): void {
  setToken('');
}

export function isLocalMode(): boolean {
  try {
    return window.localStorage.getItem(MODE_KEY) === 'local';
  } catch {
    return false;
  }
}

export function enterLocalMode(): void {
  try {
    window.localStorage.setItem(MODE_KEY, 'local');
  } catch {
    // 忽略
  }
}

export function leaveLocalMode(): void {
  try {
    window.localStorage.removeItem(MODE_KEY);
  } catch {
    // 忽略
  }
}

export function authHeader(): Record<string, string> {
  const t = getToken();
  return t ? { Authorization: 'Bearer ' + t } : {};
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string;
}

type CallOpt = { method?: string; body?: unknown; withAuth?: boolean; retried?: boolean; timeout?: number };

/**
 * 默认 20 秒。取的是「隧道最差实测（20s）就到此为止」——再等下去
 * 用户已经以为页面坏了。
 */
const DEFAULT_TIMEOUT = 20000;

async function call<T>(path: string, init?: CallOpt): Promise<ApiResult<T>> {
  const opt = init || {};
  /* 路径在这里统一套上链路前缀。页面在 CF 上、数据在家里时，
     不套前缀就会打到 CF 上，被回落成 index.html。 */
  const url = apiUrl(path);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opt.withAuth !== false) {
    const h = authHeader();
    if (h.Authorization) headers.Authorization = h.Authorization;
  }
  const t = timeoutSignal(opt.timeout || DEFAULT_TIMEOUT);
  try {
    const resp = await fetch(url, {
      method: opt.method || 'GET',
      headers: headers,
      cache: 'no-store',
      body: opt.body ? JSON.stringify(opt.body) : undefined,
      signal: t.signal,
    });
    const ctype = resp.headers.get('Content-Type') || '';
    if (ctype.indexOf('json') < 0) {
      // 静态服务器把 /api/* 回落成 index.html：说明这个域上没有后端
      return { ok: false, status: resp.status, data: null, error: 'no-server' };
    }
    const data = (await resp.json()) as T;
    const errText = resp.ok ? '' : String((data as unknown as { error?: string }).error || 'HTTP ' + resp.status);
    return { ok: resp.ok, status: resp.status, data: data, error: errText };
  } catch {
    /* 网络层失败（超时 / DNS 没有 AAAA / CORS 被拦）。
       先换一条链路，再在新链路上重试一次——否则「在公司打开」这种人
       会看到一次没头没脑的失败，还得自己刷新。只在换过链路时重试，
       所以不会变成死循环。 */
    if (!opt.retried && demoteLane(laneOf(url))) {
      return call<T>(path, { ...opt, retried: true });
    }
    return { ok: false, status: 0, data: null, error: 'network' };
  } finally {
    t.done();
  }
}

export async function fetchStatus(): Promise<{
  serverAvailable: boolean;
  hasUsers: boolean;
  user: AuthUser | null;
  household: Household | null;
}> {
  const r = await call<{ hasUsers?: boolean; user?: AuthUser | null; household?: Household | null }>(
    '/api/auth/status',
    /* 这是全站第一屏：等它回来的这段时间屏幕上什么都没有。
       跨域后最坏情况要试两条链路，所以单次给 4.5 秒——直连实测首字节
       0.08–0.41s，隧道 1.5–2.2s，4.5 秒足够区分「通」和「不通」；
       给到 8 秒的话，只有 IPv4 的网络里光等直连判死就白屏八秒，
       用户早以为页面坏了。宁可早一点降级，也别让人对着白屏。 */
    { timeout: 4500 },
  );
  if (r.error === 'no-server' || r.error === 'network' || !r.data) {
    return { serverAvailable: false, hasUsers: false, user: null, household: null };
  }
  return {
    serverAvailable: true,
    hasUsers: Boolean(r.data.hasUsers),
    user: r.data.user || null,
    household: r.data.household || null,
  };
}

export interface AuthPayload {
  token: string;
  user: AuthUser;
  household: Household;
}

export async function login(
  username: string,
  password: string,
  device: string,
): Promise<{ ok: boolean; error: string; data: AuthPayload | null }> {
  const r = await call<{ ok?: boolean; token?: string; user?: AuthUser; household?: Household; error?: string }>(
    '/api/auth/login',
    { method: 'POST', body: { username: username, password: password, device: device }, withAuth: false },
  );
  if (!r.ok || !r.data || !r.data.token || !r.data.user) {
    return { ok: false, error: r.error || '登录失败', data: null };
  }
  setToken(r.data.token);
  leaveLocalMode();
  return {
    ok: true,
    error: '',
    data: { token: r.data.token, user: r.data.user, household: r.data.household as Household },
  };
}

export async function register(input: {
  username: string;
  password: string;
  displayName: string;
  invite: string;
  /** 服务级注册邀请码；首个账号不需要 */
  regCode: string;
  device: string;
}): Promise<{ ok: boolean; error: string; data: AuthPayload | null }> {
  const r = await call<{ ok?: boolean; token?: string; user?: AuthUser; household?: Household; error?: string }>(
    '/api/auth/register',
    { method: 'POST', body: input, withAuth: false },
  );
  if (!r.ok || !r.data || !r.data.token || !r.data.user) {
    return { ok: false, error: r.error || '注册失败', data: null };
  }
  setToken(r.data.token);
  leaveLocalMode();
  return {
    ok: true,
    error: '',
    data: { token: r.data.token, user: r.data.user, household: r.data.household as Household },
  };
}

export async function logout(): Promise<void> {
  await call('/api/auth/logout', { method: 'POST' });
  clearToken();
}

export async function fetchHousehold(): Promise<Household | null> {
  const r = await call<{ household?: Household }>('/api/household');
  return r.ok && r.data ? r.data.household || null : null;
}

export async function rotateInvite(): Promise<{ ok: boolean; code: string; error: string }> {
  const r = await call<{ code?: string; error?: string }>('/api/household/rotate', { method: 'POST' });
  if (!r.ok || !r.data || !r.data.code) return { ok: false, code: '', error: r.error || '换码失败' };
  return { ok: true, code: r.data.code, error: '' };
}

export type RegCode = {
  code: string;
  createdAt: string;
  /** 名额用满即 true（老服务端按一次性码算） */
  used: boolean;
  /** 第一个用这张码的人 */
  usedBy: string;
  usedAt: string;
  /** 这张码一共能邀请几个人（1–10）；老服务端没有这个字段，按 1 算 */
  maxUses: number;
  /** 已经用掉几个名额 */
  usedCount: number;
  /** 用过这张码的人，按先后顺序 */
  usedNames: string[];
  /** 还剩几个名额 */
  remaining: number;
  /**
   * 这个名额拿来干什么：
   *  - family：加入发码人那个家（注册时还要 6 位家庭码）
   *  - new   ：对方开一个全新的家，与发码人数据互不可见
   * 老服务端没有这个字段，按 family 处理。
   */
  kind: 'family' | 'new';
};

/** 一张码最多能邀请几个人。和后端的 REG_CODE_MAX 保持一致。 */
export const REG_CODE_MAX_USES = 10;

/** 服务级注册邀请码清单（仅发起人，只列自己发的） */
export async function fetchRegCodes(): Promise<RegCode[]> {
  const r = await call<{ codes?: RegCode[] }>('/api/regcodes');
  const list = r.ok && r.data && Array.isArray(r.data.codes) ? r.data.codes : [];
  return list.map(function (c) {
    /* 老服务端只给 used/usedBy，没有名额字段：一律按「一张码一个人」补全，
       否则界面会显示成「还可邀请 undefined 人」。 */
    const maxUses = Number(c.maxUses) > 0 ? Math.min(Number(c.maxUses), REG_CODE_MAX_USES) : 1;
    const names = Array.isArray(c.usedNames) ? c.usedNames.filter(Boolean) : c.usedBy ? [c.usedBy] : [];
    const usedCount = names.length;
    return {
      ...c,
      kind: c.kind === 'new' ? 'new' : 'family',
      maxUses: maxUses,
      usedNames: names,
      usedCount: usedCount,
      remaining: Math.max(0, maxUses - usedCount),
      used: usedCount >= maxUses,
    };
  });
}

/** 生成一个新的注册邀请码。maxUses = 这张码能邀请几个人（默认 1） */
export async function createRegCode(
  kind: 'family' | 'new' = 'family',
  maxUses: number = 1,
): Promise<{ ok: boolean; code: string; maxUses: number; error: string }> {
  const n = Math.max(1, Math.min(Math.round(maxUses) || 1, REG_CODE_MAX_USES));
  const r = await call<{ code?: string; maxUses?: number }>('/api/regcodes/new', {
    method: 'POST',
    body: { kind: kind, maxUses: n },
  });
  if (!r.ok || !r.data || !r.data.code) return { ok: false, code: '', maxUses: n, error: r.error || '生成失败' };
  return { ok: true, code: r.data.code, maxUses: Number(r.data.maxUses) || n, error: '' };
}

/**
 * 改一张已有码的邀请名额。
 * 名额不能小于已经用过的人数 —— 服务端会拒，前端先拦住给个明白话。
 */
export async function setRegCodeQuota(
  code: string,
  maxUses: number,
): Promise<{ ok: boolean; error: string; maxUses: number }> {
  const n = Math.max(1, Math.min(Math.round(maxUses) || 1, REG_CODE_MAX_USES));
  const r = await call<{ maxUses?: number; error?: string }>('/api/regcodes/set', {
    method: 'POST',
    body: { code: code, maxUses: n },
  });
  if (!r.ok) return { ok: false, error: r.error || '没改成，稍后再试', maxUses: n };
  return { ok: true, error: '', maxUses: Number(r.data && r.data.maxUses) || n };
}

/** 角色/成员的展示口径 */export function roleLabel(role: string): string {
  if (role === 'owner') return '发起人';
  if (role === 'viewer') return '只读成员';
  return '成员';
}

/** 发起人把同一家的成员切成只读（viewer）或普通成员（member） */
export async function setMemberRole(
  username: string,
  role: 'member' | 'viewer',
): Promise<{ ok: boolean; error: string; user: AuthUser | null }> {
  const r = await call<{ user?: AuthUser; error?: string }>('/api/household/member-role', {
    method: 'POST',
    body: { username: username, role: role },
  });
  if (!r.ok || !r.data || !r.data.user) {
    return { ok: false, error: r.error || '没改成，稍后再试', user: null };
  }
  return { ok: true, error: '', user: r.data.user };
}

/**
 * 改自己的称呼（displayName）。
 * 登录名 username 不让改：它是署名，也是 users 表的主键。
 */
export async function saveDisplayName(
  displayName: string,
): Promise<{ ok: boolean; error: string; user: AuthUser | null }> {
  const r = await call<{ user?: AuthUser; error?: string }>('/api/auth/profile', {
    method: 'POST',
    body: { displayName: displayName },
  });
  if (!r.ok || !r.data || !r.data.user) {
    return { ok: false, error: r.error || '没改成，稍后再试', user: null };
  }
  return { ok: true, error: '', user: r.data.user };
}

/** 改密码：要旧密码。成功后这个账号在别的设备上的登录会被踢掉。 */
export async function savePassword(
  oldPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; error: string }> {
  const r = await call<{ error?: string }>('/api/auth/password', {
    method: 'POST',
    body: { oldPassword: oldPassword, newPassword: newPassword },
  });
  return { ok: r.ok, error: r.ok ? '' : r.error || '没改成，稍后再试' };
}

/** 改家里的显示名（仅发起人，两人共用这个名字） */
export async function saveHouseholdName(name: string): Promise<{ ok: boolean; error: string }> {
  const r = await call<{ error?: string }>('/api/household/rename', {
    method: 'POST',
    body: { name: name },
  });
  return { ok: r.ok, error: r.ok ? '' : r.error || '没改成，稍后再试' };
}

/** 事件类型的可读名：协作页「最近改动」用 */
export const EVENT_LABEL: Record<string, string> = {
  todo: '待办',
  checkup: '产检',
  symptom: '症状',
  weight: '体重',
  bp: '血压',
  kick: '胎动',
  note: '随手记',
  birth_lochia: '恶露',
  birth_recovery: '恢复',
  nb_feed: '喂奶',
  nb_diaper: '尿便',
  nb_weight: '新生儿体重',
  nb_jaundice: '黄疸',
  nb_temp: '体温',
  meal_done: '月子餐打卡',
  growth_measure: '生长测量',
  growth_mile: '发育自查',
  vac_done: '接种记录',
};
