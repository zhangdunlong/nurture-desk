#!/usr/bin/env node
/**
 * 睡眠记录回归（P0 缺口）。
 *
 * 要验的四件事，都是这一页存在的理由：
 *   1. 计时器：睡前点开始、醒后点结束，能落成一条记录；
 *   2. 补记：想起来了能按起止时间补，且不许把结束时间填在开始之前；
 *   3. 归属：夜里 23:00 睡到次日 7:00 记在**入睡那天**，不该在今天被重复计一遍；
 *   4. 汇总：总睡眠要带零头（2 时 15 分），不能只报「2 时」。
 *
 * 为什么直接写库播种：这些场景要「昨天 23:00」，靠界面点要等到半夜。
 * 播种走 IndexedDB，验的是这一页的读数与归日规则，这正是最容易写错的地方。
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

const TODAY = ymd(0);
const YESTERDAY = ymd(-1);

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
  /* 今天白天一段小睡 45 分钟 */
  mkEv('sl1', 'nb_sleep', TODAY + 'T09:00', { kind: 'nap', min: 45 }, TODAY + 'T09:45'),
  /* 昨夜 23:00 到今晨 07:00：按入睡那天（昨天）归属，今天不该再算 8 小时 */
  mkEv('sl2', 'nb_sleep', YESTERDAY + 'T23:00', { kind: 'night', min: 480 }, TODAY + 'T07:00'),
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

async function bodyText() {
  return page.evaluate(function () {
    return String(document.body.innerText || '');
  });
}

async function tiles() {
  return page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('.tile'), function (t) {
      const label = t.querySelector('.tile__label');
      const value = t.querySelector('.tile__value');
      return {
        label: label ? String(label.textContent).trim() : '',
        /* 数字与单位之间没有空格（靠 margin 分开），归一化时把空白全去掉，断言才好写 */
        value: value ? String(value.textContent).replace(/\s+/g, '') : '',
      };
    });
  });
}

async function rows() {
  return page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('[data-sleep-row]'), function (r) {
      return String(r.innerText).replace(/\n/g, ' | ');
    });
  });
}

/** React 受控 input 必须用原生 setter 赋值 */
async function setValue(el, value) {
  await page.evaluate(
    function (node, v) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(node, v);
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    },
    el,
    value
  );
  await sleep(140);
}

async function clickText(text, scope) {
  const ok = await page.evaluate(
    function (t, sc) {
      const root = sc ? document.querySelector(sc) : document;
      if (!root) return false;
      const nodes = Array.prototype.slice.call(root.querySelectorAll('button'));
      const hit = nodes.filter(function (n) {
        return String(n.innerText || '').trim().indexOf(t) >= 0;
      })[0];
      if (!hit) return false;
      hit.click();
      return true;
    },
    text,
    scope || ''
  );
  await sleep(400);
  return ok;
}

try {
  await page.goto(BASE + '#/nb/sleep', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await seed();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(600);

  /* ---------- 1. 归日：昨天的夜觉不算进今天 ---------- */
  const t1 = await tiles();
  check('三个汇总块都在', t1.length === 3, JSON.stringify(t1.map((x) => x.label)));
  check('今天只算白天那 45 分（夜觉归昨天）', t1[0].value === '45分', t1[0].value);
  check('小睡 45 分', t1[1].value === '45分', t1[1].value);
  check('夜间 0 分', t1[2].value === '0分', t1[2].value);

  const r1 = await rows();
  check('今天只列 1 段', r1.length === 1, r1.length + ' 段');
  check('列表显示起止与时长', r1[0] && r1[0].indexOf('09:00 – 09:45') >= 0 && r1[0].indexOf('45 分') >= 0, r1[0]);
  check('昨天的夜觉不混进今天的列表', r1.join('').indexOf('23:00') < 0);

  const txt1 = await bodyText();
  check('说明里报了段数', txt1.indexOf('已记 1 段') >= 0);
  await page.screenshot({ path: OUT + 'sleep-page.png', fullPage: false });

  /* ---------- 2. 补记一段 ---------- */
  const opened = await clickText('补记一段');
  check('能打开补记弹层', opened);
  const times = await page.$$('.sheet input[type="time"]');
  check('补记有两处时间输入', times.length === 2, times.length + ' 处');
  await setValue(times[0], '13:00');
  await setValue(times[1], '14:30');
  await clickText('保存这一段', '.sheet');
  await sleep(400);

  const t2 = await tiles();
  check('补记后总睡眠带零头（2 时 15 分）', t2[0].value === '2时15分', t2[0].value);
  check('补记后小睡 135 分', t2[1].value === '135分', t2[1].value);
  const r2 = await rows();
  check('列表变 2 段', r2.length === 2, r2.length + ' 段');
  check('补记那段的时长正确', r2[0].indexOf('1 小时 30 分') >= 0, r2[0]);
  await page.screenshot({ path: OUT + 'sleep-filled.png', fullPage: false });

  /* ---------- 3. 起止填反要拦住 ---------- */
  await clickText('补记一段');
  const times2 = await page.$$('.sheet input[type="time"]');
  await setValue(times2[0], '15:00');
  await setValue(times2[1], '14:00');
  await clickText('保存这一段', '.sheet');
  await sleep(300);
  const errTxt = await page.evaluate(function () {
    const el = document.querySelector('.sheet .note--danger');
    return el ? String(el.innerText) : '';
  });
  check('结束早于开始会被拦住', errTxt.indexOf('晚于开始') >= 0, errTxt);
  const stillTwo = await rows();
  check('拦住时不落库', stillTwo.length === 2, stillTwo.length + ' 段');

  /* ---------- 4. 计时器 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(320);
  const started = await clickText('开始睡');
  check('能开始计时', started);
  const runningTxt = await bodyText();
  check('计时中提示改成「醒来后点结束」', runningTxt.indexOf('醒来后点') >= 0);
  const clock = await page.evaluate(function () {
    const el = document.querySelector('.nb-timer__clock');
    return el ? String(el.innerText).trim() : '';
  });
  check('计时器在走', /^\d{2}:\d{2}$/.test(clock), clock);
  const saved = await clickText('结束并保存');
  check('能结束并保存', saved);
  await sleep(500);
  const r3 = await rows();
  check('计时器也落成一条记录', r3.length === 3, r3.length + ' 段');
  await page.screenshot({ path: OUT + 'sleep-timer.png', fullPage: false });

  /* ---------- 5. 事件流里要有人话标题 ---------- */
  await page.goto(BASE + '#/timeline', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  const tl = await bodyText();
  check('时间轴显示「睡眠」人话标题', tl.indexOf('睡眠') >= 0);
  check('时间轴不出现裸类型名 nb_sleep', tl.indexOf('nb_sleep') < 0);

  /* ---------- 6. 版面 ---------- */
  await page.goto(BASE + '#/nb/sleep', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  const layout = await page.evaluate(function () {
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      timerBtn: Math.round(document.querySelector('.nb-timer__btns .btn').getBoundingClientRect().height),
    };
  });
  check('无横向溢出', layout.overflow <= 1, layout.overflow + 'px');
  check('计时按钮够大（>=44px）', layout.timerBtn >= 44, layout.timerBtn + 'px');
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
