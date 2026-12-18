#!/usr/bin/env node
/** 分娩与产褥模块验收：双端路由、无溢出、未分娩引导、产褥天数、红线与恶露趋势。 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';

const pad = function (n) {
  return n < 10 ? '0' + n : String(n);
};
const ymd = function (d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
};
const isoMin = function (d) {
  return ymd(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
};
const daysAgo = function (n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
};

const results = [];
const fails = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  if (!ok) fails.push(name + (detail ? ' → ' + detail : ''));
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const pageErrors = [];

async function newPage(vp) {
  const page = await browser.newPage();
  await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 1, isMobile: vp.mobile, hasTouch: vp.mobile });
  page.on('pageerror', function (e) {
    pageErrors.push(vp.label + ' | pageerror ' + e.message);
  });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const txt = m.text();
    if (txt.indexOf('api/state') >= 0 || txt.indexOf('Failed to load resource') >= 0) return;
    pageErrors.push(vp.label + ' | console ' + txt);
  });
  return page;
}

async function ready(page) {
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(function () {
    return !document.body.innerText.includes('正在读取本机数据');
  }, { timeout: 20000 });
  await new Promise(function (r) {
    setTimeout(r, 300);
  });
}

async function goto(page, hash) {
  await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle2' });
  await ready(page);
}

async function gotoFresh(page, hash) {
  await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle2' });
  await page.reload({ waitUntil: 'networkidle2' });
  await ready(page);
}

async function seed(page, profile, events) {
  await page.evaluate(
    async function (prof, evs) {
      const db = await new Promise(function (res, rej) {
        const r = indexedDB.open('nurture', 2);
        r.onupgradeneeded = function () {
          const d = r.result;
          if (!d.objectStoreNames.contains('events')) {
            const s = d.createObjectStore('events', { keyPath: 'id' });
            s.createIndex('by_at', 'at');
            s.createIndex('by_type_at', ['type', 'at']);
          }
          if (!d.objectStoreNames.contains('profile')) d.createObjectStore('profile', { keyPath: 'key' });
          if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'key' });
          if (!d.objectStoreNames.contains('files')) {
            const fs2 = d.createObjectStore('files', { keyPath: 'id' });
            fs2.createIndex('by_node', 'nodeId');
            fs2.createIndex('by_at', 'at');
          }
        };
        r.onsuccess = function () {
          res(r.result);
        };
        r.onerror = function () {
          rej(r.error);
        };
      });
      await new Promise(function (res, rej) {
        const t = db.transaction(['events', 'profile', 'kv'], 'readwrite');
        t.objectStore('events').clear();
        t.objectStore('profile').clear();
        t.objectStore('kv').clear();
        t.objectStore('profile').put({ key: 'main', value: prof });
        const os = t.objectStore('events');
        for (let i = 0; i < evs.length; i++) os.put(evs[i]);
        t.oncomplete = function () {
          res();
        };
        t.onerror = function () {
          rej(t.error);
        };
      });
      db.close();
    },
    profile,
    events,
  );
}

function mkEv(id, type, at, payload) {
  const stamp = new Date().toISOString();
  return { id: id, type: type, at: at, payload: payload, source: 'manual', createdAt: stamp, updatedAt: stamp, deviceId: 'device-check' };
}

function profileWith(birth) {
  return { lmp: '2022-06-08', eddSource: 'lmp', eddHistory: [], deviceName: 'device-check', birth: birth };
}

async function bodyText(page) {
  return page.evaluate(function () {
    return String(document.body.innerText || '');
  });
}

async function docWidth(page) {
  return page.evaluate(function () {
    return { vw: window.innerWidth, docW: document.documentElement.scrollWidth };
  });
}

/* ---------------- 1. 桌面路由 ---------------- */

const desk = await newPage({ label: 'desktop', width: 1440, height: 900, mobile: false });
await goto(desk, '/');

/* 2026-12-18 暖橙改版：桌面侧栏不再铺开「分娩与产褥 / 新生儿 / 月子」等长分组，
   只保留 工作台 4 项 + 常用工具 3 项 + 就医红线（原型确认稿）。
   旧断言「侧栏出现分娩与产褥分组 / 侧栏可点今日、入院信号、依据与红线」因此失效：
   不是入口没了，而是入口改由「功能中心」承载。这里改为验证：
     1) 侧栏结构就是新布局（两个分组 + 红线，不再有旧长分组）
     2) 三个旧侧栏入口在功能中心里能搜到并点进正确路由 */
const side = await desk.evaluate(function () {
  const groups = Array.prototype.slice.call(document.querySelectorAll('.sidebar__group')).map(function (n) {
    return String(n.textContent || '').trim();
  });
  return {
    groups: groups,
    items: document.querySelectorAll('.sidebar__item').length,
    red: !!document.querySelector('.sidebar__item--red'),
    legacy: groups.some(function (g) {
      return g === '分娩与产褥' || g === '新生儿' || g === '月子';
    }),
  };
});
check(
  '桌面侧栏为改版后的短结构：工作台 + 常用工具 + 就医红线',
  !side.legacy && side.groups.length === 2 && side.red && side.items <= 9,
  JSON.stringify(side)
);

const pages = [
  ['今日', '/birth', '分娩与产褥', 'birth'],
  ['入院信号', '/birth/signals', '入院信号', 'birth-signals'],
  ['依据与红线', '/birth/know', '依据与红线', 'birth-know'],
];
for (const p of pages) {
  await goto(desk, '/func');
  const found = await desk.evaluate(function (query, id) {
    const el = document.querySelector('[data-func-search]');
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, query);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }, p[2], p[3]);
  await new Promise(function (r) {
    setTimeout(r, 400);
  });
  const ok = await desk.evaluate(function (id) {
    const b = document.querySelector('[data-all-id="' + id + '"]');
    if (!b) return false;
    b.click();
    return true;
  }, p[3]);
  check('功能中心可搜到并点「' + p[0] + '」', found && ok);
  if (!ok) continue;
  await new Promise(function (r) {
    setTimeout(r, 400);
  });
  const hash = await desk.evaluate(function () {
    return window.location.hash;
  });
  check('桌面「' + p[0] + '」路由正确', hash === '#' + p[1], hash);
  const d = await docWidth(desk);
  check('桌面「' + p[0] + '」无横向溢出', d.docW <= d.vw + 1, JSON.stringify(d));
  const nm = p[1].replace('/birth', '') === '' ? 'today' : p[1].replace('/birth/', '');
  await desk.screenshot({ path: OUT + 'desk-birth-' + nm + '.png' });
}

/* ---------------- 2. 未分娩引导 ---------------- */

await goto(desk, '/birth');
let t = await bodyText(desk);
check('未分娩时显示「先记录分娩」', t.indexOf('先记录分娩') >= 0);
check('未分娩时给进入院信号入口', t.indexOf('入院信号') >= 0);
await desk.screenshot({ path: OUT + 'desk-birth-empty.png' });

/* ---------------- 3. 手机 ---------------- */

const mob = await newPage({ label: 'mobile', width: 360, height: 780, mobile: true });
await goto(mob, '/');
const d3 = daysAgo(3);
d3.setHours(9, 30, 0, 0);
const birth3 = { at: isoMin(d3), mode: 'vaginal', babyWeightG: 3300, gaWeeks: 39, perineum: 'grade1' };
const ev3 = [
  mkEv('b-l1', 'birth_lochia', ymd(d3) + 'T12:00', { color: 'red', amount: 'heavy' }),
  mkEv('b-l2', 'birth_lochia', ymd(new Date()) + 'T09:00', { color: 'brown', amount: 'normal' }),
  mkEv('b-t1', 'birth_vital', ymd(new Date()) + 'T09:10', { tempC: 36.8 }),
  mkEv('b-m1', 'birth_mood', ymd(new Date()) + 'T09:20', { level: 4 }),
];
await seed(mob, profileWith(birth3), ev3);
await gotoFresh(mob, '/birth');

t = await bodyText(mob);
/* 口径：分娩当天 = 产后第 1 天（页面 Home 与 Birth 都是 day + 1），
   所以 3 天前分娩，今天应当是「产后第 4 天」。 */
check('手机显示产后第 4 天', t.indexOf('产后第 4 天') >= 0);
check('手机显示恶露今日记录', t.indexOf('暗褐') >= 0);
check('手机显示体温', t.indexOf('36.8') >= 0);
check('手机显示情绪档位', t.indexOf('还好') >= 0);
check('正常体温不出现红线横幅', (await mob.$('.redbanner')) === null);
let d = await docWidth(mob);
check('手机 /birth 无横向溢出', d.docW <= d.vw + 1, JSON.stringify(d));
await mob.screenshot({ path: OUT + 'mob-birth-today.png' });

/* 子导航往返 */
await mob.evaluate(function () {
  const nodes = Array.prototype.slice.call(document.querySelectorAll('.subtabs .chip'));
  if (nodes[1]) nodes[1].click();
});
await new Promise(function (r) {
  setTimeout(r, 400);
});
let h = await mob.evaluate(function () {
  return window.location.hash;
});
check('手机子导航可切到「记录」', h === '#/birth/log', h);
d = await docWidth(mob);
check('手机 /birth/log 无横向溢出', d.docW <= d.vw + 1, JSON.stringify(d));
await mob.screenshot({ path: OUT + 'mob-birth-log.png' });

/* 体温 38.5 触发红线（用真实键入，受控组件才认） */
await mob.click('input.input--num');
await mob.type('input.input--num', '38.5', { delay: 30 });
await new Promise(function (r) {
  setTimeout(r, 350);
});
const flagText = await bodyText(mob);
check('输入 38.5 后立即出现红线块', flagText.indexOf('不要在家等') >= 0, flagText.slice(0, 80));
await mob.screenshot({ path: OUT + 'mob-birth-flag.png' });

/* 恶露反向变化提示 */
const d5 = daysAgo(5);
d5.setHours(8, 0, 0, 0);
const evBack = [
  mkEv('b-r1', 'birth_lochia', ymd(daysAgo(2)) + 'T09:00', { color: 'pink', amount: 'normal' }),
  mkEv('b-r2', 'birth_lochia', ymd(new Date()) + 'T09:00', { color: 'red', amount: 'normal' }),
];
await seed(mob, profileWith({ at: isoMin(d5), mode: 'csection', babyWeightG: 3400, gaWeeks: 38 }), evBack);
await gotoFresh(mob, '/birth');
t = await bodyText(mob);
check('剖宫产显示产后第 6 天', t.indexOf('产后第 6 天') >= 0);
check('恶露反向变化给出提示', t.indexOf('变深或量变多') >= 0);
check('剖宫产清单提示看腹部伤口', t.indexOf('腹部伤口') >= 0);
await mob.screenshot({ path: OUT + 'mob-birth-worse.png' });

/* ---------------- 汇总 ---------------- */

console.log('\n===== 分娩产褥验收 =====');
for (const r of results) console.log((r.ok ? 'PASS  ' : 'FAIL  ') + r.name + (r.ok ? '' : '   [' + r.detail + ']'));
console.log('\n合计 ' + results.length + ' 项，失败 ' + fails.length + ' 项');
if (pageErrors.length) {
  console.log('\n页面错误：');
  for (const e of pageErrors.slice(0, 10)) console.log('  ' + e);
}
if (fails.length || pageErrors.length) process.exitCode = 1;

await browser.close();
