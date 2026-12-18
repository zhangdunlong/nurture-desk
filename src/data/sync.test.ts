/**
 * 状态推送的出站边界：请求体里只能出现当前账号自己的主题。
 *
 * 本机 IndexedDB 的 theme 是一份多账号文档（同设备换号时两个账号并存），
 * 服务端会按调用者过滤，但出站前必须由前端先筛掉别人的条目与背景图。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pushRemote } from './sync';
import type { AuthUser } from './auth';
import type { Profile } from './db';

const IMG_A = 'data:image/jpeg;base64,' + 'A'.repeat(64);
const IMG_B = 'data:image/jpeg;base64,' + 'B'.repeat(64);

function makeUser(username: string, role: AuthUser['role'] = 'member'): AuthUser {
  return {
    username: username,
    displayName: username,
    role: role,
    createdAt: '2026-12-18T00:00:00Z',
    lastSeenAt: '2026-12-18T00:00:00Z',
  };
}

/** 同一台设备上 mama（带背景图）、baba（带另一张图）与未登录 _local 并存 */
function bothTheme() {
  return {
    users: {
      mama: {
        bg: 'mint',
        accent: 'forest',
        image: IMG_A,
        scrim: 30,
        blur: 0,
        updatedAt: '2026-12-18T09:00:00Z',
        by: 'mama',
      },
      baba: { bg: 'rose', accent: 'plum', image: IMG_B, updatedAt: '2026-12-18T12:00:00Z', by: 'baba' },
      _local: { bg: 'sky', image: IMG_A, updatedAt: '2026-12-18T13:00:00Z' },
    },
  };
}

type Call = { url: string; init: { method?: string; headers?: Record<string, string>; body?: string } };

const store = new Map<string, string>();
let calls: Call[] = [];

function stubEnv(): void {
  const storage = {
    getItem: function (k: string): string | null {
      return store.has(k) ? store.get(k) || '' : null;
    },
    setItem: function (k: string, v: string): void {
      store.set(k, v);
    },
    removeItem: function (k: string): void {
      store.delete(k);
    },
  };
  vi.stubGlobal('window', { localStorage: storage });
  vi.stubGlobal('location', { protocol: 'http:', hostname: '127.0.0.1', origin: 'http://127.0.0.1' });
  vi.stubGlobal(
    'fetch',
    vi.fn(function (url: string, init: Call['init']) {
      calls.push({ url: url, init: init });
      return Promise.resolve({
        status: 200,
        ok: true,
        json: function () {
          return Promise.resolve({ ok: true, total: 1, added: 1, updated: 0 });
        },
      });
    })
  );
}

function sentBody(): { raw: string; body: Record<string, unknown> } {
  expect(calls.length).toBe(1);
  const raw = String(calls[0].init.body);
  return { raw: raw, body: JSON.parse(raw) as Record<string, unknown> };
}

beforeEach(function () {
  store.clear();
  calls = [];
  stubEnv();
});

afterEach(function () {
  vi.unstubAllGlobals();
});

describe('pushRemote 出站主题过滤', function () {
  it('普通推送只序列化当前账号自己的主题，别人的条目和背景图都不进入请求体', async function () {
    store.set('nd_token', 'tok-mama');
    const res = await pushRemote(
      { user: makeUser('mama'), token: 'tok-mama' },
      {} as Profile,
      [],
      false,
      undefined,
      bothTheme()
    );
    expect(res.ok).toBe(true);
    expect(calls[0].url).toBe('/api/state');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers && calls[0].init.headers.Authorization).toBe('Bearer tok-mama');
    const sent = sentBody();
    const theme = sent.body.theme as { users: Record<string, { bg?: string; image?: string }> };
    expect(Object.keys(theme.users)).toEqual(['mama']);
    expect(theme.users.mama.bg).toBe('mint');
    expect(theme.users.mama.image).toBe(IMG_A);
    expect(sent.raw.indexOf('baba')).toBeLessThan(0);
    expect(sent.raw.indexOf('_local')).toBeLessThan(0);
    expect(sent.raw.indexOf('"rose"')).toBeLessThan(0);
    expect(sent.raw.indexOf(IMG_B)).toBeLessThan(0);
  });

  it('没有当前账号的主题时省略 theme 字段；_local 不会直接上传', async function () {
    store.set('nd_token', 'tok-mama');
    const theme = {
      users: {
        baba: { bg: 'rose', image: IMG_B, updatedAt: '2026-12-18T12:00:00Z' },
        _local: { bg: 'sky', image: IMG_A, updatedAt: '2026-12-18T13:00:00Z' },
      },
    };
    await pushRemote({ user: makeUser('mama'), token: 'tok-mama' }, {} as Profile, [], false, undefined, theme);
    const sent = sentBody();
    expect('theme' in sent.body).toBe(false);
    expect(sent.raw.indexOf('_local')).toBeLessThan(0);
    expect(sent.raw.indexOf(IMG_A)).toBeLessThan(0);
    expect(sent.raw.indexOf(IMG_B)).toBeLessThan(0);
  });

  it('账号名是 _local 时也不上传；完全不传 theme 时不带 theme 字段', async function () {
    store.set('nd_token', 'tok-local');
    const localOnly = { users: { _local: { bg: 'sky', image: IMG_A, updatedAt: '2026-12-18T13:00:00Z' } } };
    await pushRemote(
      { user: makeUser('_local'), token: 'tok-local' },
      {} as Profile,
      [],
      false,
      undefined,
      localOnly
    );
    const sent = sentBody();
    expect('theme' in sent.body).toBe(false);
    expect(sent.raw.indexOf(IMG_A)).toBeLessThan(0);

    calls = [];
    await pushRemote({ user: makeUser('mama'), token: 'tok-local' }, {} as Profile, [], false, undefined, undefined);
    const noTheme = sentBody();
    expect('theme' in noTheme.body).toBe(false);
  });

  it('当前账号恢复默认时上传只含本人墓碑的空条目', async function () {
    store.set('nd_token', 'tok-mama');
    const theme = {
      users: {
        mama: { updatedAt: '2026-12-18T14:00:00Z', by: 'mama' },
        baba: { bg: 'rose', image: IMG_B, updatedAt: '2026-12-18T12:00:00Z' },
        _local: { bg: 'sky', updatedAt: '2026-12-18T13:00:00Z' },
      },
    };
    await pushRemote({ user: makeUser('mama'), token: 'tok-mama' }, {} as Profile, [], false, undefined, theme);
    const sent = sentBody();
    expect(sent.body.theme).toEqual({ users: { mama: { updatedAt: '2026-12-18T14:00:00Z', by: 'mama' } } });
    expect(sent.raw.indexOf('baba')).toBeLessThan(0);
    expect(sent.raw.indexOf(IMG_B)).toBeLessThan(0);
  });

  it('replace 模式（清空/彻底删除）同样只带当前账号的主题', async function () {
    store.set('nd_token', 'tok-owner');
    const res = await pushRemote(
      { user: makeUser('mama', 'owner'), token: 'tok-owner' },
      {} as Profile,
      [],
      true,
      undefined,
      bothTheme()
    );
    expect(res.ok).toBe(true);
    expect(calls[0].url).toBe('/api/state?mode=replace');
    const sent = sentBody();
    const theme = sent.body.theme as { users: Record<string, unknown> };
    expect(Object.keys(theme.users)).toEqual(['mama']);
    expect(sent.raw.indexOf('baba')).toBeLessThan(0);
    expect(sent.raw.indexOf('_local')).toBeLessThan(0);
    expect(sent.raw.indexOf(IMG_B)).toBeLessThan(0);
  });

  it('viewer 禁止推送，不发任何请求', async function () {
    store.set('nd_token', 'tok-viewer');
    const res = await pushRemote(
      { user: makeUser('baba', 'viewer'), token: 'tok-viewer' },
      {} as Profile,
      [],
      false,
      undefined,
      bothTheme()
    );
    expect(res.ok).toBe(false);
    expect(calls.length).toBe(0);
  });

  it('失效会话（令牌不匹配/已清空/未登录/没有会话令牌）不携带原账号主题发请求', async function () {
    const theme = bothTheme();
    const profile = {} as Profile;

    // 其他标签页换号：本机 token 已是 baba，旧页面仍拿着 mama 的会话
    store.set('nd_token', 'tok-baba');
    expect(
      (await pushRemote({ user: makeUser('mama'), token: 'tok-mama' }, profile, [], false, undefined, theme)).ok
    ).toBe(false);
    // 已退出：本机没有 token
    store.clear();
    expect(
      (await pushRemote({ user: makeUser('mama'), token: 'tok-mama' }, profile, [], false, undefined, theme)).ok
    ).toBe(false);
    // 页面状态已登出
    store.set('nd_token', 'tok-mama');
    expect((await pushRemote({ user: null, token: 'tok-mama' }, profile, [], false, undefined, theme)).ok).toBe(false);
    // 没有在页面里确认过会话令牌
    expect((await pushRemote({ user: makeUser('mama'), token: '' }, profile, [], false, undefined, theme)).ok).toBe(
      false
    );
    // replace 模式同样拦截
    expect(
      (await pushRemote({ user: makeUser('mama'), token: 'tok-baba' }, profile, [], true, undefined, theme)).ok
    ).toBe(false);
    expect(calls.length).toBe(0);
  });
});
