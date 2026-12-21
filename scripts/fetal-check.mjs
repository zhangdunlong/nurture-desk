#!/usr/bin/env node
/**
 * 胎动计数优化验收（2026-12-19）：
 *   A. 快捷面板：自动计时、5 分钟内连续合并「有效约」、时段/计时窗口、收起保留、重载续接、
 *      跨 5 分钟有效次数上涨、窗口到点提示；保存写入 count/effective/period/windowMin/durationSec、
 *      at=首击、endAt=末击；草稿落 localStorage 按账号|宝宝|阶段隔离，保存后清除。
 *   B. 记录页 #/log 胎动宫缩：趋势 7 柱与自身平日基线（不含今天、跳过 7 天外/已删/旧格式）、
 *      时段窗口与快捷共用、补记校验（次数范围 / 未来日期）与成功写入 backfill 字段、
 *      最近记录补充时段/补记/有效约说明。
 *   C. 390×844 与 1280×900 两尺寸：无横向溢出、热区 ≥44px、趋势柱与补记表单不越界、截图。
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
const TODAY = ymdOfDate(new Date());
const YESTERDAY = daysAgoYMD(1);
const D2 = daysAgoYMD(2);
const D4 = daysAgoYMD(4);
const D8 = daysAgoYMD(8);
const TOMORROW = daysAgoYMD(-1);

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

async function seedProfile(page, prof, evs) {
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
        const os = t.objectStore('events');
        (list || []).forEach(function (e) {
          os.put(e);
        });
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
    evs || []
  );
}

async function reloadHome(page) {
  await page.goto(BASE + '#/', { waitUntil: 'networkidle2' });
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
      .map(function (e) {
        return {
          id: e.id,
          type: e.type,
          at: e.at,
          endAt: e.endAt || '',
          note: e.note || '',
          payload: e.payload,
          deletedAt: e.deletedAt || '',
          source: e.source || '',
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

async function attr(page, sel, name) {
  return page.evaluate(
    function (s, n) {
      const el = document.querySelector(s);
      return el ? el.getAttribute(n) : null;
    },
    sel,
    name
  );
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
  await sleep(120);
}

async function clickEl(page, sel) {
  const ok = await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  if (!ok) throw new Error('找不到元素：' + sel);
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

async function toastText(page) {
  return page.evaluate(function () {
    const t = document.querySelector('.toast');
    return t ? String(t.innerText || '').replace(/\s+/g, ' ').trim() : '';
  });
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

/** 把页面里的 Date.now 拨快 offsetMs（用于模拟跨 5 分钟、窗口到点；页面重载后失效） */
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

function storedFetal(page) {
  return page.evaluate(function () {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf('nd_fetal_draft_') === 0) {
        let v = null;
        try {
          v = JSON.parse(localStorage.getItem(k) || 'null');
        } catch (e) {}
        out.push({ key: k, value: v });
      }
    }
    return out;
  });
}

function evSeed(id, at, payload, extra) {
  return Object.assign(
    {
      id: id,
      type: 'fetal_movement',
      at: at,
      payload: payload,
      source: 'manual',
      createdAt: at,
      updatedAt: at,
      deviceId: 'check',
    },
    extra || {}
  );
}

/* =====================================================================
 * 准备：孕期档案（28 周+）+ 近 7 天历史胎动（含旧格式、已删、窗口外）
 * ===================================================================== */
console.log('\n== 胎动优化：准备数据 ==');
const A = await freshPage({ width: 390, height: 844, mobile: true });
const page = A.page;
const profile = { lmp: daysAgoYMD(200), eddSource: 'lmp', eddHistory: [], deviceName: 'check' };
const seed = [
  /* 8 天前：窗口外，不应进入近 7 天趋势 */
  evSeed('seed-fm-d8', D8 + 'T10:00', { count: 30 }),
  /* 4 天前：总数 6 */
  evSeed('seed-fm-d4', D4 + 'T21:05', { count: 6, effective: 6, period: 'evening' }),
  /* 2 天前：总数 12 */
  evSeed('seed-fm-d2', D2 + 'T15:20', { count: 12, effective: 12, period: 'noon' }),
  /* 昨天：早上 10 次（有效约 8）+ 旧格式（只有 count）5 次 → 15 */
  evSeed('seed-fm-d1a', YESTERDAY + 'T08:10', { count: 10, effective: 8, period: 'morning' }),
  evSeed('seed-fm-d1b', YESTERDAY + 'T19:40', { count: 5 }),
  /* 今天已删：不应计入今天或基线 */
  evSeed('seed-fm-today-del', TODAY + 'T00:05', { count: 99, effective: 99, period: 'morning' }, { deletedAt: TODAY + 'T00:10' }),
];
await seedProfile(page, profile, seed);
await reloadHome(page);

/* =====================================================================
 * A. 快捷面板：计时 / 有效约 / 时段窗口 / 草稿持久化 / 保存字段
 * ===================================================================== */
console.log('\n== A. 快捷面板 ==');
await openQuick(page, 'fetal');
const init = await page.evaluate(function () {
  const panel = document.querySelector('[data-quick-panel="fetal"]');
  const minus = panel.querySelector('.quick-counter__minus');
  const save = Array.prototype.slice.call(panel.querySelectorAll('button')).filter(function (b) {
    return String(b.innerText || '').indexOf('保存本轮') >= 0;
  })[0];
  const periodBtns = Array.prototype.slice.call(panel.querySelectorAll('[data-fetal-period-btn]')).map(function (b) {
    return { p: b.getAttribute('data-fetal-period-btn'), on: b.getAttribute('aria-pressed'), h: Math.round(b.getBoundingClientRect().height), w: Math.round(b.getBoundingClientRect().width) };
  });
  const winBtns = Array.prototype.slice.call(panel.querySelectorAll('[data-fetal-window-btn]')).map(function (b) {
    return { w: b.getAttribute('data-fetal-window-btn'), on: b.getAttribute('aria-pressed'), h: Math.round(b.getBoundingClientRect().height), wd: Math.round(b.getBoundingClientRect().width) };
  });
  return {
    count: String(panel.querySelector('[data-fetal-count]').innerText || '').trim(),
    effective: String(panel.querySelector('[data-fetal-effective]').innerText || '').trim(),
    elapsed: String(panel.querySelector('[data-fetal-elapsed]').innerText || '').trim(),
    minusDisabled: !!minus && minus.disabled,
    saveDisabled: !!save && save.disabled,
    periodBtns: periodBtns,
    winBtns: winBtns,
    hasWinState: !!panel.querySelector('[data-fetal-window-state]'),
    remain: String((panel.querySelector('[data-fetal-remain]') || {}).innerText || '').trim(),
    bigLabel: String((panel.querySelector('[data-fetal-big]') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    metaText: String((panel.querySelector('[data-fetal-meta]') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
  };
});
check('初始：计数 0 / 有效约 0 / 计时 0:00，保存与减号禁用', init.count === '0' && init.effective === '0' && init.elapsed === '00:00' && init.minusDisabled && init.saveDisabled, JSON.stringify(init).slice(0, 160));
/* 2026-12-19 美柚化：默认按 1 小时窗口（倒计时 60:00）数一轮，大圆显示「开始」 */
check('时段三选一（早/中/晚）默认选中一项，窗口三选一默认「1 小时」', init.periodBtns.length === 3 && init.periodBtns.filter(function (b) { return b.on === 'true'; }).length === 1 && init.winBtns.length === 3 && init.winBtns.filter(function (b) { return b.on === 'true'; }).map(function (b) { return b.w; }).join(',') === '60', JSON.stringify(init.periodBtns.map(function (b) { return b.p + ':' + b.on; })) + ' / ' + JSON.stringify(init.winBtns.map(function (b) { return b.w + ':' + b.on; })));
check('默认显示剩余时间倒计时 60:00 与大圆「开始」', init.hasWinState && /^60:00$/.test(init.remain) && init.bigLabel.indexOf('开始') === 0, JSON.stringify({ remain: init.remain, big: init.bigLabel }));
check('手机 390 面板无横向溢出、时段/窗口按钮高 ≥44px', init.overflowX <= 0 && init.periodBtns.concat(init.winBtns).every(function (b) { return b.h >= 44; }), 'overflow ' + init.overflowX + ' · ' + init.periodBtns.concat(init.winBtns).map(function (b) { return b.h; }).join(','));

await clickBtnText(page, '[data-quick-panel="fetal"]', '记一次');
const tap1 = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  return {
    count: String(p.querySelector('[data-fetal-count]').innerText || '').trim(),
    effective: String(p.querySelector('[data-fetal-effective]').innerText || '').trim(),
    elapsed: String(p.querySelector('[data-fetal-elapsed]').innerText || '').trim(),
    saveDisabled: Array.prototype.slice.call(p.querySelectorAll('button')).filter(function (b) { return String(b.innerText || '').indexOf('保存本轮') >= 0; })[0].disabled,
  };
});
check('首次点击：计数 1、有效约 1、自动开始计时、保存可点', tap1.count === '1' && tap1.effective === '1' && tap1.saveDisabled === false, JSON.stringify(tap1));
await sleep(1250);
const elapsedAfter = await textOf(page, '[data-fetal-elapsed]');
check('计时自动走动（约 1 秒后 > 0）', clockSec(elapsedAfter) >= 1, elapsedAfter);
await clickBtnText(page, '[data-quick-panel="fetal"]', '记一次');
const tap2 = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  return {
    count: String(p.querySelector('[data-fetal-count]').innerText || '').trim(),
    effective: String(p.querySelector('[data-fetal-effective]').innerText || '').trim(),
  };
});
check('5 分钟内再点：原始次数 2、有效约仍为 1（连续动作合并）', tap2.count === '2' && tap2.effective === '1', JSON.stringify(tap2));
await clickEl(page, '[data-quick-panel="fetal"] .quick-counter__minus');
const afterMinus = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  return {
    count: String(p.querySelector('[data-fetal-count]').innerText || '').trim(),
    effective: String(p.querySelector('[data-fetal-effective]').innerText || '').trim(),
  };
});
check('减一次回到 1，有效约仍为 1（不低于 1）', afterMinus.count === '1' && afterMinus.effective === '1', JSON.stringify(afterMinus));

await clickEl(page, '[data-quick-panel="fetal"] [data-fetal-period-btn="evening"]');
await clickEl(page, '[data-quick-panel="fetal"] [data-fetal-window-btn="30"]');
await sleep(250);
const opts = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  return {
    pressed: Array.prototype.slice.call(p.querySelectorAll('[data-fetal-period-btn]')).filter(function (b) { return b.getAttribute('aria-pressed') === 'true'; }).map(function (b) { return b.getAttribute('data-fetal-period-btn'); }).join(','),
    winPressed: Array.prototype.slice.call(p.querySelectorAll('[data-fetal-window-btn]')).filter(function (b) { return b.getAttribute('aria-pressed') === 'true'; }).map(function (b) { return b.getAttribute('data-fetal-window-btn'); }).join(','),
    state: (p.querySelector('[data-fetal-window-state]') || {}).getAttribute ? p.querySelector('[data-fetal-window-state]').getAttribute('data-fetal-window-state') : '',
    winText: String((p.querySelector('[data-fetal-window-state]') || {}).innerText || '').trim(),
  };
});
check('选「晚上」与「30 分钟」窗口：选中态唯一，显示剩余时间倒计时', opts.pressed === 'evening' && opts.winPressed === '30' && opts.state === 'counting' && /^\d{1,2}:\d{2}$/.test(opts.winText) && opts.winText !== '30:00', JSON.stringify(opts));
await page.screenshot({ path: OUT + 'fetal-panel-390.png' });

/* 收起保留 + localStorage + 重载续接 */
await closeSheetByX(page);
const resume1 = await page.evaluate(function () {
  const r = document.querySelector('[data-quick-resume="fetal"]');
  return {
    text: r ? String(r.innerText || '').replace(/\s+/g, ' ').trim() : '',
    el: String((document.querySelector('[data-resume-fetal-elapsed]') || {}).innerText || '').trim(),
  };
});
check('收起面板：继续入口显示 1 次、计时继续走动', resume1.text.indexOf('继续胎动计数') >= 0 && resume1.text.indexOf('1') >= 0 && /^\d{1,2}:\d{2}$/.test(resume1.el), JSON.stringify(resume1));
const store1 = await storedFetal(page);
check('草稿按范围落 localStorage（count=1 / evening / 30）', store1.length === 1 && store1[0].value && store1[0].value.count === 1 && store1[0].value.period === 'evening' && store1[0].value.windowMin === 30, JSON.stringify(store1).slice(0, 200));
await sleep(1250);
const resume2 = await page.evaluate(function () {
  return String((document.querySelector('[data-resume-fetal-elapsed]') || {}).innerText || '').trim();
});
check('收起后计时按真实起始时刻续走（不是停住）', clockSec(resume2) > clockSec(resume1.el), resume1.el + ' → ' + resume2);

await reloadHome(page);
const resume3 = await page.evaluate(function () {
  const r = document.querySelector('[data-quick-resume="fetal"]');
  return {
    text: r ? String(r.innerText || '').replace(/\s+/g, ' ').trim() : '',
    el: String((document.querySelector('[data-resume-fetal-elapsed]') || {}).innerText || '').trim(),
    store: (function () {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf('nd_fetal_draft_') === 0) keys.push(k);
      }
      return keys.length;
    })(),
  };
});
check('刷新页面后草稿仍在：继续入口保留计数与计时', resume3.text.indexOf('继续胎动计数') >= 0 && resume3.text.indexOf('1') >= 0 && clockSec(resume3.el) >= 2 && resume3.store === 1, JSON.stringify(resume3));

await clickEl(page, '[data-quick-resume="fetal"]');
await waitHas(page, '[data-quick-panel="fetal"]', 2000);
await sleep(450);
const restored = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  return {
    count: String(p.querySelector('[data-fetal-count]').innerText || '').trim(),
    effective: String(p.querySelector('[data-fetal-effective]').innerText || '').trim(),
    elapsed: String(p.querySelector('[data-fetal-elapsed]').innerText || '').trim(),
    period: Array.prototype.slice.call(p.querySelectorAll('[data-fetal-period-btn]')).filter(function (b) { return b.getAttribute('aria-pressed') === 'true'; }).map(function (b) { return b.getAttribute('data-fetal-period-btn'); }).join(','),
    win: Array.prototype.slice.call(p.querySelectorAll('[data-fetal-window-btn]')).filter(function (b) { return b.getAttribute('aria-pressed') === 'true'; }).map(function (b) { return b.getAttribute('data-fetal-window-btn'); }).join(','),
  };
});
check('续接恢复：计数 1、有效约 1、时段晚上、窗口 30 分钟、计时接着走', restored.count === '1' && restored.effective === '1' && restored.period === 'evening' && restored.win === '30' && clockSec(restored.elapsed) >= 2, JSON.stringify(restored));

/* 拨快 31 分钟：跨 5 分钟有效次数上涨 + 30 分钟窗口到点 */
await setClockOffset(page, 31 * 60 * 1000);
const reached = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  const w = p.querySelector('[data-fetal-window-state]');
  return {
    state: w ? w.getAttribute('data-fetal-window-state') : '',
    text: w ? String(w.innerText || '').trim() : '',
    elapsed: String(p.querySelector('[data-fetal-elapsed]').innerText || '').trim(),
  };
});
check('计时超过 30 分钟：剩余时间归零并标已到点', reached.state === 'reached' && reached.text === '00:00' && clockSec(reached.elapsed) >= 1800, JSON.stringify(reached));
await clickBtnText(page, '[data-quick-panel="fetal"]', '记一次');
const afterGap = await page.evaluate(function () {
  const p = document.querySelector('[data-quick-panel="fetal"]');
  return {
    count: String(p.querySelector('[data-fetal-count]').innerText || '').trim(),
    effective: String(p.querySelector('[data-fetal-effective]').innerText || '').trim(),
  };
});
check('间隔超过 5 分钟再点：计数 2、有效约 2（算新的一次）', afterGap.count === '2' && afterGap.effective === '2', JSON.stringify(afterGap));

await clickBtnText(page, '[data-quick-panel="fetal"]', '保存本轮');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(600);
const toastA = await toastText(page);
const liveA = (await idbEvents(page, 'fetal_movement')).filter(function (e) { return !e.deletedAt; });
const todayEv = liveA.filter(function (e) { return e.at.indexOf(TODAY) === 0; });
const storeAfterSave = await storedFetal(page);
check('保存提示条写「胎动 · 2 次」并带撤销', toastA.indexOf('胎动 · 2 次') >= 0 && toastA.indexOf('撤销') >= 0, toastA);
check('保存后草稿清空、继续入口消失、今天已记 +1', storeAfterSave.length === 0 && (await page.evaluate(function () { return !document.querySelector('[data-quick-resume="fetal"]'); })) && (await attr(page, '[data-today-count]', 'data-today-count')) === '1', JSON.stringify(storeAfterSave));
const ev = todayEv[0];
check(
  '保存写入 count=2 / effective=2 / period=evening / windowMin=30 / durationSec≥1860',
  todayEv.length === 1 && ev.payload.count === 2 && ev.payload.effective === 2 && ev.payload.period === 'evening' && ev.payload.windowMin === 30 && ev.payload.durationSec >= 1860 && ev.payload.durationSec <= 1940,
  ev ? JSON.stringify(ev.payload) : ''
);
check('at 为首击时刻、endAt 为末击时刻（差值≈计时时长）', !!ev && !!ev.endAt && new Date(ev.endAt).getTime() - new Date(ev.at).getTime() >= 1800 * 1000, ev ? ev.at + ' → ' + ev.endAt : '');
check('首页今天已记出现「胎动 2 次」', (await page.evaluate(function () { return Array.prototype.slice.call(document.querySelectorAll('[data-today-row]')).map(function (r) { return String(r.innerText || '').replace(/\s+/g, ' ').trim(); }); })).join('|').indexOf('胎动 2 次') >= 0);

/* 重载清掉 Date.now 拨快，并确认历史记录保留 */
await page.reload({ waitUntil: 'networkidle2' });
await passGate(page);
await page.waitForSelector('.app .page', { timeout: 15000 });
await sleep(600);
await page.goto(BASE + '#/log', { waitUntil: 'networkidle2' });
await page.waitForSelector('.page--log', { timeout: 15000 });
await sleep(500);
await clickBtnText(page, '.page--log', '胎动宫缩');
await sleep(450);
check('记录页胎动标签：趋势、基线、补记入口与红线均在', (await page.evaluate(function () {
  const log = document.querySelector('.page--log');
  return !!log.querySelector('[data-fetal-trend]') && !!log.querySelector('.fetal-card') && !!log.querySelector('[data-fetal-options]') && !!log.querySelector('[data-fetal-meta]');
})));

/* =====================================================================
 * B. 记录页：近 7 天趋势 + 自身基线 + 补记 + 最近记录补充说明
 * ===================================================================== */
console.log('\n== B. 记录页趋势与补记 ==');
const trendBefore = await page.evaluate(function () {
  const t = document.querySelector('[data-fetal-trend]');
  const bars = Array.prototype.slice.call(t.querySelectorAll('[data-fetal-day]')).map(function (b) {
    return {
      day: b.getAttribute('data-fetal-day'),
      total: Number(b.getAttribute('data-fetal-total')),
      fill: (function () { const f = b.querySelector('.fetal-bar__fill'); return f ? f.style.height : '0%'; })(),
      today: b.className.indexOf('fetal-bar--today') >= 0,
    };
  });
  return {
    bars: bars,
    head: String(t.querySelector('.fetal-trend__head').innerText || '').replace(/\s+/g, ' ').trim(),
    note: String(t.querySelector('.fetal-trend__note').innerText || '').replace(/\s+/g, ' ').trim(),
    aria: t.querySelector('.fetal-bars').getAttribute('aria-label'),
    role: t.querySelector('.fetal-bars').getAttribute('role'),
  };
});
check('趋势固定 7 柱，按日期升序且今天在最后', trendBefore.bars.length === 7 && trendBefore.bars[6].day === TODAY && trendBefore.bars[6].today && trendBefore.bars[0].day === daysAgoYMD(6), trendBefore.bars.map(function (b) { return b.day.slice(5) + ':' + b.total; }).join(' '));
check('7 天窗口：今天 2（已删不计）、昨天 15、2 天前 12、4 天前 6，其余 0；8 天前不计', trendBefore.bars.map(function (b) { return b.total; }).join(',') === '0,0,6,0,12,15,2', trendBefore.bars.map(function (b) { return b.total; }).join(','));
check('今天已记 1 轮 · 2 次；基线=往日有记录 3 天日均 11（不含今天）', trendBefore.head.indexOf('今天已记 1 轮 · 2 次') >= 0 && trendBefore.head.indexOf('近 7 天有记录的 3 天日均 11 次') >= 0, trendBefore.head);
check('柱高按近 7 天最高日（15）归一：昨天 100%、今天 13%、0 次无柱', trendBefore.bars[5].fill === '100%' && trendBefore.bars[6].fill === '13%' && trendBefore.bars[0].fill === '0%' && trendBefore.bars[2].fill === '40%', trendBefore.bars.map(function (b) { return b.total + ':' + b.fill; }).join(' '));
check('趋势注明只和自己比不套统一门槛，且不写绝对次数门槛', trendBefore.note.indexOf('只和自己平日比，不套统一门槛') >= 0 && !/[<＜]\s*4|[<＜]\s*10/.test(trendBefore.note), trendBefore.note);
check('趋势图 role=img 且 aria-label 含每日次数', trendBefore.role === 'img' && trendBefore.aria.indexOf('近 7 天每日胎动次数') >= 0 && trendBefore.aria.indexOf('今天 2 次') >= 0, trendBefore.aria);

const cardInfo = await page.evaluate(function () {
  const c = document.querySelector('.fetal-card');
  return {
    heading: String((document.querySelector('.page--log .sec-title') || {}).innerText || '').trim(),
    rule: String(c.querySelector('.fetal-card__rule').innerText || '').replace(/\s+/g, ' ').trim(),
    danger: String(c.querySelector('.note--danger').innerText || '').replace(/\s+/g, ' ').trim(),
    redline: '胎动较平日明显减少或长时间无胎动，立即就医，不用甜食或活动“刺激”后继续观察。',
    source: String((c.querySelector('.kcard__foot .src') || {}).innerText || '').trim(),
    foot: String(c.querySelector('.kcard__foot').innerText || '').replace(/\s+/g, ' ').trim(),
    chips: Array.prototype.slice.call(c.querySelectorAll('.fetal-opts .chip')).map(function (b) { return Math.round(b.getBoundingClientRect().height); }),
  };
});
check('记录页保留原红线文案与「依据」来源', cardInfo.danger === cardInfo.redline && cardInfo.source === '依据', cardInfo.danger + ' / ' + cardInfo.source);
check('记录页注明 5 分钟合并估算仅供参考、具体数法以产检医院为准', cardInfo.rule.indexOf('5 分钟内按 1 次估算') >= 0 && cardInfo.rule.indexOf('以产检医院要求为准') >= 0, cardInfo.rule);
check('记录页已记录轮数按全部有效事件计（5 条历史 + 今天 1 条 = 6 轮）', cardInfo.foot.indexOf('已记录 6 轮') >= 0, cardInfo.foot);
check('记录页时段/窗口选项高 ≥44px', cardInfo.chips.length === 6 && cardInfo.chips.every(function (h) { return h >= 44; }), cardInfo.chips.join(','));

const rowsBefore = await page.evaluate(function () {
  return Array.prototype.slice.call(document.querySelectorAll('.page--log [data-recent-row]')).map(function (r) { return String(r.innerText || '').replace(/\s+/g, ' ').trim(); });
});
const todayRow = rowsBefore.filter(function (r) { return r.indexOf('胎动 2 次') >= 0; })[0] || '';
const legRow = rowsBefore.filter(function (r) { return r.indexOf('胎动 10 次') >= 0; })[0] || '';
const oldRow = rowsBefore.filter(function (r) { return r.indexOf('胎动 5 次') >= 0; })[0] || '';
check('最近记录：今天一行带「晚上」时段；有效约 8 次的旧轮次带说明；只有 count 的旧格式行不带多余说明', todayRow.indexOf('晚上') >= 0 && legRow.indexOf('有效约 8 次') >= 0 && oldRow.length > 0 && oldRow.indexOf('补记') < 0 && oldRow.indexOf('有效约') < 0, [todayRow, legRow, oldRow].join(' || '));

/* 补记校验与成功 */
await clickBtnText(page, '.fetal-card', '补记一轮');
await waitHas(page, '[data-fetal-backfill]', 2000);
const bfInit = await page.evaluate(function () {
  return {
    date: document.querySelector('#fetal-bf-date').value,
    max: document.querySelector('#fetal-bf-date').getAttribute('max'),
    time: document.querySelector('#fetal-bf-time').value,
    count: document.querySelector('#fetal-bf-count').value,
  };
});
check('补记默认真实今天、时间默认当前、次数默认 1，日期上限为今天', bfInit.date === TODAY && bfInit.max === TODAY && /^\d\d:\d\d$/.test(bfInit.time) && bfInit.count === '1', JSON.stringify(bfInit));

await setInput(page, '#fetal-bf-count', '0');
await clickBtnText(page, '[data-fetal-backfill]', '保存补记');
const bfErr1 = await textOf(page, '[data-fetal-backfill] [role="alert"]');
const liveAfterErr1 = (await idbEvents(page, 'fetal_movement')).filter(function (e) { return !e.deletedAt; }).length;
check('补记次数 0 被拦下并提示 1–999，不落库', bfErr1.indexOf('请填 1–999 之间的次数') >= 0 && liveAfterErr1 === 6, bfErr1 + ' / ' + liveAfterErr1);
await setInput(page, '#fetal-bf-count', '7');
await setInput(page, '#fetal-bf-date', TOMORROW);
await clickBtnText(page, '[data-fetal-backfill]', '保存补记');
const bfErr2 = await textOf(page, '[data-fetal-backfill] [role="alert"]');
const liveAfterErr2 = (await idbEvents(page, 'fetal_movement')).filter(function (e) { return !e.deletedAt; }).length;
check('补记日期晚于今天被拦下，不落库', bfErr2.indexOf('补记日期不能晚于今天') >= 0 && liveAfterErr2 === 6, bfErr2 + ' / ' + liveAfterErr2);
await page.screenshot({ path: OUT + 'fetal-log-backfill-390.png' });

await setInput(page, '#fetal-bf-date', YESTERDAY);
await setInput(page, '#fetal-bf-time', '09:30');
await setInput(page, '#fetal-bf-count', '7');
await clickBtnText(page, '[data-fetal-backfill]', '保存补记');
await waitGone(page, '[data-fetal-backfill]', 2500);
await sleep(500);
const toastBf = await toastText(page);
const liveAfterBf = (await idbEvents(page, 'fetal_movement')).filter(function (e) { return !e.deletedAt; });
const bfEv = liveAfterBf.filter(function (e) { return e.payload && e.payload.backfill; })[0];
check('补记保存成功：提示条「胎动 · 7 次」、面板收起', toastBf.indexOf('胎动 · 7 次') >= 0 && (await page.evaluate(function () { return !document.querySelector('[data-fetal-backfill]'); })), toastBf);
check(
  '补记写入昨天 09:30、payload={count:7, period:morning, backfill:true}、无 endAt/不写 effective',
  !!bfEv && bfEv.at === YESTERDAY + 'T09:30' && bfEv.payload.count === 7 && bfEv.payload.period === 'morning' && bfEv.payload.backfill === true && bfEv.payload.effective === undefined && !bfEv.endAt,
  bfEv ? JSON.stringify(bfEv) : 'null'
);

const trendAfter = await page.evaluate(function () {
  const t = document.querySelector('[data-fetal-trend]');
  const bars = Array.prototype.slice.call(t.querySelectorAll('[data-fetal-day]')).map(function (b) {
    return { total: Number(b.getAttribute('data-fetal-total')), fill: (function () { const f = b.querySelector('.fetal-bar__fill'); return f ? f.style.height : '0%'; })() };
  });
  return {
    head: String(t.querySelector('.fetal-trend__head').innerText || '').replace(/\s+/g, ' ').trim(),
    totals: bars.map(function (b) { return b.total; }).join(','),
    fills: bars.map(function (b) { return b.total + ':' + b.fill; }).join(' '),
    aria: t.querySelector('.fetal-bars').getAttribute('aria-label'),
  };
});
check('补记后趋势更新：昨天 22、基线 3 天日均 13，柱高按 22 归一', trendAfter.totals === '0,0,6,0,12,22,2' && trendAfter.head.indexOf('近 7 天有记录的 3 天日均 13 次') >= 0 && trendAfter.fills === '0:0% 0:0% 6:27% 0:0% 12:55% 22:100% 2:9%', trendAfter.totals + ' / ' + trendAfter.head + ' / ' + trendAfter.fills);
const rowsAfter = await page.evaluate(function () {
  return Array.prototype.slice.call(document.querySelectorAll('.page--log [data-recent-row]')).map(function (r) { return String(r.innerText || '').replace(/\s+/g, ' ').trim(); });
});
const bfRow = rowsAfter.filter(function (r) { return r.indexOf('胎动 7 次') >= 0; })[0] || '';
check('最近记录出现补记行（09:30 / 早上 / 补记）且旧的 8 天前记录被挤出前 6 条', bfRow.indexOf('09:30') >= 0 && bfRow.indexOf('早上') >= 0 && bfRow.indexOf('补记') >= 0 && rowsAfter.length === 6 && !rowsAfter.some(function (r) { return r.indexOf('胎动 30 次') >= 0; }), bfRow + ' / 共 ' + rowsAfter.length + ' 行');

/* 记录页内直接计数：与快捷共用草稿，跨 5 分钟有效次数上涨，清零后草稿不残留 */
await setClockOffset(page, 6 * 60 * 1000);
await clickBtnText(page, '.fetal-card', '记一次');
const logTap1 = await page.evaluate(function () {
  const c = document.querySelector('.fetal-card');
  return {
    count: String(c.querySelector('[data-fetal-count]').innerText || '').trim(),
    eff: String(c.querySelector('[data-fetal-effective]').innerText || '').trim(),
    elapsed: String(c.querySelector('[data-fetal-elapsed]').innerText || '').trim(),
  };
});
check('记录页点记一次：计数 1、有效约 1、自动计时', logTap1.count === '1' && logTap1.eff === '1' && clockSec(logTap1.elapsed) >= 0, JSON.stringify(logTap1));
await setClockOffset(page, 12 * 60 * 1000);
await clickBtnText(page, '.fetal-card', '记一次');
const logTap2 = await page.evaluate(function () {
  const c = document.querySelector('.fetal-card');
  return {
    count: String(c.querySelector('[data-fetal-count]').innerText || '').trim(),
    eff: String(c.querySelector('[data-fetal-effective]').innerText || '').trim(),
    elapsed: String(c.querySelector('[data-fetal-elapsed]').innerText || '').trim(),
  };
});
check('记录页间隔超 5 分钟再点：计数 2、有效约 2、计时跨 6 分钟', logTap2.count === '2' && logTap2.eff === '2' && clockSec(logTap2.elapsed) >= 360, JSON.stringify(logTap2));
await clickEl(page, '.fetal-card [data-fetal-window-btn="60"]');
await sleep(250);
const logWin = await page.evaluate(function () {
  const c = document.querySelector('.fetal-card');
  const w = c.querySelector('[data-fetal-window-state]');
  return { state: w ? w.getAttribute('data-fetal-window-state') : '', text: w ? String(w.innerText || '').trim() : '' };
});
check('记录页可选 1 小时窗口并显示剩余时间', logWin.state === 'counting' && /^\d{1,2}:\d{2}$/.test(logWin.text) && logWin.text !== '60:00', JSON.stringify(logWin));
await clickEl(page, '.fetal-card .quick-counter__minus');
await clickEl(page, '.fetal-card .quick-counter__minus');
await sleep(200);
const logZero = await page.evaluate(function () {
  const c = document.querySelector('.fetal-card');
  const save = Array.prototype.slice.call(c.querySelectorAll('button')).filter(function (b) { return String(b.innerText || '').indexOf('保存本轮') >= 0; })[0];
  return {
    count: String(c.querySelector('[data-fetal-count]').innerText || '').trim(),
    eff: String(c.querySelector('[data-fetal-effective]').innerText || '').trim(),
    saveDisabled: !!save && save.disabled,
  };
});
const storeZero = await storedFetal(page);
check('减到 0：保存禁用、有效约归零、localStorage 草稿被清掉', logZero.count === '0' && logZero.eff === '0' && logZero.saveDisabled && storeZero.length === 0, JSON.stringify(logZero) + ' / keys ' + storeZero.length);

/* =====================================================================
 * C. 两尺寸布局、热区与截图
 * ===================================================================== */
console.log('\n== C. 两尺寸布局与截图 ==');
await page.reload({ waitUntil: 'networkidle2' });
await passGate(page);
await page.waitForSelector('.page--log', { timeout: 15000 });
await sleep(400);
await clickBtnText(page, '.page--log', '胎动宫缩');
await sleep(400);
const layout390 = await page.evaluate(function () {
  const rect = function (el) {
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const card = document.querySelector('.fetal-card');
  const counterBtns = Array.prototype.slice.call(card.querySelectorAll('.quick-counter button')).map(rect);
  const chips = Array.prototype.slice.call(card.querySelectorAll('.fetal-opts .chip')).map(rect);
  const save = rect(card.querySelector('.quick-save'));
  const trend = rect(document.querySelector('[data-fetal-trend]'));
  const bars = Array.prototype.slice.call(document.querySelectorAll('[data-fetal-trend] [data-fetal-day]')).map(rect);
  return {
    vw: window.innerWidth,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    counterBtns: counterBtns,
    chips: chips,
    save: save,
    trend: trend,
    bars: bars,
    barsRightMax: Math.max.apply(null, bars.map(function (b) { return b.right; })),
    barsLeftMin: Math.min.apply(null, bars.map(function (b) { return b.left; })),
  };
});
check('390 记录页无横向溢出；加减按钮与保存按钮 ≥44px 高', layout390.overflowX <= 0 && layout390.vw === 390 && layout390.counterBtns.every(function (b) { return b.h >= 44 && b.w >= 44; }) && layout390.save.h >= 44, JSON.stringify({ overflow: layout390.overflowX, btns: layout390.counterBtns, save: layout390.save.h }));
check('390 趋势 7 柱都在卡片内、不挤出屏幕', layout390.bars.length === 7 && layout390.bars.every(function (b) { return b.w > 8 && b.left >= layout390.trend.left && b.right <= layout390.trend.right + 1; }) && layout390.barsRightMax <= 390, 'bars ' + layout390.barsLeftMin + '–' + layout390.barsRightMax + ' / trend ' + layout390.trend.left + '–' + layout390.trend.right);
await page.evaluate(function () {
  const t = document.querySelector('.fetal-card');
  if (t) t.scrollIntoView({ block: 'start' });
  window.scrollBy(0, -12);
});
await sleep(300);
await page.screenshot({ path: OUT + 'fetal-log-390.png' });
await page.evaluate(function () {
  const t = document.querySelector('[data-fetal-trend]');
  if (t) t.scrollIntoView({ block: 'center' });
});
await sleep(300);
await page.screenshot({ path: OUT + 'fetal-trend-390.png' });

/* 补记表单在 390 下不越界 */
await page.evaluate(function () {
  const t = document.querySelector('.fetal-card');
  if (t) t.scrollIntoView({ block: 'start' });
});
await clickBtnText(page, '.fetal-card', '补记一轮');
await waitHas(page, '[data-fetal-backfill]', 2000);
const bfLayout = await page.evaluate(function () {
  const root = document.querySelector('[data-fetal-backfill]');
  const rect = function (el) {
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height), w: Math.round(r.width) };
  };
  const inputs = Array.prototype.slice.call(root.querySelectorAll('input')).map(rect);
  const btn = rect(root.querySelector('.fetal-backfill__save'));
  return {
    vw: window.innerWidth,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    inputs: inputs,
    btn: btn,
    root: rect(root),
  };
});
check('390 补记表单输入框与保存按钮不越界、按钮 ≥44px 高', bfLayout.overflowX <= 0 && bfLayout.inputs.every(function (i) { return i.left >= 0 && i.right <= 390 && i.w >= 100; }) && bfLayout.btn.right <= 390 && bfLayout.btn.h >= 44, JSON.stringify(bfLayout));
await page.evaluate(function () {
  const t = document.querySelector('[data-fetal-backfill]');
  if (t) t.scrollIntoView({ block: 'center' });
});
await sleep(250);
await page.screenshot({ path: OUT + 'fetal-log-backfill-390.png' });
await clickBtnText(page, '.fetal-card', '收起补记');
await sleep(200);

/* 桌面 1280×900 */
await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
await page.reload({ waitUntil: 'networkidle2' });
await passGate(page);
await page.waitForSelector('.page--log', { timeout: 15000 });
await sleep(450);
await clickBtnText(page, '.page--log', '胎动宫缩');
await sleep(400);
const layout1280 = await page.evaluate(function () {
  const t = document.querySelector('[data-fetal-trend]');
  const card = document.querySelector('.fetal-card');
  const bars = Array.prototype.slice.call(t.querySelectorAll('[data-fetal-day]')).map(function (b) {
    const r = b.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  const r = t.getBoundingClientRect();
  return {
    vw: window.innerWidth,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    trend: { left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) },
    bars: bars,
    chips: Array.prototype.slice.call(card.querySelectorAll('.fetal-opts .chip')).map(function (b) { return Math.round(b.getBoundingClientRect().height); }),
  };
});
check('1280 记录页无横向溢出；趋势 7 柱等宽不溢出卡片；选项高 ≥44px', layout1280.overflowX <= 0 && layout1280.vw === 1280 && layout1280.bars.length === 7 && layout1280.bars.every(function (b) { return b.w >= 40 && b.h >= 60; }) && layout1280.trend.right <= 1280 && layout1280.chips.every(function (h) { return h >= 44; }), JSON.stringify(layout1280));
await page.evaluate(function () {
  const t = document.querySelector('.fetal-card');
  if (t) t.scrollIntoView({ block: 'start' });
  window.scrollBy(0, -12);
});
await sleep(300);
await page.screenshot({ path: OUT + 'fetal-log-1280.png' });

/* 收尾 */
await browser.close();
const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
if (errors.length) {
  console.log('\n页面错误：');
  errors.forEach(function (e) {
    console.log('  ' + e);
  });
}
if (bad.length || errors.length) process.exit(1);
