/**
 * API 链路层：「网页从哪来」和「数据从哪来」从此不是一回事。
 *
 * 改造前网页和数据都从家里那台手机出（同域、同进程），代码里把 '/api/state'
 * 写死在十几个地方也不会错。网页挪到 CF 边缘之后，相对路径会打到 CF 上去——
 * CF 上没有后端，`/api/*` 会被回落成 index.html，前端拿到一段 HTML 去
 * JSON.parse，抛出来的错跟「后端真的挂了」长得一模一样。所以所有 API 路径
 * 从今天起都过 apiUrl()，一处改、处处跟着走。
 *
 * 为什么留两条链路而不是一条：
 *  · 直连 —— work. 只挂 AAAA，浏览器直接连家宽 IPv6。最快（实测首字节
 *    0.08–0.41s），但需要 IPv6；公司网、部分移动网络打不开。
 *  · 隧道 —— baobao. 走 Cloudflare 代理回源。什么网都能连，但慢（实测
 *    3.9–20s，偶发直接超时）。
 * 只留一条的结果是「换个网络就白屏」：留直连，IPv4 用户永远进不来；
 * 留隧道，全家每次开页面都等好几秒。所以两条都留、哪条通用用哪条。
 *
 * 选哪条不用改代码：启动时探一次（带超时），结果写 localStorage。
 * 会话中途某条断了，失败的请求会把它降级，下一次自动换另一条。
 */

export type LaneKind = 'direct' | 'tunnel' | 'custom' | 'same';

export type Lane = {
  /** 完整基址，不带结尾斜杠，例如 https://work.example.com */
  base: string;
  /** 给人看的名字，显示在「我的」页 */
  label: string;
  kind: LaneKind;
};

const LANE_KEY = 'nd_lane';
const LANE_AT_KEY = 'nd_lane_at';
/** 手机端「服务器设置」里填的自建服务端地址（只存在手机壳的 localStorage 里） */
const MOBILE_SERVER_KEY = 'nd_mobile_server';

/**
 * 单条链路的探测超时。隧道实测要 3.9–20 秒才回第一个字节，
 * 超过 4 秒还没动静的链路，当数据源已经没法用了——用户不会等。
 */
const PROBE_TIMEOUT = 4000;

/**
 * 链路表，构建期注入：
 *   VITE_API_LANES="https://a.com#IPv6 直连#direct,https://b.com#隧道#tunnel"
 * 逗号分隔，每项 base#显示名#direct|tunnel，后两段可省。
 *
 * 故意不在代码里留默认域名：开发机 `npm run dev` 必须走同源，
 * 否则一不留神就把本地假数据写进生产 state.json 了。
 */
const RAW = (import.meta.env.VITE_API_LANES as string | undefined) || '';

function parseLanes(raw: string): Lane[] {
  const out: Lane[] = [];
  const parts = raw.split(',');
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i].trim();
    if (!seg) continue;
    const bits = seg.split('#');
    const base = bits[0].trim().replace(/\/+$/, '');
    if (!base) continue;
    const kind: LaneKind = bits[2] === 'tunnel' ? 'tunnel' : bits[2] === 'direct' ? 'direct' : 'same';
    out.push({
      base: base,
      label: (bits[1] || '').trim() || base.replace(/^https?:\/\//, ''),
      kind: kind,
    });
  }
  return out;
}

/**
 * 页面是不是「就在数据源那台机器上」打开的。
 *
 * 本机预览和**局域网直连**都算：家里用 192.168.x.x:8800 或者手机热点
 * 打开时，页面和数据本来就在同一台机器上，绕出去走公网只会更慢，
 * 而且一旦外网断了就连不上——这是改造前最常用的一种用法，不能因为
 * 上了 CF 反而变差。
 */
function isLocalHost(): boolean {
  if (typeof location === 'undefined') return true;
  const h = String(location.hostname || '').replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  // IPv4 私网
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  // IPv6 链路本地（fe80::/10）与唯一本地地址（fc00::/7）
  if (/^fe[89ab][0-9a-f]:/i.test(h)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(h)) return true;
  return false;
}

let lanesCache: Lane[] | null = null;

/**
 * 是不是跑在手机壳（Capacitor Android）里。
 *
 * 手机壳从固定来源 https://localhost 加载打进 APK 的页面 —— 这个来源是壳
 * 自己，不是数据源，不能按「localhost 走同源」处理，否则 /api/* 全打在
 * 壳上。壳里打开了 CapacitorHttp，跨域请求由原生 HTTP 栈发出，不受
 * 服务端 CORS 白名单限制；所以这里直接改用线路表（或用户填的自建地址）。
 */
export function isMobileShell(): boolean {
  try {
    const w = window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean };
    };
    return Boolean(
      w.Capacitor && typeof w.Capacitor.isNativePlatform === 'function' && w.Capacitor.isNativePlatform()
    );
  } catch (e) {
    return false;
  }
}

function normalizeBase(raw: string): string {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  let u: URL;
  try {
    u = new URL(s);
  } catch (e) {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

/** 手机端用户填的自定义服务器（空串 = 没填，用内置线路） */
export function mobileServer(): string {
  if (!isMobileShell()) return '';
  return normalizeBase(lsGet(MOBILE_SERVER_KEY));
}

/**
 * 保存 / 清除手机端的自定义服务器。
 * 调用方成功后刷新页面，让线路重新探测、各页面按新地址重新拉数据。
 */
export function setMobileServer(raw: string): { ok: boolean; error: string; server: string } {
  const text = String(raw == null ? '' : raw).trim();
  const s = normalizeBase(text);
  if (text && !s) return { ok: false, error: '地址需要以 http:// 或 https:// 开头', server: '' };
  try {
    if (s) window.localStorage.setItem(MOBILE_SERVER_KEY, s);
    else window.localStorage.removeItem(MOBILE_SERVER_KEY);
  } catch (e) {
    return { ok: false, error: '无法写入本机存储', server: '' };
  }
  lanesCache = null;
  activeBase = undefined;
  return { ok: true, error: '', server: s };
}

/** 当前页面可用的链路。空数组 = 同源，行为和改造前一模一样。 */
export function lanes(): Lane[] {
  if (lanesCache) return lanesCache;
  const all = parseLanes(RAW);
  if (isMobileShell()) {
    const custom = mobileServer();
    if (custom) {
      lanesCache = [{ base: custom, label: '自定义服务器', kind: 'custom' }];
      return lanesCache;
    }
    lanesCache = all;
    return lanesCache;
  }
  if (!all.length || isLocalHost()) {
    lanesCache = [];
    return lanesCache;
  }
  /* 页面本身就是从数据源那个域加载的（直接在 work. 或 baobao. 上打开）：
     同源请求最快也最稳，没有理由再绕一次跨域。
     这也让「老入口继续能用」这件事自动成立，不用额外维护。 */
  for (let i = 0; i < all.length; i++) {
    if (all[i].base === String(location.origin)) {
      lanesCache = [];
      return lanesCache;
    }
  }
  lanesCache = all;
  return lanesCache;
}

/** 是不是「网页在远端、数据在本地」这种跨域形态 */
export function splitOrigin(): boolean {
  return lanes().length > 0;
}

function lsGet(k: string): string {
  try {
    return window.localStorage.getItem(k) || '';
  } catch {
    return '';
  }
}

function lsSet(k: string, v: string): void {
  try {
    window.localStorage.setItem(k, v);
  } catch {
    // 隐私模式：本次会话内由内存里的 activeBase 顶着
  }
}

function savedLane(): string {
  const b = lsGet(LANE_KEY);
  if (!b) return '';
  const ls = lanes();
  for (let i = 0; i < ls.length; i++) if (ls[i].base === b) return b;
  return '';
}

function saveLane(base: string): void {
  lsSet(LANE_KEY, base);
  lsSet(LANE_AT_KEY, String(Date.now()));
}

/**
 * 当前生效的基址。空串 = 同源。
 * undefined 表示还没决定过——第一次取值时按「上次成功的 → 表里第一条」定下来。
 */
let activeBase: string | undefined;

function baseNow(): string {
  if (activeBase !== undefined) return activeBase;
  const ls = lanes();
  if (!ls.length) {
    activeBase = '';
    return '';
  }
  const saved = savedLane();
  activeBase = saved || ls[0].base;
  return activeBase;
}

/** 把相对路径拼成当前链路上的绝对地址。所有 API 调用都必须走这里。 */
export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const b = baseNow();
  if (!b) return path;
  return b + (path.charAt(0) === '/' ? path : '/' + path);
}

/** 从一条完整地址反推它落在哪条链路上；同源返回空串。 */
export function laneOf(url: string): string {
  const ls = lanes();
  for (let i = 0; i < ls.length; i++) {
    if (url.indexOf(ls[i].base + '/') === 0 || url === ls[i].base) return ls[i].base;
  }
  return '';
}

/** 当前链路，给「我的」页显示用；同源时返回 null。 */
export function laneNow(): Lane | null {
  const ls = lanes();
  if (!ls.length) return null;
  const b = baseNow();
  for (let i = 0; i < ls.length; i++) if (ls[i].base === b) return ls[i];
  return null;
}

/**
 * 一次网络层失败：把这条链路换掉。返回是否真的换了。
 *
 * 只换不重试——POST 重放可能写出两条重复记录。幂等的 GET 由调用方自己重试。
 */
export function demoteLane(failedBase?: string): boolean {
  const ls = lanes();
  if (ls.length < 2) return false;
  const cur = failedBase || baseNow();
  for (let i = 0; i < ls.length; i++) {
    if (ls[i].base !== cur) {
      activeBase = ls[i].base;
      saveLane(activeBase);
      return true;
    }
  }
  return false;
}

/** 手动指定链路（「我的」页里的「换条线路」）。 */
export function useLane(base: string): void {
  const ls = lanes();
  for (let i = 0; i < ls.length; i++) {
    if (ls[i].base === base) {
      activeBase = base;
      saveLane(base);
      return;
    }
  }
}

function withTimeout(ms: number): { signal: AbortSignal | undefined; done: () => void } {
  if (typeof AbortController === 'undefined') return { signal: undefined, done: function () {} };
  const ctrl = new AbortController();
  const timer = window.setTimeout(function () {
    try {
      ctrl.abort();
    } catch {
      // 老 WebView 上 abort 偶发抛错，忽略
    }
  }, ms);
  return {
    signal: ctrl.signal,
    done: function () {
      window.clearTimeout(timer);
    },
  };
}

/**
 * 给任意请求套一个超时。
 *
 * 跨域之后必须用：IPv6 有一种坏法叫「有 AAAA 记录但连不通」，
 * 这时候 TCP 握手不会立刻失败，浏览器会一直挂着，页面就停在
 * 「正在加载」——比直接报错还难受。超时中止至少能进降级分支。
 */
export function timeoutSignal(ms: number): { signal: AbortSignal | undefined; done: () => void } {
  return withTimeout(ms);
}

/**
 * 探一条链路通不通。
 *
 * 先打 /api/link/probe（不读盘、极轻），老服务端没有这个端点时退到
 * /api/auth/status——它本来就在，也能顺带验证鉴权链路。
 *
 * 注意要校验 Content-Type：如果 base 其实是个静态站（配错了域名、
 * CF 回落页），/api/* 会返回 200 + HTML，不校验就会被当成「通了」。
 */
async function probe(base: string): Promise<boolean> {
  const paths = ['/api/link/probe', '/api/auth/status'];
  for (let i = 0; i < paths.length; i++) {
    const t = withTimeout(PROBE_TIMEOUT);
    try {
      const resp = await fetch(base + paths[i], {
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        signal: t.signal,
      });
      const ctype = resp.headers.get('Content-Type') || '';
      if (resp.ok && ctype.indexOf('json') >= 0) {
        t.done();
        return true;
      }
      // 端点不存在（404 + text/html）：这条不行，试下一个
      t.done();
      if (resp.status !== 404) return false;
    } catch {
      t.done();
      // 网络层失败：超时、DNS 无 AAAA、CORS 被拦——这条链路用不了
      return false;
    }
  }
  return false;
}

/** 探测全部链路，把可用的第一条设成当前链路。启动时后台跑一次。 */
export async function probeLanes(): Promise<string> {
  const ls = lanes();
  if (!ls.length) return '';
  const cur = baseNow();

  /* 并行发起，然后按表里的优先级依次取第一个通的。

     以前是串行（探完一条再探下一条），2026-12-11 页面挪到 CF Pages 之后
     毛病暴露出来：只有 IPv4 的网络里，直连那条要等满 PROBE_TIMEOUT 才判死，
     再轮到隧道，两条加起来首屏能白等六秒以上。而首屏的 fetchStatus 是跟
     这个函数并发的，它慢就等于降级慢。
     并行之后隧道那次请求和直连同时出发，直连一旦判死，立刻就能用上
     早已回来的隧道结果，省掉的是「排队等超时」这一段。 */
  const pending = ls.map((l) => probe(l.base));

  for (let i = 0; i < pending.length; i++) {
    if (await pending[i]) {
      /* 表里的顺序就是优先级：直连在前、隧道在后。
         所以「探到第一条能用的」等于「尽量用最快的」。
         当前链路本来就通、但不是首选时，这里会把它切回首选定下来——
         典型场景是白天在公司用隧道、晚上回家又有了 IPv6。 */
      if (cur !== ls[i].base) {
        activeBase = ls[i].base;
        saveLane(activeBase);
      }
      return ls[i].base;
    }
  }
  return '';
}

/** 上一次探测是什么时候（毫秒时间戳，0 表示没探过）。 */
export function laneProbedAt(): number {
  return Number(lsGet(LANE_AT_KEY)) || 0;
}

/**
 * 启动时调一次。故意不 await：首屏该渲染就渲染，链路校正放在后台。
 * 探完如果换了链路，emit 一次让「我的」页的显示跟上。
 */
export function initApi(onChange?: (base: string) => void): void {
  const ls = lanes();
  if (!ls.length) return;
  void probeLanes().then(function (b) {
    if (b && onChange) onChange(b);
  });
}
