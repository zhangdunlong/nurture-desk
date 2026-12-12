/**
 * 首屏加载器的回归：入口包被截断时，页面还能不能自己救回来。
 *
 * 为什么值得单独一条：这不是理论问题。2026-12-11 实测同一个入口包连取三次，
 * 拿到的字节数是 79540 / 72179 / 6257 / 79540 —— 这条链路会在传输中途断开连接，
 * 断点从 6 KB 到 72 KB 都有。而 `<script type="module" src>` 取不全时是**静默失败**：
 * 什么都不执行，页面停在骨架上，用户看到的就是「打不开」。
 *
 * 这里用本地服务模拟三种链路：
 *   A 正常：一次取全（不该有多余请求）
 *   B 头两次被截断：加载器带 ?r=1 重来，最终进得去
 *   C 一直截断：重试用完后给出「换另一条线路」，而不是对着骨架干等
 *
 * 截断的做法是写一半就 destroy 掉 socket（并声称完整的 Content-Length），
 * 和真实链路一样是**连接被断**，不是「服务器返回了一个坏文件」。
 */
import { readFileSync, existsSync, createReadStream, statSync, cpSync, rmSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { SITE_PRIMARY_HOST, SITE_DIRECT_HOST } from './lib/site.mjs';

const ROOT = process.cwd();
const SITE = path.join(ROOT, '.tmp', 'blsite');
const PORT = 5291;

rmSync(SITE, { recursive: true, force: true });
cpSync(path.join(ROOT, 'dist'), SITE, { recursive: true });

const html = readFileSync(path.join(SITE, 'index.html'), 'utf8');
const em = html.match(/var ENTRY = "([^"]+)"/);
if (!em) {
  console.error('[boot-retry] dist/index.html 里没有加载器，先跑 npm run build');
  process.exit(1);
}
const ENTRY = em[1].replace(/^\.\//, ''); // assets/index-xxx.js
const ENTRY_PATH = '/' + ENTRY;
const ENTRY_BUF = readFileSync(path.join(SITE, ENTRY));

/* 服务端开关：truncate 为 'none' | 'plain' | 'all'，同时记下请求明细 */
let mode = 'none';
let plainLeft = 0;
let seen = [];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const server = http.createServer(function (req, res) {
  const raw = String(req.url || '/');
  let p = decodeURIComponent(raw.split('?')[0]);
  const query = raw.indexOf('?') >= 0 ? raw.slice(raw.indexOf('?')) : '';
  if (p === '/') p = '/index.html';

  if (p === ENTRY_PATH) {
    seen.push(query || '(plain)');
    const hit =
      mode === 'all' ? true : mode === 'plain' ? plainLeft > 0 && query === '' : false;
    if (hit) {
      if (mode === 'plain') plainLeft--;
      /* 声称完整长度，只发一半就断 —— 浏览器收到的是连接中断，
         不是「一个语法坏掉的 js」。这才和线上一致。 */
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Content-Length': ENTRY_BUF.length,
      });
      res.write(ENTRY_BUF.subarray(0, Math.floor(ENTRY_BUF.length / 2)));
      setTimeout(function () {
        res.destroy();
      }, 20);
      return;
    }
  }

  const f = path.join(SITE, p);
  if (!existsSync(f) || !statSync(f).isFile()) {
    res.writeHead(404).end('no');
    return;
  }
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

function sleep(ms) {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
}

/* 等到某个表达式为真，最多等 timeout */
async function until(page, fn, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    let v = false;
    try {
      v = await page.evaluate(fn);
    } catch (e) {
      v = false;
    }
    if (v) return true;
    await sleep(200);
  }
  return false;
}

async function run(label, opts) {
  mode = opts.mode;
  plainLeft = opts.plainLeft || 0;
  seen = [];
  console.log('\n--- ' + label + ' ---');

  /* 每个场景单开一个浏览器：缓存是场景之间唯一会互相污染的东西
     （C 里失败的那几份不该影响 B 的判断），单开最省心。 */
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--no-sandbox'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    page.on('pageerror', function () {});
    await page.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });

    if (opts.expect === 'mounted') {
      const ok = await until(
        page,
        function () {
          return !document.getElementById('boot');
        },
        opts.wait || 20000
      );
      const title = await page.evaluate(function () {
        return String(document.body.innerText || '').slice(0, 40);
      });
      check(label + '：进得去主界面', ok, ok ? title.replace(/\s+/g, ' ') : '仍停在骨架');
      const retried = seen.filter(function (q) {
        return q.indexOf('?r=') === 0;
      }).length;
      if (opts.mode === 'none') {
        check(label + '：正常链路不重试、不多发请求', retried === 0 && seen.length === 1, seen.join(' '));
      } else {
        check(label + '：是靠换 URL 重来救回来的', retried >= 1, seen.join(' '));
      }
    } else {
      const ok = await until(
        page,
        function () {
          return !!document.getElementById('boot-alt');
        },
        opts.wait || 40000
      );
      const info = await page.evaluate(function () {
        const a = document.getElementById('boot-alt');
        return a ? { href: a.getAttribute('href'), text: String(a.innerText).trim() } : null;
      });
      check(label + '：给出换线路的出口', ok && !!info, info ? info.text + ' → ' + info.href : '没出现');
      const alt = info ? String(info.href || '') : '';
      /* 本地跑在 127.0.0.1 上，几条线路哪个都算不上「当前线路」，
         所以这里只要求「指向已知的某条线路，且不是当前这个 origin」——
         线上就是主入口 ↔ 直连互换。 */
      const other =
        alt.indexOf(SITE_DIRECT_HOST) >= 0 || alt.indexOf(SITE_PRIMARY_HOST) >= 0;
      check(label + '：指向另一条线路（不是原地打转）', other && alt.indexOf('127.0.0.1') < 0, alt);
      const hint = await page.evaluate(function () {
        const h = document.querySelector('.boot__hint');
        return h ? String(h.innerText).trim() : '';
      });
      check(label + '：说明白了是网络截断，不是手机坏了', hint.indexOf('没把页面传完') >= 0, hint);
    }
  } finally {
    await browser.close();
  }
}

try {
  await run('A 正常', { mode: 'none', expect: 'mounted' });
  await run('B 头两次截断', { mode: 'plain', plainLeft: 2, expect: 'mounted', wait: 25000 });
  await run('C 一直截断', { mode: 'all', expect: 'giveup', wait: 45000 });
} finally {
  server.close();
}

const bad = results.filter(function (r) {
  return !r.ok;
}).length;
rmSync(SITE, { recursive: true, force: true });
console.log('\n' + (results.length - bad) + '/' + results.length + ' 通过');
process.exit(bad ? 1 : 0);
