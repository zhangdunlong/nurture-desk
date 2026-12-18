#!/usr/bin/env node
/**
 * 暖橙改版验收：首页快捷记录 + 记录页 + 双端布局（2026-12-18）。
 *
 * 覆盖确认稿里最关键的动线：
 *   A. 390×844 孕期首页：阶段概览 210px → 四格快捷记录 → 下一步 → 今天已记，首屏不滚动可见；
 *      1280×900 桌面：三栏、短侧栏、右侧抽屉；换行宽度不横向溢出。
 *   B. 胎动：点一次「记一次」再「保存本轮」留在原页、今天已记 +1、提示条可撤销；
 *      收起保留计数、重新打开续接；保存后归零；防连点只落一条；Esc 关闭且焦点回到触发按钮。
 *   C. 宫缩：点开始才计时；收起后原页出现继续入口并接着算；取消清掉；结束写入时长；
 *      连点保存只写一条。
 *   D. 体重 / 血压：沿用 MetricForm 校验与保存；模拟落库失败保留输入并可重试，重试不重复。
 *   E. 记录页：底栏「记录」→ /timeline，上方快捷记录、下方按日期回看与筛选、添加待办。
 *   F. 产褥期四格、婴儿期四格：恶露 / 体温 / 心情 / 喂养，喂养 / 睡眠 / 尿便 / 宝宝体重，
 *      校验、选项与写入字段逐项核对（喂养保留方式、左右分钟、瓶喂量、含接、拍嗝、饥饿信号）。
 *   G. 多宝宝草稿隔离 + 预览日期不误写记录日期。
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

/** 打开首页第 N 个快捷面板（按 data-quick） */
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

/* =====================================================================
 * A. 390×844 孕期首页首屏 + 桌面 1280×900
 * ===================================================================== */
console.log('\n== A. 双端首页布局 ==');
const A = await freshPage({ width: 390, height: 844, mobile: true });
const page = A.page;

const home0 = await page.evaluate(function () {
  const rect = function (s) {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const order = ['.home-hero', '.home-quick', '.home-agenda', '.home-today']
    .map(function (s) {
      const r = rect(s);
      return r ? r.top : -1;
    });
  const cells = Array.prototype.slice.call(document.querySelectorAll('[data-quick-bar] .quick-action')).map(function (b) {
    const r = b.getBoundingClientRect();
    return {
      kind: b.getAttribute('data-quick'),
      label: String(b.innerText || '').replace(/\s+/g, ' ').trim(),
      w: Math.round(r.width),
      h: Math.round(r.height),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
    };
  });
  const links = Array.prototype.slice.call(document.querySelectorAll('.page--home .box-link')).map(function (b) {
    const r = b.getBoundingClientRect();
    return { t: String(b.innerText || '').replace(/\s+/g, ' ').trim(), h: Math.round(r.height), w: Math.round(r.width) };
  }).filter(function (l) { return l.w > 0; });
  const tab = Array.prototype.slice.call(document.querySelectorAll('.tabbar .tab')).map(function (b) {
    return String(b.innerText || '').replace(/\s+/g, ' ').trim();
  });
  const weekSlot = rect('.home-week-slot');
  return {
    vw: window.innerWidth,
    vh: window.innerHeight,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    h1: document.querySelectorAll('h1').length,
    h1Text: document.querySelector('.page--home h1') ? String(document.querySelector('.page--home h1').innerText).trim() : '',
    hero: rect('.home-hero .hero'),
    order: order,
    quick: rect('.quick-actions'),
    cells: cells,
    agenda: rect('.home-agenda'),
    nextCard: rect('.next-card'),
    nextText: String((document.querySelector('.next-card') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    nextDate: rect('.next-card__date'),
    today: rect('.home-today'),
    todayText: String((document.querySelector('.home-today') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    todayRows: document.querySelectorAll('[data-today-row]').length,
    todayEmpty: !!document.querySelector('[data-today-empty="1"]'),
    firstLink: !!document.querySelector('[data-today-first="1"]'),
    links: links,
    tab: tab,
    weekSlot: weekSlot,
    moreRow: rect('[data-baby-all]'),
    heroLabel: String((document.querySelector('.hero__label') || {}).innerText || '').trim(),
    quickHead: rect('.home-quick .home-box__head'),
    bodyH: document.body.scrollHeight,
  };
});

check('手机 390 首页无横向溢出', home0.overflowX <= 0 && home0.vw === 390, home0.vw + ' / overflow ' + home0.overflowX);
check('手机首页唯一 h1 且为问候语', home0.h1 === 1 && home0.h1Text.length > 0, home0.h1Text);
check(
  '手机首页顺序：阶段概览 → 快捷记录 → 下一步 → 今天已记',
  home0.order[0] >= 0 && home0.order[0] < home0.order[1] && home0.order[1] < home0.order[2] && home0.order[2] < home0.order[3],
  JSON.stringify(home0.order)
);
check('手机孕期阶段概览卡高约 210px（改前 469px）', home0.hero && home0.hero.h >= 180 && home0.hero.h <= 235, home0.hero ? home0.hero.h + 'px' : 'null');
check('阶段概览标注孕期阶段', home0.heroLabel.indexOf('孕期') >= 0, home0.heroLabel);
check('快捷记录四格在首屏靠上（目标 ~336px，改前 903px）', home0.quick && home0.quick.top >= 300 && home0.quick.top <= 345, home0.quick ? home0.quick.top + 'px' : 'null');
check(
  '快捷四格为 胎动 / 宫缩 / 体重 / 血压，各约 84×77',
  home0.cells.length === 4 &&
    home0.cells.map(function (c) { return c.kind; }).join(',') === 'fetal,contraction,weight,bp' &&
    home0.cells.every(function (c) { return c.w >= 78 && c.w <= 90 && c.h >= 72 && c.h <= 82; }) &&
    home0.cells.every(function (c) { return c.bottom <= 844; }),
  home0.cells.map(function (c) { return c.kind + ':' + c.w + '×' + c.h + '@' + c.top; }).join(' ')
);
check('四项快捷按钮触控区均 ≥44px', home0.cells.every(function (c) { return c.w >= 44 && c.h >= 44; }));
check('「下一步」整项在首屏内可见（顶部目标 ~475px）', home0.agenda && home0.agenda.top <= 485 && home0.nextCard && home0.nextCard.top <= 495 && home0.nextCard.bottom <= 844, home0.agenda ? home0.agenda.top + ' / 卡片 ' + home0.nextCard.top + '–' + home0.nextCard.bottom : 'null');
check('「下一步」有真实内容（检查窗口/预约/任务，不是空壳）', home0.nextText.length > 8 && /检查|复查|任务|预约|窗口/.test(home0.nextText), home0.nextText.slice(0, 46));
check('「今天已记」在首屏内（不滚动可见）', home0.today && home0.today.top < 844 && home0.today.bottom <= 844, home0.today ? home0.today.top + '–' + home0.today.bottom : 'null');
check('空数据时「今天已记」给空态与「记第一条」入口', home0.todayEmpty && home0.firstLink && home0.todayRows === 0 && home0.todayText.indexOf('今天还没有记录') >= 0, home0.todayText);
check('手机隐藏桌面右栏周信息卡（不占首屏）', home0.weekSlot === null || home0.weekSlot.h === 0, JSON.stringify(home0.weekSlot));
check('阶段概览底部「宝宝这一周」入口行高度 ≥44px', home0.moreRow && home0.moreRow.h >= 44, home0.moreRow ? home0.moreRow.h + 'px' : 'null');
check('底栏默认四格（首页 / 记录 / 功能 / 我的）', home0.tab.length === 4 && home0.tab.join('|') === '首页|记录|功能|我的', home0.tab.join('|'));
check('卡片右上角「查看全部」等文字链接触控区 ≥44px', home0.links.length >= 2 && home0.links.every(function (l) { return l.h >= 44; }), home0.links.map(function (l) { return l.t + ':' + l.h; }).join(' '));
await page.screenshot({ path: OUT + 'home-after-390.png' });
await page.screenshot({ path: OUT + 'home-after-390-full.png', fullPage: true });

/* ---- 桌面 1280×900 ---- */
await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
await sleep(600);
const desk = await page.evaluate(function () {
  const rect = function (s) {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const sb = document.querySelector('.sidebar');
  return {
    vw: window.innerWidth,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    hero: rect('.home-hero .hero'),
    quick: rect('.quick-actions'),
    quickCells: Array.prototype.slice.call(document.querySelectorAll('[data-quick-bar] .quick-action')).map(function (b) { return Math.round(b.getBoundingClientRect().height); }),
    agenda: rect('.home-agenda'),
    nextCard: rect('.next-card'),
    today: rect('.home-today'),
    weekSlot: rect('.home-week-slot'),
    weekText: String((document.querySelector('.home-week-slot') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    sidebar: sb ? { top: Math.round(sb.getBoundingClientRect().top), bottom: Math.round(sb.getBoundingClientRect().bottom), h: Math.round(sb.getBoundingClientRect().height), w: Math.round(sb.getBoundingClientRect().width), scrollH: sb.scrollHeight } : null,
    sideGroups: Array.prototype.slice.call(document.querySelectorAll('.sidebar__group')).map(function (g) { return String(g.innerText).trim(); }),
    sideItems: document.querySelectorAll('.sidebar__item').length,
    bodyH: document.body.scrollHeight,
    h1: document.querySelectorAll('h1').length,
  };
});
check('桌面 1280 无横向溢出', desk.overflowX <= 0 && desk.vw === 1280, desk.vw + ' / overflow ' + desk.overflowX);
check('桌面侧栏内容在 900px 内放下（改前 2681px 长列表）', desk.sidebar && desk.sidebar.top === 0 && desk.sidebar.bottom <= 900 && desk.sidebar.scrollH <= 901 && desk.sidebar.w >= 200, desk.sidebar ? desk.sidebar.w + 'px 宽 · 高 ' + desk.sidebar.h + ' · scrollH ' + desk.sidebar.scrollH : 'null');
check('桌面侧栏只有 工作台 / 常用工具 + 就医红线', desk.sideGroups.join('/') === '工作台/常用工具' && desk.sideItems <= 9, desk.sideGroups.join('/') + ' · ' + desk.sideItems + ' 项');
check('桌面三栏：左侧栏、中栏概览与快捷、右栏下一步与本周', desk.hero && desk.agenda && desk.hero.left > 200 && desk.agenda.left >= desk.hero.right - 2, JSON.stringify({ hero: desk.hero, agenda: desk.agenda }));
check('桌面快捷四格 ≥ 90px 高（目标 97）', desk.quickCells.length === 4 && desk.quickCells.every(function (h) { return h >= 90; }), desk.quickCells.join(','));
check('桌面首屏可见概览、快捷、下一步、今天已记与本周信息', desk.quick.top < 560 && desk.nextCard.bottom < 640 && desk.today.top < 650 && desk.weekSlot && desk.weekSlot.h > 80, [desk.quick.top, desk.nextCard.bottom, desk.today.top, desk.weekSlot && desk.weekSlot.top].join(' / '));
check('桌面右栏「本周信息」有「宝宝这一周」摘要卡', desk.weekSlot && desk.weekSlot.h > 80 && desk.weekText.indexOf('宝宝这一周') >= 0 && /相当于.+那么大/.test(desk.weekText), desk.weekText.slice(0, 50));
check('桌面唯一 h1', desk.h1 === 1, String(desk.h1));
await page.screenshot({ path: OUT + 'home-after-1280.png' });

/* 桌面从右侧打开抽屉 */
await openQuick(page, 'fetal');
const drawer = await page.evaluate(function () {
  const sh = document.querySelector('[data-sheet="1"]');
  if (!sh) return null;
  const r = sh.getBoundingClientRect();
  const cs = getComputedStyle(sh);
  return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height), transform: cs.transform };
});
check(
  '桌面快捷记录从右侧抽屉打开（贴右、整高、约 420 宽）',
  drawer && drawer.right === 1280 && drawer.top === 0 && drawer.bottom === 900 && drawer.w >= 400 && drawer.w <= 440 && drawer.left >= 820,
  JSON.stringify(drawer)
);
await page.screenshot({ path: OUT + 'home-after-1280-sheet.png' });
await page.keyboard.press('Escape');
check('Esc 关闭桌面抽屉', await waitGone(page, '[data-sheet="1"]', 2200));
await sleep(220);
const focusBackDesk = await page.evaluate(function () {
  const a = document.activeElement;
  return a ? a.getAttribute('data-quick') : null;
});
check('关闭后焦点回到触发按钮（桌面）', focusBackDesk === 'fetal', String(focusBackDesk));

/* 换回手机 */
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await sleep(450);

/* =====================================================================
 * B. 胎动：点一次 → 保存本轮 → 撤销 / 草稿 / 连点
 * ===================================================================== */
console.log('\n== B. 胎动计数 ==');
const beforeSave = { hash: await page.evaluate(function () { return window.location.hash; }), scroll: await page.evaluate(function () { return window.scrollY; }) };
await openQuick(page, 'fetal');
check('胎动面板标题与对象说明写清孕期妈妈', (await page.evaluate(function () { return document.querySelector('[data-quick-panel="fetal"]').getBoundingClientRect().top >= 0; })) && (await textOf(page, '.sheet__title')) === '胎动计数', await textOf(page, '.sheet__title'));
check('初始计数 0，保存本轮不可点', (await textOf(page, '[data-fetal-count]')) === '0' && (await page.evaluate(function () { const b = Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="fetal"] button')).filter(function (x) { return String(x.innerText || '').indexOf('保存本轮') >= 0; })[0]; return !!b && b.disabled; })));
check('零次时减号禁用', await page.evaluate(function () { const b = document.querySelector('.quick-counter__minus'); return !!b && b.disabled; }));
await clickBtnText(page, '[data-quick-panel="fetal"]', '记一次');
check('点一次「记一次」计数变 1', (await textOf(page, '[data-fetal-count]')) === '1', await textOf(page, '[data-fetal-count]'));
await clickBtnText(page, '[data-quick-panel="fetal"]', '保存本轮');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(350);
const afterFetal = {
  hash: await page.evaluate(function () { return window.location.hash; }),
  scroll: await page.evaluate(function () { return window.scrollY; }),
  count: await attr(page, '[data-today-count]', 'data-today-count'),
  toast: await toastText(page),
  rows: await page.evaluate(function () { return Array.prototype.slice.call(document.querySelectorAll('[data-today-row]')).map(function (r) { return String(r.innerText || '').replace(/\s+/g, ' ').trim(); }); }),
  sheet: await page.evaluate(function () { return !!document.querySelector('[data-sheet="1"]'); }),
};
check('保存后仍留在首页原路由、滚动位置不变', afterFetal.sheet === false && afterFetal.hash === beforeSave.hash && Math.abs(afterFetal.scroll - beforeSave.scroll) <= 2, JSON.stringify(beforeSave) + ' → ' + JSON.stringify({ hash: afterFetal.hash, scroll: afterFetal.scroll }));
check('保存后「今天已记」+1 且最近记录出现胎动', afterFetal.count === '1' && afterFetal.rows.length >= 1 && afterFetal.rows[0].indexOf('胎动') >= 0, afterFetal.count + ' 条 · ' + (afterFetal.rows[0] || ''));
check('保存提示条写清胎动次数且带「撤销」', afterFetal.toast.indexOf('胎动 · 1 次') >= 0 && afterFetal.toast.indexOf('撤销') >= 0, afterFetal.toast);
await page.screenshot({ path: OUT + 'home-after-390-saved.png' });
const actCls = await page.evaluate(function () { return !!document.querySelector('.toast .toast__act'); });
check('提示条撤销是可点按钮', actCls === true);
await clickEl(page, '.toast .toast__act');
await sleep(650);
const afterUndo = {
  count: await attr(page, '[data-today-count]', 'data-today-count'),
  empty: await page.evaluate(function () { return !!document.querySelector('[data-today-empty="1"]'); }),
  live: (await idbEvents(page, 'fetal_movement')).filter(function (e) { return !e.deletedAt; }).length,
};
check('提示条撤销后今天已记回到 0、记录进回收站不再存活', afterUndo.count === '0' && afterUndo.empty && afterUndo.live === 0, JSON.stringify(afterUndo));

/* 草稿续接 + 连点 */
await openQuick(page, 'fetal');
await clickBtnText(page, '[data-quick-panel="fetal"]', '记一次');
await clickBtnText(page, '[data-quick-panel="fetal"]', '记一次');
check('连续点两次记一次，计数为 2', (await textOf(page, '[data-fetal-count]')) === '2');
await closeSheetByX(page);
const resume1 = await page.evaluate(function () {
  const r = document.querySelector('[data-quick-resume="fetal"]');
  return r ? String(r.innerText || '').replace(/\s+/g, ' ').trim() : '';
});
check('收起面板后原页出现胎动继续入口（2 次），未保存不计数', resume1.indexOf('2') >= 0 && resume1.indexOf('胎动') >= 0 && (await attr(page, '[data-today-count]', 'data-today-count')) === '0', resume1);
await clickEl(page, '[data-quick-resume="fetal"]');
await waitHas(page, '[data-quick-panel="fetal"]', 2000);
await sleep(350);
check('从继续入口打开续接原计数 2', (await textOf(page, '[data-fetal-count]')) === '2', await textOf(page, '[data-fetal-count]'));
/* 同步连点两次保存：锁 ref 只放一条 */
await page.evaluate(function () {
  const b = Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="fetal"] button')).filter(function (x) {
    return String(x.innerText || '').indexOf('保存本轮') >= 0;
  })[0];
  if (b) {
    b.click();
    b.click();
  }
});
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(650);
const fetalEvs = (await idbEvents(page, 'fetal_movement')).filter(function (e) { return !e.deletedAt; });
check('连点保存只落一条，且次数为 2', fetalEvs.length === 1 && fetalEvs[0].payload.count === 2, JSON.stringify(fetalEvs.map(function (e) { return e.payload; })));
check('保存后草稿归零、继续入口消失、今天已记 +1', (await attr(page, '[data-today-count]', 'data-today-count')) === '1' && (await page.evaluate(function () { return !document.querySelector('[data-quick-resume="fetal"]'); })), await attr(page, '[data-today-count]', 'data-today-count'));
await openQuick(page, 'fetal');
check('保存后再次打开胎动计数从 0 开始', (await textOf(page, '[data-fetal-count]')) === '0', await textOf(page, '[data-fetal-count]'));
await page.keyboard.press('Escape');
await waitGone(page, '[data-sheet="1"]', 2200);
await sleep(220);
const focusBack = await page.evaluate(function () {
  const a = document.activeElement;
  return a ? a.getAttribute('data-quick') : null;
});
check('Esc 关闭手机面板后焦点回到胎动按钮', focusBack === 'fetal', String(focusBack));

/* =====================================================================
 * C. 宫缩计时
 * ===================================================================== */
console.log('\n== C. 宫缩计时 ==');
await page.evaluate(function () { window.scrollTo(0, 0); });
await openQuick(page, 'contraction');
check('宫缩空闲态显示开始计时，未点不计时', (await textOf(page, '[data-contraction-elapsed]')) === '00:00' && (await page.evaluate(function () { return !!Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="contraction"] button')).filter(function (x) { return String(x.innerText || '').indexOf('开始计时') >= 0; })[0]; })));
await clickBtnText(page, '[data-quick-panel="contraction"]', '开始计时');
await sleep(1150);
const running1 = await textOf(page, '[data-contraction-elapsed]');
check('点开始后计时走动（约 1 秒）', running1 !== '00:00', running1);
await closeSheetByX(page);
const resumeC = await page.evaluate(function () {
  const r = document.querySelector('[data-quick-resume="contraction"]');
  return r ? { text: String(r.innerText || '').replace(/\s+/g, ' ').trim(), el: (r.querySelector('[data-resume-elapsed]') || {}).innerText || '' } : null;
});
check('收起后宫缩计时继续，原页出现继续入口', !!resumeC && /^\d\d:\d\d$/.test(resumeC.el), JSON.stringify(resumeC));
await sleep(1200);
await clickEl(page, '[data-quick-resume="contraction"]');
await waitHas(page, '[data-quick-panel="contraction"]', 2000);
await sleep(350);
const elapsedReopen = await textOf(page, '[data-contraction-elapsed]');
function toSec(s) {
  const p = String(s).split(':').map(Number);
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
}
check('重新打开按真实开始时刻续算（不是从 00:00 重来）', toSec(elapsedReopen) >= 2, elapsedReopen);
await clickBtnText(page, '[data-quick-panel="contraction"]', '取消本次计时');
await sleep(200);
check('取消本次计时回到空闲态', (await textOf(page, '[data-contraction-elapsed]')) === '00:00' && (await page.evaluate(function () { const b = document.querySelector('[data-quick-resume="contraction"]'); return !b; })));
await closeSheetByX(page);
check('取消后原页继续入口消失，库里没有宫缩记录', (await page.evaluate(function () { return !document.querySelector('[data-quick-resume="contraction"]'); })) && (await idbEvents(page, 'contraction')).filter(function (e) { return !e.deletedAt; }).length === 0);

await openQuick(page, 'contraction');
await clickBtnText(page, '[data-quick-panel="contraction"]', '开始计时');
await sleep(1150);
await clickBtnText(page, '[data-quick-panel="contraction"]', '结束并记录');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(500);
const conEvs1 = (await idbEvents(page, 'contraction')).filter(function (e) { return !e.deletedAt; });
const toastC = await toastText(page);
check('结束并记录写入宫缩，提示条有宫缩时长', conEvs1.length === 1 && conEvs1[0].payload.durationSec >= 1 && toastC.indexOf('宫缩 ·') >= 0, (conEvs1[0] ? JSON.stringify(conEvs1[0].payload) : '') + ' / ' + toastC);
check('宫缩事件同时写入起始时刻与结束时刻', !!conEvs1[0].at && !!conEvs1[0].endAt && new Date(conEvs1[0].endAt).getTime() >= new Date(conEvs1[0].at).getTime(), conEvs1[0] ? conEvs1[0].at + ' → ' + conEvs1[0].endAt : '');

/* 再记一次 + 同步连点结束 */
await openQuick(page, 'contraction');
await clickBtnText(page, '[data-quick-panel="contraction"]', '开始计时');
await sleep(1050);
await page.evaluate(function () {
  const b = Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="contraction"] button')).filter(function (x) {
    return String(x.innerText || '').indexOf('结束并记录') >= 0;
  })[0];
  if (b) {
    b.click();
    b.click();
  }
});
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(550);
const conEvs2 = (await idbEvents(page, 'contraction')).filter(function (e) { return !e.deletedAt; });
check('宫缩连点结束只写一条，共 2 条', conEvs2.length === 2, String(conEvs2.length));
check('两次宫缩间隔不足 1 分钟不写间隔（同一时段不误算）', conEvs2.length === 2 && conEvs2[1].payload.gapMin === undefined, JSON.stringify(conEvs2.map(function (e) { return e.payload; })));

/* =====================================================================
 * D. 体重 / 血压：校验、保存、失败保留重试
 * ===================================================================== */
console.log('\n== D. 体重 / 血压 ==');
await openQuick(page, 'weight');
check('体重面板沿用体征表单（标题记一次体重、单位 kg）', (await textOf(page, '.sheet__title')) === '记一次体重');
const wBtn0 = await page.evaluate(function () {
  const b = Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="weight"] button')).filter(function (x) { return String(x.innerText || '').trim() === '保存'; })[0];
  return b ? { disabled: b.disabled } : null;
});
check('体重为空时保存按钮不可点', wBtn0 && wBtn0.disabled === true, JSON.stringify(wBtn0));
await setInput(page, '#vital-w', '62.4');
await clickBtnText(page, '[data-quick-panel="weight"]', '保存');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(400);
const weightEvs1 = (await idbEvents(page, 'metric')).filter(function (e) { return !e.deletedAt && e.payload.kind === 'weight'; });
check('体重保存写入 metric weight 62.4 且日期为真实今天', weightEvs1.length === 1 && weightEvs1[0].payload.value === 62.4 && weightEvs1[0].at.slice(0, 10) === TODAY && (await toastText(page)).indexOf('体重 · 62.4 kg') >= 0, (weightEvs1[0] ? JSON.stringify(weightEvs1[0].payload) + ' @ ' + weightEvs1[0].at : '') + ' / ' + (await toastText(page)));

await openQuick(page, 'bp');
await setInput(page, '[data-quick-panel="bp"] input[aria-label="收缩压"]', '80');
await setInput(page, '[data-quick-panel="bp"] input[aria-label="舒张压"]', '120');
const bpWarn = await textOf(page, '[data-quick-panel="bp"] .note--warn');
check('血压收缩压 ≤ 舒张压给提示（不拦保存）', bpWarn.indexOf('收缩压通常高于舒张压') >= 0, bpWarn);
await setInput(page, '[data-quick-panel="bp"] input[aria-label="收缩压"]', '118');
await setInput(page, '[data-quick-panel="bp"] input[aria-label="舒张压"]', '76');
await clickBtnText(page, '[data-quick-panel="bp"]', '保存');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(400);
const bpEvs = (await idbEvents(page, 'metric')).filter(function (e) { return !e.deletedAt && e.payload.kind === 'bp'; });
check('血压保存写入 118/76 并给出提示条', bpEvs.length === 1 && bpEvs[0].payload.sys === 118 && bpEvs[0].payload.dia === 76 && (await toastText(page)).indexOf('血压 · 118/76 mmHg') >= 0, JSON.stringify(bpEvs.map(function (e) { return e.payload; })) + ' / ' + (await toastText(page)));

/* 失败保留输入 + 重试不重复 */
const cntBeforeFail = Number(await attr(page, '[data-today-count]', 'data-today-count'));
await openQuick(page, 'weight');
await setInput(page, '#vital-w', '63');
await page.evaluate(function () {
  window.__origPut = IDBObjectStore.prototype.put;
  window.__failOnce = false;
  IDBObjectStore.prototype.put = function () {
    if (!window.__failOnce && this.name === 'events') {
      window.__failOnce = true;
      throw new Error('simulated idb failure');
    }
    return window.__origPut.apply(this, arguments);
  };
});
await clickBtnText(page, '[data-quick-panel="weight"]', '保存');
await sleep(700);
const failState = {
  sheet: await page.evaluate(function () { return !!document.querySelector('[data-sheet="1"]'); }),
  alert: await textOf(page, '[data-quick-panel="weight"] [role="alert"]'),
  input: await page.evaluate(function () { const el = document.querySelector('#vital-w'); return el ? el.value : ''; }),
  count: await attr(page, '[data-today-count]', 'data-today-count'),
  live: (await idbEvents(page, 'metric')).filter(function (e) { return !e.deletedAt && e.payload.kind === 'weight' && e.payload.value === 63; }).length,
};
check('落库失败时面板不关、输入还在、提示可重试', failState.sheet === true && failState.input === '63' && failState.alert.indexOf('保存没有成功') >= 0, JSON.stringify(failState));
check('失败时首页计数与库都没有多出这条（乐观写入已撤回）', failState.count === String(cntBeforeFail) && failState.live === 0, failState.count + ' / ' + failState.live);
await page.screenshot({ path: OUT + 'home-after-390-retry.png' });
await clickBtnText(page, '[data-quick-panel="weight"]', '保存');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(450);
const weightEvs2 = (await idbEvents(page, 'metric')).filter(function (e) { return !e.deletedAt && e.payload.kind === 'weight' && e.payload.value === 63; });
check('重试保存成功且只写入一条 63 kg', weightEvs2.length === 1 && (await attr(page, '[data-today-count]', 'data-today-count')) === String(cntBeforeFail + 1), String(weightEvs2.length) + ' / 今天 ' + (await attr(page, '[data-today-count]', 'data-today-count')));
await page.evaluate(function () {
  IDBObjectStore.prototype.put = window.__origPut;
  delete window.__origPut;
  delete window.__failOnce;
});

/* =====================================================================
 * E. 记录页：底栏「记录」、快捷记录、按日期回看、筛选、待办
 * ===================================================================== */
console.log('\n== E. 记录页 ==');
await clickEl(page, '[data-tab-id="timeline"]');
await sleep(650);
const tl0 = {
  hash: await page.evaluate(function () { return window.location.hash; }),
  quick: await page.evaluate(function () { return !!document.querySelector('[data-tl-quick]'); }),
  cells: await page.evaluate(function () { return Array.prototype.slice.call(document.querySelectorAll('[data-tl-quick] .quick-action')).map(function (b) { return b.getAttribute('data-quick'); }); }),
  groups: await page.evaluate(function () { return Array.prototype.slice.call(document.querySelectorAll('[data-tl-date]')).map(function (g) { return { date: g.getAttribute('data-tl-date'), text: String(g.innerText || '').replace(/\s+/g, ' ').trim() }; }); }),
  overflowX: await page.evaluate(function () { return document.documentElement.scrollWidth - document.documentElement.clientWidth; }),
};
check('底栏「记录」进入 /timeline（不是孕期记录页）', tl0.hash === '#/timeline' && tl0.quick, tl0.hash);
check('记录页上方有快捷记录四格（继续记录入口）', tl0.cells.length === 4 && tl0.cells.join(',') === 'fetal,contraction,weight,bp', tl0.cells.join(','));
check('记录按日期分组回看，今天组含刚才保存的胎动/宫缩/体重/血压', tl0.groups.length >= 1 && tl0.groups[0].date === TODAY && /胎动/.test(tl0.groups[0].text) && /宫缩/.test(tl0.groups[0].text) && /62.4/.test(tl0.groups[0].text) && /118\/76/.test(tl0.groups[0].text), tl0.groups[0] ? tl0.groups[0].text.slice(0, 90) : 'no groups');
check('记录页手机无横向溢出', tl0.overflowX <= 0, String(tl0.overflowX));
check('记录页有「添加待办」文字入口', await page.evaluate(function () { const b = document.querySelector('[data-tl-todo-add]'); return !!b && String(b.innerText || '').indexOf('添加待办') >= 0; }));
await page.screenshot({ path: OUT + 'timeline-after-390.png' });

/* 筛选 */
await clickBtnText(page, '.page--timeline .chips', '宫缩');
await sleep(350);
const flt = await page.evaluate(function () {
  const items = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
  return { n: items.length, text: items.map(function (i) { return String(i.innerText || '').replace(/\s+/g, ' ').trim(); }).join(' | ') };
});
check('筛选「宫缩」只剩宫缩记录', flt.n === 2 && flt.text.indexOf('宫缩') >= 0 && flt.text.indexOf('胎动') < 0, flt.n + ' 条 · ' + flt.text.slice(0, 60));
await clickBtnText(page, '.page--timeline .chips', '全部');
await sleep(300);

/* 记录页继续记录：从时间轴打开体重保存一条 */
await clickEl(page, '[data-tl-quick] [data-quick="weight"]');
await waitHas(page, '[data-quick-panel="weight"]', 2000);
await sleep(350);
await setInput(page, '#vital-w', '64.1');
await clickBtnText(page, '[data-quick-panel="weight"]', '保存');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(500);
const tlAfterQuick = await page.evaluate(function () {
  return {
    hash: window.location.hash,
    all: String(document.body.innerText || ''),
    top: String((document.querySelector('[data-tl-date]') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
  };
});
check('记录页保存后留在记录页，新记录 64.1 出现在今天组顶部', tlAfterQuick.hash === '#/timeline' && tlAfterQuick.top.indexOf('64.1') >= 0, tlAfterQuick.hash + ' · ' + tlAfterQuick.top.slice(0, 70));

/* 添加待办 */
await clickEl(page, '[data-tl-todo-add]');
await waitHas(page, '#todo-title', 2000);
await sleep(300);
await setInput(page, '#todo-title', '预约小排畸超声');
await clickBtnText(page, '[data-sheet="1"]', '保存');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(450);
const todoEvs = (await idbEvents(page, 'todo')).filter(function (e) { return !e.deletedAt; });
check('记录页新增待办落库并出现在时间轴', todoEvs.length === 1 && todoEvs[0].payload.title === '预约小排畸超声' && (await textOf(page, '.page--timeline')).indexOf('预约小排畸超声') >= 0, JSON.stringify(todoEvs.map(function (e) { return e.payload; })));

/* =====================================================================
 * F. 首页：今天已记条数（手机 2 条、桌面 3 条）+ 查看全部 + 点击回记录页
 * ===================================================================== */
console.log('\n== F. 今天已记与回看 ==');
await clickEl(page, '[data-tab-id="home"]');
await sleep(650);
const homeAfter = await page.evaluate(function () {
  return {
    hash: window.location.hash,
    count: document.querySelector('[data-today-count]') ? document.querySelector('[data-today-count]').getAttribute('data-today-count') : '',
    rows: Array.prototype.slice.call(document.querySelectorAll('[data-today-row]')).filter(function (r) { return getComputedStyle(r).display !== 'none' && r.getBoundingClientRect().height > 0; }).map(function (r) { return String(r.innerText || '').replace(/\s+/g, ' ').trim(); }),
    allLink: !!document.querySelector('[data-today-all="1"]'),
    todoText: String((document.querySelector('.home-todo') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
  };
});
const totalToday = Number(homeAfter.count);
check('保存后首页今天已记总数同步（含记录页保存的 64.1 与待办未计入记录）', totalToday >= 6, homeAfter.count);
check('手机今天已记最多显示最近 2 条 + 查看全部', homeAfter.rows.length === 2 && homeAfter.allLink, homeAfter.rows.length + ' 条 · ' + homeAfter.rows.join(' // ').slice(0, 90));
check('首页「今日待办」同步出现刚添加的待办', homeAfter.todoText.indexOf('预约小排畸超声') >= 0, homeAfter.todoText.slice(0, 60));
await clickEl(page, '[data-today-all="1"]');
await sleep(550);
check('点「查看全部」进入完整时间轴', (await page.evaluate(function () { return window.location.hash; })) === '#/timeline', await page.evaluate(function () { return window.location.hash; }));

/* 桌面最近 3 条 */
await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
await page.evaluate(function () { window.location.hash = '/'; });
await sleep(650);
const deskToday = await page.evaluate(function () {
  return {
    n: document.querySelectorAll('[data-today-row]').length,
    thirdShown: (function () {
      const r = document.querySelector('.today-row--third');
      return r ? getComputedStyle(r).display !== 'none' && r.getBoundingClientRect().height > 0 : false;
    })(),
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});
check('桌面今天已记显示最近 3 条', deskToday.n >= 3 && deskToday.thirdShown && deskToday.overflowX <= 0, deskToday.n + ' 条');
await page.screenshot({ path: OUT + 'home-after-1280-saved.png' });

/* 换行宽度：360 / 899 / 900 / 1179 / 1180 */
console.log('\n== G. 换行宽度与溢出 ==');
const widths = [
  [360, 780, true],
  [899, 800, false],
  [900, 800, false],
  [1179, 860, false],
  [1180, 860, false],
];
for (const w of widths) {
  await page.setViewport({ width: w[0], height: w[1], deviceScaleFactor: 1, isMobile: w[2], hasTouch: w[2] });
  await sleep(360);
  const m = await page.evaluate(function () {
    const rect = function (s) {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left) };
    };
    const grid = document.querySelector('.home-grid');
    const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0;
    const sb = document.querySelector('.sidebar');
    return {
      vw: window.innerWidth,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      cols: cols,
      sidebar: sb ? Math.round(sb.getBoundingClientRect().width) : 0,
      hero: rect('.home-hero .hero'),
      quick: rect('.quick-actions'),
      cells: Array.prototype.slice.call(document.querySelectorAll('[data-quick-bar] .quick-action')).map(function (b) { return Math.round(b.getBoundingClientRect().width); }),
      today: rect('.home-today'),
      sideScroll: sb ? sb.scrollHeight : 0,
    };
  });
  check(
    w[0] + 'px：无横向溢出、四格不挤扁（每格 ≥ 56）、主栏不被侧栏压没',
    m.overflowX <= 0 && m.vw === w[0] && m.cells.length === 4 && m.cells.every(function (x) { return x >= 56; }) && (!m.sidebar || m.hero.w >= 240),
    JSON.stringify(m)
  );
  if (w[0] === 360) await page.screenshot({ path: OUT + 'home-after-360.png' });
  if (w[0] === 899) await page.screenshot({ path: OUT + 'home-after-899.png' });
  if (w[0] === 900) await page.screenshot({ path: OUT + 'home-after-900.png' });
}
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await sleep(320);

/* =====================================================================
 * H. 产褥期 / 婴儿期四格 + 多宝宝草稿隔离（新上下文）
 * ===================================================================== */
console.log('\n== H. 产褥期四格 ==');
const B = await freshPage({ width: 390, height: 844, mobile: true });
const p2 = B.page;
const birthAt = daysAgoYMD(3) + 'T09:30';
const postpartumProfile = {
  lmp: '2022-06-08',
  eddSource: 'lmp',
  eddHistory: [],
  deviceName: 'check',
  birth: { at: birthAt, mode: 'vaginal', babyWeightG: 3300, gaWeeks: 39, perineum: 'grade1' },
};
await seedProfile(p2, postpartumProfile, []);
await reloadHome(p2);
const pp0 = await p2.evaluate(function () {
  const q = document.querySelector('[data-quick-bar]');
  return {
    bar: q ? q.getAttribute('data-quick-bar') : '',
    kinds: Array.prototype.slice.call(document.querySelectorAll('[data-quick-bar] .quick-action')).map(function (b) { return b.getAttribute('data-quick'); }),
    labels: Array.prototype.slice.call(document.querySelectorAll('[data-quick-bar] .quick-action__label')).map(function (b) { return String(b.innerText || '').trim(); }),
    hero: String((document.querySelector('.hero__label') || {}).innerText || '').trim(),
    quickTop: Math.round(document.querySelector('.quick-actions').getBoundingClientRect().top),
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});
check('产褥期阶段判定与四格：恶露 / 体温 / 心情 / 喂养', pp0.bar === 'postpartum' && pp0.kinds.join(',') === 'lochia,temp,mood,feed' && pp0.labels.join('/') === '恶露/体温/心情/喂养', JSON.stringify(pp0));
check('产褥期首页首屏仍能直接看到四格', pp0.quickTop <= 345 && pp0.overflowX <= 0, pp0.quickTop + ' / ' + pp0.overflowX);
await p2.screenshot({ path: OUT + 'home-after-390-postpartum.png' });

/* 恶露 */
await openQuick(p2, 'lochia');
await clickBtnText(p2, '[data-quick-panel="lochia"]', '暗褐');
await clickBtnText(p2, '[data-quick-panel="lochia"]', '很多（短时间内连续浸透）');
const lochiaWarn = await textOf(p2, '[data-quick-panel="lochia"] .note--danger');
check('恶露选「很多」（短时间浸透）时给红线提示', lochiaWarn.indexOf('立即就医') >= 0, lochiaWarn);
await clickBtnText(p2, '[data-quick-panel="lochia"]', '偏多（1 小时浸透 1 片）');
check('恶露改选「偏多」后红线提示收起（只有浸透异常量触发）', (await textOf(p2, '[data-quick-panel="lochia"] .note--danger')).indexOf('立即就医') < 0);
await clickBtnText(p2, '[data-quick-panel="lochia"]', '保存恶露记录');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(350);
const lochiaEvs = (await idbEvents(p2, 'birth_lochia')).filter(function (e) { return !e.deletedAt; });
check('恶露保存写入颜色与量，提示条写清', lochiaEvs.length === 1 && lochiaEvs[0].payload.color === 'brown' && lochiaEvs[0].payload.amount === 'heavy' && (await toastText(p2)).indexOf('恶露 · 暗褐') >= 0, JSON.stringify(lochiaEvs.map(function (e) { return e.payload; })) + ' / ' + (await toastText(p2)));

/* 体温 */
await openQuick(p2, 'temp');
await setInput(p2, '#quick-temp', '50');
const tempBad = await p2.evaluate(function () {
  const b = Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="temp"] button')).filter(function (x) { return String(x.innerText || '').indexOf('保存体温') >= 0; })[0];
  return { disabled: b ? b.disabled : null, warn: String((document.querySelector('[data-quick-panel="temp"] .note--warn') || {}).innerText || '') };
});
check('体温超范围（50℃）给区间提示并禁用保存', tempBad.disabled === true && tempBad.warn.indexOf('34–43') >= 0, JSON.stringify(tempBad));
await setInput(p2, '#quick-temp', '38.5');
const tempRed = await textOf(p2, '[data-quick-panel="temp"] .note--danger');
check('体温 ≥38℃ 弹出产后发热就医提示', tempRed.indexOf('立即就医') >= 0, tempRed);
await setInput(p2, '#quick-temp', '36.8');
await clickBtnText(p2, '[data-quick-panel="temp"]', '保存体温');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(350);
const tempEvs = (await idbEvents(p2, 'birth_vital')).filter(function (e) { return !e.deletedAt; });
check('体温保存写入 birth_vital.tempC=36.8', tempEvs.length === 1 && tempEvs[0].payload.tempC === 36.8 && (await toastText(p2)).indexOf('体温 · 36.8℃') >= 0, JSON.stringify(tempEvs.map(function (e) { return e.payload; })) + ' / ' + (await toastText(p2)));

/* 心情 */
await openQuick(p2, 'mood');
await clickBtnText(p2, '[data-quick-panel="mood"]', '偏低');
const moodWarn = await textOf(p2, '[data-quick-panel="mood"] .note--warn');
check('心情选「偏低」给就医求助提示，但照常可记录', moodWarn.indexOf('立即告诉家人并就医') >= 0, moodWarn);
await clickBtnText(p2, '[data-quick-panel="mood"]', '还好');
await clickBtnText(p2, '[data-quick-panel="mood"]', '保存心情');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(350);
const moodEvs = (await idbEvents(p2, 'birth_mood')).filter(function (e) { return !e.deletedAt; });
check('心情保存写入 birth_mood.level=4（还好）', moodEvs.length === 1 && moodEvs[0].payload.level === 4 && (await toastText(p2)).indexOf('心情 · 还好') >= 0, JSON.stringify(moodEvs.map(function (e) { return e.payload; })) + ' / ' + (await toastText(p2)));

/* 喂养（正式流程，不缩水） */
await openQuick(p2, 'feed');
const feedUi = await p2.evaluate(function () {
  const root = document.querySelector('[data-quick-panel="feed"]');
  const txt = root ? String(root.innerText || '') : '';
  return {
    segs: root ? root.querySelectorAll('.seg').length : 0,
    left: !!root.querySelector('input[aria-label="左侧分钟"]'),
    right: !!root.querySelector('input[aria-label="右侧分钟"]'),
    latchGood: txt.indexOf('良好') >= 0,
    cues: ['张嘴觅食', '吃手', '扭动烦躁', '哭闹', '清醒安静'].every(function (c) { return txt.indexOf(c) >= 0; }),
    burped: txt.indexOf('已拍嗝') >= 0,
    bottleHidden: !root.querySelector('#quick-feed-volume'),
  };
});
check('喂养面板保留方式/含接分段、左右分钟、饥饿信号多选与拍嗝勾选（不是单一瓶喂输入框）', feedUi.segs >= 2 && feedUi.left && feedUi.right && feedUi.latchGood && feedUi.cues && feedUi.burped && feedUi.bottleHidden, JSON.stringify(feedUi));
await clickBtnText(p2, '[data-quick-panel="feed"]', '保存这一餐');
await sleep(300);
const feedErr = await textOf(p2, '[data-quick-panel="feed"] [role="alert"]');
check('亲喂未填分钟数时拦下并说明', feedErr.indexOf('请填左侧/右侧分钟数') >= 0 && (await idbEvents(p2, 'nb_feed')).filter(function (e) { return !e.deletedAt; }).length === 0, feedErr);
await setInput(p2, 'input[aria-label="左侧分钟"]', '10');
await setInput(p2, 'input[aria-label="右侧分钟"]', '5');
await p2.evaluate(function () {
  const b = Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="feed"] .chips .chip')).filter(function (x) { return String(x.innerText || '').trim() === '哭闹'; })[0];
  if (b) b.click();
  const c = document.querySelector('[data-quick-panel="feed"] input[type="checkbox"]');
  if (c && !c.checked) c.click();
});
await clickBtnText(p2, '[data-quick-panel="feed"]', '重试保存');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(400);
const feedEvs = (await idbEvents(p2, 'nb_feed')).filter(function (e) { return !e.deletedAt; });
const fp = feedEvs.length ? feedEvs[0].payload : {};
check(
  '喂养保存写入 method/side/左右分钟/含接/拍嗝/饥饿信号',
  feedEvs.length === 1 && fp.method === 'breast' && fp.side === 'both' && fp.leftMin === 10 && fp.rightMin === 5 && fp.latch === 'good' && fp.burped === true && fp.cues.indexOf('哭闹') >= 0 && feedEvs[0].note === '左 10 分 / 右 5 分',
  JSON.stringify(fp) + ' / ' + (feedEvs[0] ? feedEvs[0].note : '') + ' / ' + (await toastText(p2))
);
/* 瓶喂分支：必须有奶量才保存 */
await openQuick(p2, 'feed');
await clickBtnText(p2, '[data-quick-panel="feed"]', '瓶喂');
const bottleUi = await p2.evaluate(function () {
  const root = document.querySelector('[data-quick-panel="feed"]');
  return { vol: !!root.querySelector('#quick-feed-volume'), leftHidden: !root.querySelector('input[aria-label="左侧分钟"]') };
});
check('切到瓶喂后只要求奶量输入（左右分钟隐藏）', bottleUi.vol && bottleUi.leftHidden, JSON.stringify(bottleUi));
await clickBtnText(p2, '[data-quick-panel="feed"]', '保存这一餐');
await sleep(280);
check('瓶喂未填奶量被拦下', (await textOf(p2, '[data-quick-panel="feed"] [role="alert"]')).indexOf('瓶喂请填写奶量') >= 0);
await closeSheetByX(p2);

/* ---- 婴儿期 + 多宝宝 ---- */
console.log('\n== I. 婴儿期四格与多宝宝草稿隔离 ==');
const BIG = 'b-big';
const SMALL = 'b-small';
const bornBig = daysAgoYMD(60) + 'T09:00';
const bornSmall = TODAY + 'T10:20';
const multiProfile = {
  lmp: '2022-06-08',
  eddSource: 'lmp',
  eddHistory: [],
  deviceName: 'check',
  babies: [
    { id: BIG, name: '大宝', bornAt: bornBig, birth: { bornAt: bornBig, birthWeightG: 3400, deliveryMode: 'vaginal' } },
    { id: SMALL, name: '妹妹', bornAt: bornSmall, birth: { bornAt: bornSmall, birthWeightG: 2800, deliveryMode: 'vaginal' } },
  ],
  activeBabyId: BIG,
  nbBirth: { bornAt: bornBig, birthWeightG: 3400, deliveryMode: 'vaginal' },
};
await seedProfile(p2, multiProfile, []);
await reloadHome(p2);
const inf0 = await p2.evaluate(function () {
  const q = document.querySelector('[data-quick-bar]');
  return {
    bar: q ? q.getAttribute('data-quick-bar') : '',
    kinds: Array.prototype.slice.call(document.querySelectorAll('[data-quick-bar] .quick-action')).map(function (b) { return b.getAttribute('data-quick'); }),
    labels: Array.prototype.slice.call(document.querySelectorAll('[data-quick-bar] .quick-action__label')).map(function (b) { return String(b.innerText || '').trim(); }),
    hero: String((document.querySelector('.hero__label') || {}).innerText || '').trim(),
    babybar: Array.prototype.slice.call(document.querySelectorAll('[data-babybar-id]')).map(function (b) { return b.getAttribute('data-babybar-id'); }),
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});
check('婴儿期四格：喂养 / 睡眠 / 尿便 / 宝宝体重（两个体重入口不混淆）', inf0.bar === 'infant' && inf0.kinds.join(',') === 'feed,sleep,diaper,babyWeight' && inf0.labels.join('/') === '喂养/睡眠/尿便/体重', JSON.stringify(inf0));
check('婴儿期首屏无横向溢出且多宝宝切换条可用', inf0.overflowX <= 0 && inf0.babybar.join(',') === BIG + ',' + SMALL, inf0.babybar.join(','));
await p2.screenshot({ path: OUT + 'home-after-390-infant.png' });

/* 睡眠计时：收起 → 切宝宝（草稿隔离）→ 切回续接 → 结束保存 */
await openQuick(p2, 'sleep');
check('睡眠面板有空闲计时与补记入口', (await textOf(p2, '[data-quick-panel="sleep"]')).indexOf('睡完了才想起来') >= 0);
await clickBtnText(p2, '[data-quick-panel="sleep"]', '开始计时');
await sleep(1100);
const sleepRunning = await textOf(p2, '[data-sleep-elapsed]');
check('睡眠计时开始后走动', sleepRunning !== '00:00', sleepRunning);
await closeSheetByX(p2);
const sleepResumeBig = await p2.evaluate(function () {
  const r = document.querySelector('[data-quick-resume="sleep"]');
  return r ? String(r.innerText || '').replace(/\s+/g, ' ').trim() : '';
});
check('大宝睡眠收起后原页出现继续入口（计时中）', sleepResumeBig.indexOf('睡眠') >= 0, sleepResumeBig);
await clickEl(p2, '[data-babybar-id="' + SMALL + '"]');
await sleep(650);
const afterSwitch = await p2.evaluate(function () {
  const q = document.querySelector('[data-quick-bar]');
  return {
    bar: q ? q.getAttribute('data-quick-bar') : '',
    resumeSleep: !!document.querySelector('[data-quick-resume="sleep"]'),
    resumeAny: Array.prototype.slice.call(document.querySelectorAll('[data-quick-resume]')).map(function (b) { return b.getAttribute('data-quick-resume'); }),
  };
});
check('切到妹妹（产褥期）后看不到大宝的睡眠草稿（按宝宝+阶段隔离）', afterSwitch.bar === 'postpartum' && !afterSwitch.resumeSleep && afterSwitch.resumeAny.indexOf('sleep') < 0, JSON.stringify(afterSwitch));
await clickEl(p2, '[data-babybar-id="' + BIG + '"]');
await sleep(650);
const backResume = await p2.evaluate(function () {
  const r = document.querySelector('[data-quick-resume="sleep"]');
  return r ? { text: String(r.innerText || '').replace(/\s+/g, ' ').trim(), el: (r.querySelector('[data-resume-elapsed]') || {}).innerText || '' } : null;
});
check('切回大宝后睡眠继续入口还在且按真实开始时刻续算', !!backResume && toSec(backResume.el) >= 2, JSON.stringify(backResume));
await clickEl(p2, '[data-quick-resume="sleep"]');
await waitHas(p2, '[data-quick-panel="sleep"]', 2000);
await sleep(300);
await clickBtnText(p2, '[data-quick-panel="sleep"]', '结束并保存');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(400);
const sleepEvs1 = (await idbEvents(p2, 'nb_sleep')).filter(function (e) { return !e.deletedAt; });
check('结束并保存写入 nb_sleep，含起止时刻与分钟数', sleepEvs1.length === 1 && sleepEvs1[0].payload.kind === 'nap' && sleepEvs1[0].payload.min >= 1 && !!sleepEvs1[0].endAt && (await toastText(p2)).indexOf('睡眠 · 小睡') >= 0, JSON.stringify(sleepEvs1.map(function (e) { return e.payload; })) + ' / ' + (await toastText(p2)));

/* 睡眠补记 + 校验 */
await openQuick(p2, 'sleep');
await clickBtnText(p2, '[data-quick-panel="sleep"]', '补记一段');
await waitHas(p2, '#quick-sleep-from', 1500);
await setInput(p2, '#quick-sleep-from', '14:00');
await setInput(p2, '#quick-sleep-to', '13:00');
await clickBtnText(p2, '[data-quick-panel="sleep"]', '保存补记');
await sleep(300);
check('补记结束早于开始被拦下', (await textOf(p2, '[data-quick-panel="sleep"] [role="alert"]')).indexOf('结束时间要晚于开始时间') >= 0);
await setInput(p2, '#quick-sleep-from', '13:00');
await setInput(p2, '#quick-sleep-to', '14:30');
await clickBtnText(p2, '[data-quick-panel="sleep"]', '保存补记');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(400);
const sleepEvs2 = (await idbEvents(p2, 'nb_sleep')).filter(function (e) { return !e.deletedAt; });
check('补记睡眠写入 90 分钟且时段落在真实今天', sleepEvs2.length === 2 && sleepEvs2[1].payload.min === 90 && sleepEvs2[1].at.slice(0, 10) === TODAY && sleepEvs2[1].at.indexOf('13:00') >= 0 && sleepEvs2[1].endAt.indexOf('14:30') >= 0, JSON.stringify(sleepEvs2[1] || {}));

/* 尿便 */
await openQuick(p2, 'diaper');
await clickBtnText(p2, '[data-quick-panel="diaper"]', '保存');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(350);
const diaEvs1 = (await idbEvents(p2, 'nb_diaper')).filter(function (e) { return !e.deletedAt; });
check('尿便默认小便写入 kind=urine/wet=true', diaEvs1.length === 1 && diaEvs1[0].payload.kind === 'urine' && diaEvs1[0].payload.wet === true, JSON.stringify(diaEvs1.map(function (e) { return e.payload; })));
await openQuick(p2, 'diaper');
await clickBtnText(p2, '[data-quick-panel="diaper"]', '大便');
const swatches = await p2.evaluate(function () { return document.querySelectorAll('[data-quick-panel="diaper"] .nb-swatch').length; });
check('大便模式给出 6 种颜色选项（含异常色）', swatches === 6, String(swatches));
await clickBtnText(p2, '[data-quick-panel="diaper"]', '灰白（异常）');
const diaperWarn = await textOf(p2, '[data-quick-panel="diaper"] .note--danger');
check('灰白/带血选色给出就医提示', diaperWarn.indexOf('立即就医') >= 0 || diaperWarn.indexOf('就诊') >= 0, diaperWarn);
await clickBtnText(p2, '[data-quick-panel="diaper"]', '金黄（母乳便）');
await clickBtnText(p2, '[data-quick-panel="diaper"]', '保存');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(350);
const diaEvs2 = (await idbEvents(p2, 'nb_diaper')).filter(function (e) { return !e.deletedAt; });
check('大便写入 kind=stool/stoolColor=yellow', diaEvs2.length === 2 && diaEvs2[1].payload.kind === 'stool' && diaEvs2[1].payload.stoolColor === 'yellow' && diaEvs2[1].payload.wet === false, JSON.stringify(diaEvs2[1] || {}));

/* 宝宝体重 */
await openQuick(p2, 'babyWeight');
const bwIntro = await textOf(p2, '.quick-panel__intro');
check('宝宝体重说明写清与妈妈体重分开、单位 g', bwIntro.indexOf('宝宝体重') >= 0 && bwIntro.indexOf('分开') >= 0 && bwIntro.indexOf('g') >= 0, bwIntro);
await setInput(p2, '#quick-baby-weight', '200');
const bwBad = await p2.evaluate(function () {
  const root = document.querySelector('[data-quick-panel="babyWeight"]');
  const b = Array.prototype.slice.call(root.querySelectorAll('button')).filter(function (x) { return String(x.innerText || '').trim() === '保存'; })[0];
  return { disabled: b ? b.disabled : null, warn: String((root.querySelector('.note--warn') || {}).innerText || '') };
});
check('宝宝体重 200g 超出范围给区间提示并禁用保存', bwBad.disabled === true && bwBad.warn.indexOf('500–20000 g') >= 0, JSON.stringify(bwBad));
await setInput(p2, '#quick-baby-weight', '5200');
await clickBtnText(p2, '[data-quick-panel="babyWeight"]', '保存');
await waitGone(p2, '[data-sheet="1"]', 3000);
await sleep(400);
const bwEvs = (await idbEvents(p2, 'nb_weight')).filter(function (e) { return !e.deletedAt; });
const metricMom = (await idbEvents(p2, 'metric')).filter(function (e) { return !e.deletedAt && e.payload.kind === 'weight'; });
check('宝宝体重写入 nb_weight（5200g），不混进妈妈体重 metric', bwEvs.length === 1 && bwEvs[0].payload.grams === 5200 && bwEvs[0].payload.device === 'home' && metricMom.length === 0 && (await toastText(p2)).indexOf('宝宝体重 · 5200 g') >= 0, JSON.stringify(bwEvs.map(function (e) { return e.payload; })) + ' / 妈妈体重 ' + metricMom.length);

/* =====================================================================
 * J. 只读成员与预览日期（在当前孕期上下文）
 * ===================================================================== */
console.log('\n== J. 预览日期不改写记录日期 ==');
const todayBefore = await page.evaluate(function () {
  window.location.hash = '/';
  return true;
});
await sleep(600);
let prevCnt0 = Number(await attr(page, '[data-today-count]', 'data-today-count'));
/* 刚好跨过零点时，上一段写在昨天的记录会让真实今天计数归零；先补记一条，保证
   「拨到预览日期后今天已记不归零」这条断言始终有可比对象（不是恒真）。 */
if (prevCnt0 === 0) {
  await openQuick(page, 'weight');
  await setInput(page, '#vital-w', '63.9');
  await clickBtnText(page, '[data-quick-panel="weight"]', '保存');
  await waitGone(page, '[data-sheet="1"]', 3000);
  await sleep(450);
  prevCnt0 = Number(await attr(page, '[data-today-count]', 'data-today-count'));
}
const previewDay = daysAgoYMD(-30);
await page.evaluate(function (d) {
  window.localStorage.setItem('nd_preview_date', d);
}, previewDay);
await reloadHome(page);
const previewHome = await page.evaluate(function () {
  return {
    hash: window.location.hash,
    count: document.querySelector('[data-today-count]') ? document.querySelector('[data-today-count]').getAttribute('data-today-count') : '',
    preview: !!document.querySelector('.topbar__actions .iconbtn--on'),
    week: String((document.querySelector('.hero__big strong') || {}).innerText || ''),
  };
});
check('拨到预览日期后，今天已记仍按真实今天统计（不归零）', Number(previewHome.count) === prevCnt0 && prevCnt0 > 0, prevCnt0 + ' → ' + previewHome.count);
check('预览日期下首页标注预览，孕周按预览日期预演', previewHome.preview === true && Number(previewHome.week) > 28, JSON.stringify(previewHome));
await openQuick(page, 'weight');
await setInput(page, '#vital-w', '64.5');
await clickBtnText(page, '[data-quick-panel="weight"]', '保存');
await waitGone(page, '[data-sheet="1"]', 3000);
await sleep(450);
const previewSaved = (await idbEvents(page, 'metric')).filter(function (e) { return !e.deletedAt && e.payload.kind === 'weight' && e.payload.value === 64.5; });
const previewCnt1 = Number(await attr(page, '[data-today-count]', 'data-today-count'));
const todayAtSave = ymdOfDate(new Date());
check('预览日期下保存的记录写在真实今天，不写成预览日期', previewSaved.length === 1 && previewSaved[0].at.slice(0, 10) === todayAtSave && previewSaved[0].at.slice(0, 10) !== previewDay, (previewSaved[0] ? previewSaved[0].at : '') + ' · 预览 ' + previewDay + ' · 真实 ' + todayAtSave);
check('预览日期下保存后首页今天已记同步 +1', previewCnt1 === prevCnt0 + 1, prevCnt0 + ' → ' + previewCnt1);
await page.screenshot({ path: OUT + 'home-after-390-preview.png' });
await page.evaluate(function () {
  window.localStorage.removeItem('nd_preview_date');
});

/* =====================================================================
 * K. 原有入口与深链仍可达：#/log、?vital=weight / glucose、未知值
 * ===================================================================== */
console.log('\n== K. 深链与入口可达 ==');
await page.evaluate(function () {
  window.location.hash = '/';
});
await sleep(550);
await clickEl(page, '[data-quick-all="1"]');
await sleep(650);
const logEntry = await page.evaluate(function () {
  return { hash: window.location.hash, log: !!document.querySelector('.page--log') };
});
check('孕期首页「全部记录项」进入原 #/log 产检页', logEntry.hash === '#/log' && logEntry.log, JSON.stringify(logEntry));

/* 深链是「直接打开带参数的地址」，整页加载才走挂载时的 useState 初始值；
   同页只改 hash 不会重挂 Log（原有口径，vital-check 也是直接 goto） */
await page.goto(BASE + '?deep=weight#/log?vital=weight', { waitUntil: 'networkidle2' });
await page.waitForSelector('.page--log', { timeout: 15000 });
await sleep(700);
const deepWeight = await page.evaluate(function () {
  return {
    hash: window.location.hash,
    log: !!document.querySelector('.page--log'),
    form: !!document.querySelector('[data-sheet="1"] #vital-w'),
  };
});
check('深链 #/log?vital=weight 落在孕期记录页并直接打开体重表单', deepWeight.hash.indexOf('#/log?vital=weight') === 0 && deepWeight.log && deepWeight.form, JSON.stringify(deepWeight));
await page.evaluate(function () {
  const b = document.querySelector('[data-sheet="1"] .sheet__close');
  if (b) b.click();
});
await sleep(400);

await page.goto(BASE + '?deep=glucose#/log?vital=glucose', { waitUntil: 'networkidle2' });
await page.waitForSelector('.page--log', { timeout: 15000 });
await sleep(700);
const deepGlu = await page.evaluate(function () {
  const s = document.querySelector('[data-sheet="1"]');
  return {
    log: !!document.querySelector('.page--log'),
    labels: s
      ? Array.prototype.slice.call(s.querySelectorAll('input[aria-label]')).map(function (x) {
          return x.getAttribute('aria-label');
        })
      : [],
  };
});
check('深链 #/log?vital=glucose 打开 OGTT 三时点表单', deepGlu.log && deepGlu.labels.join(',') === '空腹血糖,服糖后 1 小时血糖,服糖后 2 小时血糖', deepGlu.labels.join(','));
await page.evaluate(function () {
  const b = document.querySelector('[data-sheet="1"] .sheet__close');
  if (b) b.click();
});
await sleep(350);

await page.goto(BASE + '?deep=bogus#/log?vital=bogus', { waitUntil: 'networkidle2' });
await page.waitForSelector('.page--log', { timeout: 15000 });
await sleep(700);
const deepBad = await page.evaluate(function () {
  return { log: !!document.querySelector('.page--log'), sheet: !!document.querySelector('[data-sheet="1"]') };
});
check('未知 ?vital= 值当没写，不弹空白表单', deepBad.log && !deepBad.sheet, JSON.stringify(deepBad));

/* =====================================================================
 * 收尾
 * ===================================================================== */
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
