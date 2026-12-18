#!/usr/bin/env node
/**
 * 首页「宝宝这一周」回归（2026-12-18 暖橙改版后）。
 *
 * 改版把原来直接铺在首页上的完整卡片收成了两处：
 *   1. 手机：阶段概览卡底部一整行「宝宝这一周 · 孕 N 周 · ≈ 物品 · 身长 · 体重」；
 *      桌面：右栏「本周信息」里的摘要卡。
 *   2. 点这一行 / 这张卡，从底部（桌面右侧）展开完整面板。
 *
 * 旧断言里直接读首页 `.babynow__title` / `.bbar__fill` / `.iart svg` 的部分因此失效：
 * 它们并没有被隐藏 DOM 糊弄，而是整体搬进了展开后的面板。现在分两段验：
 *   - 首页：摘要行有物品类比、真实身长体重，插图（橙瓣小兔）渲染出来；
 *   - 展开面板：完整内容一项不少 —— 物品类比、身长体重与量法、两条比例条、
 *     本周变化与这周注意、前后两周、20→21 周换量法说明、4–40 周 37 行对照表且当前周高亮。
 *
 * 旧的「首屏大卡与进度环还在」「三格数字还在」也失效：进度环与三格统计数字是旧版
 * 首页的结构，改版按确认稿换成了紧凑概览卡 + 进度条。这里改为验证进度值口径
 * （data-preg-progress、进度条宽度与显示值一致）以及四项快捷记录入口可达。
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

/** 首页摘要：阶段概览卡里的「宝宝这一周」入口行 */
async function summary() {
  return page.evaluate(function () {
    const root = document.querySelector('[data-babynow]');
    if (!root) return null;
    const t = function (el) {
      return el ? String(el.innerText || '').replace(/\s+/g, ' ').trim() : '';
    };
    const more = root.querySelector('[data-baby-all]');
    const hero = root.querySelector('.hero--preg');
    const pg = root.querySelector('[data-preg-progress]');
    const fill = pg ? pg.querySelector('.track i') : null;
    const art = root.querySelector('.hero__art');
    const ab = art ? art.getBoundingClientRect() : null;
    const hb = hero ? hero.getBoundingClientRect() : null;
    return {
      hero: !!hero,
      more: t(more),
      week: more ? t(more.querySelector('.babynow__week')) : '',
      facts: t(more ? more.querySelector('.hero__more-facts') : null),
      note: t(root.querySelector('.weeknote')),
      pct: pg ? Number(pg.getAttribute('data-preg-progress')) : -1,
      pctLabel: pg ? String(pg.getAttribute('aria-label') || '') : '',
      pctFill: fill ? String(fill.style.width || '') : '',
      heroH: hb ? Math.round(hb.height) : 0,
      art: art ? { shapes: art.children.length, w: Math.round(ab.width), h: Math.round(ab.height) } : null,
      quickCount: document.querySelectorAll('[data-quick-bar] .quick-action[data-quick]').length,
    };
  });
}

/** 展开后的完整「宝宝这一周」面板 */
async function detail() {
  return page.evaluate(function () {
    const root = document.querySelector('[data-sheet="1"]');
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
    const rows = root.querySelectorAll('[data-baby-row]');
    const on = root.querySelector('.brow--on');
    let withArt = 0;
    let shapes = 0;
    Array.prototype.forEach.call(rows, function (r) {
      const svg = r.querySelector('.brow__item .iart svg');
      if (!svg) return;
      withArt++;
      shapes += svg.children.length;
    });
    return {
      title: t('.babynow__title'),
      item: t('.babynow__item'),
      len: t('[data-baby-len]'),
      lenUnit: t('.bstat__u'),
      weight: t('[data-baby-weight]'),
      week: t('.babynow__week'),
      blocks: Array.prototype.slice.call(root.querySelectorAll('.bblk__p')).map(function (p) {
        return String(p.innerText || '').trim();
      }),
      bars: bars,
      switchNote: !!root.querySelector('.babynow__switch'),
      around: t('.babynow__around'),
      note: t('.babynow__note'),
      art: {
        found: !!artEl,
        shapes: artEl ? artEl.children.length : 0,
        w: artBox ? Math.round(artBox.width) : 0,
        h: artBox ? Math.round(artBox.height) : 0,
        left: artBox ? Math.round(artBox.left) : 0,
        titleLeft: titleBox ? Math.round(titleBox.left) : 0,
        sameRow: artBox && titleBox ? Math.abs(artBox.top + artBox.height / 2 - (titleBox.top + titleBox.height / 2)) < 26 : false,
      },
      rows: rows.length,
      first: rows[0] ? rows[0].getAttribute('data-baby-row') : '',
      last: rows[rows.length - 1] ? rows[rows.length - 1].getAttribute('data-baby-row') : '',
      on: on ? on.getAttribute('data-baby-row') : '',
      onText: on ? String(on.innerText).replace(/\s+/g, ' ').trim() : '',
      withArt: withArt,
      shapes: shapes,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

async function openWeek() {
  await page.evaluate(function () {
    const b = document.querySelector('[data-baby-all]');
    if (b) b.click();
  });
  await sleep(550);
}

async function closeWeek() {
  await page.evaluate(function () {
    const b = Array.prototype.slice.call(document.querySelectorAll('[data-sheet="1"] button')).filter(function (x) {
      return String(x.getAttribute('aria-label') || '').indexOf('关闭') >= 0;
    })[0];
    if (b) b.click();
  });
  await sleep(420);
}

async function setPreview(daysAgo) {
  await page.evaluate(function (n) {
    const d = new Date();
    d.setDate(d.getDate() - n);
    const p = function (x) {
      return x < 10 ? '0' + x : String(x);
    };
    window.localStorage.setItem('nd_preview_date', d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()));
  }, daysAgo);
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(900);
}

/* ---------- 28 周：首页摘要 ---------- */
const s = await summary();
check('首页孕期出现紧凑阶段概览卡', !!s && s.hero === true);
if (s) {
  check('概览卡高约 210px（不再是 469px 的整屏大卡）', s.heroH >= 170 && s.heroH <= 235, s.heroH + 'px');
  check('进度值是合法百分比，进度条宽度与之相同', s.pct >= 0 && s.pct <= 100 && s.pctFill === s.pct + '%', s.pct + '% · ' + s.pctFill);
  check('进度值写进 aria-label', s.pctLabel.indexOf('孕期进度') >= 0, s.pctLabel);
  check('摘要行有「宝宝这一周」与孕周', s.more.indexOf('宝宝这一周') >= 0 && s.week.indexOf('孕 28 周') >= 0, s.more);
  check('摘要行有物品类比、身长、体重', /≈ .+ · [\d.]+ cm · .+/.test(s.facts), s.facts);
  check('概览卡内有橙瓣小兔插图（非空 svg）', !!s.art && s.art.shapes >= 5 && s.art.w > 0 && s.art.h > 0, s.art ? s.art.shapes + ' 组 · ' + s.art.w + '×' + s.art.h : '无');
  check('医学口径小字保留', s.note.indexOf('B 超') >= 0, s.note);
  check('四项快捷记录入口都在（阶段概览之后直接可达）', s.quickCount === 4, String(s.quickCount));
}
await page.screenshot({ path: OUT + 'baby-now-default.png' });

/* ---------- 28 周：展开面板 ---------- */
await openWeek();
const c = await detail();
check('点摘要行展开「宝宝这一周」面板', !!c);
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
    '插图尺寸在 50–66px（面板里是焦点，不能缩成小标）',
    c.art.w >= 50 && c.art.w <= 66 && c.art.h >= 50 && c.art.h <= 66,
    c.art.w + '×' + c.art.h
  );
  check('插图在文案左边、同一行', c.art.left < c.art.titleLeft && c.art.sameRow, c.art.left + ' < ' + c.art.titleLeft + (c.art.sameRow ? ' · 同行' : ' · 不同行'));
  check('28 周的量法是「头到脚」', c.lenUnit.indexOf('头到脚') >= 0, c.lenUnit);
  check('医学免责声明保留', c.note.indexOf('±15%') >= 0 && c.note.indexOf('B 超') >= 0, c.note);
  check('对照表 4–40 周共 37 行', c.rows === 37 && c.first === '4' && c.last === '40', c.rows + ' 行 ' + c.first + '–' + c.last);
  check('对照表当前孕周在表里高亮', c.on === '28', c.on + ' · ' + c.onText);
  check('对照表每一行都有物品小图', c.withArt === 37 && c.shapes > 100, c.withArt + ' / 37 行 · ' + c.shapes + ' 个图形');
  check('对照表没有横向溢出', c.overflow <= 0, c.overflow + 'px');
  await page.screenshot({ path: OUT + 'baby-now-table.png' });
}
await closeWeek();
check('关闭按钮能收起面板', (await page.evaluate(function () { return !document.querySelector('[data-sheet="1"]'); })) === true);

/* ---------- 20 周：换量法说明 ---------- */
await setPreview(60);
const s20 = await summary();
check('预览到第 20 周时摘要行同步为 20 周', !!s20 && s20.week.indexOf('孕 20 周') >= 0, s20 ? s20.week + ' · ' + s20.facts : '无');
await openWeek();
const c20 = await detail();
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
check('第 20 周对照表高亮 20 周', !!c20 && c20.on === '20', c20 ? c20.on : '无');
await page.screenshot({ path: OUT + 'baby-now-week20.png' });
await closeWeek();

/* ---------- 21 周：换尺子后不再相减 ---------- */
await setPreview(53);
await openWeek();
const c21 = await detail();
check('第 21 周换成「头到脚」', !!c21 && c21.lenUnit.indexOf('头到脚') >= 0, c21 ? c21.week + ' · ' + c21.lenUnit : '无');
check('第 21 周不给身长差值（跨量法相减没有意义）', !!c21 && c21.lenUnit.indexOf('比上周') < 0, c21 ? c21.lenUnit : '无');
check('第 21 周的身长跳到 26cm 一档', !!c21 && parseFloat(c21.len) > 24, c21 ? c21.len : '');
await page.screenshot({ path: OUT + 'baby-now-week21.png' });
await closeWeek();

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
