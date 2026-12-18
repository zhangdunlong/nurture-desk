#!/usr/bin/env node
/**
 * 新生儿喂养 / 月子餐 双模块验收：
 *  1) 桌面侧栏 + 模块内子导航逐页可达
 *  2) 手机 360×780 无横向溢出、子页可横向切换且能回原位
 *  3) 三场景：出生 2 小时首次哺乳 / 第 3 天体重下降 8% / 第 5 天黄疸加深
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';
/** 侧栏分组顺序：0 工作台 / 1 分娩与产褥 / 2 新生儿 / 3 月子 / 4 安全与支持 */
const NB_GROUP = 3;
const MEAL_GROUP = 4;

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

async function newPage(vp) {
  const page = await browser.newPage();
  await page.setViewport({
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: 1,
    isMobile: vp.mobile,
    hasTouch: vp.mobile,
  });
  page.on('pageerror', function (e) {
    pageErrors.push(vp.label + ' | pageerror ' + e.message);
  });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const txt = m.text();
    // dev server 无 /api/state，静态预览下同步会静默降级，属预期
    if (txt.indexOf('api/state') >= 0 || txt.indexOf('Failed to load resource') >= 0) return;
    pageErrors.push(vp.label + ' | console ' + txt);
  });
  return page;
}

/** 直接写 IndexedDB，绕过界面录入，覆盖指定日期场景 */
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
  return {
    id: id,
    type: type,
    at: at,
    payload: payload,
    source: 'manual',
    createdAt: stamp,
    updatedAt: stamp,
    deviceId: 'device-check',
  };
}

function baseProfile(bornAt, weight, mode) {
  return {
    lmp: '2022-06-08',
    eddSource: 'lmp',
    eddHistory: [],
    deviceName: 'device-check',
    nbBirth: { bornAt: bornAt, birthWeightG: weight, deliveryMode: mode || 'vaginal' },
  };
}

async function text(page, sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText || '').trim() : '';
  }, sel);
}

async function bodyText(page) {
  return page.evaluate(function () {
    return String(document.body.innerText || '');
  });
}

async function docWidth(page) {
  return page.evaluate(function () {
    return { vw: window.innerWidth, docW: document.documentElement.scrollWidth, bodyW: document.body.scrollWidth };
  });
}

async function clickSide(page, groupIdx, label) {
  return page.evaluate(function (gi, lab) {
    const nav = document.querySelectorAll('.sidebar__nav')[gi];
    if (!nav) return false;
    const nodes = Array.prototype.slice.call(nav.querySelectorAll('.sidebar__item'));
    const el = nodes.filter(function (n) {
      return String(n.textContent || '').trim() === lab;
    })[0];
    if (!el) return false;
    el.click();
    return true;
  }, groupIdx, label);
}

async function goto(page, hash) {
  await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle2' });
  await ready(page);
}

/** 注入数据后必须真正重载，仅改 hash 不会重跑 initStore */
async function gotoFresh(page, hash) {
  await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle2' });
  await page.reload({ waitUntil: 'networkidle2' });
  await ready(page);
}

async function clickSel(page, sel, idx) {
  const ok = await page.evaluate(
    function (s, i) {
      const nodes = Array.prototype.slice.call(document.querySelectorAll(s));
      const el = nodes[i || 0];
      if (!el) return false;
      el.click();
      return true;
    },
    sel,
    idx || 0,
  );
  if (!ok) throw new Error('未找到 ' + sel + ' #' + (idx || 0));
  await new Promise(function (r) {
    setTimeout(r, 260);
  });
}

/* ---------------- 1. 桌面：侧栏与子导航 ---------------- */

const desk = await newPage({ label: 'desktop', width: 1440, height: 900, mobile: false });
await goto(desk, '/');
/* 2026-12-18 暖橙改版：桌面侧栏由 5 组长分组收成 工作台(4) + 常用工具(3) + 就医红线，
   「新生儿」「月子」分组不再常驻侧栏；旧断言「侧栏出现新生儿/月子分组」「侧栏逐页可点」
   「侧栏共 15 项」因此失效。入口没有删，改由「功能中心」检索并进入。
   这里改为验证：侧栏是新短结构；下列每个旧侧栏入口在功能中心能搜到（命中正确 id）并点进正确路由。 */
const sideShape = await desk.evaluate(function () {
  const groups = Array.prototype.slice.call(document.querySelectorAll('.sidebar__group')).map(function (n) {
    return String(n.textContent || '').trim();
  });
  return {
    groups: groups,
    items: document.querySelectorAll('.sidebar__item').length,
    red: !!document.querySelector('.sidebar__item--red'),
  };
});
check(
  '桌面侧栏为改版后的短结构（工作台 / 常用工具 + 就医红线，不再铺开新生儿、月子分组）',
  sideShape.groups.length === 2 && sideShape.groups[0] === '工作台' && sideShape.groups[1] === '常用工具' && sideShape.red && sideShape.items <= 9,
  JSON.stringify(sideShape)
);

/** 从功能中心搜索关键词，再点指定模块 id —— 验证旧侧栏入口仍可达且路由正确 */
async function reachByFunc(page, query, id) {
  await goto(page, '/func');
  await page.evaluate(function (q) {
    const el = document.querySelector('[data-func-search]');
    if (!el) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, q);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, query);
  await new Promise(function (r) {
    setTimeout(r, 380);
  });
  return page.evaluate(function (mid) {
    const b = document.querySelector('[data-all-id="' + mid + '"]');
    if (!b) return false;
    b.click();
    return true;
  }, id);
}

const sideGroups = sideShape.groups;
void sideGroups;

const nbPages = [
  ['今日', '/nb', '新生儿喂养', 'nb'],
  ['喂养', '/nb/feed', '喂养', 'nb-feed'],
  ['尿与便', '/nb/diaper', '尿与便', 'nb-diaper'],
  ['体重·黄疸', '/nb/growth', '体重·黄疸', 'nb-growth'],
  ['今日核查', '/nb/check', '今日核查', 'nb-check'],
  ['清单', '/nb/plan', '清单', 'nb-plan'],
  ['依据', '/nb/know', '依据', 'nb-know'],
  ['就医红线', '/nb/red', '新生儿红线', 'nb-red'],
];
for (const p of nbPages) {
  const ok = await reachByFunc(desk, p[2], p[3]);
  check('功能中心可搜到并点「' + p[0] + '」', ok);
  if (!ok) continue;
  await new Promise(function (r) {
    setTimeout(r, 420);
  });
  const hash = await desk.evaluate(function () {
    return window.location.hash;
  });
  check('桌面「' + p[0] + '」路由正确', hash === '#' + p[1], hash);
  const d = await docWidth(desk);
  check('桌面「' + p[0] + '」无横向溢出', d.docW <= d.vw + 1, JSON.stringify(d));
  const nm = p[1] === '/nb' ? 'today' : p[1].replace('/nb/', '');
  await desk.screenshot({ path: OUT + 'desk-nb-' + nm + '.png' });
}

const mealPages = [
  ['今日月子餐', '/meal', '月子餐', 'meal'],
  ['全期计划', '/meal/plan', '全期计划', 'meal-plan'],
  ['采购清单', '/meal/list', '采购清单', 'meal-list'],
  ['依据与红线', '/meal/know', '依据与红线', 'meal-know'],
];
for (const p of mealPages) {
  const ok = await reachByFunc(desk, p[2], p[3]);
  check('功能中心可搜到并点「' + p[0] + '」', ok);
  if (!ok) continue;
  await new Promise(function (r) {
    setTimeout(r, 420);
  });
  const hash = await desk.evaluate(function () {
    return window.location.hash;
  });
  check('桌面「' + p[0] + '」路由正确', hash === '#' + p[1], hash);
  const d = await docWidth(desk);
  check('桌面「' + p[0] + '」无横向溢出', d.docW <= d.vw + 1, JSON.stringify(d));
}

/* ---------------- 2. 手机 ---------------- */

const mob = await newPage({ label: 'mobile', width: 360, height: 780, mobile: true });
await goto(mob, '/');

const tabs = await mob.evaluate(function () {
  return Array.prototype.slice.call(document.querySelectorAll('.tabbar .tab')).map(function (n) {
    return String(n.textContent || '').trim();
  });
});
check('手机底部导航为默认四格', tabs.length === 4 && tabs.join('|') === '首页|记录|功能|我的', JSON.stringify(tabs));

const homeCards = await mob.evaluate(function () {
  return String(document.body.innerText || '');
});
check('手机首页出现「新生儿喂养」入口', homeCards.indexOf('新生儿喂养') >= 0);
check('手机首页出现「月子餐」入口', homeCards.indexOf('月子餐') >= 0);
await mob.screenshot({ path: OUT + 'mob-home-cards.png', fullPage: false });

for (const c of [
  ['新生儿喂养', '/nb'],
  ['月子餐', '/meal'],
]) {
  await goto(mob, '/');
  /* 2026-12-09：首页把 7 组「区块标题 + 单行卡片」合并成一个 .entries 入口网格，
     「包含该文字的第一个 .section」不再是它自己的那一组（会命中整个网格，
    点击落到网格第一格「分娩与产褥」）。改成直接按入口格标题精确匹配。 */
  const ok = await mob.evaluate(function (label) {
    const cells = Array.prototype.slice.call(document.querySelectorAll('.entry'));
    const hit = cells.filter(function (n) {
      const t = n.querySelector('.entry__title');
      return t && String(t.textContent || '').trim() === label;
    })[0];
    if (hit) {
      hit.click();
      return true;
    }
    const secs = Array.prototype.slice.call(document.querySelectorAll('.section'));
    const sec = secs.filter(function (n) {
      return String(n.textContent || '').indexOf(label) >= 0;
    })[0];
    if (!sec) return false;
    const btn = sec.querySelector('button');
    if (!btn) return false;
    btn.click();
    return true;
  }, c[0]);
  check('手机首页卡片进入「' + c[0] + '」', ok);
  if (!ok) continue;
  await new Promise(function (r) {
    setTimeout(r, 450);
  });
  const hash = await mob.evaluate(function () {
    return window.location.hash;
  });
  check('手机卡片路由正确「' + c[0] + '」', hash === '#' + c[1], hash);
  const d = await docWidth(mob);
  check('手机「' + c[0] + '」无横向溢出', d.docW <= d.vw + 1, JSON.stringify(d));
  await mob.screenshot({ path: OUT + 'mob-' + c[1].slice(1) + '.png', fullPage: false });
}

/* 手机：子页之间可横向切换，且能回到「今日」，不依赖浏览器后退 */
await goto(mob, '/nb');
await clickSel(mob, '.subtabs .chip', 1);
let h = await mob.evaluate(function () {
  return window.location.hash;
});
check('手机子导航可切到「喂养」', h === '#/nb/feed', h);
const subD = await docWidth(mob);
check('手机 /nb/feed 无横向溢出', subD.docW <= subD.vw + 1, JSON.stringify(subD));
await mob.screenshot({ path: OUT + 'mob-nb-feed.png', fullPage: false });
await clickSel(mob, '.subtabs .chip', 0);
h = await mob.evaluate(function () {
  return window.location.hash;
});
check('手机子导航可回「今日」', h === '#/nb', h);

/* 触控高度抽查 */
const tap = await mob.evaluate(function () {
  const list = ['.subtabs .chip', '.btn--primary', '.tabbar .tab'];
  const bad = [];
  for (let i = 0; i < list.length; i++) {
    const el = document.querySelector(list[i]);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 30) bad.push(list[i] + ':' + Math.round(r.height));
  }
  return bad;
});
check('手机主要可点元素高度 ≥30px', tap.length === 0, JSON.stringify(tap));

/* ---------------- 3. 三场景 ---------------- */

/* S1 出生 2 小时首次哺乳 */
const born2h = new Date(Date.now() - 2 * 3600 * 1000);
await seed(mob, baseProfile(isoMin(born2h), 3200, 'vaginal'), [mkEv('s1-w', 'nb_weight', ymd(born2h), { grams: 3200, device: 'hospital' })]);
await gotoFresh(mob, '/nb');
let t = await bodyText(mob);
check('S1 显示出生第 0 天', t.indexOf('出生第 0 天') >= 0);
check('S1 时龄显示 2 小时段', t.indexOf('2 小时') >= 0 || t.indexOf('1 小时') >= 0);
check('S1 不出现红线横幅', (await mob.$('.redbanner')) === null);
check('S1 提示尚无喂养记录', t.indexOf('未记录') >= 0 || t.indexOf('距上次喂养') >= 0);
await mob.screenshot({ path: OUT + 'scene1-born2h.png', fullPage: false });
await gotoFresh(mob, '/nb/feed');
t = await bodyText(mob);
check('S1 喂养页可开始计时', t.indexOf('开始') >= 0 || t.indexOf('左侧') >= 0);
await mob.screenshot({ path: OUT + 'scene1-feed.png', fullPage: false });

/* S2 第 3 天体重下降 8%（3200 → 2944） */
const born3d = daysAgo(3);
born3d.setHours(9, 0, 0, 0);
const s2ev = [
  mkEv('s2-w0', 'nb_weight', ymd(born3d), { grams: 3200, device: 'hospital' }),
  mkEv('s2-w3', 'nb_weight', ymd(new Date()), { grams: 2944, device: 'home' }),
];
for (let i = 0; i < 6; i++) s2ev.push(mkEv('s2-u' + i, 'nb_diaper', ymd(new Date()) + 'T0' + (i + 1) + ':20', { kind: 'urine' }));
s2ev.push(mkEv('s2-stool', 'nb_diaper', ymd(born3d) + 'T14:10', { kind: 'stool', color: 'meconium' }));
await seed(mob, baseProfile(isoMin(born3d), 3200, 'vaginal'), s2ev);
await gotoFresh(mob, '/nb');
t = await bodyText(mob);
check('S2 显示出生第 3 天', t.indexOf('出生第 3 天') >= 0);
check('S2 首页体重显示下降 8%', t.indexOf('8%') >= 0);
check('S2 8% 只给提示、不出现红线横幅', (await mob.$('.redbanner')) === null);
await mob.screenshot({ path: OUT + 'scene2-home.png', fullPage: false });
await gotoFresh(mob, '/nb/growth');
t = await bodyText(mob);
check('S2 体重页标出 7% 口径', t.indexOf('7%') >= 0);
check('S2 体重页标出 10% 口径', t.indexOf('10%') >= 0);
check('S2 体重页给出当日就诊提示', t.indexOf('超过 7%') >= 0 || t.indexOf('当日就诊') >= 0);
await mob.screenshot({ path: OUT + 'scene2-growth.png', fullPage: false });

/* S3 第 5 天黄疸加深：先四肢，再手脚心 */
const born5d = daysAgo(5);
born5d.setHours(10, 0, 0, 0);
const s3ev = [
  mkEv('s3-w0', 'nb_weight', ymd(born5d), { grams: 3300, device: 'hospital' }),
  mkEv('s3-w5', 'nb_weight', ymd(new Date()), { grams: 3260, device: 'home' }),
  mkEv('s3-stool', 'nb_diaper', ymd(born5d) + 'T15:00', { kind: 'stool', color: 'meconium' }),
];
for (let i = 0; i < 6; i++) s3ev.push(mkEv('s3-u' + i, 'nb_diaper', ymd(new Date()) + 'T0' + (i + 1) + ':30', { kind: 'urine' }));
await seed(mob, baseProfile(isoMin(born5d), 3300, 'vaginal'), s3ev);
await gotoFresh(mob, '/nb/growth');
t = await bodyText(mob);
check('S3 黄疸页标注生后第 5 天', t.indexOf('第 5 天') >= 0);
check('S3 黄疸页有打卡入口', t.indexOf('黄疸') >= 0);
await mob.screenshot({ path: OUT + 'scene3-growth-before.png', fullPage: false });

/* 真实链路：先选部位，再点「记录今天」保存；红线弹窗挂在「今日核查」页 */
const siteIdx = async function (i) {
  return mob.evaluate(function (n) {
    const nodes = Array.prototype.slice.call(document.querySelectorAll('.nb-site'));
    if (!nodes[n]) return false;
    nodes[n].click();
    return true;
  }, i);
};
const saveJaundice = async function () {
  return mob.evaluate(function () {
    const nodes = Array.prototype.slice.call(document.querySelectorAll('button'));
    const el = nodes.filter(function (n) {
      return String(n.textContent || '').trim().indexOf('记录今天') >= 0;
    })[0];
    if (!el) return false;
    el.click();
    return true;
  });
};

check('S3 可点选「四肢」部位', await siteIdx(3));
await new Promise(function (r) {
  setTimeout(r, 300);
});
check('S3 可保存四肢记录', await saveJaundice());
await new Promise(function (r) {
  setTimeout(r, 500);
});
t = await bodyText(mob);
check('S3 四肢记录后页面显示已记部位', t.indexOf('四肢') >= 0);
check('S3 四肢不弹最高级红线', (await mob.$('.redmodal')) === null);
await mob.screenshot({ path: OUT + 'scene3-limbs.png', fullPage: false });

check('S3 可点选「手心脚心」', await siteIdx(4));
await new Promise(function (r) {
  setTimeout(r, 300);
});
check('S3 可保存手足心记录', await saveJaundice());
await new Promise(function (r) {
  setTimeout(r, 500);
});
await mob.screenshot({ path: OUT + 'scene3-palms.png', fullPage: false });

await gotoFresh(mob, '/nb/check');
await new Promise(function (r) {
  setTimeout(r, 500);
});
const modal = await mob.$('.redmodal');
check('S3 手足心黄染触发最高级弹窗', modal !== null);
if (modal) {
  const mt = await text(mob, '.redmodal');
  check('S3 弹窗文案含就医动作', mt.indexOf('立即就医') >= 0 || mt.indexOf('就诊') >= 0, mt.slice(0, 120));
  await mob.screenshot({ path: OUT + 'scene3-modal.png', fullPage: false });
}

/* ---------------- 汇总 ---------------- */

console.log('\n===== 验收结果 =====');
for (const r of results) {
  console.log((r.ok ? 'PASS  ' : 'FAIL  ') + r.name + (r.ok ? '' : '   [' + r.detail + ']'));
}
console.log('\n合计 ' + results.length + ' 项，失败 ' + fails.length + ' 项');
if (pageErrors.length) {
  console.log('\n页面错误：');
  for (const e of pageErrors.slice(0, 12)) console.log('  ' + e);
}
if (fails.length || pageErrors.length) process.exitCode = 1;

await browser.close();
