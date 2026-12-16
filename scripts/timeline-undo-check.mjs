#!/usr/bin/env node
/**
 * 统一事件流的「通用撤销」验收。
 *
 * 背景：之前只有体征记录行能撤销，待办 / 胎动 / 宫缩 / 用药 / 产检节点记错了没有任何入口，
 * 用户只能忍着或者整库重来。时间轴是唯一能回看全部记录的地方，撤销放在行左滑露出的动作槽里
 * （手势本身归 swipe-check 管；这里只保证撤销按钮还是可点、还是两段式、尺寸与位置没坏）。
 *
 * 验收要点（都要真点，不能只看截图）：
 *   - 每行各有自己的撤销按钮，aria-label 带行名（不会点串行）
 *   - 第一下只变「确认撤销」，记录还在；第二下才真删，且只删这一条
 *   - 副标题条数跟着加减
 *   - 刷新后仍然不在（软删已落库，不是只从内存里抹掉）
 *   - 切筛选把待确认状态清掉
 *   - 按钮够大、不越屏宽、无脚本错误
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';
const STAMP = Date.now().toString().slice(-6);
const A = '撤销测试甲' + STAMP;
const B = '撤销测试乙' + STAMP;

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const results = [];
const errors = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: ok, detail: detail || '' });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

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

async function setValue(sel, value) {
  const ok = await page.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    sel,
    value
  );
  await sleep(160);
  return ok;
}

async function clickOne(sel) {
  const ok = await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await sleep(380);
  return ok;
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

/** 点筛选芯片：必须按精确文字匹配，并且限定在时间轴页内。
 *  用通用的「包含文字」去找按钮会先撞上侧边栏的「全部故事」（同在 DOM 里、排在前面），
 *  一按就跳到 /story/all —— 这个坑踩过一次。 */
async function clickChip(label) {
  const ok = await page.evaluate(function (t) {
    const chips = Array.prototype.slice.call(document.querySelectorAll('.page--timeline .chip'));
    const hit = chips.filter(function (c) {
      return String(c.innerText).trim() === t;
    })[0];
    if (!hit) return false;
    hit.click();
    return true;
  }, label);
  await sleep(420);
  return ok;
}

/** 点某一行（按行内文字定位）里的撤销按钮；两段式要点两次 */
async function clickUndoAt(rowText) {
  const ok = await page.evaluate(function (rt) {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--timeline .tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).replace(/\s+/g, ' ').indexOf(rt) >= 0;
    })[0];
    if (!hit) return false;
    const b = hit.querySelector('.undo');
    if (!b) return false;
    b.click();
    return true;
  }, rowText);
  await sleep(380);
  return ok;
}

async function rowTexts() {
  return page.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.page--timeline .tl__item')).map(function (r) {
      return String(r.innerText).replace(/\s+/g, ' ').trim();
    });
  });
}

async function pageText() {
  return page.evaluate(function () {
    const p = document.querySelector('.page--timeline');
    return p ? String(p.innerText) : '';
  });
}

/** 某一行的撤销按钮状态：文字、aria-label、尺寸 */
async function undoOf(rowText) {
  return page.evaluate(function (rt) {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--timeline .tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).replace(/\s+/g, ' ').indexOf(rt) >= 0;
    })[0];
    const b = hit ? hit.querySelector('.undo') : null;
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return {
      text: String(b.innerText).trim(),
      aria: b.getAttribute('aria-label') || '',
      h: Math.round(r.height),
      right: Math.round(r.right),
      ask: b.className.indexOf('undo--ask') >= 0,
    };
  }, rowText);
}

async function addTodo(title) {
  await clickOne('[aria-label="添加待办"]');
  await page.waitForSelector('.sheet', { timeout: 8000 });
  await setValue('#todo-title', title);
  await clickText('保存', '.sheet');
  await sleep(520);
}

try {
  /* ---------- 1. 进页面 ---------- */
  await page.goto(BASE + '#/timeline', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(function () {
    return document.body.innerText.indexOf('正在读取本机数据') < 0;
  }, { timeout: 20000 });
  await sleep(520);
  const base = (await rowTexts()).length;
  check('筛选芯片折行（不做横滚）', await page.evaluate(function () {
    const c = document.querySelector('.page--timeline .chips');
    return !!c && c.className.indexOf('chips--wrap') >= 0;
  }));

  /* ---------- 2. 加两条，保证「只删点中的那条」 ---------- */
  await addTodo(A);
  const enabledOne = (await rowTexts()).length;
  await addTodo(B);
  let rows = await rowTexts();
  check('两条待办都进了事件流', rows.length === base + 2 && rows.join(' ').indexOf(A) >= 0 && rows.join(' ').indexOf(B) >= 0, rows.length + ' 行');
  /* 副标题的「记错了左滑撤销」只在有记录时出现：空列表还教人怎么撤销，是噪音。
     文案跟着入口走 —— 按钮已经不在行尾，改成侧滑之后还写「点行尾」就是骗人 */
  check('副标题提示可以撤销', (await pageText()).indexOf('记错了左滑撤销') >= 0);

  const ua = await undoOf(A);
  const ub = await undoOf(B);
  check('每行各有撤销按钮', !!ua && !!ub);
  check('撤销按钮文字是「撤销」', !!ua && ua.text === '撤销', ua ? ua.text : '—');
  check('撤销按钮 aria-label 带行名（不会点串）', !!ua && ua.aria === '撤销：' + A, ua ? ua.aria : '—');
  check('撤销按钮高度够点（≥32）', !!ua && ua.h >= 32, ua ? ua.h + 'px' : '—');
  check('撤销按钮不越屏宽', !!ua && ua.right <= 390, ua ? ua.right + 'px' : '—');
  check('副标题条数跟上', (await pageText()).indexOf(rows.length + ' 条') >= 0, rows.length + ' 条');
  void enabledOne;
  await page.screenshot({ path: OUT + 'tl-undo-two.png', fullPage: false });

  /* ---------- 3. 第一下只「亮起」 ---------- */
  await clickUndoAt(A);
  const askA = await undoOf(A);
  rows = await rowTexts();
  check('第一下只变「确认撤销」', !!askA && askA.text === '确认撤销' && askA.ask, askA ? askA.text : '—');
  check('第一下不删记录', rows.length === base + 2 && rows.join(' ').indexOf(A) >= 0, rows.length + ' 行');
  check('确认态 aria-label 同步改成「确认撤销：」', !!askA && askA.aria === '确认撤销：' + A, askA ? askA.aria : '—');
  check('另一条不受影响（仍是「撤销」）', (await undoOf(B)).text === '撤销');
  await page.screenshot({ path: OUT + 'tl-undo-asking.png', fullPage: false });

  /* ---------- 4. 第二下真删，且只删这一条 ---------- */
  await clickUndoAt(A);
  rows = await rowTexts();
  check('第二下删掉该条', rows.length === base + 1 && rows.join(' ').indexOf(A) < 0, rows.length + ' 行');
  check('只删点中的那条，另一条还在', rows.join(' ').indexOf(B) >= 0);
  check('副标题条数跟着减', (await pageText()).indexOf(rows.length + ' 条') >= 0, rows.length + ' 条');
  check('删完没有残留的确认态', (await page.evaluate(function () {
    return document.querySelectorAll('.page--timeline .undo--ask').length;
  })) === 0);

  /* ---------- 5. 刷新后仍然不在（软删落库） ---------- */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await sleep(620);
  rows = await rowTexts();
  check('刷新后删掉的不掉回来', rows.join(' ').indexOf(A) < 0, rows.length + ' 行');
  check('刷新后没删的还在', rows.join(' ').indexOf(B) >= 0);

  /* ---------- 6. 切筛选清掉待确认状态 ---------- */
  await clickUndoAt(B);
  check('切筛选前确认态存在', (await undoOf(B)).ask);
  await clickChip('体征');
  await clickChip('全部');
  const onChip = await page.evaluate(function () {
    const c = document.querySelector('.page--timeline .chip--on');
    return c ? String(c.innerText).trim() : '无';
  });
  const stillAsking = await page.evaluate(function () {
    return document.querySelectorAll('.page--timeline .undo--ask').length;
  });
  check('切筛选后不留「确认撤销」亮着', stillAsking === 0, stillAsking + ' 个');
  rows = await rowTexts();
  check('没确认就切换，记录没被误删', rows.join(' ').indexOf(B) >= 0, onChip + ' / ' + rows.join(' | ').slice(0, 60));

  /* ---------- 7. 版面 ---------- */
  const over = await page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('无横向溢出', over <= 1, over + 'px');
  await page.screenshot({ path: OUT + 'tl-undo-back.png', fullPage: false });

  /* ---------- 8. 同一套撤销在「症状用药」也能用（记在哪儿就能在哪儿撤） ---------- */
  const MED = '撤销测试药' + STAMP;
  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.page--log', { timeout: 20000 });
  await sleep(520);
  const segOk = await page.evaluate(function () {
    const bs = Array.prototype.slice.call(document.querySelectorAll('.page--log .seg__btn'));
    const hit = bs.filter(function (b) {
      return String(b.innerText).trim() === '症状用药';
    })[0];
    if (!hit) return false;
    hit.click();
    return true;
  });
  await sleep(420);
  check('记录页能切到「症状用药」', segOk);
  await setValue('#med-name', MED);
  await clickText('记录一条', '.page--log');
  const medRow = await page.evaluate(function (t) {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--log .rows .row, .page--log .card--flush .row'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf(t) >= 0;
    })[0];
    if (!hit) return null;
    const b = hit.querySelector('.undo');
    return b ? { text: String(b.innerText).trim(), aria: b.getAttribute('aria-label') } : { text: '', aria: '' };
  }, MED);
  check('用药记录行有撤销按钮', !!medRow && medRow.text === '撤销', medRow ? medRow.text : '没找到行');
  check('用药撤销的 aria-label 带药名', !!medRow && medRow.aria === '撤销：用药 ' + MED, medRow ? medRow.aria : '—');
  await page.evaluate(function (t) {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--log .row'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf(t) >= 0;
    })[0];
    if (hit) hit.querySelector('.undo').click();
  }, MED);
  await sleep(320);
  const medAsk = await page.evaluate(function (t) {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--log .row'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf(t) >= 0;
    })[0];
    const b = hit ? hit.querySelector('.undo') : null;
    return b ? String(b.innerText).trim() : '';
  }, MED);
  check('用药撤销也是两段式（第一下不删）', medAsk === '确认撤销', medAsk);
  await page.evaluate(function (t) {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--log .row'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf(t) >= 0;
    })[0];
    if (hit) hit.querySelector('.undo').click();
  }, MED);
  await sleep(420);
  const medGone = await page.evaluate(function (t) {
    return String(document.querySelector('.page--log').innerText).indexOf(t) < 0;
  }, MED);
  check('用药记录第二下真删掉', medGone);
  await page.screenshot({ path: OUT + 'tl-undo-med.png', fullPage: false });

  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' / '));
} catch (e) {
  console.log('  FAIL 运行中断：' + e.message);
  results.push({ name: '运行中断', ok: false, detail: e.message });
} finally {
  await browser.close();
}

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n事件流撤销  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
