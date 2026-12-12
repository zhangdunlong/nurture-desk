#!/usr/bin/env node
/**
 * 构建后把 dist/index.html 里的入口脚本换成一个「会重试」的内联加载器。
 *
 * 为什么需要这个：
 *
 * 这条链路（国内 → CF 边缘）会在传输中途把连接断掉，而且跟压缩方式无关 ——
 * 2026-12-11 实测同一个 79 KB 的入口包：
 *
 *   Accept-Encoding: identity   79540 / 72179 / 6257 / 79540
 *   Accept-Encoding: gzip       32275 / 连接失败 / 32275 / 32275
 *
 * 断点从 6 KB 到 72 KB 都有，是随机的 RST，不是「超过多少字节就切」。
 * 也就是说拆包降低不了被打断的概率，只能降低「一刀切掉多少」。
 *
 * 而 `<script type="module" src="...">` 一旦没取全，浏览器**不会报错到界面上**：
 * 模块加载失败，什么都不执行，页面就停在首屏骨架上 —— 用户看到的就是「打不开」。
 *
 * 所以改成一个内联的 module 脚本去 `import()` 入口：
 *   1. 失败能 catch 住，带 `?r=n` 换一个 URL 重来（新 URL 不复用那次没下完的响应）；
 *   2. 重试前把每个分包按**准确字节数**校验一遍（`cache: 'reload'` 强制取新的），
 *      校验通过的那份才存进缓存，紧接着的 import 直接命中 —— 避免把半截文件塞进
 *      缓存里（assets 是 immutable、max-age 一年，塞错了就是持久故障）；
 *   3. 几轮都不行，给出「换另一条线路」，而不是让用户对着骨架干等。
 *
 * 只在构建产物里生效：dev 下入口是 /src/main.tsx，热重载照原样走。
 *
 * 用法：node scripts/boot-loader.mjs（`npm run build` 已包含）
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
/* 站点域名只有一个来源：.env.production / 环境变量。
   注入到页面里的「换线路」链接必须和实际部署一致，不能在这里另写一份。 */
import { ROOT, SITE_PRIMARY_HOST, SITE_DIRECT_HOST } from './lib/site.mjs';

const DIST = path.join(ROOT, 'dist');
const HTML = path.join(DIST, 'index.html');

if (!existsSync(HTML)) {
  console.error('[boot-loader] 没有 dist/index.html，先跑 vite build');
  process.exit(1);
}

let html = readFileSync(HTML, 'utf8');

/* ---- 1. 找到入口标签 ---- */
const ENTRY_RE = /[ \t]*<script type="module"[^>]*src="(\.?\/?assets\/[^"]+\.js)"[^>]*><\/script>/;
const m = html.match(ENTRY_RE);
if (!m) {
  /* dev server 的 html 不该走到这里；构建产物里找不到入口说明 Vite 版本变了 */
  console.error('[boot-loader] index.html 里没找到 assets 入口脚本，跳过注入');
  console.error('              （如果这是构建产物，说明 Vite 输出的标签结构变了，需要改这里）');
  process.exit(1);
}
const ENTRY = m[1];

/* ---- 2. 入口 + 所有 modulepreload 的 js，逐个量字节数 ---- */
const refRe = /<link rel="modulepreload"[^>]*href="(\.?\/?assets\/[^"]+\.js)"[^>]*>/g;
const urls = [ENTRY];
let r;
while ((r = refRe.exec(html))) {
  if (urls.indexOf(r[1]) < 0) urls.push(r[1]);
}

const sizes = {};
for (const u of urls) {
  const p = path.join(DIST, u.replace(/^\.?\//, ''));
  if (!existsSync(p)) {
    console.error('[boot-loader] 缺少文件 ' + u + '，构建不完整');
    process.exit(1);
  }
  sizes[u] = statSync(p).size;
}

/* ---- 3. 生成加载器 ----
   下面这段是原样注入浏览器执行的 ES5 + 动态 import()。
   注意别在里面用反引号或 ${}，这里是模板字符串。 */
const LOADER = `
(function () {
  /* ---- 首屏加载器（由 scripts/boot-loader.mjs 生成，别在 dist 里手改）----
     入口包没取全时 <script type="module" src> 是静默失败：屏幕上什么都不发生。
     换成 import() 才能接住失败并重来。 */
  var ENTRY = ${JSON.stringify(ENTRY)};
  /* 两条线路的域名由构建时注入（见 .env.production），页面上不写死 */
  var PRIMARY = ${JSON.stringify(SITE_PRIMARY_HOST)};
  var DIRECT = ${JSON.stringify(SITE_DIRECT_HOST)};
  var SIZE = ${JSON.stringify(sizes)};
  var MAX = 3;          /* 最多重来几轮 */
  var n = 0;

  var slowTimer = setTimeout(function () {
    var b = document.getElementById('boot');
    if (b) b.className = 'boot boot--slow';
  }, 6000);

  /* 12 秒还没进去：给一条退路（只加按钮，不判定失败、不自动跳走）。
     为什么是 12 秒：缓存热的时候实测 0.6–1.6 秒；一旦冷到几十秒，
     继续等的收益就很低了。但也不自动跳转 —— work. 要手机在线，
     贸然跳过去可能从一个「很慢」变成一个「打不开」。 */
  var altTimer = setTimeout(function () {
    var b = box();
    if (!b) return;
    var slow = b.querySelector('.boot__slow');
    if (slow) slow.textContent = '这条线路很慢，可以继续等，也可以换另一条。';
    showAlt();
  }, 12000);

  /* 「有新版本」提示条靠比对「正在跑的那份」和「服务器现在给的那份」。
     现在入口不在 <script src> 里了，得把名字留出来给它查（见 src/ui/update.tsx）。 */
  window.__bootAsset = ENTRY;

  /* App 挂上之后调用，停掉「有点慢」和「换线路」那两个定时器 */
  window.__bootOk = function () {
    clearTimeout(slowTimer);
    clearTimeout(altTimer);
  };

  function box() { return document.getElementById('boot'); }

  /* 换线路的出口：主入口（走 CDN）和直连入口（回自己服务器）互为备份。
     当前这条不行就指另一条 —— 换 origin 顺带换掉整个缓存，
     所以这一步也能治好「缓存里存着一份半截文件」这种持久故障。 */
  function altHref() {
    var h = location.hostname || '';
    /* 当前在主入口、或任意平台预览域上 → 退到直连；否则退回主入口 */
    var onPrimary = h === PRIMARY || h.indexOf('nurture-desk') >= 0 || /[.]pages[.]dev$/.test(h);
    return 'https://' + (onPrimary ? DIRECT : PRIMARY) + '/' + (location.hash || '');
  }

  function giveUp() {
    var b = box();
    if (!b) return;
    var hint = b.querySelector('.boot__hint');
    if (hint) hint.textContent = '这条线路一直没把页面传完。';
    var slow = b.querySelector('.boot__slow');
    if (slow) slow.textContent = '多半是网络把文件截断了，不是手机的问题。';
    showAlt();
  }

  /* 只加一个换线路的出口，不动「正在加载」那几句：链路慢不等于坏，
     可能再等十几秒就进来了（CF 那边冷启动实测有过 47 秒）。
     所以这一个只是「等不下去的退路」，挂上之后骨架整块消失，不影响正常启动。 */
  function showAlt() {
    var b = box();
    if (!b || document.getElementById('boot-alt')) return;
    b.className = 'boot boot--slow';
    var a = document.createElement('a');
    a.id = 'boot-alt';
    a.className = 'boot__alt';
    a.href = altHref();
    a.textContent = '换另一条线路';
    b.appendChild(a);
  }

  /* 分包清单就是 index.html 里那些 modulepreload（入口自己除外） */
  function chunks() {
    var out = [];
    var links = document.querySelectorAll('link[rel="modulepreload"]');
    for (var i = 0; i < links.length; i++) {
      var href = links[i].getAttribute('href') || '';
      if (href && href !== ENTRY && SIZE[href] && out.indexOf(href) < 0) out.push(href);
    }
    return out;
  }

  /* 逐个取回并按字节数校验。硬取模式下取回的那份会写进缓存，
     接下来的 import 就能直接用 —— 前提是校验通过，否则不写。 */
  function verify(round, done) {
    var list = chunks();
    var left = list.length;
    if (!left) { done(); return; }
    /* 第一轮强制重取；第二轮开始信任已经校验过的缓存，只补失败的那几个 */
    var mode = round === 1 ? 'reload' : 'default';
    function one(url, attempt) {
      var hit = false;
      function over(ok) {
        if (hit) return;
        hit = true;
        if (!ok && attempt < 2) { one(url, attempt + 1); return; }
        left--;
        if (left === 0) done();
      }
      var req;
      try {
        req = fetch(url, { cache: mode, credentials: 'same-origin' });
      } catch (e) {
        over(false);
        return;
      }
      req.then(function (res) {
        if (!res.ok) { over(false); return; }
        return res.arrayBuffer().then(function (buf) {
          /* 半截响应对 fetch 来说可能是「正常结束」（没有 Content-Length 时
             分不清），所以拿构建时量好的字节数对一遍，对不上就不算数 */
          over(buf.byteLength === SIZE[url]);
        });
      }).catch(function () { over(false); });
    }
    for (var i = 0; i < list.length; i++) one(list[i], 1);
  }

  function attempt() {
    /* 已经挂上了就别再折腾：重试是给「还停在骨架」的情况准备的，
       晚到的成功之后又跑一轮只会在同一个容器上再建一次 React 根。 */
    if (!box()) { window.__bootOk(); return; }
    var url = n === 0 ? ENTRY : ENTRY + '?r=' + n;
    import(url).then(
      function () { window.__bootOk(); },
      function () {
        if (!box()) { window.__bootOk(); return; }
        n++;
        if (n > MAX) { giveUp(); return; }
        /* 失败后先歇一下：连着刷只会让每条连接都在同一个窗口里被打断 */
        setTimeout(function () { verify(n, attempt); }, 250 * n);
      }
    );
  }

  attempt();
})();
`;

html = html.replace(ENTRY_RE, '<script type="module">' + LOADER + '</script>');
writeFileSync(HTML, html, 'utf8');

const total = Object.keys(sizes).reduce(function (s, k) { return s + sizes[k]; }, 0);
console.log('[boot-loader] 入口 ' + ENTRY);
console.log('[boot-loader] 校验清单 ' + Object.keys(sizes).length + ' 个分包 · 共 ' + Math.round(total / 1024) + ' KB');
console.log('[boot-loader] 已在 index.html 注入重试加载器');
