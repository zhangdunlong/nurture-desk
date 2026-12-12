#!/usr/bin/env node
/**
 * 把 dist/ 整理成能直接扔进 Cloudflare Pages 的样子。
 *
 * 为什么需要这一步，而不是 build 完直接上传：
 *
 * 1. **缓存策略得单独给**。带哈希的 assets 可以缓存一年，index.html 一天都不行
 *    —— 缓存了 index.html，用户会一直拿到指向旧哈希的旧页面，改十次看不到一次。
 *    CF Pages 不读 nginx 配置，只认仓库里的 `_headers` 文件。
 *
 * 2. **「传上去了但连不上后端」是最难查的一种失败**。页面能开、界面正常，
 *    只是登录一直失败——因为构建时 .env.production 没生效，链路表是空的，
 *    所有 /api 都打到了 CF 自己身上。这种错的现场看起来像后端挂了。
 *    所以这里直接去产物里搜链路表里的域名，搜不到就当场失败。
 *
 * 用法：
 *   node scripts/ship-cf.mjs          校验 + 生成 _headers + 打印清单
 *   node scripts/ship-cf.mjs --check  只校验（验收脚本用）
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const CHECK = process.argv.includes('--check');

function die(msg) {
  console.error('[ship:cf] ' + msg);
  process.exit(1);
}

function kb(n) {
  return n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
}

if (!existsSync(DIST)) die('没有 dist/，先跑 npm run build');

const indexPath = path.join(DIST, 'index.html');
if (!existsSync(indexPath)) die('dist 里没有 index.html');

const html = readFileSync(indexPath, 'utf8');

/* ---- 1. index.html 引到的文件必须都在 ---- */
const refRe = /(?:src|href)="\.?\/?(assets\/[A-Za-z0-9._-]+\.(?:js|css|svg|woff2?|png|jpg|webp|ico))"/g;
const refs = [];
let m;
while ((m = refRe.exec(html))) refs.push(m[1]);
if (!refs.length) die('index.html 里没找到任何 assets 引用，这份构建是坏的');
for (const r of refs) {
  if (!existsSync(path.join(DIST, r))) die('index.html 引用了 ' + r + '，但 dist 里没有');
}

/* ---- 2. 产物里必须带着链路表 ----
   没有链路表 = 部署到 CF 之后所有 /api 打到 CF 自己身上，
   表现是「页面能开、登录一直失败」，现场极像后端挂了。 */
function expectedHost() {
  const envPath = path.join(ROOT, '.env.production');
  if (!existsSync(envPath)) return '';
  const t = readFileSync(envPath, 'utf8');
  const mm = /^VITE_API_LANES\s*=\s*"?'?([^"'\r\n]+)"?'?/m.exec(t);
  if (!mm) return '';
  const first = mm[1].split(',')[0].split('#')[0].trim();
  try {
    return new URL(first).host;
  } catch {
    return '';
  }
}

const host = expectedHost();
if (host) {
  const js = refs.filter(function (r) {
    return r.endsWith('.js');
  });
  let found = false;
  for (const r of js) {
    if (readFileSync(path.join(DIST, r), 'utf8').indexOf(host) >= 0) found = true;
  }
  if (!found) {
    die(
      '产物里找不到链路表里的域名 ' + host + '。\n' +
        '  · .env.production 里的 VITE_API_LANES 没被读进来（检查是否写成了 VITE_API_LANES= 而值是空的）\n' +
        '  · 或者这次是用 VITE_API_LANES= 空值构建的（那样部署上去会连不上后端）\n' +
        '  确认后重新 npm run build'
    );
  }
}

/* ---- 3. 统计体积，顺便找出最大的那个 ---- */
let files = 0;
let raw = 0;
let gz = 0;
let biggest = { name: '', size: 0 };
for (const name of readdirSync(DIST)) {
  const p = path.join(DIST, name);
  const st = statSync(p);
  if (!st.isFile()) continue;
  files++;
  raw += st.size;
  if (st.size > biggest.size) biggest = { name: name, size: st.size };
  if (/\.(js|css|html|json|svg)$/.test(name)) gz += gzipSync(readFileSync(p), { level: 6 }).length;
  else gz += st.size;
}
const assetDir = path.join(DIST, 'assets');
if (existsSync(assetDir)) {
  for (const name of readdirSync(assetDir)) {
    const p = path.join(assetDir, name);
    const st = statSync(p);
    if (!st.isFile()) continue;
    files++;
    raw += st.size;
    if (st.size > biggest.size) biggest = { name: 'assets/' + name, size: st.size };
    if (/\.(js|css|html|json|svg)$/.test(name)) gz += gzipSync(readFileSync(p), { level: 6 }).length;
    else gz += st.size;
  }
}

/* ---- 4. 写 _headers ----
   CF Pages 不会用「更具体的那条」覆盖「更宽的那条」，而是把命中的规则
   拼接起来。实测两种翻车：
     · `/*` 写 no-cache + `/assets/*` 写 immutable
       → `public, max-age=31536000, immutable, no-cache`，no-cache 赢，
         845KB 的 JS 每次都要重新验证，缓存等于没开。
     · 在 `/assets/*` 里用 `! Cache-Control` 想摘掉再设
       → 最终仍是 no-cache（`!` 拦不住更宽的那条在后面重设）。
   所以兜底规则 `/*` **只放安全头，绝不碰 Cache-Control**；缓存策略只由
   精确路径决定。没被命中的路径（比如 `/`）吃 CF Pages 的默认值
   `public, max-age=0, must-revalidate`，本来也是「每次验证」，正是要的效果。 */
const HEADERS = [
  '# 由 scripts/ship-cf.mjs 生成。要改缓存策略请改脚本，改这个文件下次构建会被覆盖。',
  '',
  '# 带内容哈希：内容变则文件名变，可以缓存到天荒地老',
  '/assets/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
  '# 入口页绝不能缓存：缓存了它就会一直指向旧哈希，改了十次看不到一次',
  '/index.html',
  '  Cache-Control: no-cache',
  '',
  '/',
  '  Cache-Control: no-cache',
  '',
  '# 兜底只加安全头。这里一旦出现 Cache-Control，就会和 /assets/* 拼接',
  '/*',
  '  X-Content-Type-Options: nosniff',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  X-Frame-Options: DENY',
  '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  '  Strict-Transport-Security: max-age=31536000',
  '  Content-Security-Policy: default-src \'self\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob: https:; media-src \'self\' data: blob: https:; connect-src \'self\' https:; font-src \'self\' data:; object-src \'none\'; base-uri \'self\'; form-action \'self\'; frame-ancestors \'none\'',
  '',
].join('\n');

if (!CHECK) {
  writeFileSync(path.join(DIST, '_headers'), HEADERS, 'utf8');
}

function lanesCount() {
  const envPath = path.join(ROOT, '.env.production');
  if (!existsSync(envPath)) return 0;
  const t = readFileSync(envPath, 'utf8');
  const mm = /^VITE_API_LANES\s*=\s*"?'?([^"'\r\n]+)"?'?/m.exec(t);
  if (!mm) return 0;
  return mm[1]
    .split(',')
    .map(function (s) {
      return s.trim();
    })
    .filter(Boolean).length;
}

console.log('[ship:cf] 产物校验通过');
console.log('  文件 ' + files + ' 个 · 原始 ' + kb(raw) + ' · gzip 后约 ' + kb(gz));
console.log('  最大单文件 ' + biggest.name + '（' + kb(biggest.size) + '）');
console.log('  数据线路 ' + (host ? host + ' 等 ' + lanesCount() + ' 条' : '同源（不需要跨域）'));

if (CHECK) process.exit(0);

console.log('');
console.log('下一步（二选一）：');
console.log('  A. 命令行  npx wrangler pages deploy dist --project-name=<项目名> --branch=main');
console.log('  B. 控制台  dash.cloudflare.com → Workers & Pages → Create → Pages');
console.log('             → Upload assets → 把 dist 整个目录拖进去');
console.log('');
console.log('传完还有两件必须做的事，漏了就是「页面能开、登录一直失败」：');
console.log('  1. 把 Pages 项目绑到一个域名（例如 app.example.com）');
console.log('  2. 家里服务端启动时设 WORKBENCH_ALLOW_ORIGIN=".example.com"');
console.log('     （放行该域下所有子域；不设的话浏览器会拦掉全部 /api 请求）');
