#!/usr/bin/env node
/** 双端导航回归：验证手机底部导航与 PC 侧边导航都能真正切换路由。 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });

const BASE = 'http://127.0.0.1:5199/';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const errors = [];
const results = [];

async function ready(page) {
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(function () {
    return !document.body.innerText.includes('正在读取本机数据');
  }, { timeout: 20000 });
  await new Promise(function (r) { setTimeout(r, 250); });
}

async function clickByText(page, selector, text) {
  const ok = await page.evaluate(function (sel, t) {
    const nodes = Array.prototype.slice.call(document.querySelectorAll(sel));
    const el = nodes.filter(function (n) {
      return String(n.textContent || '').trim().indexOf(t) >= 0;
    })[0];
    if (!el) return false;
    el.click();
    return true;
  }, selector, text);
  if (!ok) throw new Error('未找到按钮：' + text);
}

const viewports = [
  { label: 'mobile', width: 360, height: 780, isMobile: true, hasTouch: true, nav: '.tabbar .tab' },
  { label: 'desktop', width: 1440, height: 900, isMobile: false, hasTouch: false, nav: '.sidebar .sidebar__item' },
];

for (const vp of viewports) {
  const page = await browser.newPage();
  await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 1, isMobile: vp.isMobile, hasTouch: vp.hasTouch });
  page.on('pageerror', function (e) { errors.push(vp.label + ' pageerror: ' + e.message); });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const txt = m.text();
    // dev server 无 /api/state，静态预览下同步静默降级，属预期
    if (txt.indexOf('api/state') >= 0 || txt.indexOf('Failed to load resource') >= 0) return;
    errors.push(vp.label + ' console: ' + txt);
  });

  const cases = [
    ['记录', '/timeline'],
    ['功能', '/func'],
    ['我的', '/me'],
    ['首页', '/'],
  ];

  for (const c of cases) {
    await page.goto(BASE + '#/', { waitUntil: 'networkidle2' });
    await ready(page);
    await clickByText(page, vp.nav, c[0]);
    await page.waitForFunction(function (h) { return window.location.hash === '#' + h; }, { timeout: 5000 }, c[1]);
    await new Promise(function (r) { setTimeout(r, 350); });
    const title = await page.$eval('.topbar__title', function (el) { return el.textContent.trim(); });
    const routeName = c[1] === '/' ? 'home' : c[1].slice(1);
    await page.screenshot({ path: OUT + vp.label + '-' + routeName + '.png' });
    const docW = await page.evaluate(function () { return document.documentElement.scrollWidth; });
    results.push({ viewport: vp.label, click: c[0], hash: c[1], title: title, docW: docW, ok: true });
  }

  if (vp.label === 'desktop') {
    for (const c of [
      ['孕期记录', '/log'],
      ['知识库', '/knowledge'],
      ['权威来源', '/sources'],
      ['全站红线', '/redflags'],
    ]) {
      await page.goto(BASE + '#/', { waitUntil: 'networkidle2' });
      await ready(page);
      await clickByText(page, vp.nav, c[0]);
      await page.waitForFunction(function (h) { return window.location.hash === '#' + h; }, { timeout: 5000 }, c[1]);
      await new Promise(function (r) { setTimeout(r, 350); });
      const routeName = c[1].slice(1);
      await page.screenshot({ path: OUT + vp.label + '-' + routeName + '.png' });
      const docW = await page.evaluate(function () { return document.documentElement.scrollWidth; });
      results.push({ viewport: vp.label, click: c[0], hash: c[1], docW: docW, ok: true });
    }
  }

  await page.goto(BASE + '#/', { waitUntil: 'networkidle2' });
  await ready(page);
  await page.screenshot({ path: OUT + vp.label + '-home.png' });
  const metrics = await page.evaluate(function () {
    const sidebar = document.querySelector('.sidebar');
    const tabbar = document.querySelector('.tabbar');
    return {
      vw: window.innerWidth,
      docW: document.documentElement.scrollWidth,
      sidebarDisplay: sidebar ? window.getComputedStyle(sidebar).display : 'none',
      tabbarDisplay: tabbar ? window.getComputedStyle(tabbar).display : 'none',
    };
  });
  results.push({ viewport: vp.label, metrics: metrics });
  await page.close();
}

console.log(JSON.stringify(results, null, 2));
console.log('errors:', errors.length ? errors.slice(0, 10) : 'none');
if (errors.length) process.exitCode = 1;

await browser.close();
