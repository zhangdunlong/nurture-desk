#!/usr/bin/env node
/**
 * 预览日期（演示时间）验收：
 * 悬浮入口 → 弹层 → 快捷预设 → 各模块推算随预览变化 → 回到今天；
 * 同时确认预览不会写进记录、不会造成溢出。
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';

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
  await page.waitForFunction(
    function () {
      return !document.body.innerText.includes('正在读取本机数据');
    },
    { timeout: 20000 }
  );
  await new Promise(function (r) {
    setTimeout(r, 300);
  });
}

async function goto(page, hash) {
  await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle2' });
  await ready(page);
}

/** 清空 IndexedDB 并写入指定档案，然后重载，确保应用读到新档案 */
async function seed(page, profile) {
  await page.evaluate(async function (prof) {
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
      t.oncomplete = function () {
        res();
      };
      t.onerror = function () {
        rej(t.error);
      };
    });
    db.close();
    try {
      window.localStorage.removeItem('nd_preview_date');
    } catch (e) {
      /* 忽略 */
    }
  }, profile);
}

function profileWith(birth) {
  return { lmp: '2022-06-08', eddSource: 'lmp', eddHistory: [], deviceName: 'device-pv', birth: birth };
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

async function chipText(page) {
  return page.evaluate(function () {
    const b = document.querySelector('.topbar__actions .iconbtn--text');
    return b ? String(b.innerText || '').trim() : '';
  });
}

async function chipOn(page) {
  return page.evaluate(function () {
    const b = document.querySelector('.topbar__actions .iconbtn--text');
    return !!(b && b.classList.contains('iconbtn--on'));
  });
}

/** 点开弹层 → 点某个预设/按钮（按可见文字精确匹配） */
async function openSheet(page) {
  await page.click('.topbar__actions .iconbtn--text');
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await new Promise(function (r) {
    setTimeout(r, 250);
  });
}

async function clickByText(page, sel, text) {
  const ok = await page.evaluate(
    function (selector, want) {
      const nodes = Array.prototype.slice.call(document.querySelectorAll(selector));
      for (let i = 0; i < nodes.length; i++) {
        const t = String(nodes[i].innerText || '').replace(/\s+/g, '');
        if (t.indexOf(want) >= 0) {
          nodes[i].click();
          return true;
        }
      }
      return false;
    },
    sel,
    text
  );
  await new Promise(function (r) {
    setTimeout(r, 350);
  });
  return ok;
}

/* ---------------- 手机端 ---------------- */
const mob = await newPage({ width: 390, height: 844, mobile: true, label: 'mobile' });
await goto(mob, '/');
await seed(mob, profileWith({ at: '2023-03-15T09:20', mode: 'vaginal', babyWeightG: 3300 }));
await mob.reload({ waitUntil: 'networkidle2' });
await ready(mob);
await goto(mob, '/');

// 1. 顶栏入口默认显示「预览」二字
const t0 = await chipText(mob);
check('顶栏预览入口可见且默认写「预览」', t0 === '预览', '实际 "' + t0 + '"');

// 2. 点开弹层
await openSheet(mob);
const sheetText = await bodyText(mob);
check('弹层标题', sheetText.indexOf('预览日期') >= 0);
check('弹层含退出项「真实今天」', sheetText.indexOf('真实今天') >= 0);
check('弹层含「产后第 42 天」', sheetText.indexOf('产后第 42 天') >= 0);
check('弹层含「宝宝 6 个月」', sheetText.indexOf('宝宝 6 个月') >= 0);
const pickCount = await mob.evaluate(function () {
  return document.querySelectorAll('.pv-pick').length;
});
check('弹层预设 10 个（真实今天 + 9 阶段）', pickCount === 10, '实际 ' + pickCount);
const jumpBox = await mob.evaluate(function () {
  const btn = Array.prototype.slice
    .call(document.querySelectorAll('.sheet .btn'))
    .filter(function (b) {
      return String(b.innerText || '').indexOf('跳到这天') >= 0;
    })[0];
  if (!btn) return null;
  const r = btn.getBoundingClientRect();
  return { right: r.right, vw: window.innerWidth, w: r.width };
});
check('「跳到这天」按钮不出屏', !!jumpBox && jumpBox.right <= jumpBox.vw - 8, JSON.stringify(jumpBox));

// 层叠回归：.page 若残留 transform 会形成层叠上下文，底部 Tab（z-index:40）会盖到弹层（61）上面
const stack = await mob.evaluate(function () {
  const page = document.querySelector('.page');
  const cs = page ? getComputedStyle(page) : null;
  const tb = document.querySelector('.tabbar');
  let hitInSheet = null;
  if (tb) {
    const r = tb.getBoundingClientRect();
    const el = document.elementFromPoint(window.innerWidth / 2, r.top + r.height / 2);
    hitInSheet = !!(el && el.closest && el.closest('.sheet'));
  }
  return { transform: cs ? cs.transform : 'no-page', animationFill: cs ? cs.animationFillMode : '', hitInSheet: hitInSheet };
});
check('.page 动画结束不残留 transform', stack.transform === 'none', stack.transform);
check('.page 动画 fill-mode 不是 both', stack.animationFill !== 'both', stack.animationFill);
check('弹层盖住底部 Tab（Tab 不在弹层之上）', stack.hitInSheet === true, '命中弹层：' + stack.hitInSheet);
await page_sheetShot(mob);

// 3. 选「产后第 42 天」→ 2023-04-26
const picked = await clickByText(mob, '.pv-pick', '产后第42天');
check('可点击产后第 42 天', picked);
await new Promise(function (r) {
  setTimeout(r, 300);
});
const t42 = await chipText(mob);
check('顶栏入口显示预览日期', t42.indexOf('04.25') >= 0, '实际 "' + t42 + '"');
check('顶栏入口进入预览态样式', await chipOn(mob));

// 4. 预览影响各模块推算
await goto(mob, '/birth');
const birthText = await bodyText(mob);
check('分娩页按预览显示产后第 42 天', birthText.indexOf('产后第 42 天') >= 0 || birthText.indexOf('42 天') >= 0);

await goto(mob, '/meal');
const mealText = await bodyText(mob);
check('月子餐页正常渲染', mealText.indexOf('月子餐') >= 0 || mealText.indexOf('第 ') >= 0);
const mealChip = await chipText(mob);
check('跨页后预览仍生效', mealChip.indexOf('04.25') >= 0, '实际 "' + mealChip + '"');
check('月子餐页顶栏也有预览入口', !!mealChip);

await goto(mob, '/me');
const meText = await bodyText(mob);
check('我的页显示预览中', meText.indexOf('预览中') >= 0);
check('我的页同时显示真实今天', meText.indexOf('真实今天') >= 0);

// 徽标被长文案挤压会竖排成三行，高度必须还是 22px 左右
const badgeBox = await mob.evaluate(function () {
  const b = document.querySelector('.badge--warn');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { h: Math.round(r.height), w: Math.round(r.width) };
});
check('「预览中」徽标不被压成竖排', !!badgeBox && badgeBox.h <= 26 && badgeBox.w >= 52, JSON.stringify(badgeBox));

// 6. 真实今天 = 系统日期，预览日期与之独立
const sysToday = await mob.evaluate(function () {
  const d = new Date();
  const p = function (n) {
    return n < 10 ? '0' + n : String(n);
  };
  return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate());
});
check('「真实今天」等于系统日期（预览未污染基准）', meText.indexOf(sysToday) >= 0, sysToday);
check('预览日期与真实今天并存且不同', meText.indexOf('2023.04.25') >= 0);

// 5. 溢出检查
const w = await docWidth(mob);
check('手机端无横向溢出', w.docW <= w.vw + 1, w.docW + ' > ' + w.vw);

// 7. 回到今天
await goto(mob, '/');
await openSheet(mob);
const back = await clickByText(mob, '.pv-pick', '真实今天');
check('可点回真实今天', back);
await new Promise(function (r) {
  setTimeout(r, 300);
});
const tBack = await chipText(mob);
check('回到今天后顶栏入口复原', tBack === '预览', '实际 "' + tBack + '"');
const sheetGone = await mob.evaluate(function () {
  return !document.querySelector('.sheet');
});
check('选完自动收起弹层', sheetGone);
await mob.screenshot({ path: OUT + 'pv-mobile-home.png' });

/* ---------------- 桌面端 ---------------- */
const pc = await newPage({ width: 1440, height: 900, mobile: false, label: 'desktop' });
await goto(pc, '/');
await seed(pc, profileWith({ at: '2023-03-15T09:20', mode: 'vaginal', babyWeightG: 3300 }));
await pc.reload({ waitUntil: 'networkidle2' });
await ready(pc);
await goto(pc, '/meal');
check('桌面端顶栏预览入口存在', !!(await pc.$('.topbar__actions .iconbtn--text')));
await openSheet(pc);
await pc.screenshot({ path: OUT + 'pv-desktop-sheet.png' });
const dText = await bodyText(pc);
check('桌面弹层可见预设', dText.indexOf('产后第 42 天') >= 0);
await clickByText(pc, '.pv-pick', '宝宝6个月');
await new Promise(function (r) {
  setTimeout(r, 300);
});
const tPc = await chipText(pc);
check('桌面预览生效', tPc.indexOf('09.11') >= 0, '实际 "' + tPc + '"');
const w2 = await docWidth(pc);
check('桌面端无横向溢出', w2.docW <= w2.vw + 1, w2.docW + ' > ' + w2.vw);

async function page_sheetShot(p) {
  await p.screenshot({ path: OUT + 'pv-mobile-sheet.png' });
}

check('无脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

await browser.close();

console.log('');
for (let i = 0; i < results.length; i++) {
  console.log((results[i].ok ? 'PASS ' : 'FAIL ') + results[i].name + (results[i].detail ? '  [' + results[i].detail + ']' : ''));
}
console.log('\n' + (results.length - fails.length) + '/' + results.length + ' 通过');
if (fails.length) {
  console.log('失败项：\n- ' + fails.join('\n- '));
  process.exit(1);
}
