#!/usr/bin/env node
/**
 * 侧滑操作行（时间轴 / 回收站）验收。
 *
 * 这个手势的坑几乎都在「看起来动了」之外：
 *   - 关闭时动作按钮被内容盖着 —— 真实手指点上去不能误删（DOM click 能中，不代表手指能中）；
 *   - 跟手要 1:1 到露出宽度为止，再拉才能变橡皮筋（超出 ×0.5）、往回推只剩 ×0.15；
 *   - 松手判定看「位置 + 速度投影」：拖过一半开、轻甩一小段也开、拖一半停住再松手不开；
 *   - 一次只开一行；点开着的那一行内容 / 点另一行都要合上；
 *   - 键盘 Tab 到动作按钮时要把行划开（不然焦点落在看不见的按钮上）；
 *   - 减弱动态效果下不演弹簧但照样能划、能改；
 *   - 真实触摸下 touch-action: pan-y 不能让浏览器把横划抢成滚动。
 *
 * 要先起 npm run dev（打 5199）。
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';
const STAMP = Date.now().toString().slice(-6);
const A = '侧滑甲' + STAMP;
const B = '侧滑乙' + STAMP;
const C = '侧滑丙' + STAMP;

const results = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: ok });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const errors = [];
let page;
try {
  page = await browser.newPage();
  page.on('pageerror', function (e) {
    errors.push(String(e).slice(0, 200));
  });
  page.on('console', function (m) {
    if (m.type() === 'error') {
      const t = m.text();
      if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
      errors.push(t.slice(0, 200));
    }
  });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await page.goto(BASE + '#/timeline', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.page--timeline', { timeout: 20000 });
  await sleep(700);

  /* 页面内小工具：定位行、读露出多少、读动作层状态、派发指针事件。
     时间戳用事件自己的 timeStamp（也就是 performance.now），所以速度是按真实
     node 侧 sleep 出来的间隔算的，不是写死的数。 */
  await page.evaluate(function () {
    window.__find = function (kind, name) {
      const sel = kind === 'trash' ? '[data-trash-row]' : '.page--timeline .tl__item';
      const rows = Array.prototype.slice.call(document.querySelectorAll(sel));
      return (
        rows.filter(function (r) {
          return String(r.innerText).indexOf(name) >= 0;
        })[0] || null
      );
    };
    window.__tx = function (row) {
      const m = getComputedStyle(row.querySelector('.swipe__content')).transform;
      const p = m.match(/matrix\(([^)]+)\)/);
      if (!p) return 0;
      const v = -parseFloat(p[1].split(',')[4]);
      return Math.round(v * 100) / 100;
    };
    window.__state = function (kind, name) {
      const r = window.__find(kind, name);
      if (!r) return null;
      const a = r.querySelector('.swipe__actions');
      const act = r.querySelector(kind === 'trash' ? '.undo--restore' : '.undo');
      const ar = a.getBoundingClientRect();
      const ur = act.getBoundingClientRect();
      const top = document.elementFromPoint(ur.left + ur.width / 2, ur.top + ur.height / 2);
      return {
        open: r.getAttribute('data-swipe-open'),
        reveal: window.__tx(r),
        actionsW: Math.round(ar.width * 100) / 100,
        drag: r.className.indexOf('swipe--drag') >= 0,
        move: r.className.indexOf('swipe--move') >= 0,
        actText: String(act.innerText).trim(),
        actAria: act.getAttribute('aria-label') || '',
        actW: Math.round(ur.width),
        actH: Math.round(ur.height),
        actRight: Math.round(ur.right),
        actOnTop: top === act || act.contains(top),
        rows: document.querySelectorAll(kind === 'trash' ? '[data-trash-row]' : '.page--timeline .tl__item').length,
      };
    };
    window.__acts = function (kind, name) {
      const r = window.__find(kind, name);
      if (!r) return [];
      return Array.prototype.slice.call(r.querySelectorAll('.swipe__actions button')).map(function (b) {
        const rc = b.getBoundingClientRect();
        return {
          text: String(b.innerText).trim(),
          aria: b.getAttribute('aria-label') || '',
          w: Math.round(rc.width),
          h: Math.round(rc.height),
          x: Math.round(rc.left + rc.width / 2),
          y: Math.round(rc.top + rc.height / 2),
        };
      });
    };
    window.__actPoint = function (kind, name, idx) {
      const bs = window.__acts(kind, name);
      const b = bs[idx || 0];
      return b ? { x: b.x, y: b.y } : null;
    };
    window.__fire = function (type, dx, dy) {
      const d = window.__d;
      if (!d) return false;
      const up = type === 'pointerup' || type === 'pointercancel';
      d.dx = dx || 0;
      d.dy = dy || 0;
      d.el.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 11,
          pointerType: 'touch',
          isPrimary: true,
          clientX: Math.round(d.x - d.dx),
          clientY: Math.round(d.y + d.dy),
          button: 0,
          buttons: up ? 0 : 1,
        })
      );
      return true;
    };
    window.__down = function (kind, name) {
      const r = window.__find(kind, name);
      if (!r) return false;
      const c = r.querySelector('.swipe__content');
      const b = c.getBoundingClientRect();
      window.__d = { el: c, x: b.left + b.width / 2 - 30, y: b.top + b.height / 2, dx: 0, dy: 0 };
      window.__fire('pointerdown', 0, 0);
      return true;
    };
    window.__move = function (dx, dy) {
      return window.__fire('pointermove', dx, dy || 0);
    };
    window.__up = function () {
      const ok = window.__fire('pointerup', 0, 0);
      window.__d = null;
      return ok;
    };
  });

  async function addTodo(name) {
    await page.evaluate(function () {
      const b = document.querySelector('.page--timeline .topbar__actions button[aria-label="添加待办"]');
      if (b) b.click();
    });
    await sleep(380);
    await page.type('#todo-title', name, { delay: 8 });
    await page.evaluate(function () {
      const b = Array.prototype.slice.call(document.querySelectorAll('.sheet button')).filter(function (x) {
        return String(x.innerText).trim() === '保存';
      })[0];
      if (b) b.click();
    });
    await sleep(480);
  }
  async function grab(kind, name) {
    return page.evaluate(
      function (k, n) {
        return window.__down(k, n);
      },
      kind,
      name
    );
  }
  async function moveTo(dx, dy) {
    return page.evaluate(
      function (x, y) {
        return window.__move(x, y);
      },
      dx,
      dy || 0
    );
  }
  async function release() {
    return page.evaluate(function () {
      return window.__up();
    });
  }
  async function state(kind, name) {
    return page.evaluate(
      function (k, n) {
        return window.__state(k, n);
      },
      kind,
      name
    );
  }
  async function acts(kind, name) {
    return page.evaluate(
      function (k, n) {
        return window.__acts(k, n);
      },
      kind,
      name
    );
  }
  async function actPoint(kind, name, idx) {
    return page.evaluate(
      function (k, n, i) {
        return window.__actPoint(k, n, i);
      },
      kind,
      name,
      idx || 0
    );
  }
  async function tapContent(kind, name) {
    return page.evaluate(
      function (k, n) {
        window.__down(k, n);
        window.__up();
        return true;
      },
      kind,
      name
    );
  }
  /** 慢拖到某个位置、停住超过 80ms 再松手（让速度作废，只由位置决定去留） */
  async function slowDrag(kind, name, dx) {
    await grab(kind, name);
    await moveTo(dx, 0);
    await sleep(120);
    await release();
  }

  await addTodo(A);
  await addTodo(B);
  await addTodo(C);

  /* ---------- 1. 结构：行是侧滑行，动作在槽里、关着时被盖住 ---------- */
  const s0 = await state('timeline', A);
  check('时间轴行是侧滑行（data-swipe-open=0）', !!s0 && s0.open === '0');
  check('未划开时内容不动（reveal 0）', !!s0 && s0.reveal === 0, s0 ? String(s0.reveal) : '无');
  check('动作槽宽度 102（内容要平移的距离就是它）', !!s0 && Math.abs(s0.actionsW - 102) < 1, s0 ? s0.actionsW + 'px' : '无');
  check('撤销胶囊 44px 高、不越屏宽', !!s0 && s0.actH >= 44 && s0.actRight <= 390, s0 ? s0.actH + 'px / ' + s0.actRight + 'px' : '无');
  check('动作按钮在 DOM 里（读屏能读到、aria 带行名）', !!s0 && s0.actAria === '撤销：' + A, s0 ? s0.actAria : '无');
  check('关着时按钮被内容盖住（elementFromPoint 不是按钮）', !!s0 && s0.actOnTop === false);

  /* 真实手指点被盖住的按钮中心：只能点到内容，不能触发删除 */
  const p0 = await actPoint('timeline', A, 0);
  await page.touchscreen.tap(p0.x, p0.y);
  await sleep(420);
  const s0b = await state('timeline', A);
  check('关着时真点按钮位置 = 点内容，不会误删也未进入确认态', !!s0b && s0b.rows === 3 && s0b.actText === '撤销' && s0b.open === '0', s0b ? s0b.rows + ' 行 / ' + s0b.actText : '无');

  /* ---------- 2. 跟手：拖动 1:1，松手不到一半弹回 ---------- */
  await grab('timeline', A);
  await moveTo(30, 0);
  await sleep(30);
  const s1 = await state('timeline', A);
  check('跟手：向左拖 30px，内容露出 30px', !!s1 && Math.abs(s1.reveal - 30) <= 0.6, s1 ? String(s1.reveal) : '无');
  check('拖动中行带 swipe--drag（合成层提示）', !!s1 && s1.drag === true);
  await sleep(120);
  await release();
  await sleep(700);
  const s2 = await state('timeline', A);
  check('拖不到一半、停住再松手 → 弹回原位', !!s2 && s2.reveal === 0 && s2.open === '0', s2 ? s2.reveal + 'px / ' + s2.open : '无');
  check('弹回后不再带拖动/动画类', !!s2 && s2.drag === false && s2.move === false);

  /* ---------- 3. 橡皮筋：超过露出宽度只跟一半 ---------- */
  await grab('timeline', A);
  await moveTo(102, 0);
  const s3 = await state('timeline', A);
  check('拖到露出宽度时正好 1:1（102）', !!s3 && Math.abs(s3.reveal - 102) <= 0.6, s3 ? String(s3.reveal) : '无');
  await moveTo(200, 0);
  const s4 = await state('timeline', A);
  check('再拉到 200：超出部分只跟 0.5（应 151）', !!s4 && Math.abs(s4.reveal - 151) <= 1.5, s4 ? String(s4.reveal) : '无');
  await sleep(120);
  await release();
  await sleep(900);
  const s5 = await state('timeline', A);
  check('松手过了一半 → 停在划开位（102）', !!s5 && s5.open === '1' && Math.abs(s5.reveal - 102) <= 0.6, s5 ? s5.reveal + 'px / ' + s5.open : '无');
  check('划开后按钮露出来了（真实点得到）', !!s5 && s5.actOnTop === true);

  /* ---------- 4. 回推的橡皮筋：已开时往右拉只剩 0.15，松手合上 ---------- */
  await grab('timeline', A);
  await moveTo(-40, 0);
  const s6 = await state('timeline', A);
  check('已开时往右拉 40：先按 1:1 收回到 62', !!s6 && Math.abs(s6.reveal - 62) <= 0.6, s6 ? String(s6.reveal) : '无');
  await moveTo(-140, 0);
  const s7 = await state('timeline', A);
  check('再往右 100 推过头：只剩 0.15（约 -5.7）', !!s7 && s7.reveal < 0 && Math.abs(s7.reveal + 5.7) <= 0.4, s7 ? String(s7.reveal) : '无');
  await sleep(120);
  await release();
  await sleep(800);
  const s8 = await state('timeline', A);
  check('往右推过头松手 → 合上到 0', !!s8 && s8.reveal === 0 && s8.open === '0', s8 ? s8.reveal + 'px / ' + s8.open : '无');

  /* ---------- 5. 轻甩一小段也开（速度投影），停住再松手不算 ---------- */
  await grab('timeline', A);
  await moveTo(14, 0);
  await sleep(14);
  await moveTo(28, 0);
  await release();
  await sleep(900);
  const s9 = await state('timeline', A);
  check('只拖 28px 但甩得快 → 也划开', !!s9 && s9.open === '1' && Math.abs(s9.reveal - 102) <= 0.6, s9 ? s9.reveal + 'px / ' + s9.open : '无');
  await tapContent('timeline', A);
  await sleep(750);
  const s10 = await state('timeline', A);
  check('轻点划开的那一行内容 → 合上', !!s10 && s10.reveal === 0 && s10.open === '0', s10 ? s10.reveal + 'px / ' + s10.open : '无');

  await grab('timeline', A);
  await moveTo(16, 0);
  await sleep(8);
  await moveTo(34, 0);
  await sleep(170);
  await release();
  await sleep(750);
  const s11 = await state('timeline', A);
  check('快拖到 34 后停住 170ms 再松手 → 速度作废，不开', !!s11 && s11.reveal === 0 && s11.open === '0', s11 ? s11.reveal + 'px / ' + s11.open : '无');

  /* ---------- 6. 一次只开一行 ---------- */
  await grab('timeline', A);
  await moveTo(70, 0);
  await sleep(120);
  await release();
  await sleep(900);
  const sA = await state('timeline', A);
  check('A 先划开（70px 松手 → 102）', !!sA && sA.open === '1' && Math.abs(sA.reveal - 102) <= 0.6);
  await grab('timeline', B);
  await moveTo(70, 0);
  await sleep(120);
  await release();
  await sleep(1000);
  const sA2 = await state('timeline', A);
  const sB = await state('timeline', B);
  check('再划开 B：A 自动合上', !!sA2 && sA2.open === '0' && sA2.reveal === 0, sA2 ? sA2.reveal + 'px' : '无');
  check('B 划开了（一次只留一行开着）', !!sB && sB.open === '1' && Math.abs(sB.reveal - 102) <= 0.6, sB ? sB.reveal + 'px' : '无');
  await page.screenshot({ path: OUT + 'swipe-open-timeline.png', fullPage: false });

  /* 点开着的那一行内容 = 合上 */
  await tapContent('timeline', B);
  await sleep(750);
  const sB2 = await state('timeline', B);
  check('轻点 B 内容合上', !!sB2 && sB2.open === '0' && sB2.reveal === 0);

  /* 划开时点页面别处（不在行上）→ 合上 */
  await grab('timeline', A);
  await moveTo(70, 0);
  await sleep(120);
  await release();
  await sleep(900);
  const sOut0 = await state('timeline', A);
  check('A 划开（准备测点别处合上）', !!sOut0 && sOut0.open === '1');
  const ptHead = await page.evaluate(function () {
    const el = document.querySelector('.page--timeline .sec-title');
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.touchscreen.tap(ptHead.x, ptHead.y);
  await sleep(800);
  const sOut1 = await state('timeline', A);
  check('点页面别处（不在行上）→ 划开的行合上', !!sOut1 && sOut1.open === '0' && sOut1.reveal === 0, sOut1 ? sOut1.reveal + 'px / ' + sOut1.open : '无');

  /* 划开时切筛选再切回来：不残留划开状态（行会重建，状态得清） */
  await grab('timeline', A);
  await moveTo(70, 0);
  await sleep(120);
  await release();
  await sleep(900);
  const sF0 = await state('timeline', A);
  check('A 再划开（准备测切筛选）', !!sF0 && sF0.open === '1');
  await page.evaluate(function () {
    const cs = Array.prototype.slice.call(document.querySelectorAll('.page--timeline .chip'));
    const hit = cs.filter(function (c) {
      return String(c.innerText).trim() === '体征';
    })[0];
    if (hit) hit.click();
  });
  await sleep(480);
  await page.evaluate(function () {
    const cs = Array.prototype.slice.call(document.querySelectorAll('.page--timeline .chip'));
    const hit = cs.filter(function (c) {
      return String(c.innerText).trim() === '全部';
    })[0];
    if (hit) hit.click();
  });
  await sleep(700);
  const sF1 = await state('timeline', A);
  check('划开时切筛选、切回来不残留划开状态', !!sF1 && sF1.open === '0' && sF1.reveal === 0, sF1 ? sF1.reveal + 'px / ' + sF1.open : '无');

  /* ---------- 7. 键盘 Tab 到动作按钮：行自动划开 ---------- */
  await page.evaluate(function (n) {
    const r = window.__find('timeline', n);
    if (r) r.querySelector('.undo').focus();
  }, C);
  await sleep(850);
  const sC = await state('timeline', C);
  const focused = await page.evaluate(function (n) {
    const r = window.__find('timeline', n);
    const b = r ? r.querySelector('.undo') : null;
    return { active: document.activeElement === b, aria: b ? b.getAttribute('aria-label') : '' };
  }, C);
  check('聚焦关闭行里的撤销按钮 → 行自动划开（看得见焦点）', !!sC && sC.open === '1' && Math.abs(sC.reveal - 102) <= 0.6, sC ? sC.reveal + 'px' : '无');
  check('焦点确实落在按钮上', !!focused && focused.active === true, focused ? focused.aria : '无');
  await page.evaluate(function () {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  });
  await tapContent('timeline', C);
  await sleep(750);

  /* ---------- 8. 划开后点胶囊：真实点、两段式才删 ---------- */
  await grab('timeline', A);
  await moveTo(70, 0);
  await sleep(120);
  await release();
  await sleep(900);
  const openA = await state('timeline', A);
  check('A 划开准备撤销', !!openA && openA.open === '1');
  const pA = await actPoint('timeline', A, 0);
  await page.touchscreen.tap(pA.x, pA.y);
  await sleep(360);
  const sAsk = await state('timeline', A);
  check('第一下：按钮变「确认撤销」、行仍开着', !!sAsk && sAsk.actText === '确认撤销' && sAsk.open === '1', sAsk ? sAsk.actText : '无');
  check('确认态 aria-label 跟着改', !!sAsk && sAsk.actAria === '确认撤销：' + A, sAsk ? sAsk.actAria : '无');
  check('第一下不删记录', !!sAsk && sAsk.rows === 3, sAsk ? sAsk.rows + ' 行' : '无');
  await page.screenshot({ path: OUT + 'swipe-ask-timeline.png', fullPage: false });
  await page.touchscreen.tap(pA.x, pA.y);
  await sleep(520);
  const goneA = await state('timeline', A);
  check('第二下：这条从时间轴消失', goneA === null);
  check('别的行没受牵连（还有 2 行）', await page.evaluate(function () {
    return document.querySelectorAll('.page--timeline .tl__item').length;
  }) === 2);

  /* ---------- 9. 回收站：划开露出「恢复 / 彻底删」 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('.page--timeline .topbar__actions [data-trash-open]');
    if (b) b.click();
  });
  await sleep(620);
  const t0 = await state('trash', A);
  check('回收站行也是侧滑行（关着时 reveal 0）', !!t0 && t0.open === '0' && t0.reveal === 0);
  check('回收站动作槽 192px（恢复 78 + 6 + 彻底删 90 + 边距）', !!t0 && Math.abs(t0.actionsW - 192) < 1, t0 ? t0.actionsW + 'px' : '无');
  check('关着时恢复按钮被内容盖住', !!t0 && t0.actOnTop === false);
  const tActs = await acts('trash', A);
  check(
    '两个动作：恢复 / 彻底删，都是 44px 高',
    tActs.length === 2 && tActs[0].text === '恢复' && tActs[1].text === '彻底删' && tActs[0].h === 44 && tActs[1].h === 44,
    tActs.length === 2 ? tActs[0].text + ' ' + tActs[0].w + 'px/' + tActs[1].text + ' ' + tActs[1].w + 'px' : '无'
  );
  check('恢复的 aria 带记录名', tActs.length === 2 && tActs[0].aria === '恢复：' + A, tActs.length ? tActs[0].aria : '无');
  check('彻底删的 aria 说清不可恢复', tActs.length === 2 && tActs[1].aria.indexOf('不可恢复') > 0, tActs.length ? tActs[1].aria : '无');

  /* 恢复前先把 B 也删进回收站，凑两行测「一次只开一行」 */
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(460);
  await grab('timeline', B);
  await moveTo(70, 0);
  await sleep(120);
  await release();
  await sleep(900);
  const pB = await actPoint('timeline', B, 0);
  await page.touchscreen.tap(pB.x, pB.y);
  await sleep(340);
  await page.touchscreen.tap(pB.x, pB.y);
  await sleep(480);
  const goneB = await state('timeline', B);
  check('B 也划开删进回收站', goneB === null);

  await page.evaluate(function () {
    const b = document.querySelector('.page--timeline .topbar__actions [data-trash-open]');
    if (b) b.click();
  });
  await sleep(620);
  check('回收站里现在有两行', await page.evaluate(function () {
    return document.querySelectorAll('[data-trash-row]').length;
  }) === 2);

  /* 一次只开一行（回收站里） */
  await slowDrag('trash', A, 100);
  await sleep(900);
  const tA = await state('trash', A);
  check('回收站里划开 A（露出 192）', !!tA && tA.open === '1' && Math.abs(tA.reveal - 192) <= 0.8, tA ? tA.reveal + 'px' : '无');
  check('划开后「恢复」真实点得到', !!tA && tA.actOnTop === true);
  await page.screenshot({ path: OUT + 'swipe-open-trash.png', fullPage: false });
  await grab('trash', B);
  await moveTo(100, 0);
  await sleep(120);
  await release();
  await sleep(1000);
  const tA2 = await state('trash', A);
  const tB = await state('trash', B);
  check('再划开 B：A 自动合上', !!tA2 && tA2.open === '0' && tA2.reveal === 0, tA2 ? tA2.reveal + 'px' : '无');
  check('B 划开了', !!tB && tB.open === '1' && Math.abs(tB.reveal - 192) <= 0.8, tB ? tB.reveal + 'px' : '无');

  /* 点「恢复」：真实点，B 从回收站消失 */
  const pRestore = await actPoint('trash', B, 0);
  await page.touchscreen.tap(pRestore.x, pRestore.y);
  await sleep(620);
  const tB2 = await state('trash', B);
  check('点「恢复」：B 从回收站消失', tB2 === null);
  check('另一行 A 还在回收站', await page.evaluate(function (n) {
    return !!window.__find('trash', n);
  }, A) === true);

  /* 点「彻底删」：两段式 */
  await slowDrag('trash', A, 100);
  await sleep(900);
  const pPurge2 = await actPoint('trash', A, 1);
  await page.touchscreen.tap(pPurge2.x, pPurge2.y);
  await sleep(400);
  const tAsk = await acts('trash', A);
  check('第一下「彻底删」→ 变成「确认删」，这条还在', tAsk.length === 2 && tAsk[1].text === '确认删' && tAsk[1].aria.indexOf('确认删：') === 0, tAsk.length === 2 ? tAsk[1].text + ' / ' + tAsk[1].aria.slice(0, 14) : '无');
  await page.touchscreen.tap(pPurge2.x, pPurge2.y);
  await sleep(520);
  const emptyText = await page.evaluate(function () {
    const e = document.querySelector('[data-trash-list] .empty');
    return e ? String(e.innerText).trim() : '';
  });
  check('第二下真删：回收站空了', await page.evaluate(function () {
    return document.querySelectorAll('[data-trash-row]').length;
  }) === 0 && emptyText.length > 0, emptyText);
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(480);
  check('恢复后的 B 回到了时间轴', await page.evaluate(function (n) {
    return !!window.__find('timeline', n);
  }, B) === true);
  check('彻底删掉的 A 不在时间轴里', await page.evaluate(function (n) {
    return !window.__find('timeline', n);
  }, A) === true);

  /* ---------- 10. 真实触摸：横划跟手，竖划不触发 ---------- */
  const ptC = await page.evaluate(function (n) {
    const r = window.__find('timeline', n);
    if (!r) return null;
    const b = r.querySelector('.swipe__content').getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2 + 40), y: Math.round(b.top + b.height / 2) };
  }, C);
  const cdp = await page.createCDPSession();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: ptC.x, y: ptC.y, id: 1 }] });
  for (const dx of [12, 26, 42, 58, 74]) {
    await sleep(22);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: ptC.x - dx, y: ptC.y, id: 1 }] });
  }
  /* dispatchTouchEvent 返回只代表事件进了队列；等浏览器把最后一帧处理完再量，
     否则量到的是倒数第二三步（之前就量到过 58/74） */
  await sleep(90);
  const midC = await state('timeline', C);
  check('真实手指横划跟手（touch-action: pan-y 没让浏览器抢走）', !!midC && midC.reveal >= 64 && midC.reveal <= 80, midC ? midC.reveal + 'px' : '无');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(950);
  const afterC = await state('timeline', C);
  check('松手后停在划开位（102）', !!afterC && afterC.open === '1' && Math.abs(afterC.reveal - 102) <= 0.6, afterC ? afterC.reveal + 'px' : '无');

  /* 合上后竖着划（手指略偏一点）不该把行划开 */
  await tapContent('timeline', C);
  await sleep(750);
  const ptC2 = await page.evaluate(function (n) {
    const r = window.__find('timeline', n);
    if (!r) return null;
    const b = r.querySelector('.swipe__content').getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  }, C);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: ptC2.x, y: ptC2.y, id: 1 }] });
  for (const dy of [8, 18, 30, 44]) {
    await sleep(26);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: ptC2.x - 2, y: ptC2.y + dy, id: 1 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
  const afterVert = await state('timeline', C);
  check('竖着划（去滚页面）不会把行划开', !!afterVert && afterVert.open === '0' && afterVert.reveal === 0, afterVert ? afterVert.reveal + 'px / ' + afterVert.open : '无');
  await page.evaluate(function () {
    window.scrollTo(0, 0);
  });

  /* ---------- 11. 减弱动态效果：不演弹簧，但能划能改 ---------- */
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await grab('timeline', C);
  await moveTo(70, 0);
  await sleep(120);
  const calm = await page.evaluate(function (n) {
    window.__up();
    const r = window.__find('timeline', n);
    return { reveal: window.__tx(r), move: r.className.indexOf('swipe--move') >= 0 };
  }, C);
  check('减弱动态效果：松手立即停在划开位（不等弹簧）', Math.abs(calm.reveal - 102) <= 0.2, calm.reveal + 'px');
  check('减弱动态效果：不启动弹簧动画（无 swipe--move）', calm.move === false);
  await sleep(250);
  const calmOpen = await state('timeline', C);
  check('减弱动态效果：行仍是划开状态（功能还在）', !!calmOpen && calmOpen.open === '1', calmOpen ? calmOpen.open : '无');
  const calmClose = await page.evaluate(function (n) {
    window.__down('timeline', n);
    window.__up();
    const r = window.__find('timeline', n);
    return { reveal: window.__tx(r) };
  }, C);
  check('减弱动态效果：轻点内容立即合上', Math.abs(calmClose.reveal) <= 0.2, calmClose.reveal + 'px');
  await sleep(250);
  await page.emulateMediaFeatures([]);
  const calmAfter = await state('timeline', C);
  check('减弱动态效果下合上后状态同步', !!calmAfter && calmAfter.open === '0', calmAfter ? calmAfter.open : '无');

  /* ---------- 12. 版面与错误 ---------- */
  const over = await page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('无横向溢出', over <= 1, over + 'px');
  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' / '));
} catch (e) {
  console.log('  FAIL 运行中断：' + (e && e.message));
  results.push({ name: '运行中断', ok: false });
  if (page) {
    try {
      await page.screenshot({ path: OUT + 'swipe-fail.png', fullPage: false });
    } catch (err) {
      void err;
    }
  }
} finally {
  await browser.close();
}

const bad = results.filter(function (r) {
  return !r.ok;
}).length;
console.log('\n侧滑操作行  ' + (results.length - bad) + '/' + results.length + ' 通过');
process.exit(bad ? 1 : 0);
