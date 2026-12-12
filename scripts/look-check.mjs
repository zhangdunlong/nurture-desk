/**
 * 视觉自查：首页「宝宝这一周」+ 花费 tab + 功能介绍页。
 * 只截图，不做断言（断言在 fee-check / baby-check 里）。
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = 'shots/';
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', function (e) { errs.push('pageerror: ' + e.message); });
page.on('console', function (m) {
  if (m.type() === 'error') {
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
    errs.push('console: ' + t);
  }
});

await page.goto(BASE, { waitUntil: 'networkidle2' });
await passGate(page);
await new Promise(function (r) { setTimeout(r, 900); });

// 首页：滚到宝宝卡片位置
const box = await page.evaluate(function () {
  const el = document.querySelector('[data-babynow]');
  if (!el) return null;
  return { top: el.getBoundingClientRect().top + window.scrollY, h: el.getBoundingClientRect().height };
});
console.log('宝宝卡片：', box ? '高 ' + Math.round(box.h) + 'px' : '没找到');
if (box) {
  await page.evaluate(function (y) { window.scrollTo(0, y - 8); }, box.top);
  await new Promise(function (r) { setTimeout(r, 300); });
}
await page.screenshot({ path: OUT + 'home-babynow.png' });

// 全孕周对照
await page.evaluate(function () {
  const b = document.querySelector('[data-baby-all]');
  if (b) b.click();
});
await new Promise(function (r) { setTimeout(r, 500); });
await page.screenshot({ path: OUT + 'home-baby-all.png' });
await page.evaluate(function () {
  const b = Array.prototype.slice.call(document.querySelectorAll('.sheet button')).filter(function (x) {
    return String(x.getAttribute('aria-label') || '').indexOf('关闭') >= 0;
  })[0];
  if (b) b.click();
});

// 记录页 → 花费 tab
await page.evaluate(function () { window.location.hash = '/log'; });
await new Promise(function (r) { setTimeout(r, 600); });
await page.evaluate(function () {
  const bs = Array.prototype.slice.call(document.querySelectorAll('.page--log .seg__btn'));
  const hit = bs.filter(function (b) { return String(b.innerText).trim() === '花费'; })[0];
  if (hit) hit.click();
});
await new Promise(function (r) { setTimeout(r, 500); });
await page.screenshot({ path: OUT + 'log-fee-empty.png' });

// 记一笔
await page.evaluate(function () {
  const b = document.querySelector('[data-fee-add]');
  if (b) b.click();
});
await new Promise(function (r) { setTimeout(r, 500); });
await page.screenshot({ path: OUT + 'log-fee-form.png' });

// 功能介绍页
await page.evaluate(function () { window.location.hash = '/tour'; });
await new Promise(function (r) { setTimeout(r, 700); });
await page.screenshot({ path: OUT + 'tour-top.png' });
await page.screenshot({ path: OUT + 'tour-full.png', fullPage: true });

// 桌面端首页
const wide = await browser.newPage();
await wide.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
await wide.goto(BASE, { waitUntil: 'networkidle2' });
await passGate(wide);
await new Promise(function (r) { setTimeout(r, 900); });
await wide.screenshot({ path: OUT + 'home-babynow-desktop.png', fullPage: true });

console.log(errs.length ? '错误：\n' + errs.join('\n') : '无页面错误');
await browser.close();
