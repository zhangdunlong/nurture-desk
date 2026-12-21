#!/usr/bin/env node
/**
 * 美柚式「数胎动 / 数宫缩」+ 独立花费入口验收（2026-12-19）。
 *
 *   A. 花费入口：首页快捷记录标题行有醒目「花费记账」入口（390 可见、≥44px），点进 #/fee；
 *      独立页可汇总所有花费并直接记一笔——急诊/住院这类不挂产检节点：关联选「不关联」、
 *      类别选「住院押金」也能保存；首页入口金额同步；#/fee 可直达/刷新。
 *   B. 数胎动（美柚式）：大圆「开始」→ 计时中「停止」；默认 1 小时窗口剩余 60:00 倒计时；
 *      实际点击 vs 胎动次数（有效，5 分钟内连续合并为 1）；0 次已开始草稿可收起续接；
 *      「停止」即保存一轮；记录页「全部记录」按天三列：开始时间 / 胎动次数 / 实际点击，
 *      并给出「12 小时胎动数」与「预测胎动」估算（只作参考、无绝对门槛）。
 *   C. 数宫缩（美柚式）：开始 / 结束点同一个大圆；自动算持续时长与间隔（秒级），
 *      不足 1 分钟不记间隔；记录页三列历史：开始时间 / 持续时间 / 间隔时间。
 *   D. 390×844 与 1280×900 两尺寸无横向溢出与截图。
 *
 * 全程合成数据、本机临时浏览器上下文；截图输出到 shots/（已 gitignore）。
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = 'shots/';
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';

const results = [];
const errors = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail !== undefined && detail !== '' ? '  [' + detail + ']' : ''));
}
const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};
const pad = function (n) {
  return n < 10 ? '0' + n : String(n);
};
function ymdOfDate(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
}
function daysAgoYMD(n) {
  return ymdOfDate(daysAgo(n));
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

async function freshPage(vp) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: vp.mobile ? 2 : 1,
    isMobile: !!vp.mobile,
    hasTouch: !!vp.mobile,
  });
  page.on('pageerror', function (e) {
    errors.push('pageerror: ' + e.message);
  });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
    errors.push('console: ' + t);
  });
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await passGate(page);
  await page.waitForSelector('.app .page', { timeout: 15000 });
  await sleep(650);
  return { ctx: ctx, page: page };
}

async function seedProfile(page, prof) {
  await page.evaluate(async function (p) {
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
      t.objectStore('profile').put({ key: 'main', value: p });
      t.oncomplete = function () {
        res();
      };
      t.onerror = function () {
        rej(t.error);
      };
    });
    db.close();
  }, prof);
}

async function reloadAt(page, hash) {
  await page.goto(BASE + hash, { waitUntil: 'networkidle2' });
  await page.reload({ waitUntil: 'networkidle2' });
  await passGate(page);
  await page.waitForSelector('.app .page', { timeout: 15000 });
  await sleep(700);
}

async function idbEvents(page, type) {
  return page.evaluate(async function (t) {
    const db = await new Promise(function (res, rej) {
      const r = indexedDB.open('nurture', 2);
      r.onsuccess = function () {
        res(r.result);
      };
      r.onerror = function () {
        rej(r.error);
      };
    });
    const all = await new Promise(function (res, rej) {
      const q = db.transaction('events', 'readonly').objectStore('events').getAll();
      q.onsuccess = function () {
        res(q.result || []);
      };
      q.onerror = function () {
        rej(q.error);
      };
    });
    db.close();
    return all
      .filter(function (e) {
        return !t || e.type === t;
      })
      .filter(function (e) {
        return !e.deletedAt;
      })
      .map(function (e) {
        return {
          id: e.id,
          type: e.type,
          at: e.at,
          endAt: e.endAt || '',
          note: e.note || '',
          payload: e.payload,
        };
      });
  }, type || '');
}

async function textOf(page, sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText || '').replace(/\s+/g, ' ').trim() : '';
  }, sel);
}

async function setInput(page, sel, value) {
  await page.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) return;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    sel,
    value
  );
  await sleep(140);
}

async function clickEl(page, sel) {
  const ok = await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el || el.disabled) return false;
    el.click();
    return true;
  }, sel);
  if (!ok) throw new Error('找不到或不可点：' + sel);
  await sleep(120);
}

async function clickBtnText(page, scope, label) {
  const ok = await page.evaluate(
    function (sc, lab) {
      const root = sc ? document.querySelector(sc) : document;
      if (!root) return false;
      const btns = Array.prototype.slice.call(root.querySelectorAll('button'));
      const hit = btns.filter(function (b) {
        return String(b.innerText || '').replace(/\s+/g, ' ').trim().indexOf(lab) >= 0;
      })[0];
      if (!hit || hit.disabled) return false;
      hit.click();
      return true;
    },
    scope,
    label
  );
  if (!ok) throw new Error('找不到或不可点按钮：' + (scope || '') + ' / ' + label);
  await sleep(180);
}

async function waitGone(page, sel, ms) {
  const limit = Date.now() + (ms || 2500);
  while (Date.now() < limit) {
    const has = await page.evaluate(function (s) {
      return !!document.querySelector(s);
    }, sel);
    if (!has) return true;
    await sleep(80);
  }
  return false;
}

async function waitHas(page, sel, ms) {
  const limit = Date.now() + (ms || 2500);
  while (Date.now() < limit) {
    const has = await page.evaluate(function (s) {
      return !!document.querySelector(s);
    }, sel);
    if (has) return true;
    await sleep(80);
  }
  return false;
}

async function openQuick(page, kind) {
  await page.evaluate(function (k) {
    const el = document.querySelector('[data-quick="' + k + '"]');
    if (!el) return;
    el.focus();
    el.click();
  }, kind);
  const ok = await waitHas(page, '[data-quick-panel="' + kind + '"]', 2000);
  await sleep(420);
  if (!ok) throw new Error('面板没打开：' + kind);
}

async function closeSheetByX(page) {
  await page.evaluate(function () {
    const b = document.querySelector('[data-sheet="1"] .sheet__close');
    if (b) b.click();
  });
  await waitGone(page, '[data-sheet="1"]', 2200);
  await sleep(180);
}

async function setClockOffset(page, ms) {
  await page.evaluate(function (off) {
    if (!window.__ndRealNow) window.__ndRealNow = Date.now;
    window.__ndOff = off;
    Date.now = function () {
      return window.__ndRealNow() + (window.__ndOff || 0);
    };
  }, ms);
  await sleep(680);
}

function clockSec(s) {
  const p = String(s || '')
    .trim()
    .split(':')
    .map(Number);
  if (!p.length || p.some(function (x) { return isNaN(x); })) return -1;
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p.length === 2) return p[0] * 60 + p[1];
  return p[0];
}

async function toastText(page) {
  return page.evaluate(function () {
    const t = document.querySelector('.toast');
    return t ? String(t.innerText || '').replace(/\s+/g, ' ').trim() : '';
  });
}

async function overflowX(page) {
  return page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
}

function storedFetal(page) {
  return page.evaluate(function () {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf('nd_fetal_draft_') === 0) out.push(k);
    }
    return out;
  });
}

/* =====================================================================
 * 准备：孕期 28 周+ 档案
 * ===================================================================== */
console.log('\n== 美柚式胎动 / 宫缩 + 花费入口：准备 ==');
const A = await freshPage({ width: 390, height: 844, mobile: true });
const page = A.page;
const profile = { lmp: daysAgoYMD(200), eddSource: 'lmp', eddHistory: [], deviceName: 'check' };
await seedProfile(page, profile);
await reloadAt(page, '#/');

/* =====================================================================
 * A. 花费入口：首页 → #/fee → 记一笔急诊/住院类（不关联节点）
 * ===================================================================== */
console.log('\n== A. 花费入口与独立记账 ==');
const feeEntry = await page.evaluate(function () {
  const el = document.querySelector('[data-fee-entry]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    text: String(el.innerText || '').replace(/\s+/g, ' ').trim(),
    top: Math.round(r.top),
    w: Math.round(r.width),
    h: Math.round(r.height),
    left: r.left,
    right: r.right,
    inView: r.top >= 0 && r.bottom <= 844 && r.left >= 0 && r.right <= 390,
  };
});
check(
  '首页快捷记录区有醒目的「花费记账」入口（390 首屏内、热区 ≥44px）',
  !!feeEntry && feeEntry.text.indexOf('花费记账') >= 0 && feeEntry.h >= 44 && feeEntry.w >= 80 && feeEntry.inView && feeEntry.top <= 430,
  JSON.stringify(feeEntry)
);
await clickEl(page, '[data-fee-entry]');
await waitHas(page, '[data-page="fee"]', 2500);
await sleep(350);
const feePage = await page.evaluate(function () {
  const root = document.querySelector('[data-page="fee"]');
  return {
    hash: location.hash,
    title: String((document.querySelector('.page--fee .topbar__title') || {}).innerText || '').trim(),
    tip: String((root.querySelector('[data-fee-tip]') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    hasAdd: !!root.querySelector('[data-fee-add]'),
    hasPayAdd: !!root.querySelector('[data-fee-page-add]'),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});
check(
  '点入口进入独立花费页 #/fee，带「不关联 / 住院押金」提示与记一笔按钮',
  feePage.hash === '#/fee' && feePage.title === '花费记账' && feePage.tip.indexOf('不关联') >= 0 && feePage.tip.indexOf('住院押金') >= 0 && feePage.hasAdd && feePage.hasPayAdd && feePage.overflow <= 0,
  JSON.stringify(feePage)
);

/* 特殊情况进医院：不挂产检节点、类别住院押金 */
await clickEl(page, '[data-fee-page-add]');
const formOpen = await waitHas(page, '[data-sheet="1"] #fee-item', 2000);
const nodeOpts = await page.evaluate(function () {
  const sel = document.querySelector('#fee-node');
  return sel ? Array.prototype.slice.call(sel.options).map(function (o) { return { v: o.value, t: o.textContent }; }) : [];
});
check(
  '记一笔表单：关联产检节点默认有「不关联」选项，类别含「住院押金」「其他」',
  formOpen && nodeOpts.length > 0 && nodeOpts[0].v === '' && nodeOpts[0].t === '不关联' && (await textOf(page, '[data-fee-cat="住院押金"]')) === '住院押金' && (await textOf(page, '[data-fee-cat="其他"]')) === '其他',
  JSON.stringify(nodeOpts.slice(0, 2))
);
await setInput(page, '#fee-item', '急诊留观 + 押金');
await setInput(page, '#fee-amount', '1268.5');
await clickEl(page, '[data-fee-cat="住院押金"]');
await clickEl(page, '[data-fee-pay="微信"]');
await setInput(page, '#fee-note', '半夜急诊，没挂到产检号');
await clickBtnText(page, '.sheet', '记下这一笔');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(350);
const feeAfter = await page.evaluate(function () {
  const rows = Array.prototype.slice.call(document.querySelectorAll('[data-fee-row]'));
  return {
    rows: rows.length,
    rowText: rows[0] ? String(rows[0].innerText || '').replace(/\s+/g, ' ').trim() : '',
    total: String((document.querySelector('.page--fee .bigmoney') || {}).innerText || '').replace(/\s+/g, ''),
    tipGone: !!document.querySelector('[data-fee-tip]'),
  };
});
check(
  '不关联节点的急诊住院押金也能记进去并计入总花费',
  feeAfter.rows === 1 && feeAfter.total.indexOf('1,268.50') >= 0 && feeAfter.rowText.indexOf('住院押金') >= 0 && feeAfter.rowText.indexOf('微信') >= 0 && feeAfter.rowText.indexOf('急诊留观') >= 0,
  JSON.stringify(feeAfter)
);

/* #/fee 可直达 / 刷新保留 */
await reloadAt(page, '#/fee');
const feeDirect = await textOf(page, '[data-fee-row]');
check('刷新后 #/fee 仍直达并保留这笔花费', feeDirect.indexOf('急诊留观') >= 0 && feeDirect.indexOf('住院押金') >= 0, feeDirect);

await page.goto(BASE + '#/', { waitUntil: 'networkidle2' });
await sleep(650);
const feeBadge = await textOf(page, '[data-fee-entry]');
check('首页入口同步显示已记总额（花费 ¥1,268.50）', feeBadge.indexOf('花费') >= 0 && feeBadge.indexOf('1,268.50') >= 0, feeBadge);
await page.screenshot({ path: OUT + 'meiyou-home-390.png' });

/* =====================================================================
 * B. 数胎动：大圆开始 / 停止、60:00 倒计时、实际点击 vs 胎动次数、按天历史与估算
 * ===================================================================== */
console.log('\n== B. 数胎动（美柚式） ==');
await openQuick(page, 'fetal');
const fInit = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  const big = p.querySelector('[data-fetal-big]');
  const r = big.getBoundingClientRect();
  const save = Array.prototype.slice.call(p.querySelectorAll('button')).filter(function (b) {
    return String(b.innerText || '').indexOf('保存本轮') >= 0;
  })[0];
  return {
    bigText: String(big.innerText || '').replace(/\s+/g, ' ').trim(),
    state: big.getAttribute('data-fetal-state'),
    bigW: Math.round(r.width),
    bigH: Math.round(r.height),
    clicks: String((p.querySelector('[data-fetal-clicks]') || {}).innerText || '').trim(),
    eff: String((p.querySelector('[data-fetal-effective]') || {}).innerText || '').trim(),
    remain: String((p.querySelector('[data-fetal-remain]') || {}).innerText || '').trim(),
    count: p.querySelector('[data-fetal-count]').getAttribute('data-fetal-count'),
    saveDisabled: !!save && save.disabled,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});
check(
  '初始：大圆「开始」≥100px，实际点击 0 / 胎动次数 0 / 剩余时间 60:00，保存禁用',
  fInit.state === 'idle' && fInit.bigText.indexOf('开始') === 0 && fInit.bigW >= 100 && fInit.bigH >= 100 && fInit.clicks === '0' && fInit.eff === '0' && fInit.remain === '60:00' && fInit.count === '0' && fInit.saveDisabled && fInit.overflow <= 0,
  JSON.stringify(fInit)
);

/* 点大圆开始：0 次进入计时、倒计时走动；收起后仍可续接 */
await clickEl(page, '[data-quick-panel="fetal"] [data-fetal-big]');
await sleep(1250);
const fStarted = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  const big = p.querySelector('[data-fetal-big]');
  return {
    state: big.getAttribute('data-fetal-state'),
    bigText: String(big.innerText || '').replace(/\s+/g, ' ').trim(),
    remain: String((p.querySelector('[data-fetal-remain]') || {}).innerText || '').trim(),
    clicks: String((p.querySelector('[data-fetal-clicks]') || {}).innerText || '').trim(),
  };
});
check(
  '点大圆「开始」：切到计时中（大圆变「停止」），剩余时间从 60:00 开始倒计，点击仍为 0',
  fStarted.state === 'counting' && fStarted.bigText.indexOf('停止') === 0 && /^\d{2}:\d{2}$/.test(fStarted.remain) && clockSec(fStarted.remain) <= 3599 && clockSec(fStarted.remain) >= 3590 && fStarted.clicks === '0',
  JSON.stringify(fStarted)
);
await closeSheetByX(page);
const resume0 = await textOf(page, '[data-quick-resume="fetal"]');
check('0 次已开始的胎动草稿收起后仍有「继续」入口', resume0.indexOf('继续胎动计数') >= 0 && resume0.indexOf('0 次') >= 0, resume0);
const draftKeys = await storedFetal(page);
check('0 次已开始的草稿已落本机 localStorage', draftKeys.length === 1, JSON.stringify(draftKeys));
await clickEl(page, '[data-quick-resume="fetal"]');
await waitHas(page, '[data-quick-panel="fetal"]', 2000);
await sleep(350);

/* 选早上时段，连点 3 次：实际点击 3 / 胎动次数 1 */
await clickEl(page, '[data-quick-panel="fetal"] [data-fetal-period-btn="morning"]');
await clickEl(page, '[data-quick-panel="fetal"] .quick-counter__plus');
await clickEl(page, '[data-quick-panel="fetal"] .quick-counter__plus');
await clickEl(page, '[data-quick-panel="fetal"] .quick-counter__plus');
const fTaps = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  return {
    clicks: String((p.querySelector('[data-fetal-clicks]') || {}).innerText || '').trim(),
    eff: String((p.querySelector('[data-fetal-effective]') || {}).innerText || '').trim(),
    countAttr: p.querySelector('[data-fetal-count]').getAttribute('data-fetal-count'),
    foot: String((p.querySelector('.fetal-meta__foot') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
  };
});
check(
  '连续点「记一次」3 下：实际点击 3、胎动次数（有效）仍为 1',
  fTaps.clicks === '3' && fTaps.eff === '1' && fTaps.countAttr === '3' && fTaps.foot.indexOf('连续动作合并后有效约 1 次') >= 0,
  JSON.stringify(fTaps)
);

/* 点大圆「停止」= 保存本轮 */
await clickEl(page, '[data-quick-panel="fetal"] [data-fetal-big]');
const closed1 = await waitGone(page, '[data-sheet="1"]', 3200);
await sleep(250);
const toast1 = await toastText(page);
const fm1 = await idbEvents(page, 'fetal_movement');
check(
  '点大圆「停止」直接保存本轮并收起，提示「胎动 · 3 次」',
  closed1 && toast1.indexOf('胎动 · 3 次') >= 0 && fm1.length === 1,
  toast1 + ' / ' + fm1.length
);
check(
  '保存载荷：count=3（实际点击）、effective=1、windowMin=60、period=morning，at/endAt 均为开始/保存时刻',
  fm1.length === 1 && fm1[0].payload.count === 3 && fm1[0].payload.effective === 1 && fm1[0].payload.windowMin === 60 && fm1[0].payload.period === 'morning' && !!fm1[0].at && !!fm1[0].endAt,
  JSON.stringify(fm1[0] || {})
);
const draftAfterSave = await storedFetal(page);
check('保存后本机草稿清空', draftAfterSave.length === 0, JSON.stringify(draftAfterSave));

/* 再数两轮：中午 2 次点击（有效 1）、晚上 1 次点击（有效 1）→ 12 小时估算 = (1+1+1)×4 = 12，预测 = 3/3×12 = 12 */
async function roundQuick(period, taps) {
  await openQuick(page, 'fetal');
  await clickEl(page, '[data-quick-panel="fetal"] [data-fetal-period-btn="' + period + '"]');
  for (let i = 0; i < taps; i++) await clickEl(page, '[data-quick-panel="fetal"] .quick-counter__plus');
  await clickBtnText(page, '[data-quick-panel="fetal"]', '保存本轮');
  const closed = await waitGone(page, '[data-sheet="1"]', 3200);
  await sleep(220);
  return closed;
}
const r2 = await roundQuick('noon', 2);
const r3 = await roundQuick('evening', 1);
const fm3 = await idbEvents(page, 'fetal_movement');
check(
  '再保存中午 / 晚上各一轮：共 3 轮，有效次数各 1、实际点击分别 2 / 1',
  r2 && r3 && fm3.length === 3 && fm3.filter(function (e) { return e.payload.period === 'noon' && e.payload.effective === 1 && e.payload.count === 2; }).length === 1 && fm3.filter(function (e) { return e.payload.period === 'evening' && e.payload.effective === 1 && e.payload.count === 1; }).length === 1,
  JSON.stringify(fm3.map(function (e) { return [e.payload.period, e.payload.count, e.payload.effective]; }))
);

/* 记录页 #/log → 胎动宫缩：全部记录三列 + 12 小时胎动数 / 预测胎动 */
await page.goto(BASE + '#/log', { waitUntil: 'networkidle2' });
await waitHas(page, '.page--log', 2500);
await sleep(400);
await clickBtnText(page, '.page--log', '胎动宫缩');
await waitHas(page, '.fetal-card', 2000);
await sleep(400);
const logFetal = await page.evaluate(function () {
  const hist = document.querySelector('[data-fetal-history]');
  const day = document.querySelector('[data-fetal-dayreport]');
  const rows = Array.prototype.slice.call(document.querySelectorAll('[data-fetal-hrow]')).map(function (r) {
    return Array.prototype.slice.call(r.children || []).map(function (c) {
      return String(c.innerText || '').replace(/\s+/g, ' ').trim();
    });
  });
  const pageText = String((document.querySelector('.page--log') || {}).innerText || '').replace(/\s+/g, ' ');
  return {
    hasHist: !!hist,
    rows: rows,
    est: day ? String((day.querySelector('[data-fetal-est12h]') || {}).innerText || '').replace(/\s+/g, ' ').trim() : '',
    predict: day ? String((day.querySelector('[data-fetal-predict12h]') || {}).innerText || '').replace(/\s+/g, ' ').trim() : '',
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    hasRule: pageText.indexOf('以产检医院要求为准') >= 0,
    hasRedline: pageText.indexOf('胎动较平日明显减少或长时间无胎动，立即就医') >= 0,
    hasSource: !!document.querySelector('.fetal-card .kcard__foot .src'),
    hasBadWord: /<\s*4\s*次|小于\s*4\s*次|12\s*小时\s*<\s*10|2\s*小时\s*<\s*6|不合格|胎动异常|异常胎动/.test(pageText),
  };
});
check(
  '记录页「全部记录」按天三列：开始时间 / 胎动次数 / 实际点击（3 轮）',
  logFetal.hasHist && logFetal.rows.length === 3 && logFetal.rows.every(function (r) { return r.length === 3 && /\d{2}:\d{2}/.test(r[0]) && r[1] === '1' && /^[123]$/.test(r[2]); }),
  JSON.stringify(logFetal.rows)
);
check(
  '每日给出「12 小时胎动数 12」与「预测胎动 12」（(1+1+1)×4；3÷3×12）',
  logFetal.est.indexOf('12 小时胎动数') >= 0 && /12\b/.test(logFetal.est.replace('12 小时胎动数', '')) && logFetal.predict.indexOf('预测胎动') >= 0 && /12$/.test(logFetal.predict),
  logFetal.est + ' / ' + logFetal.predict
);
check(
  '口径守住：不出现绝对次数门槛或「异常」判定，保留红线、依据徽章与「以产检医院要求为准」',
  logFetal.hasRule && logFetal.hasRedline && logFetal.hasSource && !logFetal.hasBadWord,
  JSON.stringify({ rule: logFetal.hasRule, red: logFetal.hasRedline, src: logFetal.hasSource, bad: logFetal.hasBadWord })
);
check('记录页 390 无横向溢出', logFetal.overflow <= 0, String(logFetal.overflow));
await page.screenshot({ path: OUT + 'meiyou-log-390.png' });

/* =====================================================================
 * C. 数宫缩：同一个大圆开始 / 结束，自动算持续时长与间隔（秒级）
 * ===================================================================== */
console.log('\n== C. 数宫缩（美柚式） ==');
await page.goto(BASE + '#/', { waitUntil: 'networkidle2' });
await sleep(600);
await openQuick(page, 'contraction');
const cInit = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="contraction"]');
  const big = p.querySelector('[data-contraction-big]');
  const r = big.getBoundingClientRect();
  return {
    state: big.getAttribute('data-contraction-state'),
    text: String(big.innerText || '').replace(/\s+/g, ' ').trim(),
    w: Math.round(r.width),
    h: Math.round(r.height),
    elapsed: String((p.querySelector('[data-contraction-elapsed]') || {}).innerText || '').trim(),
  };
});
check(
  '初始：宫缩大圆「开始」≥100px、计时 00:00',
  cInit.state === 'idle' && cInit.text.indexOf('开始') === 0 && cInit.w >= 100 && cInit.h >= 100 && cInit.elapsed === '00:00',
  JSON.stringify(cInit)
);
await clickEl(page, '[data-quick-panel="contraction"] [data-contraction-big]');
await sleep(1300);
const cRun = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="contraction"]');
  const big = p.querySelector('[data-contraction-big]');
  return {
    state: big.getAttribute('data-contraction-state'),
    text: String(big.innerText || '').replace(/\s+/g, ' ').trim(),
    elapsed: String((p.querySelector('[data-contraction-elapsed]') || {}).innerText || '').trim(),
  };
});
check(
  '开始后宫缩大圆变「结束」并同时显示已计时',
  cRun.state === 'running' && cRun.text.indexOf('结束') === 0 && clockSec(cRun.elapsed) >= 1,
  JSON.stringify(cRun)
);
/* 再点同一个大圆结束并保存 */
await clickEl(page, '[data-quick-panel="contraction"] [data-contraction-big]');
const closedC1 = await waitGone(page, '[data-sheet="1"]', 3200);
await sleep(250);
const toastC1 = await toastText(page);
const con1 = await idbEvents(page, 'contraction');
const cp1 = (con1[0] && con1[0].payload) || {};
check(
  '再点同一个大圆「结束」即保存并收起，提示「宫缩 ·」',
  closedC1 && toastC1.indexOf('宫缩 ·') >= 0 && con1.length === 1 && cp1.durationSec >= 1,
  toastC1 + ' / ' + JSON.stringify(cp1)
);
check(
  '载荷含开始/结束时刻（HH:MM:SS）与结束时间戳；第一次无间隔、不写 gapMin',
  /^\d{2}:\d{2}:\d{2}$/.test(String(cp1.startClock || '')) && /^\d{2}:\d{2}:\d{2}$/.test(String(cp1.endClock || '')) && Number(cp1.endMs) > 0 && cp1.gapSec === undefined && cp1.gapMin === undefined && /^间隔/.test(String(con1[0] && con1[0].note)) === false,
  JSON.stringify(cp1) + ' / note=' + (con1[0] && con1[0].note)
);

/* 第二次：用时钟偏移制造 ≥1 分钟间隔（现实等待 70 秒不现实），检验间隔秒级与「间隔 M 分 S 秒」 */
await openQuick(page, 'contraction');
await setClockOffset(page, 70000);
await clickEl(page, '[data-quick-panel="contraction"] [data-contraction-big]');
await sleep(1200);
await clickEl(page, '[data-quick-panel="contraction"] [data-contraction-big]');
const closedC2 = await waitGone(page, '[data-sheet="1"]', 3200);
await sleep(250);
const con2 = await idbEvents(page, 'contraction');
const cp2 = con2.filter(function (e) { return e.payload && e.payload.gapSec !== undefined; })[0];
check(
  '距上一次结束 ≥1 分钟：写入秒级 gapSec/gapMin 与「间隔 M 分 S 秒」备注',
  closedC2 && !!cp2 && cp2.payload.gapSec >= 60 && cp2.payload.gapMin === Math.floor(cp2.payload.gapSec / 60) && /^间隔 \d+ 分 \d+ 秒$/.test(String((cp2 && cp2.note) || '')),
  cp2 ? JSON.stringify({ gapSec: cp2.payload.gapSec, gapMin: cp2.payload.gapMin, note: cp2.note }) : JSON.stringify(con2)
);

/* 记录页宫缩三列历史 */
await page.goto(BASE + '#/log', { waitUntil: 'networkidle2' });
await waitHas(page, '.page--log', 2500);
await sleep(350);
await clickBtnText(page, '.page--log', '胎动宫缩');
await waitHas(page, '[data-contraction-history]', 2000);
await sleep(350);
const logCon = await page.evaluate(function () {
  const root = document.querySelector('[data-contraction-history]');
  const head = root ? String((root.querySelector('.contraction-hrow--head') || {}).innerText || '').replace(/\s+/g, ' ').trim() : '';
  const rows = Array.prototype.slice.call(document.querySelectorAll('[data-contraction-hrow]')).map(function (r) {
    return Array.prototype.slice.call(r.children || []).map(function (c) {
      return String(c.innerText || '').replace(/\s+/g, ' ').trim();
    });
  });
  const recent = Array.prototype.slice.call(document.querySelectorAll('.page--log [data-recent-row]')).map(function (r) {
    return String(r.innerText || '').replace(/\s+/g, ' ').trim();
  });
  return { head: head, rows: rows, recent: recent, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
});
check(
  '宫缩历史三列表头「开始时间 / 持续时间 / 间隔时间」',
  logCon.head.indexOf('开始时间') >= 0 && logCon.head.indexOf('持续时间') >= 0 && logCon.head.indexOf('间隔时间') >= 0,
  logCon.head
);
check(
  '宫缩历史：最新一条带秒级开始时间、mm:ss 时长与 mm:ss 间隔；首条间隔显示「—」不写 0',
  logCon.rows.length >= 2 && logCon.rows.every(function (r) { return r.length === 3 && /^\d{2}:\d{2}:\d{2}$/.test(r[0]) && /^\d{2}:\d{2}$/.test(r[1]); }) && /^\d{2}:\d{2}$/.test(logCon.rows[0][2]) && logCon.rows[0][2] !== '00:00' && logCon.rows[logCon.rows.length - 1][2] === '—',
  JSON.stringify(logCon.rows)
);
check(
  '宫缩最近记录仍带时间且不出现「间隔 0」',
  logCon.recent.filter(function (t) { return t.indexOf('宫缩') >= 0; }).length >= 2 && logCon.recent.filter(function (t) { return t.indexOf('宫缩') >= 0; }).every(function (t) { return /\d{1,2}:\d{2}/.test(t) && t.indexOf('间隔 0') < 0; }),
  JSON.stringify(logCon.recent.filter(function (t) { return t.indexOf('宫缩') >= 0; }))
);
check('记录页 390 无横向溢出（宫缩）', logCon.overflow <= 0, String(logCon.overflow));
await page.screenshot({ path: OUT + 'meiyou-contraction-390.png' });

/* =====================================================================
 * D. 桌面 1280×900：入口可见、独立页与记录页无溢出、截图
 * ===================================================================== */
console.log('\n== D. 桌面 1280×900 ==');
const D = await freshPage({ width: 1280, height: 900, mobile: false });
const dp = D.page;
await seedProfile(dp, profile);
await reloadAt(dp, '#/');
const dEntry = await dp.evaluate(function () {
  const el = document.querySelector('[data-fee-entry]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { text: String(el.innerText || '').replace(/\s+/g, ' ').trim(), w: Math.round(r.width), h: Math.round(r.height) };
});
check('桌面首页同样有「花费记账」入口（≥44px）', !!dEntry && dEntry.text.indexOf('花费记账') >= 0 && dEntry.h >= 44, JSON.stringify(dEntry));
await dp.goto(BASE + '#/fee', { waitUntil: 'networkidle2' });
await waitHas(dp, '[data-page="fee"]', 2500);
await sleep(350);
const dFee = await dp.evaluate(function () {
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    tip: !!document.querySelector('[data-fee-tip]'),
    add: !!document.querySelector('[data-fee-add]'),
  };
});
check('桌面 #/fee 无横向溢出且表单入口完整', dFee.overflow <= 0 && dFee.tip && dFee.add, JSON.stringify(dFee));
await dp.screenshot({ path: OUT + 'meiyou-fee-1280.png' });
await dp.goto(BASE + '#/log', { waitUntil: 'networkidle2' });
await waitHas(dp, '.page--log', 2500);
await sleep(350);
await clickBtnText(dp, '.page--log', '胎动宫缩');
await waitHas(dp, '.fetal-card', 2000);
await sleep(350);
const dLog = await dp.evaluate(function () {
  const big = document.querySelector('.page--log [data-fetal-big]');
  const r = big ? big.getBoundingClientRect() : null;
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    big: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
  };
});
check('桌面记录页无横向溢出，胎动大圆 ≥100px', dLog.overflow <= 0 && !!dLog.big && dLog.big.w >= 100 && dLog.big.h >= 100, JSON.stringify(dLog));
await dp.screenshot({ path: OUT + 'meiyou-log-1280.png' });

/* =====================================================================
 * 汇总
 * ===================================================================== */
if (errors.length) {
  console.log('\n页面错误：');
  errors.slice(0, 8).forEach(function (e) {
    console.log('  ' + e);
  });
} else {
  console.log('\n页面错误：无');
}
const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过' + (bad.length ? '；失败：' + bad.map(function (b) { return b.name; }).join(' / ') : ''));
await browser.close();
process.exit(bad.length || errors.length ? 1 : 0);
