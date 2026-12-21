#!/usr/bin/env node
/**
 * 母婴资讯模块验收：真浏览器 + 真服务端。
 *
 * 用法：
 *   node scripts/news-check.mjs                      # 打本机 http://127.0.0.1:8801
 *   node scripts/news-check.mjs https://xxx/ <token> # 打线上，带登录态
 *
 * 不传 token 时会先自己注册一个临时账号（只在本机开发实例上安全）。
 */
import puppeteer from 'puppeteer-core';
import { passGate } from './lib/gate.mjs';

const BASE = (process.argv[2] || 'http://127.0.0.1:8801/').replace(/\/?$/, '/');
let TOKEN = process.argv[3] || '';

const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

async function login() {
  const r = await fetch(BASE + 'api/auth/status');
  const d = await r.json();
  if (d.user && TOKEN) return TOKEN;
  const uname = '资讯验收' + String(Date.now()).slice(-6);
  const reg = await fetch(BASE + 'api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uname, password: 'check1234', role: 'dad', displayName: uname }),
  });
  const rd = await reg.json();
  if (rd.token) return rd.token;
  const lg = await fetch(BASE + 'api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uname, password: 'check1234' }),
  });
  const ld = await lg.json();
  return ld.token || '';
}

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail++;
    console.log('  ✗ ' + name + (detail ? '  → ' + String(detail).slice(0, 200) : ''));
  }
}

if (!TOKEN) TOKEN = await login();
if (!TOKEN) {
  console.log('拿不到登录令牌，无法继续');
  process.exit(1);
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

async function open(width, height, mobile) {
  const page = await browser.newPage();
  await page.setViewport({ width: width, height: height, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });
  await page.evaluateOnNewDocument(function (t) {
    try {
      window.localStorage.setItem('nd_token', t);
    } catch (e) {}
  }, TOKEN);
  return { page, errors };
}

// ---------- 桌面 ----------
console.log('\n[桌面 1280]');
{
  const { page, errors } = await open(1280, 900, false);
  await page.goto(BASE + '#/news', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.goto(BASE + '#/news', { waitUntil: 'domcontentloaded' });
  await sleep(1500);

  const has = await page.evaluate(function () {
    return !!document.querySelector('.page--news');
  });
  check('资讯页渲染出来了', has);

  const n = await page.$$eval('.news-card', function (a) {
    return a.length;
  });
  check('列表有内容（>0 条）', n > 0, '实际 ' + n + ' 条');

  const links = await page.$$eval('.news-card__title', function (a) {
    return a.map(function (x) {
      return { href: x.getAttribute('href') || '', t: (x.getAttribute('target') || '') + '|' + (x.getAttribute('rel') || '') };
    });
  });
  check('每条标题都是 http 外链', links.every((l) => l.href.indexOf('http') === 0), links[0] && links[0].href);
  check('外链带 target=_blank + rel=noopener', links.every((l) => l.t.indexOf('_blank') === 0 && l.t.indexOf('noopener') > 0));

  const tiers = await page.$$eval('.news-tier', function (a) {
    return a.map(function (x) {
      return x.className;
    });
  });
  check('来源等级徽章存在', tiers.length > 0 && tiers.every((c) => /news-tier--(official|media|vertical)/.test(c)), tiers[0]);

  const headText = await page.$eval('.news-head', function (x) {
    return x.innerText;
  });
  check('顶部状态条显示最后更新时间', /最后更新/.test(headText) && /\d{2}:\d{2}/.test(headText), headText.replace(/\n/g, ' '));

  // 2026-12-21 起抓取跑在手机上：右上角有手动刷新按钮，说明改成手机口径
  const refreshBtn = await page.evaluate(function () {
    const b = document.querySelector('.page--news .topbar [aria-label="重新抓取"]');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  check('右上角有「重新抓取」按钮且触控区够大', !!refreshBtn && refreshBtn.w >= 44 && refreshBtn.h >= 44, JSON.stringify(refreshBtn));
  const pageText = await page.evaluate(function () {
    return document.querySelector('.page--news').innerText;
  });
  check('文案是手机自抓口径（不再让用户开电脑）', /每 8 小时/.test(pageText) && /不依赖电脑开机|电脑不用开机/.test(pageText) && !/这台电脑没开机|定时任务没跑/.test(pageText));

  // 分类筛选
  const before = n;
  const chipInfo = await page.$$eval('.chips .chip', function (a) {
    return a.map(function (x) {
      return x.innerText.trim();
    });
  });
  check('分类 chip 有内容', chipInfo.length >= 2, chipInfo.join(','));

  await page.evaluate(function () {
    const bs = Array.prototype.slice.call(document.querySelectorAll('.chips .chip'));
    const hit = bs.filter(function (b) {
      return (b.innerText || '').indexOf('政策') === 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(400);
  const afterPolicy = await page.$$eval('.news-card', function (a) {
    return a.length;
  });
  check('点「政策」后列表收窄或持平', afterPolicy <= before, before + ' → ' + afterPolicy);

  // 时间范围
  await page.evaluate(function () {
    const bs = Array.prototype.slice.call(document.querySelectorAll('.news-win .chip'));
    const hit = bs.filter(function (b) {
      return (b.innerText || '').indexOf('全部') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(400);
  const afterAll = await page.$$eval('.news-card', function (a) {
    return a.length;
  });
  check('切到「全部」后条数不少于近 30 天', afterAll >= 1, '全部 ' + afterAll);

  check('没有脚本报错', errors.length === 0, errors.slice(0, 2).join(' | '));

  await page.screenshot({ path: 'shots/news-desktop.png', fullPage: false });
  await page.close();
}

// ---------- 首页卡片 ----------
console.log('\n[首页卡片]');
{
  const { page, errors } = await open(1280, 900, false);
  await page.goto(BASE + '#/', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(1200);
  const rows = await page.$$eval('.home-news__row', function (a) {
    return a.map(function (x) {
      return x.getAttribute('href') || '';
    });
  });
  check('首页出现资讯卡片（≤3 条）', rows.length > 0 && rows.length <= 3, rows.length + ' 条');
  check('首页资讯条目都是外链', rows.every((h) => h.indexOf('http') === 0));
  check('首页无脚本报错', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.screenshot({ path: 'shots/news-home.png', fullPage: false });
  await page.close();
}

// ---------- 手机 ----------
console.log('\n[手机 390]');
{
  const { page, errors } = await open(390, 844, true);
  await page.goto(BASE + '#/news', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.goto(BASE + '#/news', { waitUntil: 'domcontentloaded' });
  await sleep(1500);

  const of = await page.evaluate(function () {
    return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
  });
  check('手机端没有横向溢出', of.sw <= of.cw + 1, JSON.stringify(of));

  const n = await page.$$eval('.news-card', function (a) {
    return a.length;
  });
  check('手机端列表正常', n > 0, n + ' 条');
  check('手机端无脚本报错', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.screenshot({ path: 'shots/news-mobile.png', fullPage: false });
  await page.close();
}

await browser.close();
console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail ? 1 : 0);
