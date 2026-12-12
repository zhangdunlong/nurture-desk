#!/usr/bin/env node
/** 婴儿喂养与成长（/growth）验收：双端路由、六子页、无出生引导、按月龄切段、发育自查判读、疫苗勾选、趋势连线、不做百分位。 */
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
/** 自然月回退：与页面里的 addMonths 同口径 */
const monthsAgo = function (n) {
  const d = new Date();
  d.setMonth(d.getMonth() - n);
  d.setHours(10, 0, 0, 0);
  return d;
};
const daysAgo = function (n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(10, 0, 0, 0);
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
  await page.waitForFunction(
    function () {
      return !document.body.innerText.includes('正在读取本机数据');
    },
    { timeout: 20000 },
  );
  await new Promise(function (r) {
    setTimeout(r, 320);
  });
}

async function goto(page, hash) {
  await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle2' });
  // 只改 hash 是同文档跳转，不会重新读 IndexedDB；每次强制 reload 保证读到新播种的数据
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

function profileWith(bornAt, gestWeeks) {
  const birth = { at: isoMin(new Date(bornAt + 'T10:00')), mode: 'vaginal', babyWeightG: 3300, gaWeeks: gestWeeks || 39 };
  return {
    lmp: '2022-06-08',
    eddSource: 'lmp',
    eddHistory: [],
    deviceName: 'device-check',
    birth: birth,
    nbBirth: { bornAt: bornAt, birthWeightG: 3300, deliveryMode: 'vaginal', gestWeeks: gestWeeks || 39 },
  };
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

async function count(page, sel) {
  return page.evaluate(function (s) {
    return document.querySelectorAll(s).length;
  }, sel);
}

const PAGES = ['/growth', '/growth/chart', '/growth/milestone', '/growth/food', '/growth/vac', '/growth/know'];
const NAMES = ['today', 'chart', 'milestone', 'food', 'vac', 'know'];

/* ---------------- 1. 桌面：侧栏分组与六条路由 ---------------- */

const desk = await newPage({ label: 'desktop', width: 1440, height: 900, mobile: false });
await goto(desk, '/');
// 先播种一个 9 月龄档案：桌面截图要有真实内容，空状态另有 desk-growth-empty
await seed(desk, profileWith(ymd(monthsAgo(9))), [
  mkEv('d-m1', 'growth_measure', ymd(daysAgo(61)) + 'T09:00', { weightKg: 8.4, lengthCm: 71, headCm: 44 }),
  mkEv('d-m2', 'growth_measure', ymd(daysAgo(3)) + 'T09:00', { weightKg: 9.3, lengthCm: 75, headCm: 45.6 }),
  mkEv('d-v1', 'vac_done', ymd(daysAgo(20)) + 'T09:00', { key: 'hepb3', done: true }),
  mkEv('d-v2', 'vac_done', ymd(daysAgo(20)) + 'T09:00', { key: 'bcg', done: true }),
]);

const groups = await desk.evaluate(function () {
  return Array.prototype.slice.call(document.querySelectorAll('.sidebar__group')).map(function (n) {
    return String(n.textContent || '').trim();
  });
});
check('侧栏出现「婴儿成长」分组', groups.indexOf('婴儿成长') >= 0, JSON.stringify(groups));

const sideLabels = await desk.evaluate(function () {
  return Array.prototype.slice.call(document.querySelectorAll('.sidebar__item')).map(function (n) {
    return String(n.textContent || '').trim();
  });
});
for (const lb of ['本阶段', '生长趋势', '发育标志', '辅食进阶', '疫苗排期', '口径与边界']) {
  check('侧栏有「' + lb + '」', sideLabels.indexOf(lb) >= 0);
}

for (let i = 0; i < PAGES.length; i++) {
  await goto(desk, '/');
  const ok = await desk.evaluate(function (label) {
    const nodes = Array.prototype.slice.call(document.querySelectorAll('.sidebar__item'));
    const el = nodes.filter(function (n) {
      return String(n.textContent || '').trim() === label;
    })[0];
    if (!el) return false;
    el.click();
    return true;
  }, ['本阶段', '生长趋势', '发育标志', '辅食进阶', '疫苗排期', '口径与边界'][i]);
  check('桌面可点「' + NAMES[i] + '」', ok);
  if (!ok) continue;
  await new Promise(function (r) {
    setTimeout(r, 380);
  });
  const hash = await desk.evaluate(function () {
    return window.location.hash;
  });
  check('桌面路由 ' + PAGES[i], hash === '#' + PAGES[i], hash);
  const d = await docWidth(desk);
  check('桌面 ' + NAMES[i] + ' 无横向溢出', d.docW <= d.vw + 1, JSON.stringify(d));
  await desk.screenshot({ path: OUT + 'desk-growth-' + NAMES[i] + '.png' });
}

/* ---------------- 2. 未登记出生：六个页面都要回到登记入口 ---------------- */

await goto(desk, '/');
await seed(
  desk,
  { lmp: '2022-06-08', eddSource: 'lmp', eddHistory: [], deviceName: 'device-check' },
  [],
);
for (let i = 0; i < PAGES.length; i++) {
  await goto(desk, PAGES[i]);
  const t = await bodyText(desk);
  const guided = t.indexOf('先登记出生日期') >= 0 || t.indexOf('还没登记出生') >= 0;
  // 依据页不依赖出生日期，允许正常展示
  if (PAGES[i] === '/growth/know') {
    check('未登记时「口径与边界」仍可看', t.indexOf('口径与边界') >= 0 || t.indexOf('这个模块不做什么') >= 0);
    continue;
  }
  check('未登记时 ' + NAMES[i] + ' 给登记引导', guided, t.slice(0, 60));
}
await goto(desk, '/growth');
await desk.screenshot({ path: OUT + 'desk-growth-empty.png' });

/* ---------------- 3. 4 月龄：S5 阶段与五项重点 ---------------- */

const born4 = ymd(monthsAgo(4));
await goto(desk, '/');
await seed(desk, profileWith(born4), []);
await goto(desk, '/growth');
let t = await bodyText(desk);
check('4 月龄落在 S5（产后 42 天 — 6 月龄）', t.indexOf('产后 42 天 — 6 月龄') >= 0, t.slice(0, 120));
check('4 月龄显示月龄标题', /4\s*月/.test(t));
const focusN = await count(desk, '.gr-line');
check('S5 重点条目 4 条（按原文，不注水）', focusN === 4, String(focusN));
check('每条重点都带证据等级标', (await count(desk, '.gr-line .badge')) === focusN, String(await count(desk, '.gr-line .badge')));
const redN = await count(desk, '.redcard__item');
check('S5 就医红线 ≥3 条', redN >= 3, String(redN));
const tilesN = await count(desk, '.tile--btn');
check('「再往下看」三个可点磁贴', tilesN === 3, String(tilesN));
check('阶段卡显示进度「第 1 / 4 段」', /第\s*1\s*\/\s*4\s*段/.test(t), t.slice(0, 200));

/* ---------------- 4. 8 月龄：切到 S6、辅食当前段、发育对照点 ---------------- */

const born8 = ymd(monthsAgo(8));
await goto(desk, '/');
await seed(desk, profileWith(born8), []);
await goto(desk, '/growth');
t = await bodyText(desk);
check('8 月龄落在 S6（6 — 12 月龄）', t.indexOf('6 — 12 月龄') >= 0, t.slice(0, 120));

await goto(desk, '/growth/food');
t = await bodyText(desk);
check('辅食页标出「当前」段', t.indexOf('当前') >= 0);
const accN = await count(desk, '.gr-acc');
check('辅食五段手风琴齐全', accN === 5, String(accN));
check('辅食页有「三条硬底线」', t.indexOf('三条硬底线') >= 0);
check('辅食页防噎分栏 ≥6 组', (await count(desk, '.gr-pair')) >= 6, String(await count(desk, '.gr-pair')));
check('辅食页写明不加盐糖', t.indexOf('不加盐') >= 0 || t.indexOf('不加盐糖') >= 0);
await desk.screenshot({ path: OUT + 'desk-growth-food-s6.png' });

await goto(desk, '/growth/milestone');
t = await bodyText(desk);
const msN = await count(desk, '.ms-item');
check('发育自查五维度齐全', msN === 5, String(msN));
check('8 月龄对上 8 月龄对照点', t.indexOf('8 月龄') >= 0, t.slice(0, 120));
check('自查页不出现「发育迟缓」结论', t.indexOf('不下「发育迟缓」的结论') >= 0);
check('自查页没有「迟缓」以外的贴标签词', t.indexOf('智力') < 0);

/* 勾两项「还不会」→ 判读写「约个儿保号」 */
await desk.evaluate(function () {
  const items = Array.prototype.slice.call(document.querySelectorAll('.ms-item'));
  items[0].click();
  items[1].click();
});
await new Promise(function (r) {
  setTimeout(r, 300);
});
t = await bodyText(desk);
check('勾 2 项后判读升级为「约个儿保号」', t.indexOf('约个儿保号') >= 0, t.slice(0, 200));
await desk.screenshot({ path: OUT + 'desk-growth-mile-off.png' });

await desk.evaluate(function () {
  const btn = document.querySelector('.ms-regress');
  btn.click();
});
await new Promise(function (r) {
  setTimeout(r, 300);
});
t = await bodyText(desk);
check('勾「技能倒退」后判读变「今天就该去」', t.indexOf('今天就该去') >= 0, t.slice(0, 200));

/* ---------------- 5. 疫苗：按月龄分组、勾选后计数变化 ---------------- */

await goto(desk, '/growth/vac');
t = await bodyText(desk);
check('疫苗页有免疫规划排期', t.indexOf('免疫规划排期') >= 0);
check('疫苗页写「以接种门诊为准」', t.indexOf('接种门诊') >= 0);
const vacN = await count(desk, '.gr-vac');
check('8 月龄疫苗条目 ≥8 条', vacN >= 8, String(vacN));
const before = t.match(/(\d+)\s*\/\s*(\d+)\s*已接种/);
check('疫苗页显示「已接种 / 总数」', before !== null, t.slice(0, 80));
check('未勾任何一剂时已完成为 0', before && before[1] === '0', before && before[1]);
check('未勾时没有一行是「已接种」', (await count(desk, '.gr-vac--done')) === 0, String(await count(desk, '.gr-vac--done')));

const firstRow = await desk.evaluate(function () {
  const row = document.querySelector('.gr-vac');
  return row ? row.querySelector('.gr-vac__name').textContent.trim() : '';
});
await desk.evaluate(function () {
  const btn = document.querySelector('.gr-vac__check');
  btn.click();
});
await new Promise(function (r) {
  setTimeout(r, 400);
});
t = await bodyText(desk);
const after = t.match(/(\d+)\s*\/\s*(\d+)\s*已接种/);
check('勾一剂后已完成数 +1', before && after && Number(after[1]) === Number(before[1]) + 1, JSON.stringify([before && before[1], after && after[1]]));
check('勾的那一行变为已完成（' + firstRow + '）', (await count(desk, '.gr-vac--done')) === 1, String(await count(desk, '.gr-vac--done')));
await desk.screenshot({ path: OUT + 'desk-growth-vac-clicked.png' });

/* 再点一次＝取消，恢复原状（勾选是幂等开关，不会越点越多） */
await desk.evaluate(function () {
  const btn = document.querySelector('.gr-vac__check');
  btn.click();
});
await new Promise(function (r) {
  setTimeout(r, 400);
});
t = await bodyText(desk);
const after2 = t.match(/(\d+)\s*\/\s*(\d+)\s*已接种/);
check('再点一次可取消，计数回到 0', after2 && after2[1] === '0', after2 && after2[1]);

/* ---------------- 6. 生长趋势：两点连线、月均、不做百分位 ---------------- */

const born12 = ymd(monthsAgo(12));
const d90 = daysAgo(61);
const d29 = daysAgo(0);
await goto(desk, '/');
await seed(desk, profileWith(born12), [
  mkEv('g-m1', 'growth_measure', ymd(d90) + 'T09:00', { weightKg: 8.2, lengthCm: 71, headCm: 44 }),
  mkEv('g-m2', 'growth_measure', ymd(d29) + 'T09:00', { weightKg: 9.1, lengthCm: 75, headCm: 45.5 }),
]);
await goto(desk, '/growth/chart');
t = await bodyText(desk);
check('趋势页画出折线', (await count(desk, '.card svg path')) > 0, String(await count(desk, '.card svg path')));
check('趋势页显示「比上次」', t.indexOf('比上次') >= 0);
check('趋势页显示「月均」', t.indexOf('月均') >= 0);
check('趋势页明确「不做百分位」', t.indexOf('不做百分位') >= 0);
check('趋势页给测量节奏建议', t.indexOf('每月量一次') >= 0 || t.indexOf('每 2—3 个月量一次') >= 0);
await desk.screenshot({ path: OUT + 'desk-growth-chart.png' });

/* 单点不连线 */
await goto(desk, '/');
await seed(desk, profileWith(born12), [mkEv('g-m3', 'growth_measure', ymd(daysAgo(2)) + 'T09:00', { weightKg: 9.0 })]);
await goto(desk, '/growth/chart');
t = await bodyText(desk);
check('单次记录不画线，提示补一条', t.indexOf('单点看不出趋势') >= 0, t.slice(0, 120));

/* ---------------- 7. 边界：42 天内指回新生儿、36 月龄以上说明只到 3 岁 ---------------- */

const born20d = ymd(daysAgo(20));
await goto(desk, '/');
await seed(desk, profileWith(born20d), []);
await goto(desk, '/growth');
t = await bodyText(desk);
check('产后 20 天指回新生儿模块', t.indexOf('打开新生儿模块') >= 0, t.slice(0, 120));

const born40m = ymd(monthsAgo(40));
await goto(desk, '/');
await seed(desk, profileWith(born40m), []);
await goto(desk, '/growth');
t = await bodyText(desk);
check('超过 36 月龄说明只覆盖到 3 岁', t.indexOf('只覆盖到 3 岁') >= 0, t.slice(0, 120));

/* ---------------- 8. 早产儿矫正月龄 ---------------- */

const born6 = ymd(monthsAgo(6));
await goto(desk, '/');
await seed(desk, profileWith(born6, 32), []);
await goto(desk, '/growth');
t = await bodyText(desk);
check('早产儿显示矫正月龄', t.indexOf('矫正月龄') >= 0, t.slice(0, 200));

/* ---------------- 8.5 预演：没登记出生日期 + 预览日期已过预产期 ---------------- */

const noBirth = { lmp: '2022-06-08', eddSource: 'lmp', eddHistory: [], deviceName: 'device-check' };
const eddOfLmp = new Date('2022-06-08T10:00');
eddOfLmp.setDate(eddOfLmp.getDate() + 280);
const previewDay = new Date(eddOfLmp);
previewDay.setDate(previewDay.getDate() + 150);
await goto(desk, '/');
await seed(desk, noBirth, []);
await desk.evaluate(function (d) {
  window.localStorage.setItem('nd_preview_date', d);
}, ymd(previewDay));
await goto(desk, '/growth');
t = await bodyText(desk);
check('预演模式显示醒目横幅', t.indexOf('预演，不是真实记录') >= 0, t.slice(0, 200));
check('预演模式按预产期给出阶段内容', t.indexOf('产后 42 天 — 6 月龄') >= 0 || t.indexOf('6 — 12 月龄') >= 0, t.slice(0, 200));
const demoFocus = await count(desk, '.gr-line');
check('预演模式照样给重点条目', demoFocus >= 4, String(demoFocus));
await desk.screenshot({ path: OUT + 'desk-growth-demo.png' });

await goto(desk, '/');
t = await bodyText(desk);
check('首页入口卡标出「预演」', t.indexOf('预演 · 按预产期') >= 0, t.slice(0, 400));

await goto(desk, '/growth/milestone');
check('预演模式不给「存下这次自查」', (await bodyText(desk)).indexOf('存下这次自查') < 0);
await goto(desk, '/growth/chart');
check('预演模式不给「记一次」入口', (await count(desk, '[aria-label="记一次"]')) === 0);

await goto(desk, '/growth/vac');
const demoBefore = (await bodyText(desk)).match(/(\d+)\s*\/\s*(\d+)\s*已接种/);
await desk.evaluate(function () {
  document.querySelector('.gr-vac__check').click();
});
await new Promise(function (r) {
  setTimeout(r, 400);
});
const demoAfter = (await bodyText(desk)).match(/(\d+)\s*\/\s*(\d+)\s*已接种/);
check(
  '预演模式点疫苗勾选不写盘',
  demoBefore && demoAfter && demoBefore[1] === demoAfter[1],
  JSON.stringify([demoBefore && demoBefore[1], demoAfter && demoAfter[1]]),
);

/* 关掉预览即回到「先登记出生日期」 */
await desk.evaluate(function () {
  window.localStorage.removeItem('nd_preview_date');
});
await goto(desk, '/growth');
t = await bodyText(desk);
check('关掉预览后回到登记引导', t.indexOf('先登记出生日期') >= 0, t.slice(0, 120));
check('登记引导里说明可用预览预演', t.indexOf('预演') >= 0, t.slice(0, 400));

/* ---------------- 9. 依据页：来源与边界 ---------------- */

await goto(desk, '/growth/know');
t = await bodyText(desk);
check('依据页写「不做百分位计算」', t.indexOf('不做百分位计算') >= 0);
check('依据页写「不做接种决策」', t.indexOf('不做接种决策') >= 0);
check('依据页列出我国生长标准', t.indexOf('WS/T 423') >= 0);
await desk.screenshot({ path: OUT + 'desk-growth-know.png' });

/* ---------------- 10. 手机：六页无横向溢出 ---------------- */

const mob = await newPage({ label: 'mobile', width: 360, height: 780, mobile: true });
await goto(mob, '/');
const born9 = ymd(monthsAgo(9));
await seed(mob, profileWith(born9), [
  mkEv('g-m4', 'growth_measure', ymd(daysAgo(40)) + 'T09:00', { weightKg: 8.6, lengthCm: 72 }),
  mkEv('g-m5', 'growth_measure', ymd(daysAgo(1)) + 'T09:00', { weightKg: 9.4, lengthCm: 75 }),
  mkEv('g-v1', 'vac_done', ymd(daysAgo(30)) + 'T09:00', { key: 'hepb3', done: true }),
]);
for (let i = 0; i < PAGES.length; i++) {
  await goto(mob, PAGES[i]);
  const d = await docWidth(mob);
  check('手机 ' + NAMES[i] + ' 无横向溢出', d.docW <= d.vw + 1, JSON.stringify(d));
  const tabs = await count(mob, '.subtabs .chip');
  check('手机 ' + NAMES[i] + ' 有子页切换条', tabs >= 6, String(tabs));
  await mob.screenshot({ path: OUT + 'mob-growth-' + NAMES[i] + '.png' });
}

/* ---------------- 11. 交互：手机切子页 ---------------- */

await goto(mob, '/growth');
const switched = await mob.evaluate(function () {
  const chips = Array.prototype.slice.call(document.querySelectorAll('.subtabs .chip'));
  const el = chips.filter(function (n) {
    return String(n.textContent || '').trim() === '疫苗排期';
  })[0];
  if (!el) return false;
  el.click();
  return true;
});
check('手机点子页「疫苗排期」', switched);
await new Promise(function (r) {
  setTimeout(r, 420);
});
const h = await mob.evaluate(function () {
  return window.location.hash;
});
check('手机子页切换路由正确', h === '#/growth/vac', h);

/* 趋势记录一条（表单可用）；顶栏动作是图标按钮，用 aria-label 定位 */
await goto(mob, '/growth/chart');
const opened = await mob.evaluate(function () {
  const el = document.querySelector('[aria-label="记一次"]');
  if (!el) return false;
  el.click();
  return true;
});
check('趋势页可打开「记一次」', opened);
if (opened) {
  await new Promise(function (r) {
    setTimeout(r, 320);
  });
  const sheet = await count(mob, '.sheet, .sheet__panel, [role="dialog"]');
  check('记录表单以弹层出现', sheet > 0, String(sheet));
  await mob.screenshot({ path: OUT + 'mob-growth-chart-sheet.png' });
}

/* ---------------- 12. 汇总 ---------------- */

check('无 JS 运行时错误', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

await browser.close();

const passed = results.filter(function (r) {
  return r.ok;
}).length;
for (const r of results) {
  if (!r.ok) console.log('[fail] ' + r.name + (r.detail ? ' → ' + r.detail : ''));
}
console.log('\n' + passed + '/' + results.length + ' 通过');
if (fails.length) {
  console.log('失败 ' + fails.length + ' 项');
  process.exit(1);
}
console.log('婴儿成长模块验收通过');
