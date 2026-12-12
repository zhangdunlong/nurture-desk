#!/usr/bin/env node
/**
 * 「带去医院」一周记录回归（P1 缺口）。
 *
 * 这一页的价值全在数字对不对：父母把它打印出来递到医生手里，
 * 医生按这张纸判断「吃得够不够、尿得够不够」。所以这里只验三件事：
 *   1. 七天都成行，没数据的那天是「—」而不是 0（0 会被读成「一次都没有」）；
 *   2. 汇总与明细对得上（次喂养 / 总睡眠 / 湿尿布 / 大便）；
 *   3. 按天聚合不串日：前天的瓶喂不该加到今天头上。
 *
 * 播种走 IndexedDB：要「前天」「五天前」的数据，靠界面点不现实。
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
  results.push({ name, ok, detail: detail || '' });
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

const T = ymd(0);
const D2 = ymd(-2);
const D6 = ymd(-6);
const D5 = ymd(-5);

const profile = {
  lmp: '2022-06-08',
  eddSource: 'lmp',
  eddHistory: [],
  deviceName: 'device-check',
  nbBirth: { bornAt: ymd(-40), birthWeightG: 3400, deliveryMode: 'vaginal' },
};

function mkEv(id, type, at, payload, endAt) {
  const stamp = new Date().toISOString();
  const e = {
    id: id,
    type: type,
    at: at,
    payload: payload,
    source: 'manual',
    createdAt: stamp,
    updatedAt: stamp,
    deviceId: 'device-check',
  };
  if (endAt) e.endAt = endAt;
  return e;
}

const events = [
  /* 今天：两顿（一顿亲喂 24 分，一瓶 90 ml）、一段 1 小时睡眠、两片湿尿布、一次大便、体温、体重 */
  mkEv('f1', 'nb_feed', T + 'T07:00', { leftMin: 12, rightMin: 12 }),
  mkEv('f2', 'nb_feed', T + 'T10:30', { volumeMl: 90 }),
  mkEv('s1', 'nb_sleep', T + 'T09:30', { kind: 'nap', min: 60 }, T + 'T10:30'),
  mkEv('d1', 'nb_diaper', T + 'T08:00', { kind: 'urine' }),
  mkEv('d2', 'nb_diaper', T + 'T11:00', { kind: 'urine' }),
  mkEv('d3', 'nb_diaper', T + 'T13:00', { kind: 'stool' }),
  mkEv('tp1', 'nb_temp', T + 'T15:00', { celsius: 36.9 }),
  mkEv('w1', 'nb_weight', T + 'T16:00', { grams: 4200 }),
  /* 前天：一顿瓶喂 + 一次吸奶 —— 都不该算到今天头上 */
  mkEv('f3', 'nb_feed', D2 + 'T19:00', { volumeMl: 120 }),
  mkEv('p1', 'nb_pump', D2 + 'T21:00', { leftMin: 10, rightMin: 10, volumeMl: 120 }),
  /* 五天前：一次混合尿布（既湿又有便） */
  mkEv('d4', 'nb_diaper', D5 + 'T06:00', { kind: 'mixed' }),
];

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

async function seed() {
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
    events
  );
}

/** 汇总块与表格一起读出来，省得两次往返 */
async function snapshot() {
  return page.evaluate(function () {
    const sums = Array.prototype.map.call(document.querySelectorAll('.report-sum > div'), function (d) {
      const b = d.querySelector('b');
      const s = d.querySelector('span');
      return {
        n: b ? String(b.textContent).trim() : '',
        label: s ? String(s.textContent).trim() : '',
      };
    });
    const rows = Array.prototype.map.call(document.querySelectorAll('.report-table tbody tr'), function (tr) {
      return Array.prototype.map.call(tr.querySelectorAll('td'), function (td) {
        return String(td.textContent).trim();
      });
    });
    const head = Array.prototype.map.call(document.querySelectorAll('.report-table thead th'), function (th) {
      return String(th.textContent).trim();
    });
    return { sums: sums, rows: rows, head: head, text: String(document.body.innerText || '') };
  });
}

try {
  await page.goto(BASE + '#/report', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await seed();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(600);

  const s1 = await snapshot();

  /* ---------- 1. 表结构与行数 ---------- */
  check('表头七列', s1.head.length === 7, s1.head.join('/'));
  check('七天各一行', s1.rows.length === 7, s1.rows.length + ' 行');
  check('日期按升序（最早在最上）', s1.rows[0][0] === D6.slice(5), s1.rows[0][0]);
  check('最后一行是今天', s1.rows[6][0] === T.slice(5), s1.rows[6][0]);

  /* ---------- 2. 汇总 ---------- */
  const sum = {};
  s1.sums.forEach(function (x) {
    sum[x.label] = x.n;
  });
  check('三次喂养', sum['次喂养'] === '3', sum['次喂养']);
  check('总睡眠 1 小时', sum['总睡眠'] === '1 小时', sum['总睡眠']);
  check('三次湿尿布（含混合）', sum['次湿尿布'] === '3', sum['次湿尿布']);
  check('两次大便（含混合）', sum['次大便'] === '2', sum['次大便']);

  /* ---------- 3. 今天那一行 ---------- */
  const today = s1.rows[6];
  check('今天喂养 2 次 · 24 分 · 90 ml', today[1] === '2 次 · 24 分 · 90 ml', today[1]);
  check('今天没有吸奶', today[2] === '—', today[2]);
  check('今天睡眠 1 小时', today[3] === '1 小时', today[3]);
  check('今天尿便 2 / 1', today[4] === '2 / 1', today[4]);
  check('今天体温取最高值', today[5] === '36.9 ℃', today[5]);
  check('今天体重按 kg 显示', today[6] === '4.20 kg', today[6]);

  /* ---------- 4. 前天的吸奶单独成列，不混进喂养 ---------- */
  const d2 = s1.rows[4];
  check('前天那一行是前天的日期', d2[0] === D2.slice(5), d2[0]);
  check('前天的瓶喂记在前天', d2[1] === '1 次 · 120 ml', d2[1]);
  check('吸奶单独一列', d2[2] === '120 ml', d2[2]);

  /* ---------- 5. 没数据的日子是「—」，不是 0 ---------- */
  const empty = s1.rows[0];
  check('五天前没喂养显示 —', empty[1] === '—', empty[1]);
  check('五天前没睡眠显示 —', empty[3] === '—', empty[3]);
  check('五天前没体温显示 —', empty[5] === '—', empty[5]);
  check('表里不出现「0 次」这种读法', s1.text.indexOf('0 次') < 0);

  check('页脚写了不作诊断依据', s1.text.indexOf('不作为诊断依据') >= 0);
  check('标题带出生日期', s1.text.indexOf('出生') >= 0);

  await page.screenshot({ path: OUT + 'report-filled.png', fullPage: true });

  /* ---------- 6. 打印按钮真的调 window.print ---------- */
  await page.evaluate(function () {
    window.__printed = 0;
    window.print = function () {
      window.__printed += 1;
    };
  });
  await page.evaluate(function () {
    const btns = Array.prototype.slice.call(document.querySelectorAll('.report-actions .btn'));
    const hit = btns.filter(function (b) {
      return String(b.innerText).indexOf('打印') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(300);
  const printed = await page.evaluate(function () {
    return window.__printed;
  });
  check('「打印 / 存为 PDF」调到 window.print', printed === 1, printed + ' 次');

  /* ---------- 7. 打印样式：导航与按钮要隐掉 ---------- */
  await page.emulateMediaType('print');
  await sleep(200);
  const printCss = await page.evaluate(function () {
    const bar = document.querySelector('.topbar');
    const acts = document.querySelector('.report-actions');
    const cs = function (el) {
      return el ? getComputedStyle(el).display : '';
    };
    return { bar: cs(bar), acts: cs(acts) };
  });
  check('打印时隐藏顶栏', printCss.bar === 'none', printCss.bar);
  check('打印时隐藏按钮组', printCss.acts === 'none', printCss.acts);
  await page.emulateMediaType('screen');

  /* ---------- 8. 返回 ---------- */
  await page.evaluate(function () {
    const btns = Array.prototype.slice.call(document.querySelectorAll('.report-actions .btn'));
    const hit = btns.filter(function (b) {
      return String(b.innerText).indexOf('返回') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(500);
  const back = await page.evaluate(function () {
    return window.location.hash;
  });
  check('「返回」回到新生儿记录', back.replace('#', '').indexOf('/nb') === 0, back);

  /* ---------- 9. 版面 ---------- */
  await page.goto(BASE + '#/report', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  const layout = await page.evaluate(function () {
    const t = document.querySelector('.report-table');
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tableW: t ? Math.round(t.getBoundingClientRect().width) : 0,
      vw: window.innerWidth,
      fs: t ? getComputedStyle(t).fontSize : '',
    };
  });
  check('无横向溢出', layout.overflow <= 1, layout.overflow + 'px');
  check('表格不超出屏宽', layout.tableW <= layout.vw, layout.tableW + ' / ' + layout.vw);
  check('表格字号不小于 13px（打印也看得清）', parseFloat(layout.fs) >= 13, layout.fs);
  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (e) {
  check('脚本执行完成', false, String(e && e.message).slice(0, 160));
} finally {
  const bad = results.filter(function (r) {
    return !r.ok;
  });
  console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
  await browser.close();
  process.exit(bad.length ? 1 : 0);
}
