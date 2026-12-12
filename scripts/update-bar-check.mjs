/**
 * 「有新版本」提示条的回归。
 *
 * 为什么值得单独一条：这个应用是单页应用，页面开着就不会自己换代码 ——
 * 手机切后台、锁屏都不算重新加载。所以「改了、发布了、用户还是看到旧的」
 * 已经出现过两次（一次是缓存，一次是页面从昨天开到现在），
 * 而用户的第一反应永远是「你没改」。
 *
 * 现场是这么复现的：把 dist 拷一份，先正常打开页面（此时不该有提示条），
 * 然后偷偷把站点里的 index.html 改成指向另一个哈希（等于「又发布了一次」），
 * 再触发一次 visibilitychange（等于「用户从别的 App 切回来」）。
 */
import { cpSync, readFileSync, writeFileSync, rmSync, existsSync, createReadStream, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = process.cwd();
const SITE = path.join(ROOT, '.tmp', 'ubsite');
const PORT = 5289;

/* 不先删再拷：某些环境把 rm 换成「移入回收站」，偶尔会失败（目录里残留旧产物、
   或回收站拒绝整目录），失败就直接挡住整个测试。直接覆盖拷即可 —— 旧哈希文件
   留在副本里对断言毫无影响，只是多占 1MB。 */
cpSync(path.join(ROOT, 'dist'), SITE, { recursive: true, force: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer(function (req, res) {
  let p = decodeURIComponent(String(req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(SITE, p);
  if (!existsSync(f) || !statSync(f).isFile()) {
    res.writeHead(404).end('no');
    return;
  }
  // 和线上 _headers 一致：入口页不缓存，静态资源长缓存
  const h = { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' };
  if (p === '/index.html') h['Cache-Control'] = 'no-cache';
  else h['Cache-Control'] = 'public, max-age=31536000, immutable';
  res.writeHead(200, h);
  createReadStream(f).pipe(res);
});

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}

await new Promise(function (r) {
  server.listen(PORT, '127.0.0.1', r);
});

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  await new Promise(function (r) {
    setTimeout(r, 900);
  });

  const first = await page.$$eval('.updatebar', function (n) {
    return n.length;
  });
  check('刚从服务器加载时不提示（版本是一样的）', first === 0, first + ' 个提示条');

  // 相当于又发布了一次：文件名换了哈希
  const idx = path.join(SITE, 'index.html');
  const html = readFileSync(idx, 'utf8');
  const m = html.match(/index-[A-Za-z0-9_-]+\.js/);
  const before = m ? m[0] : '';
  writeFileSync(idx, html.split(before).join('index-FAKE0001.js'));

  // 用户从别的 App 切回来
  await page.evaluate(function () {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await new Promise(function (r) {
    setTimeout(r, 600);
  });

  const bar = await page.evaluate(function () {
    const el = document.querySelector('.updatebar');
    return el ? String(el.innerText).trim() : '';
  });
  check('服务器换包后切回前台，出现提示条', bar.indexOf('有新版本') >= 0, bar);

  const box = await page.evaluate(function () {
    const el = document.querySelector('.updatebar');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: window.innerHeight };
  });
  check('提示条在视口内且不被底部导航盖住', !!box && box.bottom <= box.vh && box.top > box.vh * 0.6,
    box ? 'top ' + box.top + ' / bottom ' + box.bottom + ' / 视口 ' + box.vh : '无');

  const tap = await page.evaluate(function () {
    const el = document.querySelector('.updatebar__x');
    if (!el) return false;
    el.click();
    return true;
  });
  await new Promise(function (r) {
    setTimeout(r, 300);
  });
  const afterX = await page.$$eval('.updatebar', function (n) {
    return n.length;
  });
  check('点 × 可以先不更新', tap && afterX === 0, afterX + ' 个提示条');

  // 恢复原样，供下一段验证「点正文就重新加载并拿到新包」
  writeFileSync(idx, html);
} finally {
  await browser.close();
  server.close();
}

const bad = results.filter(function (r) {
  return !r.ok;
}).length;
// 临时的站点副本用完就删，别把 dist 的一份拷贝留在仓库里。
// 删不掉不算失败：清理是收尾动作，不该把「测试通过」翻成「脚本崩了」。
try {
  rmSync(SITE, { recursive: true, force: true });
} catch (e) {
  console.log('  （临时副本 ' + SITE + ' 未能删除，可手动清理）');
}
console.log('\n' + (results.length - bad) + '/' + results.length + ' 通过');
process.exit(bad ? 1 : 0);
