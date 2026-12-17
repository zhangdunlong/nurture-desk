#!/usr/bin/env node
/**
 * 多宝宝常驻切换条验收。
 *
 * 验的是「随时看得见、一点就换、换完各页都对、换完记得住」：
 *   单宝宝不出现 → 2 个宝宝时每个页面顶上都有（吸顶）→ 胶囊状态/aria
 *   → 新生儿页点「大宝」：提示 + 顶栏名字/日龄跟着换 + 落库
 *   → 喂养页读数跟着换（大宝有 2 顿、妹妹空态）→ 点当前宝宝不写库
 *   → 刷新后仍是切过去的那个 → 滚长页时切换条吸顶不跑
 *   → 4 个宝宝（含长名字）颗粒自身横滚、页面不横向溢出
 */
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

const results = [];
const errors = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};
function ymd(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const p = function (x) {
    return x < 10 ? '0' + x : String(x);
  };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
const TODAY = ymd(0);
const BORN_BIG = ymd(-10);

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page.on('pageerror', function (e) {
  errors.push('pageerror: ' + e.message);
});
page.on('console', function (m) {
  if (m.type() === 'error') {
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
    errors.push('console: ' + t);
  }
});

const BIG = 'b-big';
const SMALL = 'b-small';
const THREE = 'b-three';
const FOUR = 'b-four';
const birth = function (at, g) {
  return { bornAt: at, birthWeightG: g, deliveryMode: 'vaginal' };
};
const singleProfile = {
  lmp: '2022-06-08',
  eddSource: 'lmp',
  eddHistory: [],
  deviceName: 'device-check',
  nbBirth: birth(BORN_BIG + 'T09:00', 3400),
};
const multiProfile = {
  lmp: '2022-06-08',
  eddSource: 'lmp',
  eddHistory: [],
  deviceName: 'device-check',
  babies: [
    { id: BIG, name: '大宝', bornAt: BORN_BIG + 'T09:00', birth: birth(BORN_BIG + 'T09:00', 3400) },
    { id: SMALL, name: '妹妹', bornAt: TODAY + 'T10:20', birth: birth(TODAY + 'T10:20', 2800) },
  ],
  activeBabyId: SMALL,
  nbBirth: birth(TODAY + 'T10:20', 2800),
};

function mkEv(id, type, at, payload) {
  const stamp = new Date().toISOString();
  return { id: id, type: type, at: at, payload: payload, source: 'manual', createdAt: stamp, updatedAt: stamp, deviceId: 'device-check' };
}
/* 大宝今天的两顿奶，都没有 babyId（旧记录归第一个宝宝） */
const events = [
  mkEv('f1', 'nb_feed', TODAY + 'T06:30', { method: 'breast', side: 'both', leftMin: 10, rightMin: 8 }),
  mkEv('f2', 'nb_feed', TODAY + 'T09:30', { method: 'breast', side: 'both', leftMin: 10, rightMin: 8 }),
  mkEv('d1', 'nb_diaper', TODAY + 'T07:10', { kind: 'urine', wet: true }),
  mkEv('g1', 'growth_measure', TODAY + 'T08:00', { weightKg: 5.2 }),
];

async function seed(prof, evs) {
  await page.evaluate(
    async function (p, list) {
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
            const f = d.createObjectStore('files', { keyPath: 'id' });
            f.createIndex('by_node', 'nodeId');
            f.createIndex('by_at', 'at');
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
        t.objectStore('profile').put({ key: 'main', value: p });
        const os = t.objectStore('events');
        for (let i = 0; i < list.length; i++) os.put(list[i]);
        t.oncomplete = function () {
          res();
        };
        t.onerror = function () {
          rej(t.error);
        };
      });
      db.close();
    },
    prof,
    evs
  );
}

async function readProfile() {
  return page.evaluate(async function () {
    const db = await new Promise(function (res, rej) {
      const r = indexedDB.open('nurture', 2);
      r.onsuccess = function () {
        res(r.result);
      };
      r.onerror = function () {
        rej(r.error);
      };
    });
    const p = await new Promise(function (res, rej) {
      const req = db.transaction('profile', 'readonly').objectStore('profile').get('main');
      req.onsuccess = function () {
        res(req.result ? req.result.value : null);
      };
      req.onerror = function () {
        rej(req.error);
      };
    });
    db.close();
    return { activeBabyId: p ? p.activeBabyId || '' : '', updatedAt: p ? p.updatedAt || '' : '' };
  });
}

async function reloadAndGate() {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await sleep(620);
}

async function open(route) {
  await page.goto(BASE + '#' + route, { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await sleep(560);
}

async function barState() {
  return page.evaluate(function () {
    const bar = document.querySelector('[data-babybar]');
    if (!bar) return null;
    const chips = Array.prototype.slice.call(bar.querySelectorAll('[data-babybar-id]'));
    const list = bar.querySelector('.babybar__list');
    const r = bar.getBoundingClientRect();
    return {
      aria: bar.getAttribute('aria-label') || '',
      text: String(bar.innerText || '').replace(/\s+/g, ' ').trim(),
      position: getComputedStyle(bar).position,
      top: r.top,
      height: r.height,
      chips: chips.map(function (c) {
        const nm = c.querySelector('.babybar__name');
        return {
          id: c.getAttribute('data-babybar-id'),
          name: nm ? String(nm.textContent).trim() : '',
          on: c.getAttribute('data-babybar-on'),
          pressed: c.getAttribute('aria-pressed'),
          width: c.getBoundingClientRect().width,
        };
      }),
      listScrollW: list ? list.scrollWidth : 0,
      listClientW: list ? list.clientWidth : 0,
      docW: document.documentElement.scrollWidth,
      vw: window.innerWidth,
    };
  });
}

async function bodyText() {
  return page.evaluate(function () {
    return String(document.body.innerText || '');
  });
}

async function toastText() {
  return page.evaluate(function () {
    const t = document.querySelector('.toast');
    return t ? String(t.innerText || '').replace(/\s+/g, ' ').trim() : '';
  });
}

try {
  /* ---------- 1. 单宝宝：不出现常驻条 ---------- */
  await open('/me');
  await seed(singleProfile, events);
  await reloadAndGate();
  const singleBar = await barState();
  const singleTxt = await bodyText();
  check('单宝宝时没有常驻切换条', singleBar === null, singleBar ? singleBar.text : 'null');
  check('单宝宝时页面里没有「记录对象」字样', singleTxt.indexOf('记录对象') < 0);
  check('单宝宝时没有脚本错误', errors.length === 0, errors.slice(0, 2).join(' / '));

  /* ---------- 2. 两个宝宝：首页 / 新生儿页顶部都有，当前是妹妹 ---------- */
  await seed(multiProfile, events);
  await open('/');
  await reloadAndGate();
  const h1 = await barState();
  check(
    '首页顶部出现「记录对象」切换条：两个胶囊（大宝 / 妹妹）',
    h1 && h1.aria === '正在记录的宝宝' && h1.chips.length === 2 && h1.chips[0].name === '大宝' && h1.chips[1].name === '妹妹',
    h1 ? h1.aria + ' | ' + h1.chips.map(function (c) { return c.name; }).join(',') : 'null'
  );
  check(
    '当前宝宝（妹妹）高亮且 aria-pressed=true，大宝未选中',
    h1 && h1.chips[1].on === '1' && h1.chips[1].pressed === 'true' && h1.chips[0].on === '0' && h1.chips[0].pressed === 'false',
    h1 ? h1.chips.map(function (c) { return c.name + ':' + c.on + '/' + c.pressed; }).join(' ') : ''
  );
  check('切换条 position: sticky', h1 && h1.position === 'sticky', h1 && h1.position);
  check('首页无横向溢出', h1 && h1.docW <= h1.vw + 1, h1 && h1.docW + '/' + h1.vw);
  await page.screenshot({ path: OUT + 'babybar-home.png', fullPage: false });

  await open('/nb');
  const nb1 = await barState();
  const nbTxt1 = await bodyText();
  check('换到新生儿页切换条仍在', nb1 && nb1.chips.length === 2 && nb1.chips[1].on === '1', nb1 ? nb1.text : 'null');
  check('新生儿页顶栏是「妹妹」，日龄按妹妹算', nbTxt1.indexOf('新生儿喂养 · 妹妹') >= 0 && nbTxt1.indexOf('出生第 0 天') >= 0, nbTxt1.indexOf('出生第 0 天') >= 0 ? '' : '缺 出生第 0 天');

  /* ---------- 3. 点「大宝」：提示 + 顶栏/日龄跟着换 + 落库 ---------- */
  await page.click('[data-babybar-id="' + BIG + '"]');
  await sleep(560);
  const h2 = await barState();
  const nbTxt2 = await bodyText();
  const toast1 = await toastText();
  const prof1 = await readProfile();
  check(
    '点「大宝」：胶囊高亮切过去，出现提示「已切到「大宝」」',
    h2 && h2.chips[0].on === '1' && h2.chips[1].on === '0' && toast1.indexOf('已切到「大宝」') >= 0,
    toast1
  );
  check(
    '新生儿页读数跟着换：顶栏「大宝」、出生第 10 天，不再写妹妹的顶栏',
    nbTxt2.indexOf('新生儿喂养 · 大宝') >= 0 && nbTxt2.indexOf('出生第 10 天') >= 0 && nbTxt2.indexOf('新生儿喂养 · 妹妹') < 0,
    ''
  );
  check('切换落库：activeBabyId 指向大宝', prof1.activeBabyId === BIG, prof1.activeBabyId);

  /* ---------- 4. 喂养页：大宝有 2 顿、妹妹空态 ---------- */
  await open('/nb/feed');
  const feedTxt1 = await bodyText();
  const fb1 = await barState();
  check('喂养页顶上也有切换条且当前是大宝', fb1 && fb1.chips[0].on === '1', fb1 ? fb1.text : 'null');
  check('大宝的喂养记录还在（左 10/右 8）', feedTxt1.indexOf('左 10/右 8') >= 0);

  await page.click('[data-babybar-id="' + SMALL + '"]');
  await sleep(600);
  const feedTxt2 = await bodyText();
  const fb2 = await barState();
  const toast2 = await toastText();
  const prof2 = await readProfile();
  check('喂养页点「妹妹」：出现提示', toast2.indexOf('已切到「妹妹」') >= 0, toast2);
  check(
    '妹妹的喂养页是空态、不混大宝的两顿',
    feedTxt2.indexOf('今天还没有记录') >= 0 && feedTxt2.indexOf('左 10/右 8') < 0,
    '空态=' + (feedTxt2.indexOf('今天还没有记录') >= 0) + ' 串数据=' + (feedTxt2.indexOf('左 10/右 8') >= 0)
  );
  check('胶囊状态切到妹妹且落库', fb2 && fb2.chips[1].on === '1' && prof2.activeBabyId === SMALL, fb2 ? fb2.chips[1].on : '');
  await page.screenshot({ path: OUT + 'babybar-switched.png', fullPage: false });

  /* ---------- 5. 点当前宝宝自己不写库 ---------- */
  await page.click('[data-babybar-id="' + SMALL + '"]');
  await sleep(360);
  const prof3 = await readProfile();
  check('点当前已选中的宝宝不写库（updatedAt 不变）', prof3.activeBabyId === SMALL && prof3.updatedAt === prof2.updatedAt, prof2.updatedAt + ' -> ' + prof3.updatedAt);

  /* ---------- 6. 刷新后仍是切过去的宝宝 ---------- */
  await reloadAndGate();
  const fb3 = await barState();
  const feedTxt3 = await bodyText();
  const prof4 = await readProfile();
  check(
    '刷新后仍在妹妹：切换条在、妹妹高亮、喂养页空态、本机库一致',
    fb3 && fb3.chips[1].on === '1' && feedTxt3.indexOf('今天还没有记录') >= 0 && prof4.activeBabyId === SMALL,
    prof4.activeBabyId
  );

  await page.click('[data-babybar-id="' + BIG + '"]');
  await sleep(560);
  await reloadAndGate();
  const fb4 = await barState();
  const feedTxt4 = await bodyText();
  check(
    '切回大宝再刷新：仍是大宝、两顿喂养记录在',
    fb4 && fb4.chips[0].on === '1' && feedTxt4.indexOf('左 10/右 8') >= 0,
    fb4 ? fb4.chips[0].on : ''
  );

  /* ---------- 6b. 页内切换后，带 memo 的页面也要跟着重算 ---------- */
  await open('/growth/chart');
  await sleep(360);
  const growthOf = async function () {
    return page.evaluate(function () {
      const v = document.querySelector('.gr-stat__value');
      const t = document.querySelector('.gr-stat__value') ? String(v.innerText || '').replace(/\s+/g, ' ').trim() : '';
      return { first: t, txt: String(document.body.innerText || '') };
    });
  };
  const gBig = await growthOf();
  check('生长曲线（大宝）：最近一次是 5.2 kg', gBig.first.indexOf('5.2') >= 0, gBig.first);

  await page.click('[data-babybar-id="' + SMALL + '"]');
  await sleep(640);
  const gSmall = await growthOf();
  check(
    '生长页内切到妹妹：曲线立刻变妹妹的空态，不残留大宝的 5.2 kg',
    gSmall.txt.indexOf('还没有记录') >= 0 && gSmall.txt.indexOf('5.2') < 0,
    gSmall.first + ' | ' + (gSmall.txt.indexOf('5.2') >= 0 ? '串了大宝' : '无 5.2')
  );

  await page.click('[data-babybar-id="' + BIG + '"]');
  await sleep(640);
  const gBig2 = await growthOf();
  check('生长页内切回大宝：5.2 kg 回来', gBig2.first.indexOf('5.2') >= 0, gBig2.first);

  /* 一周报告：有数据 ↔ 空态 随当前宝宝即时切换 */
  await open('/report');
  const rptOf = async function () {
    return page.evaluate(function () {
      const title = document.querySelector('.report-title');
      const sum = document.querySelector('.report-sum b');
      return {
        title: title ? String(title.innerText || '').trim() : '',
        first: sum ? String(sum.innerText || '').trim() : '',
        txt: String(document.body.innerText || ''),
      };
    });
  };
  const rptBig = await rptOf();
  check(
    '一周报告（大宝）：标题带名字、合计 2 次喂养',
    rptBig.title === '大宝一周喂养与睡眠记录' && rptBig.first === '2',
    rptBig.title + ' | ' + rptBig.first
  );

  await page.click('[data-babybar-id="' + SMALL + '"]');
  await sleep(640);
  const rptSmall = await rptOf();
  check(
    '报告页内切到妹妹：立刻换成妹妹的空态（不残留大宝的 2 次）',
    rptSmall.title === '妹妹一周喂养与睡眠记录' && rptSmall.txt.indexOf('这一周还没有记录') >= 0 && rptSmall.first === '',
    rptSmall.title + ' | ' + rptSmall.first
  );

  await page.click('[data-babybar-id="' + BIG + '"]');
  await sleep(640);
  const rptBig2 = await rptOf();
  check('报告页内切回大宝：2 次喂养回来', rptBig2.title === '大宝一周喂养与睡眠记录' && rptBig2.first === '2', rptBig2.title + ' | ' + rptBig2.first);

  /* ---------- 7. 长页滚动时吸顶 ---------- */
  await open('/');
  const scrollInfo = await page.evaluate(function () {
    window.scrollTo(0, 480);
    return document.documentElement.scrollHeight - window.innerHeight;
  });
  await sleep(300);
  const stuck = await page.evaluate(function () {
    const bar = document.querySelector('[data-babybar]');
    if (!bar) return null;
    const r = bar.getBoundingClientRect();
    return { top: Math.round(r.top), h: Math.round(r.height), y: Math.round(window.scrollY) };
  });
  check(
    '往下滚长页时切换条吸顶（top≈0）',
    scrollInfo > 300 && stuck && stuck.y > 200 && stuck.top <= 1 && stuck.h > 20,
    JSON.stringify({ maxScroll: scrollInfo, stuck: stuck })
  );

  /* ---------- 8. 4 个宝宝 + 长名字：胶囊横滚、页面不溢出 ---------- */
  const fourProfile = {
    lmp: '2022-06-08',
    eddSource: 'lmp',
    eddHistory: [],
    deviceName: 'device-check',
    babies: [
      { id: BIG, name: '大宝', bornAt: BORN_BIG + 'T09:00', birth: birth(BORN_BIG + 'T09:00', 3400) },
      { id: SMALL, name: '妹妹', bornAt: TODAY + 'T10:20', birth: birth(TODAY + 'T10:20', 2800) },
      { id: THREE, name: '小名特别特别长的三宝', bornAt: TODAY + 'T11:00', birth: birth(TODAY + 'T11:00', 2700) },
      { id: FOUR, name: '四宝', bornAt: TODAY + 'T11:30', birth: birth(TODAY + 'T11:30', 2600) },
    ],
    activeBabyId: THREE,
    nbBirth: birth(TODAY + 'T11:00', 2700),
  };
  await seed(fourProfile, events);
  await reloadAndGate();
  const h4 = await barState();
  check(
    '4 个宝宝都列出来，当前是长名字的三宝',
    h4 && h4.chips.length === 4 && h4.chips[2].name === '小名特别特别长的三宝' && h4.chips[2].on === '1',
    h4 ? h4.chips.map(function (c) { return c.name + ':' + c.on; }).join(' | ') : 'null'
  );
  check(
    '长名字胶囊被限宽（≤142px 不撑破），胶囊行自身可横滚',
    h4 && h4.chips[2].width <= 142 && h4.listScrollW > h4.listClientW,
    h4 ? h4.chips[2].width + ' / ' + h4.listScrollW + '>' + h4.listClientW : ''
  );
  check('4 个宝宝时页面仍无横向溢出', h4 && h4.docW <= h4.vw + 1, h4 && h4.docW + '/' + h4.vw);
  await page.screenshot({ path: OUT + 'babybar-four.png', fullPage: false });

  await page.evaluate(function (id) {
    const b = document.querySelector('[data-babybar-id="' + id + '"]');
    if (b) b.click();
  }, BIG);
  await sleep(560);
  const h4b = await barState();
  const prof5 = await readProfile();
  check('4 个宝宝时也能点回大宝（落库一致）', h4b && h4b.chips[0].on === '1' && prof5.activeBabyId === BIG, prof5.activeBabyId);

  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' / '));
} catch (e) {
  console.log('  FAIL 运行中断：' + e.message);
  results.push({ name: '运行中断', ok: false, detail: e.message });
} finally {
  await browser.close();
}

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n多宝宝常驻切换  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
