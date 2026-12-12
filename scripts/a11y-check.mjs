#!/usr/bin/env node
/**
 * 无障碍回归：标题层级 + 弹层键盘操作。
 *
 * 为什么要有这条脚本，而不是靠人肉点一遍：
 *
 * 2026-12-12 交互评审实测出四个问题，其中两个是「触摸用户完全看不出来」的：
 *   · 全站没有 h1/h2，读屏用户没法按标题跳，只能线性读完长页面；
 *   · 弹层打开后焦点停在 body、Esc 不关闭、Tab 会跑到弹层背后的页面上。
 * 这类问题改一行代码就能修好，也改一行代码就能退化，而且回归时肉眼完全看不出来。
 * 所以把它们钉成自动断言：每次改完 UI 跑一遍，别等读屏用户来报。
 *
 * 用法（先 npm run dev）：
 *   npm run check:a11y
 */
import puppeteer from 'puppeteer-core';
import { passGate } from './lib/gate.mjs';

const BASE = 'http://127.0.0.1:5199/';
const sleep = (n) => new Promise((r) => setTimeout(r, n));
const results = [];
const errors = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: ok });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
  errors.push('console: ' + t);
});

await page.goto(BASE, { waitUntil: 'networkidle2' });
await passGate(page);
await sleep(500);

/* ---------- 标题层级 ---------- */
const headings = await page.evaluate(function () {
  return {
    h1: Array.prototype.map.call(document.querySelectorAll('h1'), function (e) {
      return String(e.innerText || '').trim();
    }),
    h2: document.querySelectorAll('h2').length,
  };
});
check('每页有且只有一个 h1', headings.h1.length === 1, headings.h1.join(' / '));
check('h1 不是空标题', headings.h1.length === 1 && headings.h1[0].length > 0, headings.h1[0] || '');

/* ---------- 弹层：焦点进入、Esc 关闭、焦点归还 ---------- */
await page.evaluate(function () {
  window.location.hash = '#/knowledge';
});
await sleep(500);

/* 用真实键盘路径打开：Tab 到按钮 → Enter。
   不能用 evaluate 里的 .click() 代替 —— 程序化 click 不会让按钮获得焦点，
   那样「打开前焦点在 body」，后面测焦点归还就成了假失败。 */
await page.focus('button.src');
await page.keyboard.press('Enter');
await sleep(400);

const opened = await page.evaluate(function () {
  const d = document.querySelector('[role="dialog"]');
  if (!d) return { open: false };
  return {
    open: true,
    label: d.getAttribute('aria-label') || '',
    focusInside: d.contains(document.activeElement),
    active: document.activeElement.tagName.toLowerCase(),
    tabIndex: d.getAttribute('tabindex'),
  };
});
check('弹层能打开', opened.open);
check('弹层有可读的名字', !!opened.label, opened.label);
check('打开后焦点进入弹层', opened.focusInside === true, 'active=' + opened.active);

// 焦点陷阱：一直按 Tab，焦点不许跑到弹层外面
let escaped = false;
for (let i = 0; i < 12; i++) {
  await page.keyboard.press('Tab');
  const inside = await page.evaluate(function () {
    const d = document.querySelector('[role="dialog"]');
    return !d || d.contains(document.activeElement);
  });
  if (!inside) {
    escaped = true;
    break;
  }
}
check('Tab 不会跳出弹层', !escaped);

await page.keyboard.press('Escape');
await sleep(300);
const closed = await page.evaluate(function () {
  const trigger = document.querySelector('button.src');
  const active = document.activeElement;
  return {
    gone: !document.querySelector('[role="dialog"]'),
    // 关闭后焦点应回到「数据从哪来」这类触发按钮上；用类名判断，不依赖节点引用
    focusBack: !!trigger && active === trigger,
    active: active.tagName.toLowerCase() + '.' + String(active.className).slice(0, 24),
  };
});
check('Esc 关闭弹层', closed.gone);
check('关闭后焦点回到触发按钮', closed.focusBack);

/* ---------- 各页面都是单一 h1 ---------- */
const routes = ['#/log', '#/timeline', '#/meal', '#/birth', '#/nb', '#/growth', '#/coop', '#/story'];
for (const hash of routes) {
  await page.evaluate(function (h) {
    window.location.hash = h;
  }, hash);
  await sleep(250);
  const n = await page.evaluate(function () {
    return document.querySelectorAll('h1').length;
  });
  check(hash + ' 只有一个 h1', n === 1, String(n));
}

console.log('errors:', errors.length ? errors.slice(0, 10) : 'none');
await browser.close();

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
if (bad.length || errors.length) process.exitCode = 1;
