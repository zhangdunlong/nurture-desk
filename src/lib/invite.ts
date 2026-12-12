/**
 * 邀请链接：把码直接放进网址，对方点开就填好，不用手抄。
 *
 * 形如 https://app.example.com/?rc=ABCD2345&hc=WXYZ23
 *   rc = 注册邀请码（8 位，决定能不能开号）
 *   hc = 家庭邀请码（6 位，决定加入哪个家；「新家名额」没有这一段）
 *
 * 为什么用查询串而不是 hash：应用用的是 hash 路由（#/coop），
 * 查询串在 # 之前，刷新和跳页都不会被吃掉，开机时读 location.search 就够。
 *
 * 读到之后把地址栏清干净：一次性注册码留在地址栏/历史记录里，
 * 截图或转发地址时容易跟着漏出去。清掉的同时塞进 sessionStorage，
 * 这样注册中途刷新一次也不会把码弄丢（同一标签页内有效）。
 */

export interface Invite {
  /** 注册邀请码（8 位） */
  rc: string;
  /** 家庭邀请码（6 位）；「新家名额」为空串 */
  hc: string;
}

const KEY = 'nurture-invite';
/** undefined = 还没读过；null = 读过但没有 */
let cached: Invite | null | undefined;

function norm(s: string | null | undefined): string {
  return String(s || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, '');
}

/** 只留字母数字，长度不对就当没填（防止把别的东西塞进链接） */
function clean(s: string, len: number): string {
  const v = norm(s).replace(/[^A-Z0-9]/g, '');
  return v.length === len ? v : '';
}

/** 纯函数：从 "?rc=..&hc=.." 或 "rc=..&hc=.." 里解析，便于单测 */
export function parseInvite(search: string): Invite | null {
  const q = String(search || '').replace(/^\?/, '');
  if (!q) return null;
  const parts = q.split('&');
  let rc = '';
  let hc = '';
  for (let i = 0; i < parts.length; i++) {
    const kv = parts[i].split('=');
    const k = kv[0];
    const v = decodeURIComponent(kv.slice(1).join('=') || '');
    if (k === 'rc') rc = clean(v, 8);
    else if (k === 'hc') hc = clean(v, 6);
  }
  if (!rc && !hc) return null;
  return { rc: rc, hc: hc };
}

/** 拼邀请链接；base 可以是 origin，也可以是带路径的完整前缀 */
export function buildInviteUrl(base: string, rc: string, hc?: string): string {
  const b = String(base || '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  let url = b + '/?rc=' + encodeURIComponent(norm(rc));
  if (hc) url += '&hc=' + encodeURIComponent(norm(hc));
  return url;
}

function readSession(): string {
  try {
    return sessionStorage.getItem(KEY) || '';
  } catch {
    return '';
  }
}

function writeSession(inv: Invite | null): void {
  try {
    if (inv) sessionStorage.setItem(KEY, 'rc=' + inv.rc + (inv.hc ? '&hc=' + inv.hc : ''));
    else sessionStorage.removeItem(KEY);
  } catch {
    // 隐私模式下 sessionStorage 可能不可用，忽略即可
  }
}

/** 把地址栏上的 ?rc=&hc= 抹掉，保留路径与 hash */
function stripFromLocation(): void {
  if (typeof location === 'undefined' || typeof history === 'undefined') return;
  if (!location.search) return;
  try {
    history.replaceState(null, '', location.pathname + location.hash);
  } catch {
    // 某些内嵌浏览器不给改历史，留着也无妨
  }
}

/**
 * 取一次邀请码：先看地址栏，再看 sessionStorage（刷新后不丢）。
 * 读完就把地址栏清干净，并把结果缓存在模块里 —— 重复调用不会再解析。
 */
export function takeInvite(): Invite | null {
  if (cached !== undefined) return cached;
  let inv = parseInvite(typeof location !== 'undefined' ? location.search : '');
  if (inv) {
    writeSession(inv);
    stripFromLocation();
  } else {
    inv = parseInvite(readSession());
  }
  cached = inv;
  return cached;
}

/** 注册成功后清掉，别让下一个人在同一台设备上又看到这个码 */
export function clearInvite(): void {
  cached = null;
  writeSession(null);
}
