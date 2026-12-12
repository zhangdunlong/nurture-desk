#!/usr/bin/env node
/**
 * 线上域名冒烟：真的用浏览器打开给定地址，确认
 *   1) TLS + 静态资源 + SPA 首屏都正常（不是只有 curl 200）
 *   2) 未登录时被挡在登录页，不泄露孕期数据
 *   3) 没有脚本报错
 *   4) 手机视口下没有横向溢出
 *
 * 用法：node scripts/domain-check.mjs https://app.example.com/
 */
import puppeteer from 'puppeteer-core';

const BASE = (process.argv[2] || 'https://app.example.com/').replace(/\/?$/, '/');

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail++;
    console.log('  ✗ ' + name + (detail ? '  → ' + String(detail).slice(0, 160) : ''));
  }
}

async function open(width, height, mobile) {
  const page = await browser.newPage();
  await page.setViewport({ width: width, height: height, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });
  const resp = await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 45000 });
  return { page, errors, status: resp ? resp.status() : 0 };
}

async function bodyText(page) {
  return page.evaluate(function () {
    return (document.body && document.body.innerText) || '';
  });
}

async function waitText(page, text, ms) {
  const end = Date.now() + (ms || 20000);
  while (Date.now() < end) {
    const t = await bodyText(page);
    if (t.indexOf(text) >= 0) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

console.log('== 桌面 ==');
const desk = await open(1280, 900, false);
check('HTTPS 首屏返回 200', desk.status === 200, 'status=' + desk.status);
const loginOk = await waitText(desk.page, '登录后查看', 20000);
check('未登录时落在登录页', loginOk, (await bodyText(desk.page)).slice(0, 200));
const dText = await bodyText(desk.page);
// 登录页可以提到「预产期」这个词，但不能出现任何具体孕周或日期
check('登录页不含具体孕周/日期',
  !/\d+\s*周\s*\d+\s*天/.test(dText) && !/\d{4}[.\-年]\d{1,2}[.\-月]\d{1,2}/.test(dText),
  dText.slice(0, 160));
check('桌面无脚本报错', desk.errors.length === 0, desk.errors.join(' | '));

console.log('== 手机视口 ==');
const mob = await open(390, 844, true);
check('手机首屏 200', mob.status === 200, 'status=' + mob.status);
check('手机也落在登录页', await waitText(mob.page, '登录后查看', 20000));
const w = await mob.page.evaluate(function () {
  return { doc: document.documentElement.scrollWidth, vw: window.innerWidth };
});
check('手机端无横向溢出', w.doc <= w.vw + 1, w.doc + ' > ' + w.vw);
check('手机无脚本报错', mob.errors.length === 0, mob.errors.join(' | '));

console.log('== 缓存头 ==');
const hdr = await mob.page.evaluate(async function (u) {
  const r = await fetch(u, { cache: 'no-store' });
  return { index: r.headers.get('cache-control'), code: r.status };
}, BASE);
check('首页不被长时间强缓存', !/max-age=(\d{5,})/.test(hdr.index || ''), JSON.stringify(hdr));

await browser.close();
console.log('');
console.log(pass + '/' + (pass + fail) + ' 通过');
if (fail) process.exit(1);
