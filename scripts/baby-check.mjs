#!/usr/bin/env node
/**
 * 多宝宝切换回归（「先做加一个宝宝」）。
 *
 * 要验的是四件事，缺一件这个功能就是假的：
 *   1. 能加：从单宝宝加出第二个，且**第一个宝宝的出生信息不丢**（被「收养」成 babies[0]）；
 *   2. 能切：切过去之后，喂养/睡眠/尿便的读数换成了另一个孩子的那份，不串；
 *   3. 能分：切换之后新记的记录带 babyId，切回来时不混进另一个孩子；
 *   4. 能存：刷新页面后当前宝宝还在（写在 profile 里，不是内存里的临时状态）。
 *
 * 播种直接写 IndexedDB：要造「老大已经记了 10 天」这种状态，靠界面点太慢。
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
const BORN_BIG = ymd(-10);

const profile = {
  lmp: '2022-06-08',
  eddSource: 'lmp',
  eddHistory: [],
  deviceName: 'device-check',
  /* 单宝宝：只有 nbBirth，没有 babies 数组 —— 绝大多数家庭打开就是这份形状 */
  nbBirth: { bornAt: BORN_BIG + 'T09:00', birthWeightG: 3400, deliveryMode: 'vaginal' },
};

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

/* 大宝今天的两顿奶，都没有 babyId（旧记录就是这么存的） */
const events = [
  mkEv('f1', 'nb_feed', TODAY + 'T06:30', { method: 'breast', side: 'both', leftMin: 10, rightMin: 8 }),
  mkEv('f2', 'nb_feed', TODAY + 'T09:30', { method: 'breast', side: 'both', leftMin: 10, rightMin: 8 }),
  mkEv('d1', 'nb_diaper', TODAY + 'T07:10', { kind: 'urine', wet: true }),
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
    return p;
  });
}

async function readEvents() {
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
    const rows = await new Promise(function (res, rej) {
      const req = db.transaction('events', 'readonly').objectStore('events').getAll();
      req.onsuccess = function () {
        res(req.result || []);
      };
      req.onerror = function () {
        rej(req.error);
      };
    });
    db.close();
    return rows.map(function (e) {
      return { id: e.id, type: e.type, babyId: e.babyId || '', deletedAt: e.deletedAt || '' };
    });
  });
}

async function babyRows() {
  return page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('[data-baby-row]'), function (r) {
      const name = r.querySelector('.row__title');
      const sub = r.querySelector('.row__sub');
      const act = r.querySelector('[data-baby-act]');
      return {
        text: String(r.innerText || '').replace(/\n/g, ' | '),
        name: name ? String(name.textContent).replace('正在记录', '').trim() : '',
        sub: sub ? String(sub.textContent).trim() : '',
        act: act ? act.getAttribute('data-baby-act') : '',
        active: String(r.innerText || '').indexOf('正在记录') >= 0,
      };
    });
  });
}

async function tiles() {
  return page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('.tile'), function (t) {
      const label = t.querySelector('.tile__label');
      const value = t.querySelector('.tile__value');
      return {
        label: label ? String(label.textContent).trim() : '',
        value: value ? String(value.textContent).replace(/\s+/g, '') : '',
      };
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
  await sleep(420);
  return ok;
}

try {
  await page.goto(BASE + '#/me', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await seed();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(600);

  /* ---------- 1. 单宝宝的现状 ---------- */
  const r0 = await babyRows();
  check('「我的」里有宝宝档案这一块', r0.length === 1, r0.length + ' 行');
  check('单宝宝只有一行，不带名字', r0[0] && r0[0].name === '宝宝', r0[0] && r0[0].name);
  check('单宝宝这行显示日龄', r0[0] && r0[0].sub.indexOf('第 10 天') >= 0, r0[0] && r0[0].sub);
  check('单宝宝这行没有切换按钮', r0[0] && r0[0].act === '', r0[0] && r0[0].act);
  const meTxt = await bodyText();
  check('有「再加一个宝宝」入口', meTxt.indexOf('再加一个宝宝') >= 0);
  check('单宝宝时说明不用切换', meTxt.indexOf('只有一个宝宝时不用切换') >= 0);
  await page.screenshot({ path: OUT + 'baby-single.png', fullPage: false });

  /* ---------- 2. 加第二个宝宝 ---------- */
  const opened = await clickText('再加一个宝宝');
  check('能打开加宝宝弹层', opened);
  const fieldCount = await page.evaluate(function () {
    const sh = document.querySelector('.sheet');
    if (!sh) return null;
    return {
      text: sh.querySelector('input[type="text"]') ? 1 : 0,
      dt: sh.querySelector('input[type="datetime-local"]') ? 1 : 0,
      num: sh.querySelector('input.input--num') ? 1 : 0,
      seg: sh.querySelectorAll('.seg__btn').length,
      dtValue: sh.querySelector('input[type="datetime-local"]')
        ? sh.querySelector('input[type="datetime-local"]').value
        : '',
    };
  });
  check('弹层有称呼输入', fieldCount && fieldCount.text === 1);
  check('弹层有出生时间输入', fieldCount && fieldCount.dt === 1);
  check('弹层有出生体重输入', fieldCount && fieldCount.num === 1);
  check('弹层有两种分娩方式', fieldCount && fieldCount.seg === 2, fieldCount && fieldCount.seg + ' 个');
  check('出生时间默认沿用第一个宝宝的（双胎同一天）', fieldCount && fieldCount.dtValue === BORN_BIG + 'T09:00', fieldCount && fieldCount.dtValue);

  const inputs = await page.$$('.sheet input');
  // 顺序：称呼 / 出生时间 / 体重
  await setValue(inputs[0], '妹妹');
  await setValue(inputs[1], TODAY + 'T10:20');
  await setValue(inputs[2], '2800');
  await page.screenshot({ path: OUT + 'baby-sheet.png', fullPage: false });
  const added = await clickText('加上这个宝宝', '.sheet');
  check('能保存新宝宝', added);
  await sleep(500);

  const r1 = await babyRows();
  check('变成两行', r1.length === 2, r1.length + ' 行');
  check('新宝宝叫妹妹', r1[1] && r1[1].name === '妹妹', r1[1] && r1[1].name);
  check('老宝宝自动叫大宝', r1[0] && r1[0].name === '大宝', r1[0] && r1[0].name);
  check('加完切到新宝宝', r1[1] && r1[1].active === true && r1[0] && r1[0].active === false);
  check('非当前宝宝给「切换」', r1[0] && r1[0].act === 'switch', r1[0] && r1[0].act);
  check('当前宝宝给「编辑」', r1[1] && r1[1].act === 'edit', r1[1] && r1[1].act);

  const p1 = await readProfile();
  check('落库：babies 两条', p1 && p1.babies && p1.babies.length === 2, p1 && p1.babies && p1.babies.length);
  check(
    '老大的出生体重被继承下来（3400g）',
    p1 && p1.babies[0].birth && p1.babies[0].birth.birthWeightG === 3400,
    p1 && p1.babies[0].birth && String(p1.babies[0].birth.birthWeightG)
  );
  check(
    '老大的出生时间没被改写',
    p1 && p1.babies[0].birth && p1.babies[0].birth.bornAt === BORN_BIG + 'T09:00',
    p1 && p1.babies[0].birth && p1.babies[0].birth.bornAt
  );
  check('老二体重 2800g', p1 && p1.babies[1].birth && p1.babies[1].birth.birthWeightG === 2800, p1 && p1.babies[1].birth && String(p1.babies[1].birth.birthWeightG));
  check('落库：当前宝宝指向老二', p1 && p1.activeBabyId === p1.babies[1].id);
  await page.screenshot({ path: OUT + 'baby-two.png', fullPage: false });

  /* ---------- 3. 切过去之后读数不串 ---------- */
  await page.goto(BASE + '#/nb/feed', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  const t2 = await tiles();
  check('新宝宝的喂养次数是 0（老大的两顿不算他的）', t2[0] && t2[0].value === '0次', t2[0] && t2[0].value);
  const feedTxt2 = await bodyText();
  check('新宝宝列表里没有老大的那两顿', feedTxt2.indexOf('左 10/右 8') < 0);
  check('新宝宝是空态', feedTxt2.indexOf('今天还没有记录') >= 0);

  await page.goto(BASE + '#/nb', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  const nbTxt2 = await bodyText();
  check('新生儿页顶栏换成老二的名字', nbTxt2.indexOf('新生儿喂养 · 妹妹') >= 0);
  check('日龄按老二的出生时间算（出生第 0 天）', nbTxt2.indexOf('出生第 0 天') >= 0);
  await page.screenshot({ path: OUT + 'baby-switch.png', fullPage: false });

  /* ---------- 4. 新记录带 babyId ---------- */
  await page.goto(BASE + '#/nb/feed', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  /* 补记按钮在「今天的每一次」这个分区头里；不给 scope 是为了不依赖第几个 .sec-head */
  const backfilled = await clickText('补记');
  check('能点「补记」落一条新记录', backfilled);
  await sleep(400);
  const ev2 = await readEvents();
  const mine = ev2.filter(function (e) {
    return e.type === 'nb_feed' && e.babyId;
  });
  check('切到老二后新记的喂养带上了 babyId', mine.length === 1, mine.length + ' 条');
  check('带的是老二的 id', mine[0] && p1 && mine[0].babyId === p1.babies[1].id, mine[0] && mine[0].babyId);

  /* 时间轴：老二名下只有这 1 条 */
  await page.goto(BASE + '#/timeline', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  const tlTwo = await bodyText();
  check('老二的记录条数正确（只看得到自己的 1 条）', tlTwo.indexOf('1 条') >= 0, tlTwo.match(/\d+ 条/));

  /* ---------- 5. 切回老大，旧记录还在 ---------- */
  await page.goto(BASE + '#/me', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  const back = await clickText('切换', '[data-babies]');
  check('能点「切换」切回老大', back);
  await sleep(500);
  const r2 = await babyRows();
  check('切回后老大是当前', r2[0] && r2[0].active === true && r2[1] && r2[1].active === false);

  await page.goto(BASE + '#/nb/feed', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  const t3 = await tiles();
  /* 老大的两顿 + 刚给老二补记的那顿不该算进来 → 仍是 2 */
  check('切回老大：两顿奶还在', t3[0] && t3[0].value === '2次', t3[0] && t3[0].value);
  const feedTxt3 = await bodyText();
  check('切回老大：能看到左 10/右 8', feedTxt3.indexOf('左 10/右 8') >= 0);

  await page.goto(BASE + '#/nb', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  const nbTxt3 = await bodyText();
  check('顶栏换回大宝', nbTxt3.indexOf('新生儿喂养 · 大宝') >= 0);
  check('日龄换回老大的（第 10 天）', nbTxt3.indexOf('出生第 10 天') >= 0);

  /* ---------- 6. 刷新后当前宝宝还在 ---------- */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(700);
  const nbTxt4 = await bodyText();
  check('刷新后仍是大宝（activeBabyId 落库）', nbTxt4.indexOf('新生儿喂养 · 大宝') >= 0);

  /* ---------- 7. 时间轴只列当前宝宝的 ---------- */
  await page.goto(BASE + '#/timeline', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  const tl3 = await bodyText();
  check('时间轴切回老大后是 3 条（两顿奶 + 一次尿）', tl3.indexOf('3 条') >= 0, (tl3.match(/\d+ 条/) || [''])[0]);

  /* ---------- 8. 版面 ---------- */
  await page.goto(BASE + '#/me', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  const layout = await page.evaluate(function () {
    const sw = document.querySelector('[data-baby-act="switch"]');
    const add = document.querySelector('[data-add-baby]');
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      switchH: sw ? Math.round(sw.getBoundingClientRect().height) : 0,
      addH: add ? Math.round(add.getBoundingClientRect().height) : 0,
    };
  });
  check('无横向溢出', layout.overflow <= 1, layout.overflow + 'px');
  check('「切换」触控区够大（>=44px）', layout.switchH >= 44, layout.switchH + 'px');
  check('「再加一个宝宝」触控区够大（>=44px）', layout.addH >= 44, layout.addH + 'px');
  await page.screenshot({ path: OUT + 'baby-me.png', fullPage: false });

  /* ---------- 9. 删掉加错的：先报数、删完记录重新合并可见 ---------- */
  await clickText('切换', '[data-babies]');
  await sleep(420);
  const openedEdit = await clickText('编辑', '[data-babies]');
  check('能打开宝宝的编辑弹层', openedEdit);
  const del1 = await clickText('删掉这个宝宝', '.sheet');
  check('删除要点两次（第一次只提示）', del1);
  const warn = await page.evaluate(function () {
    const el = document.querySelector('.sheet .note--danger');
    return el ? String(el.innerText) : '';
  });
  check('确认前报出这个宝宝名下的条数', warn.indexOf('名下已经记了 1 条') >= 0, warn.slice(0, 40));
  await page.screenshot({ path: OUT + 'baby-del.png', fullPage: false });
  const r4 = await babyRows();
  check('第一次点删除不真删', r4.length === 2, r4.length + ' 行');

  const del2 = await clickText('确认删掉这个宝宝', '.sheet');
  check('第二次点删除生效', del2);
  await sleep(600);
  const p2 = await readProfile();
  check('落库：只剩一个宝宝', p2 && p2.babies && p2.babies.length === 1, p2 && p2.babies && p2.babies.length);
  check('留下的那个是大宝', p2 && p2.babies[0].name === '大宝', p2 && p2.babies[0].name);
  const r5 = await babyRows();
  check('界面回到单宝宝的行，名字留着', r5.length === 1 && r5[0].name === '大宝', r5[0] && r5[0].name);

  await page.goto(BASE + '#/nb/feed', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  const t4 = await tiles();
  /* 只剩一个宝宝时 belongsToActiveBaby 短路成「全都算自己的」：
     刚删掉那个名下的 1 条会重新出现，不会因为删档集体消失 */
  check('删到只剩一个：两边的记录合并可见（3 次）', t4[0] && t4[0].value === '3次', t4[0] && t4[0].value);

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
