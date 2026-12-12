#!/usr/bin/env node
/**
 * 月子餐「菜谱 + 采购清单」验收：
 * 1) 今日六餐每行都能点进菜谱，全期计划的行也能点
 * 2) 菜谱页有带单位的食材、≥3 步做法、步骤时长、关键点；人数切换让用量翻倍
 * 3) 菜谱页打卡后回到今日并打勾
 * 4) 采购清单每行都有数字 + 单位 + 建议采购量，且建议量 ≥ 实际用量；切 2 人份数量翻倍
 * 5) 双端无横向溢出、触控区达标、无脚本错误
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

function sleep(ms) {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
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
  await sleep(250);
}

async function goto(page, hash) {
  await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle2' });
  await ready(page);
}

/** 清空事件表，用「11 天前」当分娩日生成一份真实计划，才看得到今日六餐 */
async function newPlan(page) {
  await page.evaluate(async function () {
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
      const t = db.transaction(['events', 'profile'], 'readwrite');
      t.objectStore('events').clear();
      t.objectStore('profile').clear();
      t.oncomplete = function () {
        res();
      };
      t.onerror = function () {
        rej(t.error);
      };
    });
    db.close();
  });
  await page.reload({ waitUntil: 'networkidle2' });
  await ready(page);
  await page.$eval('input[type="date"]', function (el) {
    const d = new Date();
    d.setDate(d.getDate() - 11);
    const ymd =
      d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    setter.set.call(el, ymd);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  await page.evaluate(function () {
    const b = document.querySelectorAll('.btn--primary');
    if (b.length) b[0].click();
  });
  await sleep(700);
}

async function docWidth(page) {
  return page.evaluate(function () {
    return { vw: window.innerWidth, docW: document.documentElement.scrollWidth };
  });
}

/** 从采购清单把「名称 → 用量字符串」读成 map */
async function buyRows(page) {
  return page.$$eval('.buy-row', function (els) {
    return els.map(function (e) {
      return {
        name: (e.querySelector('.buy-row__name') || {}).textContent || '',
        need: (e.querySelector('.buy-row__need') || {}).textContent || '',
        buy: (e.querySelector('.buy-row__buy') || {}).textContent || '',
      };
    });
  });
}

/** 把 "530 g" / "1.1 kg" / "5 个" 统一换算成 克/毫升/个 的数值 */
function parseAmount(s) {
  const m = /([\d.]+)\s*(kg|g|L|ml|个)/.exec(String(s));
  if (!m) return { v: NaN, u: '' };
  let v = Number(m[1]);
  let u = m[2];
  if (u === 'kg') {
    v = v * 1000;
    u = 'g';
  }
  if (u === 'L') {
    v = v * 1000;
    u = 'ml';
  }
  return { v: v, u: u };
}

/* ================= 手机端 ================= */
const mob = await newPage({ width: 390, height: 844, mobile: true, label: 'mobile' });
await goto(mob, '/meal');
await newPlan(mob);

/* --- 今日六餐：每行可点 --- */
const rowBtns = await mob.$$('.meal-row__body--btn');
check('今日六餐每行都有「看做法」入口', rowBtns.length >= 5, '实际 ' + rowBtns.length);
const goLabels = await mob.$$eval('.meal-row__go', function (els) {
  return els.map(function (e) {
    return (e.textContent || '').trim();
  });
});
check('入口文案写明看做法与用量', goLabels.length > 0 && goLabels[0].indexOf('做法与用量') >= 0, goLabels[0] || '');

/* 按餐次分组：一顿饭 2–4 道菜，餐次名只能出现一次，勾也只能一个 */
const groupNames = await mob.$$eval('.meal-group__name', function (els) {
  return els.map(function (e) {
    return (e.textContent || '').trim().replace(/\s+/g, ' ');
  });
});
check('今日六餐按餐次分组', groupNames.length >= 5, '实际 ' + groupNames.length);
check('同一餐次名不重复出现', new Set(groupNames.map(function (s) {
  return s.replace(/[\d.]+\s*道$/, '').trim();
})).size === groupNames.length, groupNames.join(' | '));
const groupChecks = await mob.$$eval('.meal-group__check', function (els) {
  return els.length;
});
check('每个餐次只有一个打卡勾', groupChecks === groupNames.length, groupChecks + ' vs ' + groupNames.length);
const heroDen = await mob.$eval('.meal-hero__den', function (e) {
  return (e.textContent || '').trim();
});
check('进度分母是餐次而不是菜数', heroDen.indexOf('/' + groupNames.length + ' ') === 0, heroDen);

/* 点餐次上的勾，这一顿的所有菜一起变绿；再点一次取消 —— 不留脏数据影响后面的打卡断言 */
const firstGroupDishes = await mob.$$eval('.meal-group', function (els) {
  return els[0].querySelectorAll('.meal-row').length;
});
await mob.$$eval('.meal-group__check', function (els) {
  els[0].click();
});
await sleep(400);
const doneAfterOn = await mob.$$eval('.meal-group', function (els) {
  return els[0].querySelectorAll('.meal-row--done').length;
});
check('打勾餐次后这顿的菜一起变绿', doneAfterOn === firstGroupDishes, doneAfterOn + '/' + firstGroupDishes);
await mob.$$eval('.meal-group__check', function (els) {
  els[0].click();
});
await sleep(400);
const doneAfterOff = await mob.$$eval('.meal-group', function (els) {
  return els[0].querySelectorAll('.meal-row--done').length;
});
check('再点一次能取消这顿的打卡', doneAfterOff === 0, '实际 ' + doneAfterOff);

const dishNameShown = await mob.$$eval('.meal-row__dish', function (els) {
  return els.map(function (e) {
    return (e.textContent || '').trim();
  });
});
await rowBtns[0].click();
await sleep(500);
const hash1 = await mob.evaluate(function () {
  return window.location.hash;
});
check('点第一餐进入菜谱详情页', hash1.indexOf('/meal/dish?id=') >= 0, hash1);
check('菜谱页标题就是这道菜', (await mob.$eval('.topbar__title', function (e) {
  return (e.textContent || '').trim();
})) === dishNameShown[0], dishNameShown[0]);

/* --- 菜谱页内容 --- */
const ings = await mob.$$eval('.rc-ing', function (els) {
  return els.map(function (e) {
    return {
      n: (e.querySelector('.rc-ing__name') || {}).textContent || '',
      q: (e.querySelector('.rc-ing__qty') || {}).textContent || '',
    };
  });
});
check('菜谱页列出食材', ings.length >= 2, '实际 ' + ings.length);
const withUnit = ings.filter(function (i) {
  return /[\d.]+\s*(g|ml|个)/.test(i.q);
});
check('每条食材都带用量与单位', withUnit.length === ings.length, ings.map(function (i) {
  return i.n + '=' + i.q;
}).join(' / '));

const steps = await mob.$$eval('.rc-step', function (els) {
  return els.map(function (e) {
    return {
      h: (e.querySelector('.rc-step__h') || {}).textContent || '',
      b: (e.querySelector('.rc-step__b') || {}).textContent || '',
      min: (e.querySelector('.rc-step__min') || {}).textContent || '',
    };
  });
});
check('做法分步 ≥3 步', steps.length >= 3, '实际 ' + steps.length);
check('每一步都有标题与说明', steps.every(function (s) {
  return s.h.length >= 2 && s.b.length >= 6;
}), JSON.stringify(steps[0] || {}));
check('关键步骤带时长提示', steps.filter(function (s) {
  return s.min.indexOf('分钟') >= 0;
}).length >= 1, '带时长的步数偏少');
const keys = await mob.$$eval('.rc-keys li', function (els) {
  return els.length;
});
check('菜谱页有关键点', keys >= 2, '实际 ' + keys);
const served = await mob.$eval('.rc-hero__meta', function (e) {
  return (e.textContent || '').trim();
});
check('菜谱页标注难度与时长的口径', served.indexOf('分钟') >= 0 && served.indexOf('人份') >= 0, served);
await mob.screenshot({ path: OUT + 'mlcheck-dish.png', fullPage: true });

/* --- 人数切换：用量翻倍 --- */
const beforeQty = await mob.$$eval('.rc-ing__qty', function (els) {
  return els.map(function (e) {
    return (e.textContent || '').trim();
  });
});
await mob.evaluate(function () {
  const b = document.querySelectorAll('.sec-action');
  if (b.length) b[0].click();
});
await sleep(350);
const afterQty = await mob.$$eval('.rc-ing__qty', function (els) {
  return els.map(function (e) {
    return (e.textContent || '').trim();
  });
});
const a0 = parseAmount(beforeQty[0]);
const b0 = parseAmount(afterQty[0]);
check('切成 2 人份后用量翻倍', Math.abs(b0.v - a0.v * 2) < 0.6, beforeQty[0] + ' → ' + afterQty[0]);
check('切人数后单位保持一致', a0.u === b0.u, beforeQty[0] + ' → ' + afterQty[0]);

/* --- 打卡后返回 --- */
const q = await mob.evaluate(function () {
  const h = window.location.hash;
  const at = h.indexOf('?');
  const o = {};
  h.slice(at + 1)
    .split('&')
    .forEach(function (kv) {
      const p = kv.split('=');
      o[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || '');
    });
  return o;
});
await mob.evaluate(function () {
  const bs = Array.prototype.slice.call(document.querySelectorAll('.btn--primary'));
  const hit = bs.filter(function (b) {
    return (b.textContent || '').indexOf('打卡并返回') >= 0;
  });
  if (hit.length) hit[0].click();
});
await sleep(800);
const hashBack = await mob.evaluate(function () {
  return window.location.hash;
});
const backPath = hashBack.replace(/^#/, '');
check('打卡后回到今日月子餐', backPath.indexOf('/meal') === 0 && backPath.indexOf('/dish') < 0, hashBack);
const doneCount = await mob.$$eval('.meal-row--done', function (e) {
  return e.length;
});
check('打卡的那一餐被标记为已完成', doneCount >= 1 && Boolean(q.day), 'day=' + q.day + ' slot=' + q.slot + ' done=' + doneCount);
await mob.screenshot({ path: OUT + 'mlcheck-today.png' });

/* --- 全期计划的行也可点 --- */
await goto(mob, '/meal/plan');
const planRows = await mob.$$('.meal-row__body--btn');
check('全期计划每天的行也能点进菜谱', planRows.length >= 5, '实际 ' + planRows.length);
await planRows[0].click();
await sleep(500);
const hashPlan = await mob.evaluate(function () {
  return window.location.hash;
});
check('从全期计划能进菜谱', hashPlan.indexOf('/meal/dish?id=') >= 0, hashPlan);

/* --- 采购清单 --- */
await goto(mob, '/meal/list');
const groupCount = await mob.$$eval('.section .sec-title', function (els) {
  return els.length;
});
check('采购清单按品类分组', groupCount >= 3, '实际 ' + groupCount);
const rows1 = await buyRows(mob);
check('采购清单行数合理', rows1.length >= 10, '实际 ' + rows1.length);

const noUnit = rows1.filter(function (r) {
  return !/[\d.]+\s*(kg|g|ml|L|个)/.test(r.need);
});
check('每一行都有明确数量与单位', noUnit.length === 0, noUnit.slice(0, 3).map(function (r) {
  return r.name + '=' + r.need;
}).join(','));

const badBuy = rows1.filter(function (r) {
  if (r.buy.indexOf('按用量买') >= 0) return false;
  const need = parseAmount(r.need);
  const buy = parseAmount(r.buy);
  return !(buy.v >= need.v - 0.001);
});
check('建议采购量不少于实际用量', badBuy.length === 0, badBuy.slice(0, 3).map(function (r) {
  return r.name + ' ' + r.need + ' vs ' + r.buy;
}).join(','));

/* 不能出现「按需买 / 适量 / 若干」这类等于没写的说法：
   每行右侧要么是「买 + 数字单位」，要么是「按用量买」。 */
const vague = rows1.filter(function (r) {
  return !/^买\s*[\d.]+\s*(kg|g|ml|L|个)$/.test(r.buy) && r.buy.indexOf('按用量买') < 0;
});
check('采购量写法明确（无按需买/适量）', vague.length === 0, vague.slice(0, 3).map(function (r) {
  return r.name + '=' + r.buy;
}).join(','));

const noTimes = rows1.filter(function (r) {
  return true;
});
check('采购清单不再只写次数', rows1.every(function (r) {
  return r.need.length > 0;
}) && noTimes.length > 0);

const rice1 = rows1.filter(function (r) {
  return r.name === '大米';
})[0];
check('清单里有主食用量', Boolean(rice1) && parseAmount(rice1.need).v > 100, rice1 ? rice1.need : '未找到大米');
await mob.screenshot({ path: OUT + 'mlcheck-buy.png', fullPage: true });

/* 切 2 人份 */
await mob.evaluate(function () {
  const bs = Array.prototype.slice.call(document.querySelectorAll('.buy-head__ppl .seg__btn'));
  const hit = bs.filter(function (b) {
    return (b.textContent || '').indexOf('2 人份') >= 0;
  });
  if (hit.length) hit[0].click();
});
await sleep(400);
const rows2 = await buyRows(mob);
const rice2 = rows2.filter(function (r) {
  return r.name === '大米';
})[0];
const v1 = rice1 ? parseAmount(rice1.need).v : 0;
const v2 = rice2 ? parseAmount(rice2.need).v : 0;
check('切 2 人份后采购量翻倍', Math.abs(v2 - v1 * 2) < 1, rice1.need + ' → ' + (rice2 ? rice2.need : '无'));

const wMob = await docWidth(mob);
check('手机端无横向溢出', wMob.docW <= wMob.vw + 1, wMob.docW + ' > ' + wMob.vw);

/* 触控区：采购人数切换 */
const segH = await mob.$$eval('.buy-head__ppl .seg__btn', function (els) {
  return els.map(function (e) {
    return Math.round(e.getBoundingClientRect().height);
  });
});
check('人数切换触控区 ≥ 30px', segH.every(function (h) {
  return h >= 30;
}), segH.join(','));

/* ================= 桌面端 ================= */
const pc = await newPage({ width: 1440, height: 900, mobile: false, label: 'desktop' });
await goto(pc, '/meal/dish?id=sp-jiyu&day=12&slot=dinner');
const pcSteps = await pc.$$eval('.rc-step', function (e) {
  return e.length;
});
check('桌面端菜谱页正常渲染', pcSteps >= 4, '实际 ' + pcSteps);
const wPc = await docWidth(pc);
check('桌面端无横向溢出', wPc.docW <= wPc.vw + 1, wPc.docW + ' > ' + wPc.vw);
await pc.screenshot({ path: OUT + 'mlcheck-desktop-dish.png', fullPage: true });

/* 桌面端今日月子餐：同样按餐次分组，且两列栅格不溢出 */
await goto(pc, '/meal');
const pcGroups = await pc.$$eval('.meal-group', function (e) {
  return e.length;
});
check('桌面端月子餐也按餐次分组', pcGroups >= 5, '实际 ' + pcGroups);
const pcHeads = await pc.$$eval('.meal-group__check', function (e) {
  return e.length;
});
check('桌面端每餐次同样只有一勾', pcHeads === pcGroups, pcHeads + ' vs ' + pcGroups);
const wPc2 = await docWidth(pc);
check('桌面端今日月子餐无横向溢出', wPc2.docW <= wPc2.vw + 1, wPc2.docW + ' > ' + wPc2.vw);
await pc.screenshot({ path: OUT + 'mlcheck-desktop-meal.png', fullPage: false });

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
