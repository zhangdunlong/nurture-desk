// 智能入口（entry.example.com）—— CF Worker，过渡页 + 实测探测后跳转
//
// 为什么不看 CF-Connecting-IPv6：那个头只说明「客户端到 CF 边缘」用的什么协议，
// 与「客户端能不能直连家里的 IPv6」无关，实测会误判（手机走 4G 也被判成 IPv6）。
// 所以只能把判断交给浏览器：返回过渡页，用 <img> 拉 work. 的小图并计时，
// 拉得到 → 直连 work.；拉不到 / 超时 → 回落 baobao. 隧道。
//
// ── 2026-12-11 修的这次：转圈永不结束 ──────────────────────────
// 现象：打开 bb. 只有一个转圈，永不跳转。
// 原因：连 CF 边缘的链路会把响应体截断在中途（实测 707 / 723 / 2078 / 2100 / 2115 字节），
//   截断后连接不收尾，浏览器就一直等后面的字节；而跳转脚本当时写在 <body> 末尾
//   （约 1.9 KB 处），永远等不到 → 死循环转圈。
//
// 修的过程里量出两条硬事实，决定了现在的排版（用真 Chrome 复现「吐 N 字节后吊住连接」）：
//
//   ① 文档被截断在未闭合的 <script> 里时，解析器卡在脚本状态，
//      **连它前面的 <meta http-equiv=refresh> 都不触发**。
//   ② 更彻底的：只要文档没被收尾，meta refresh 在任何位置都不触发
//      （试过截在 160 / 300 / 707 / 1600 / 2500，12 秒内一条都没跳）。
//      —— 也就是说「不依赖 JS 的兜底」在截断面前根本不成立，
//      唯一可靠的兜底是「已经被完整解析的脚本」。
//
// 所以现在按「被截断时还剩什么」来排，而不是按重要性排：
//
//   第 111 字节闭合  meta refresh → 隧道。只对「整页到手但没有 JS」有用（无 JS 客户端、老浏览器）。
//   第 152 字节闭合  <script src="/p.js" async>。标签只要收到就有效，
//                    p.js 是独立请求，不受本文档截断影响 —— 这是抗截断的主力。
//   第 ~620 字节闭合 内联同一段逻辑。补「/p.js 这次没取到」（实测 5 次里 2 次连不上），
//                    也补 p.js 被缓存/拦截的情况。放在 async 标签后面而不是文档末尾：
//                    既然 meta refresh 在截断时本来就不触发，它放后面就白放了。
//
// 剩下的窗口只有一个：截断点落在前 152 字节内（那时什么脚本都还没完整），
// 以及 TCP 都连不上的那几次 —— 这两类在服务器端无解。
//
// 验收：scripts/smart-entry-check.mjs（离线 30+ 项）
//      scripts/smart-entry-truncate-check.mjs（真 Chrome，截断 707/200/120 字节 + p.js 503）

/* 两条线路的域名。
   默认值是占位域名，部署时用 Worker 变量覆盖即可，不必改源码：
     wrangler.toml 里 [vars] DIRECT_URL / TUNNEL_URL，或控制台 Workers → Settings → Variables。 */
const DEFAULT_DIRECT = "https://direct.example.com"; // 直连入口：DNS 直指你的服务器，未走 CDN
const DEFAULT_TUNNEL = "https://app.example.com"; // 备用入口：经 CDN/隧道回源

function lanes(env) {
  const e = env || {};
  return {
    direct: e.DIRECT_URL || DEFAULT_DIRECT,
    tunnel: e.TUNNEL_URL || DEFAULT_TUNNEL,
  };
}
const PROBE_PATH = "/favicon.svg"; // work. 侧确定存在（224 B），不用为探测改后端
const TIMEOUT_MS = 2800; // 探测上限。给慢网留余量，别把能直连的人甩去慢隧道
const REFRESH_S = 7; // meta refresh 的延时；比探测超时晚 4 秒，正常路径永远轮不到它

// 只认真正的抓取器，不碰微信内置浏览器（那是主要入口，必须走探测）。
// 注意别用 /bot/ 泛匹配：CUBOT 之类手机型号会误伤。
const CRAWLER =
  /googlebot|bingbot|baiduspider|bytespider|yandexbot|duckduckbot|applebot|petalbot|slurp|facebookexternalhit|twitterbot|telegrambot|discordbot|whatsapp|crawler|spiderpage/i;

/**
 * 探测 + 跳转。这段会被发两份（/p.js 和页面内联），所以：
 *   · 压成一行、不留注释 —— 坏链路上每个字节都要多等一会儿，讲解留在源码里；
 *   · 路径一律从 location 读。本页的 pathname/search 就是 worker 拿到的 path
 *     （?route= 那种情况在此之前就 302 走了，不会渲染这一页），
 *     因此不需要把路径编码进 URL 传参，也就没有转义问题；
 *   · 两份用 window.__entryStarted 互斥，谁先到谁干活，不会探两次。
 */
function probeScript(direct, tunnel) {
  return (
    "(function(){if(window.__entryStarted)return;window.__entryStarted=1;" +
    "var P=location.pathname+location.search,H=location.hash||'',d=0," +
    "D=" + JSON.stringify(direct) + ",F=" + JSON.stringify(tunnel) + ";" +
    // 井号后面的东西不发给服务端，只能在这儿自己接上；少了它 #/story/xxx 深链会变首页
    "function g(b){if(d)return;d=1;location.replace(b+P+H)}" +
    "var i=new Image();i.onload=function(){g(D)};i.onerror=function(){g(F)};" +
    // 只留一个超时。原来还有个 4.8 秒的 guard，但 setTimeout 本身不出问题时它永远不会先到，
    // 真出问题时也轮不到它 —— 这 45 字节换成了更靠前的位置。
    "setTimeout(function(){g(F)}," + TIMEOUT_MS + ");" +
    'i.src=D+"' + PROBE_PATH + '?t="+Date.now()})();'
  );
}

function page(path, direct, tunnel) {
  // meta refresh 的 content 是属性值，路径里的 " < > 必须编码，否则标签会被提前截断
  const safePath = path.replace(/[<>"]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `<!doctype html><meta charset=utf-8><meta http-equiv="refresh" content="${REFRESH_S};url=${tunnel}${safePath}"><script src="/p.js" async></script><script>${probeScript(direct, tunnel)}</script><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>正在选择线路…</title>
<style>
  :root{color-scheme:dark}
  *{margin:0;padding:0;box-sizing:border-box}
  body{min-height:100vh;display:flex;align-items:center;justify-content:center;
    background:#0b0b12;color:#e8e8f0;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
  .box{text-align:center;padding:32px 28px}
  .ring{width:44px;height:44px;margin:0 auto 20px;border-radius:50%;
    border:3px solid rgba(255,255,255,.12);border-top-color:#ff7a45;
    animation:spin .9s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  .t{font-size:15px;letter-spacing:.5px;color:#e8e8f0}
  .s{margin-top:10px;font-size:12.5px;color:#8b8b9e;line-height:1.7}
  .dot{animation:blink 1.2s infinite}
  .dot:nth-child(2){animation-delay:.2s}
  .dot:nth-child(3){animation-delay:.4s}
  @keyframes blink{0%,100%{opacity:.2}50%{opacity:1}}
  .manual{margin-top:18px;display:none}
  .manual a{display:inline-block;padding:9px 16px;margin:0 4px;border-radius:999px;
    font-size:13px;text-decoration:none;
    color:#e8e8f0;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.05)}
  .manual a:active{background:rgba(255,255,255,.12)}
</style>
<div class="box">
  <div class="ring"></div>
  <div class="t">正在检测网络线路<span class="dot">.</span><span class="dot">.</span><span class="dot">.</span></div>
  <div class="s" id="hint">优先尝试直连，不通则自动切换备用线路</div>
  <div class="manual" id="manual">
    <a id="to-direct" href="${direct}">直连线路</a><a id="to-tunnel" href="${tunnel}">备用线路</a>
  </div>
</div>
<script>
// 只做「让等待可见」和「手动兜底」，跳不跳转不归它管。
// 放这么后是因为它可有可无 —— 文档被截断时丢了也不影响跳转。
(function(){
  var hint=document.getElementById("hint"), manual=document.getElementById("manual");
  var P=location.pathname+location.search, H=location.hash||"";
  var d=document.getElementById("to-direct"), t=document.getElementById("to-tunnel");
  if(d) d.href=${JSON.stringify(direct)}+P+H;
  if(t) t.href=${JSON.stringify(tunnel)}+P+H;
  if(!hint) return;
  setTimeout(function(){ hint.textContent="线路有点慢，继续等一下…"; }, 1600);
  setTimeout(function(){
    hint.textContent="没自动跳过去的话，点下面选一条：";
    if(manual) manual.style.display="block";
  }, ${TIMEOUT_MS + 2400});
})();
</script>
</body>
</html>`;
}

const NO_STORE = { "cache-control": "no-store, no-cache, must-revalidate" };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { direct, tunnel } = lanes(env);

    if (url.pathname === "/__health") {
      return new Response("ok", {
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }

    // 探测脚本本体。单独一个请求，换来的是 HTML 里那段关键字节从 500 降到 40。
    if (url.pathname === "/p.js") {
      return new Response(probeScript(direct, tunnel), {
        headers: { "content-type": "application/javascript; charset=utf-8", ...NO_STORE },
      });
    }

    // 手动指定线路：?route=direct / ?route=tunnel 直接 302，不发过渡页。
    // 一是排障用（能立刻分辨「是链路问题还是页面问题」），
    // 二是分享链接时可以钉死一条已知能通的线路。
    const want = url.searchParams.get("route");
    url.searchParams.delete("route");
    const path = url.pathname + url.search;

    if (want === "direct" || want === "tunnel") {
      const target = want === "direct" ? direct : tunnel;
      return new Response(null, {
        status: 302,
        headers: { location: target + path, "cache-control": "no-store", "x-entry-mode": "forced-" + want },
      });
    }

    // 抓取器不执行 JS，给它们 302，别让搜索结果里出现一个空转圈页。
    const ua = request.headers.get("user-agent") || "";
    if (CRAWLER.test(ua)) {
      return new Response(null, {
        status: 302,
        headers: { location: tunnel + path, "cache-control": "no-store", "x-entry-mode": "crawler" },
      });
    }

    const body = page(path, direct, tunnel);
    return new Response(body, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        ...NO_STORE,
        "x-entry-mode": "probe-v5",
        // CF 会把 content-length 去掉改用 chunked（实测），写上只为本地自检
        // 能比对「声明的长度」和「实际字节」是否一致。
        "content-length": String(new TextEncoder().encode(body).byteLength),
      },
    });
  },
};
