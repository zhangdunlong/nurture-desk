#!/usr/bin/env node
/**
 * 首页「宝宝这一周」回归。
 *
 * 断的不是「有没有这张卡」，而是四件具体的事：
 *   1. 物品类比、身长、体重都渲染出真实数字（不是占位符）
 *   2. 比例条按比例走，不是两条都 100%
 *   3. 第 20 周换量法那条说明会出现（这是最容易在改版里被删掉的一句，
 *      删了用户就会以为数据错了）
 *   4. 全孕周对照表 4–40 周一周不少，当前周高亮
 *
 * 顺带确认新增的这块没有把首页原有内容挤掉（首屏大卡、进度环、三格数字还在）。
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
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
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
await sleep(700);

async function card() {
  return page.evaluate(function () {
    const root = document.querySelector('[data-babynow]');
    if (!root) return null;
    const t = function (s) {
      const el = root.querySelector(s);
      return el ? String(el.innerText || '').replace(/\s+/g, ' ').trim() : '';
    };
    const bars = Array.prototype.slice.call(root.querySelectorAll('.bbar__fill')).map(function (b) {
      return b.style.width;
    });
    /* 插图：光有 <svg> 标签不算数 —— 里面一个图形都没有的 svg 也是 svg。
       所以数一下子元素，再看它和文案的左右关系（图必须在左、和标题同一行）。 */
    const artEl = root.querySelector('.babynow__hero .iart svg');
    const titleEl = root.querySelector('.babynow__hero .babynow__title');
    const artBox = artEl ? artEl.getBoundingClientRect() : null;
    const titleBox = titleEl ? titleEl.getBoundingClientRect() : null;
    return {
      title: t('.babynow__title'),
      item: t('.babynow__item'),
      len: t('[data-baby-len]'),
      /* 身长下面那行小字带着量法（「头臀长」/「头到脚」）。
         它必须和数值同口径：20 周是 16.4cm，那就只能是头臀长。 */
      lenUnit: t('.bstat__u'),
      weight: t('[data-baby-weight]'),
      week: t('.babynow__week'),
      blocks: Array.prototype.slice.call(root.querySelectorAll('.bblk__p')).map(function (p) {
        return String(p.innerText || '').trim();
      }),
      bars: bars,
      switchNote: !!root.querySelector('.babynow__switch'),
      around: t('.babynow__around'),
      art: {
        found: !!artEl,
        shapes: artEl ? artEl.children.length : 0,
        w: artBox ? Math.round(artBox.width) : 0,
        h: artBox ? Math.round(artBox.height) : 0,
        left: artBox ? Math.round(artBox.left) : 0,
        titleLeft: titleBox ? Math.round(titleBox.left) : 0,
        sameRow: artBox && titleBox ? Math.abs(artBox.top + artBox.height / 2 - (titleBox.top + titleBox.height / 2)) < 26 : false,
      },
    };
  });
}

const c = await card();
check('首页孕期出现「宝宝这一周」', !!c);
if (c) {
  check('标题里有物品类比', c.item.length > 0 && c.title.indexOf(c.item) >= 0, c.title);
  check('身长渲染成真实数字', /^[\d.]+ cm$/.test(c.len), c.len);
  check('体重渲染成克或公斤', /(\d+ g|\d\.\d kg)$/.test(c.weight), c.weight);
  check(
    '本周变化与这周注意都有内容',
    c.blocks.length === 2 && c.blocks[0].length > 12 && c.blocks[1].length > 12,
    c.blocks
      .map(function (x) {
        return x.slice(0, 10);
      })
      .join(' / ')
  );
  check(
    '两条比例条宽度合法且不全满',
    c.bars.length === 2 &&
      c.bars.every(function (w) {
        const n = parseInt(w, 10);
        return n >= 4 && n <= 100;
      }) &&
      !(c.bars[0] === '100%' && c.bars[1] === '100%'),
    c.bars.join(' / ')
  );
  check('前后两周的类比都给了', c.around.indexOf('上周') >= 0 && c.around.indexOf('下周') >= 0, c.around);
  check('非 20 周时不出现换尺子说明', c.switchNote === false);
  check(
    '物品插图已渲染（不是空的 svg）',
    c.art.found && c.art.shapes >= 3,
    c.art.found ? c.art.shapes + ' 个图形' : '没有 .iart svg'
  );
  check(
    '插图尺寸在 50–66px（卡片里是焦点，不能缩成小标）',
    c.art.w >= 50 && c.art.w <= 66 && c.art.h >= 50 && c.art.h <= 66,
    c.art.w + '×' + c.art.h
  );
  check('插图在文案左边、同一行', c.art.left < c.art.titleLeft && c.art.sameRow, c.art.left + ' < ' + c.art.titleLeft + (c.art.sameRow ? ' · 同行' : ' · 不同行'));
  check('28 周的量法是「头到脚」', c.lenUnit.indexOf('头到脚') >= 0, c.lenUnit);
}

await page.screenshot({ path: OUT + 'baby-now-default.png' });

const keep = await page.evaluate(function () {
  return {
    hero: !!document.querySelector('.hero'),
    ring: !!document.querySelector('.ring'),
    tiles: document.querySelectorAll('.tile').length,
  };
});
check('首屏大卡与进度环还在', keep.hero && keep.ring);
check('三格数字还在', keep.tiles >= 3, String(keep.tiles));

await page.evaluate(function () {
  const b = document.querySelector('[data-baby-all]');
  if (b) b.click();
});
await sleep(500);
const table = await page.evaluate(function () {
  const rows = document.querySelectorAll('[data-baby-row]');
  const on = document.querySelector('.brow--on');
  /* 每行都该有小图。数「有图的行走数」比数 svg 总数更直接对得上 37 这个数，
     也顺带能发现「图放进去了但行内没渲染」这种情况。 */
  let withArt = 0;
  let shapes = 0;
  Array.prototype.forEach.call(rows, function (r) {
    const svg = r.querySelector('.brow__item .iart svg');
    if (!svg) return;
    withArt++;
    shapes += svg.children.length;
  });
  return {
    n: rows.length,
    first: rows[0] ? rows[0].getAttribute('data-baby-row') : '',
    last: rows[rows.length - 1] ? rows[rows.length - 1].getAttribute('data-baby-row') : '',
    on: on ? on.getAttribute('data-baby-row') : '',
    onText: on ? String(on.innerText).replace(/\s+/g, ' ').trim() : '',
    withArt: withArt,
    shapes: shapes,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});
check('对照表 4–40 周共 37 行', table.n === 37 && table.first === '4' && table.last === '40', table.n + ' 行 ' + table.first + '–' + table.last);
check('对照表当前孕周在表里高亮', table.on === '28', table.on + ' · ' + table.onText);
check('对照表每一行都有物品小图', table.withArt === 37 && table.shapes > 100, table.withArt + ' / 37 行 · ' + table.shapes + ' 个图形');
check('对照表没有横向溢出（多了一列小图也没挤出去）', table.overflow <= 0, table.overflow + 'px');
await page.screenshot({ path: OUT + 'baby-now-table.png' });
await page.evaluate(function () {
  const b = Array.prototype.slice.call(document.querySelectorAll('.sheet button')).filter(function (x) {
    return String(x.getAttribute('aria-label') || '').indexOf('关闭') >= 0;
  })[0];
  if (b) b.click();
});
await sleep(300);

/* 第 20 周：把预览日期拨到 20 周整，验证「换量法」那条说明会出现。
   passGate 建的档案是「200 天前的末次月经」，往前拨 60 天正好 140 天 = 20 周。 */
await page.evaluate(function () {
  const d = new Date();
  d.setDate(d.getDate() - 60);
  const p = function (x) {
    return x < 10 ? '0' + x : String(x);
  };
  window.localStorage.setItem('nd_preview_date', d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()));
});
await page.reload({ waitUntil: 'networkidle2' });
await sleep(900);
const c20 = await card();
check('预览到第 20 周时出现「换量法」说明', !!c20 && c20.switchNote === true, c20 ? c20.week : '无卡片');
check('第 20 周的类比是「一根香蕉」', !!c20 && c20.item === '一根香蕉', c20 ? c20.item : '');
check('第 20 周身长按头臀长口径（< 20cm）', !!c20 && parseFloat(c20.len) < 20, c20 ? c20.len : '');
check(
  '第 20 周的量法标签是「头臀长」',
  !!c20 && c20.lenUnit.indexOf('头臀长') >= 0 && c20.lenUnit.indexOf('头到脚') < 0,
  c20 ? c20.lenUnit : '无'
);
/* 20 周和 19 周同为头臀长，差值该给；真正跨过尺子的是 21 周（头到脚 vs 20 周的头臀长），
   那一格绝不能出现「比上周 +10cm」这种跨口径相减的结果。 */
check('第 20 周照常给身长差值（和上周同量法）', !!c20 && c20.lenUnit.indexOf('比上周') >= 0, c20 ? c20.lenUnit : '无');
await page.screenshot({ path: OUT + 'baby-now-week20.png' });

await page.evaluate(function () {
  const d = new Date();
  d.setDate(d.getDate() - 53);
  const p = function (x) {
    return x < 10 ? '0' + x : String(x);
  };
  window.localStorage.setItem('nd_preview_date', d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()));
});
await page.reload({ waitUntil: 'networkidle2' });
await sleep(900);
const c21 = await card();
check('第 21 周换成「头到脚」', !!c21 && c21.lenUnit.indexOf('头到脚') >= 0, c21 ? c21.week + ' · ' + c21.lenUnit : '无');
check('第 21 周不给身长差值（跨量法相减没有意义）', !!c21 && c21.lenUnit.indexOf('比上周') < 0, c21 ? c21.lenUnit : '无');
check('第 21 周的身长跳到 26cm 一档', !!c21 && parseFloat(c21.len) > 24, c21 ? c21.len : '');
await page.screenshot({ path: OUT + 'baby-now-week21.png' });

await page.evaluate(function () {
  window.localStorage.removeItem('nd_preview_date');
});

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
