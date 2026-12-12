#!/usr/bin/env node
/**
 * CSP 冒烟：确认安全头不会把站点打白。
 *
 * 这是本次加固里唯一「加错了就直接白屏」的改动 —— 内容安全策略一旦挡住
 * boot-loader 的内联脚本或首页那几张 webp，用户看到的就是一片空白，
 * 而 curl 拿到的依然是 200。所以必须用真浏览器看一遍。
 *
 * 做法：对着真实 deploy/server.py 起一个隔离实例（ROOT 指向 dist/），
 * 用 Chrome 打开游客页和介绍页，收 console 里的 CSP 违规与页面错误，
 * 再核对正文长度和图片的 naturalWidth。
 *
 * 用法：node scripts/csp-smoke.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { SITE_ORIGIN_SUFFIX } from './lib/site.mjs';

const PORT = 8815;
const BASE = 'http://127.0.0.1:' + PORT;
const ROOT = path.join(process.cwd(), 'dist');
const TMP = path.join(os.tmpdir(), 'wb-csp-smoke-' + Date.now());

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.log('dist/index.html 不存在，先跑 npm run build');
  process.exit(1);
}

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + String(detail).slice(0, 240) : '')); }
}

const srv = spawn('python', [path.join(process.cwd(), 'deploy', 'server.py')], {
  cwd: path.join(process.cwd(), 'deploy'),
  env: {
    ...process.env,
    WORKBENCH_PORT: String(PORT),
    WORKBENCH_DATA: path.join(TMP, 'data'),
    WORKBENCH_ROOT: ROOT,
    WORKBENCH_ALLOW_ORIGIN: SITE_ORIGIN_SUFFIX,
    PYTHONIOENCODING: 'utf-8',
    WORKBENCH_STRICT_PORT: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let boot = '';
srv.stdout.on('data', (d) => { boot += d.toString(); });
srv.stderr.on('data', (d) => { boot += d.toString(); });

let browser = null;
function cleanup() {
  try { srv.kill('SIGTERM'); } catch { /* ignore */ }
  try { if (browser) browser.close(); } catch { /* ignore */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
}

let up = false;
for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(BASE + '/healthz', { cache: 'no-store' });
    if (r.status === 200) { up = true; break; }
  } catch { /* 还没起来 */ }
  await new Promise((r) => setTimeout(r, 250));
}
if (!up) {
  console.log('实例没起来：\n' + boot);
  cleanup();
  process.exit(1);
}

try {
  // 先确认响应头真的带上了 CSP
  const head = await fetch(BASE + '/', { cache: 'no-store' });
  const csp = head.headers.get('content-security-policy') || '';
  check('静态页响应带 Content-Security-Policy', !!csp, csp.slice(0, 80));
  check('CSP 里 frame-ancestors 为 none', /frame-ancestors 'none'/.test(csp), csp.slice(0, 80));
  check('响应带 X-Frame-Options: DENY', (head.headers.get('x-frame-options') || '').toUpperCase() === 'DENY');

  browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });

  const cspViolations = [];
  const pageErrors = [];
  page.on('console', (m) => {
    const t = m.text();
    if (/Refused to|Content Security Policy|violates the following/i.test(t)) cspViolations.push(t);
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  for (const [label, hash, waitMs] of [['游客首页', '', 2500], ['功能介绍页', '#/tour', 2500]]) {
    await page.goto(BASE + '/' + hash, { waitUntil: 'networkidle2', timeout: 30000 });
    await new Promise((r) => setTimeout(r, waitMs));
    const info = await page.evaluate(() => {
      const imgs = Array.prototype.slice.call(document.images).map((i) => ({
        src: (i.currentSrc || i.src || '').split('/').pop(),
        w: i.naturalWidth,
        h: i.naturalHeight,
      }));
      const root = document.getElementById('root');
      return {
        textLen: (document.body.innerText || '').trim().length,
        nodes: root ? root.querySelectorAll('*').length : 0,
        imgs,
        bg: getComputedStyle(document.body).backgroundColor,
      };
    });
    check(label + ' 渲染出正文（不是白屏）', info.textLen > 120, '正文 ' + info.textLen + ' 字');
    check(label + ' 挂载了 React 组件树', info.nodes > 40, '节点 ' + info.nodes);
    const broken = info.imgs.filter((i) => i.w === 0);
    if (info.imgs.length) {
      check(label + ' 图片全部真显示（naturalWidth>0）', broken.length === 0,
        broken.map((b) => b.src).join(', ') + ' / 共 ' + info.imgs.length + ' 张');
    }
  }

  // 介绍页那四张预览图是重点：CSP img-src 写错就会全裂
  await page.goto(BASE + '/#/tour', { waitUntil: 'networkidle2', timeout: 30000 });
  await new Promise((r) => setTimeout(r, 1200));
  const tourImgs = await page.evaluate(() => ({
    total: document.images.length,
    ok: Array.prototype.filter.call(document.images, (i) => i.naturalWidth > 0).length,
  }));
  check('介绍页预览图至少 4 张且全部显示', tourImgs.ok >= 4, 'ok=' + tourImgs.ok + '/' + tourImgs.total);

  check('全程没有 CSP 违规', cspViolations.length === 0, cspViolations.slice(0, 2).join(' | '));
  check('全程没有页面脚本错误', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  await page.close();
} catch (e) {
  fail++;
  console.log('冒烟异常：' + (e && e.message || e));
} finally {
  cleanup();
}

console.log('\nCSP 冒烟：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
