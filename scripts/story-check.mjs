#!/usr/bin/env node
/**
 * 故事模块回归（2026-12 连续讲故事升级版）。
 *
 * 覆盖「每天都有不同故事」与「第三篇只点一次接第四篇」两条承诺：
 *   1. 今日页：三篇 / 开始讲 / 再来三篇 / 已讲 N 篇折叠 / 换一批只换未开始
 *   2. 换一批 27 次遍历本段 82 个唯一 ID（28 批三篇，末批 1 篇），再点不自动回卷，
 *      由用户明确点「再讲一轮」重听
 *   3. 详情：正文 / 时长 / 讲法 / 讲过了 / 再记一次 / 收藏 / 常讲
 *   4. 深链兜底、全部故事分段与标签、P1 原创四组系列、LONG 长篇入口与返回
 *   5. 系列入口顺序读：第 1→2→3 篇，组末预告下一组，一次点击进第 4 篇
 *   6. 今日故事单：第三篇「讲完了，再接三篇」一次点击记一笔 + 追加 + 打开第 4 篇，
 *      第六→第七、第九→第十同理；第七篇「讲完，先歇一会儿」回列表，
 *      刷新后从第八篇继续；跳过不记已讲；返回列表不复位
 *   7. 游客（拦截 status 模拟服务端在未登录）与只读成员（临时服务端 + 合成账号）
 *      可浏览、连读、保留阅读位置，但写不进故事记录与收藏
 *   8. 有声绘本回归、首页入口、桌面 1280×900 行宽与侧栏、两尺寸截图与热区数据
 *
 * 仅使用本地临时服务与合成数据：主流程跑在本地预览（127.0.0.1:5199，无后端），
 * 只读成员场景自起 deploy/server.py 临时实例（独立数据目录，跑完即删进程）。
 * 用法：先 npm run build，再起本地预览（npm run preview），然后 node scripts/story-check.mjs。
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots') + path.sep;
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
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

function watch(p, tag) {
  p.on('pageerror', function (e) {
    errors.push(tag + ' | pageerror: ' + e.message);
  });
  p.on('console', function (m) {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0 || t.indexOf('Failed to load resource') >= 0) return;
    errors.push(tag + ' | console: ' + t);
  });
}

async function newMobilePage(label) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(p, label);
  return p;
}

async function hashOf(p) {
  const h = await p.evaluate(function () {
    return window.location.hash;
  });
  return h.charAt(0) === '#' ? h.slice(1) : h;
}

async function clickTextOn(p, text, scope) {
  const ok = await p.evaluate(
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
  await sleep(430);
  return ok;
}

async function clickSelOn(p, sel) {
  const ok = await p.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await sleep(450);
  return ok;
}

async function titlesOf(p) {
  return p.$$eval('.st-card__title', function (nodes) {
    return nodes.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
}

async function cardsOf(p) {
  return p.$$eval('.st-card', function (nodes) {
    return nodes.map(function (n) {
      const t = n.querySelector('.st-card__title');
      const mark = Array.prototype.slice
        .call(n.querySelectorAll('.st-card__mark'))
        .map(function (m) {
          return String(m.textContent || '').trim();
        });
      return {
        id: n.getAttribute('data-story-id') || '',
        title: t ? String(t.textContent || '').trim() : '',
        cls: String(n.className || ''),
        mark: mark.join(','),
      };
    });
  });
}

async function titleOf(p) {
  return p.evaluate(function () {
    const el = document.querySelector('.topbar__title');
    return el ? String(el.innerText).trim() : '';
  });
}

async function detailIdOf(p) {
  return p.evaluate(function () {
    const el = document.querySelector('.page--story-detail');
    return el ? el.getAttribute('data-story-id') || '' : '';
  });
}

async function textOf(p, sel) {
  return p.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText || '').replace(/\n/g, ' ').trim() : '';
  }, sel);
}

function overlap(a, b) {
  let n = 0;
  a.forEach(function (x) {
    if (b.indexOf(x) >= 0) n++;
  });
  return n;
}

async function api(base, p, opts) {
  const o = opts || {};
  const res = await fetch(base + p.replace(/^\//, ''), {
    method: o.method || 'GET',
    headers: Object.assign(
      { 'Content-Type': 'application/json' },
      o.token ? { Authorization: 'Bearer ' + o.token } : {}
    ),
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json: json };
}

async function setInput(p, sel, value) {
  await p.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) throw new Error('找不到输入框 ' + s);
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    sel,
    value
  );
  await sleep(120);
}

async function measureTap(p, sels) {
  return p.evaluate(function (list) {
    const rows = [];
    list.forEach(function (sel) {
      const nodes = Array.prototype.slice.call(document.querySelectorAll(sel));
      nodes.forEach(function (el) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        rows.push({ sel: sel, w: Math.round(r.width), h: Math.round(r.height) });
      });
    });
    return rows;
  }, sels);
}

/* 让 /api/auth/status 看起来「服务端在、但没登录」：本机预览没有后端，
   不拦的话 phase 落到 local（可写），游客只读分支测不到。 */
async function mockAnon(p) {
  if (p.__mocked) return;
  p.__mocked = true;
  await p.setRequestInterception(true);
  p.on('request', function (req) {
    if (req.url().indexOf('/api/auth/status') >= 0) {
      req.respond({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ hasUsers: true, user: null, household: null }),
      });
      return;
    }
    req.continue();
  });
}

/* 临时服务端（只读成员场景）：独立端口 + 合成数据目录 */
let viewerSrv = null;
let viewerData = '';
process.on('exit', function () {
  if (viewerSrv) viewerSrv.kill();
});

try {
  /* ====================================================================
     1. 今日页（本机模式，孕 28 周 → P1 胎教 · 熟悉）
     ==================================================================== */
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(page, 'mobile');
  await page.goto(BASE + '#/story', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(560);

  check('落地故事页', (await hashOf(page)).indexOf('/story') === 0, await hashOf(page));
  check('页头标题', (await titleOf(page)) === '今天讲这个', await titleOf(page));

  const stageName = await page.evaluate(function () {
    const el = document.querySelector('.st-stage__name');
    return el ? String(el.innerText).trim() : '';
  });
  check('阶段卡显示当前段位', stageName.length > 0, stageName);
  check('孕期落在胎教·熟悉', stageName === '胎教 · 熟悉', stageName);
  const stageNote = await textOf(page, '.st-stage__note');
  check('阶段卡带讲法提示', stageNote.length > 10, stageNote.slice(0, 24));

  const first = await titlesOf(page);
  check('今日三篇已渲染', first.length === 3, first.join(' / '));
  check('三篇互不相同', new Set(first).size === 3, first.join(' / '));

  const peekLen = await page.$$eval('.st-card__peek', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim().length;
    });
  });
  check('卡片只露开头（不出整篇）', peekLen.every(function (n) { return n > 0 && n <= 70; }), peekLen.join(','));
  const hasMin = await page.$$eval('.st-card__time', function (n) {
    return n.every(function (x) {
      return String(x.textContent || '').indexOf('分钟') >= 0;
    });
  });
  check('卡片标注朗读时长', hasMin);

  const sub = await textOf(page, '.page--story .sec-sub');
  check(
    '副标题给出本段 82 篇 / 28 批与约分钟数',
    sub.indexOf('82 篇') >= 0 && sub.indexOf('28 批') >= 0 && sub.indexOf('约') >= 0,
    sub
  );
  check('今日标题写今天这 3 篇', (await textOf(page, '.page--story .sec-title')) === '今天这 3 篇', await textOf(page, '.page--story .sec-title'));

  const start0 = await textOf(page, '.st-start[data-story-start]');
  check('无记录时主按钮是「开始讲」', start0 === '开始讲', start0);
  const add0 = await textOf(page, '.st-add[data-story-add]');
  check('有「＋ 再来三篇」按钮', add0.indexOf('再来三篇') >= 0, add0);
  const tally0 = await page.$('[data-story-tally]');
  check('还没讲时没有已讲统计', tally0 === null);

  const firstScreen = await page.evaluate(function () {
    const b = document.querySelector('[data-story-start]');
    const tab = document.querySelector('.tabbar');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const tr = tab ? tab.getBoundingClientRect() : null;
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: window.innerHeight, tabTop: tr ? Math.round(tr.top) : window.innerHeight };
  });
  check('首屏（390×844）内直接看到开始讲', !!firstScreen && firstScreen.top >= 0 && firstScreen.bottom <= firstScreen.tabTop, JSON.stringify(firstScreen));

  const tapList0 = await measureTap(page, [
    '[data-story-start]',
    '[data-story-add]',
    '[data-story-replay]',
    '.st-card',
  ]);
  check(
    '列表操作热区 ≥44×44px',
    tapList0.length > 0 && tapList0.every(function (x) { return x.w >= 44 && x.h >= 44; }),
    tapList0
      .map(function (x) { return x.sel + ' ' + x.w + '×' + x.h; })
      .join(' / ')
  );
  await page.screenshot({ path: OUT + 'story-today.png', fullPage: false });

  /* ====================================================================
     2. 换一批：只换未开始；27 次遍历 82 个唯一 ID；再点不自动回卷；
        用户明确点「再讲一轮」才重听
     ==================================================================== */
  await clickTextOn(page, '换一批', '.page--story');
  const second = await titlesOf(page);
  check('换一批后仍是三篇', second.length === 3, second.join(' / '));
  check('换一批后与上一批完全不重合', overlap(first, second) === 0, '重叠 ' + overlap(first, second) + ' 篇');
  const sub2 = await textOf(page, '.page--story .sec-sub');
  check('副标题标出第 2 批', sub2.indexOf('第 2 批') >= 0, sub2);
  await page.screenshot({ path: OUT + 'story-batch2.png', fullPage: false });

  /* 初始第 1 批（offset 0）已看到；再点 26 次覆盖 offset 1..27，共 82 篇。
     P1 现在 82 篇 / 每批 3 篇 = 28 批（末批只剩 1 篇），82 个 ID 应该一篇不重全出现。 */
  const seen = first.concat(second);
  for (let i = 0; i < 26; i++) {
    await clickTextOn(page, '换一批', '.page--story');
    (await titlesOf(page)).forEach(function (t) {
      seen.push(t);
    });
  }
  check('遍历本段 82 个唯一 ID（28 批三篇）', seen.length === 82 && new Set(seen).size === 82, '共 ' + seen.length + ' 次，去重 ' + new Set(seen).size + ' 篇');

  const beforeEnd = await titlesOf(page);
  const endHit = await clickTextOn(page, '换一批', '.page--story');
  const afterEnd = await titlesOf(page);
  const endNotice = await textOf(page, '[data-story-notice]');
  check('发完 28 批后再点换一批不自动回卷', endHit && afterEnd.join('/') === beforeEnd.join('/'), afterEnd.join(' / '));
  check('明确显示本段今天已经选完了', endNotice.indexOf('本段今天已经选完了') >= 0, endNotice.slice(0, 46));
  await page.screenshot({ path: OUT + 'story-exhausted.png', fullPage: false });

  const replayHit = await clickSelOn(page, '[data-story-replay]');
  const afterReplay = await titlesOf(page);
  const replayBatch = await page.evaluate(function () {
    const el = document.querySelector('[data-story-plan]');
    return el ? el.getAttribute('data-batch') : '';
  });
  const replayNotice = await textOf(page, '[data-story-notice]');
  check('用户主动点「再讲一轮」才重新开始', replayHit && afterReplay.length === 3 && new Set(afterReplay).size === 3, afterReplay.join(' / '));
  check('主动重听回到第 1 批并说明保留次数', replayBatch === '0' && replayNotice.indexOf('主动重听') >= 0, 'batch=' + replayBatch + ' · ' + replayNotice.slice(0, 36));

  /* ====================================================================
     3. 详情页：正文 / 讲法 / 上下文 / 末尾按钮 / 讲过了 / 再记一次 / 收藏
     ==================================================================== */
  const pickedTitle = afterReplay[0];
  await page.evaluate(function () {
    const el = document.querySelector('.st-card');
    if (el) el.click();
  });
  await sleep(480);
  const detailHash = await hashOf(page);
  check('点卡片进入详情', detailHash.indexOf('/story/') === 0, detailHash);
  check('详情页标题与卡片一致', (await titleOf(page)) === pickedTitle, (await titleOf(page)) + ' vs ' + pickedTitle);

  const paraCount = await page.$$eval('.st-read__p', function (n) {
    return n.length;
  });
  check('正文分段渲染', paraCount >= 3, paraCount + ' 段');
  const meta = await textOf(page, '.st-meta');
  check('标注时长与字数', meta.indexOf('分钟') >= 0 && meta.indexOf('字') >= 0, meta);

  const readStyle = await page.evaluate(function () {
    const el = document.querySelector('.st-read__p');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      size: parseFloat(cs.fontSize),
      lh: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize),
      indent: parseFloat(cs.textIndent),
    };
  });
  check('正文可朗读：字号 ≥ 18px', readStyle && readStyle.size >= 18, readStyle ? readStyle.size + 'px' : 'null');
  check('正文行高 ≥ 1.9', readStyle && readStyle.lh >= 1.89, readStyle ? readStyle.lh.toFixed(2) : 'null');
  check('正文首行缩进两字', readStyle && readStyle.indent >= 30, readStyle ? readStyle.indent + 'px' : 'null');

  const hasHowTo = await page.evaluate(function () {
    const t = document.querySelector('.page--story-detail');
    return !!t && String(t.innerText).indexOf('讲法：') >= 0;
  });
  check('详情页给出讲法提示', hasHowTo);
  const tipText = await textOf(page, '.st-tip__text');
  check('详情页给出这一篇的念法', tipText.length >= 8, tipText);
  const tipPos = await page.evaluate(function () {
    const t = document.querySelector('.st-tip');
    const r = document.querySelector('.st-read');
    if (!t || !r) return null;
    return t.getBoundingClientRect().top < r.getBoundingClientRect().top;
  });
  check('念法排在正文之前', tipPos === true, String(tipPos));
  const hasAskP1 = await page.evaluate(function () {
    return !!document.querySelector('.st-ask');
  });
  check('胎教段没有提问块', !hasAskP1);

  const ctxWhere = await textOf(page, '.st-ctx__where');
  const ctxNext = await textOf(page, '.st-ctx__next');
  check('详情顶部标明今日故事单位置', ctxWhere.indexOf('今日故事单 · 第 1/3 篇') >= 0, ctxWhere);
  check('详情顶部先告诉接下来读什么', ctxNext.indexOf('接下来《') >= 0, ctxNext);

  const endInfo = await page.evaluate(function () {
    const cap = document.querySelector('.st-end__cap');
    const name = document.querySelector('.st-end__name');
    return {
      cap: cap ? String(cap.textContent || '').trim() : '',
      name: name ? String(name.textContent || '').trim() : '',
      primary: (document.querySelector('[data-story-primary]') || {}).textContent || '',
      rest: (document.querySelector('[data-story-rest]') || {}).textContent || '',
      skip: (document.querySelector('[data-story-skip]') || {}).textContent || '',
    };
  });
  check('正文末尾先显示下一篇篇名', endInfo.cap === '下一篇' && endInfo.name.indexOf('《') === 0, endInfo.cap + ' ' + endInfo.name);
  check('主按钮是「讲完了，下一篇」', endInfo.primary.indexOf('讲完了，下一篇') >= 0, endInfo.primary.trim());
  check('次按钮是「讲完，先歇一会儿」', endInfo.rest.indexOf('讲完，先歇一会儿') >= 0, endInfo.rest.trim());
  check('有「跳过，不记已讲」', endInfo.skip.indexOf('跳过，不记已讲') >= 0, endInfo.skip.trim());
  await page.screenshot({ path: OUT + 'story-detail.png', fullPage: false });

  const navInfo = await page.evaluate(function () {
    const nav = document.querySelector('.st-nav');
    return {
      text: nav ? String(nav.innerText).replace(/\n/g, ' ') : '',
      prevOn: !!document.querySelector('.st-nav__btn--prev:not(.st-nav__btn--off)'),
      nextOn: !!document.querySelector('.st-nav__btn--next:not(.st-nav__btn--off)'),
    };
  });
  check('详情页有上一篇/下一篇', navInfo.nextOn && navInfo.text.indexOf('下一篇') >= 0, navInfo.text.slice(0, 44));

  const beforeTitle = await titleOf(page);
  const movedNext = await clickSelOn(page, '.st-nav__btn--next');
  const nextTitle = await titleOf(page);
  check('点下一篇换到别的一篇', movedNext && nextTitle !== beforeTitle, nextTitle + ' ← ' + beforeTitle);
  const movedPrev = await clickSelOn(page, '.st-nav__btn--prev');
  check('点上一篇能回到前一篇', movedPrev && (await titleOf(page)) === beforeTitle, await titleOf(page));
  check('翻页不会自动记已讲', (await textOf(page, '.st-meta')).indexOf('讲过') < 0, await textOf(page, '.st-meta'));

  const tapDetail = await measureTap(page, [
    '[data-story-primary]',
    '[data-story-rest]',
    '[data-story-skip]',
    '.st-nav__btn:not(.st-nav__btn--off)',
    '.st-acts .st-act',
  ]);
  check(
    '详情操作热区 ≥44×44px',
    tapDetail.length > 0 && tapDetail.every(function (x) { return x.w >= 44 && x.h >= 44; }),
    tapDetail
      .map(function (x) { return x.sel + ' ' + x.w + '×' + x.h; })
      .join(' / ')
  );

  /* 讲过了 → 同理 1 篇 1 次；再点「再记一次」→ 2 次；重进不自动重记 */
  await clickTextOn(page, '讲过了', '.page--story-detail');
  const metaTold1 = await textOf(page, '.st-meta');
  check('记一次后标注讲过 1 次与今天 1 次', metaTold1.indexOf('讲过 1 次') >= 0 && metaTold1.indexOf('今天 1 次') >= 0, metaTold1);
  const actDone = await textOf(page, '.st-act--done');
  check('讲过之后按钮改口「再记一次」', actDone.indexOf('再记一次') >= 0, actDone);
  await clickTextOn(page, '再记一次', '.page--story-detail');
  const metaTold2 = await textOf(page, '.st-meta');
  check('显式再记一次后同一篇累计 2 次、今天 2 次', metaTold2.indexOf('讲过 2 次') >= 0 && metaTold2.indexOf('今天 2 次') >= 0, metaTold2);

  await clickTextOn(page, '收藏', '.page--story-detail');
  const actFav = await textOf(page, '.st-act--on');
  check('收藏后按钮变「已收藏」', actFav.indexOf('已收藏') >= 0, actFav);
  await page.screenshot({ path: OUT + 'story-detail-acts.png', fullPage: false });

  /* 常讲：收藏、最近讲过、讲过 2 次 */
  await page.goto(BASE + '#/story/mine', { waitUntil: 'domcontentloaded' });
  await sleep(460);
  check('常讲页能打开', (await titleOf(page)) === '常讲', await titleOf(page));
  const mineText = await textOf(page, '.page--story-mine');
  check('常讲页有收藏与最近讲过两段', mineText.indexOf('收藏') >= 0 && mineText.indexOf('最近讲过') >= 0, mineText.slice(0, 60));
  check('刚收藏的那篇出现在常讲页', mineText.indexOf(pickedTitle) >= 0, pickedTitle);
  check('常讲页标出讲过 2 次', mineText.indexOf('讲过 2 次') >= 0, mineText.slice(0, 88));
  await page.screenshot({ path: OUT + 'story-mine.png', fullPage: false });

  await page.goto(BASE + '#/story', { waitUntil: 'domcontentloaded' });
  await sleep(460);
  const cardFlags = await page.$$eval('.st-card__flag', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('今日卡上标出「讲过」', cardFlags.length >= 1, cardFlags.join(' / '));

  /* ====================================================================
     4. 深链与兜底
     ==================================================================== */
  await page.goto(BASE + '#/story/y3-duckling', { waitUntil: 'domcontentloaded' });
  await sleep(440);
  check('3–6 岁那篇能直接打开', (await titleOf(page)) === '丑小鸭', await titleOf(page));
  const askCount = await page.$$eval('.st-ask__q', function (n) {
    return n.length;
  });
  check('2 岁以上有提问块', askCount >= 1, askCount + ' 个问题');
  const bareInfo = await page.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    const where = document.querySelector('.st-ctx__where');
    const nav = document.querySelector('.st-nav');
    return {
      source: root ? root.getAttribute('data-story-source') : '',
      where: where ? String(where.innerText).trim() : '',
      nav: nav ? String(nav.innerText).replace(/\n/g, ' ') : '',
    };
  });
  check('裸深链按同段篇库兜底', bareInfo.source === 'bare' && bareInfo.where.indexOf('第 ') >= 0 && bareInfo.nav.indexOf('篇') >= 0, JSON.stringify(bareInfo));
  await page.screenshot({ path: OUT + 'story-detail-ask.png', fullPage: false });

  await page.goto(BASE + '#/story/p0-star', { waitUntil: 'domcontentloaded' });
  await sleep(440);
  const askP0 = await page.$$eval('.st-ask', function (n) {
    return n.length;
  });
  check('胎教初听那篇无提问块', askP0 === 0);

  await page.goto(BASE + '#/story/nope-xx', { waitUntil: 'domcontentloaded' });
  await sleep(440);
  const notFound = await page.evaluate(function () {
    const t = document.querySelector('.page--story');
    return !!t && String(t.innerText).indexOf('没找到这一篇') >= 0;
  });
  check('id 不存在时页面兜底而不是空白', notFound);

  /* ====================================================================
     5. 全部故事：分段 / 标签 / P1 原创系列 / LONG 长篇入口
     ==================================================================== */
  await page.goto(BASE + '#/story/all', { waitUntil: 'domcontentloaded' });
  await sleep(480);
  const chips = await page.$$eval('.page--story-all .chip', function (n) {
    return n
      .filter(function (x) {
        return !x.closest('.subtabs') && String(x.className).indexOf('chip--tag') < 0 && String(x.className).indexOf('chip--org') < 0;
      })
      .map(function (x) {
        return String(x.textContent || '').trim();
      });
  });
  check('八个分段可选（七段年龄 + 长篇）', chips.length === 8, chips.join(' / '));
  check('分段里有「长篇」这一档', chips.indexOf('长篇') >= 0, chips.join(' / '));
  check('全部故事页不自动把长篇混进推荐', chips.length === 8);

  /* P1 下展示四组原创系列（静态 ID 分组清单） */
  const seriesCards = await page.$$eval('.st-series__card', function (nodes) {
    return nodes.map(function (n) {
      return { key: n.getAttribute('data-series') || '', text: String(n.innerText || '').replace(/\n/g, ' ') };
    });
  });
  check('P1 下展示四组原创系列', seriesCards.length === 4, seriesCards.map(function (x) { return x.key; }).join(' / '));
  check(
    '第一组是榛子镇夜班车（三篇篇名齐全）',
    seriesCards[0] &&
      seriesCards[0].key === 'night-bus' &&
      seriesCards[0].text.indexOf('榛子镇夜班车') >= 0 &&
      seriesCards[0].text.indexOf('最后一站，栗子树') >= 0 &&
      seriesCards[0].text.indexOf('车票湿了一角') >= 0 &&
      seriesCards[0].text.indexOf('借一声叮咚') >= 0,
    seriesCards[0] ? seriesCards[0].text : ''
  );
  check(
    '第四组是在等你的日子里',
    seriesCards[3] &&
      seriesCards[3].key === 'waiting' &&
      seriesCards[3].text.indexOf('在等你的日子里') >= 0 &&
      seriesCards[3].text.indexOf('晚安，先排练一遍') >= 0,
    seriesCards[3] ? seriesCards[3].text : ''
  );
  const seriesSec = await textOf(page, '.st-series-sec .sec-sub');
  check('系列段说明四组三篇按顺序读', seriesSec.indexOf('四组三篇') >= 0, seriesSec);

  await clickTextOn(page, '3–6 岁', '.page--story-all');
  const listAll = await titlesOf(page);
  const afterStageSwitch = await page.evaluate(function () {
    const ch = document.querySelector('[data-stage-chip].chip--on');
    return {
      hash: window.location.hash,
      chip: ch ? String(ch.textContent || '').trim() : '',
      series: document.querySelectorAll('.st-series__card').length,
    };
  });
  check('切到 3–6 岁列出全部 18 篇', listAll.length === 18, listAll.length + ' 篇');
  check('列表含丑小鸭', listAll.indexOf('丑小鸭') >= 0, listAll.join(' / '));
  check('换段后 URL 带 stage、高亮正确、系列只在 P1 显示', afterStageSwitch.hash.indexOf('stage=') >= 0 && afterStageSwitch.chip === '3–6 岁' && afterStageSwitch.series === 0, JSON.stringify(afterStageSwitch));

  const tagChips = await page.$$eval('.page--story-all .chip--tag', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('标签筛选有「全部」+ 七个标签', tagChips.length === 8 && tagChips[0] === '全部', tagChips.join(' / '));

  await clickTextOn(page, '勇气', '.st-tagbar');
  const braveList = await titlesOf(page);
  const allTagged = await page.$$eval('.st-card', function (n) {
    return n.every(function (c) {
      return String(c.innerText).indexOf('勇气') >= 0;
    });
  });
  check('按「勇气」筛选后每张卡都带该标签', allTagged, braveList.join(' / '));
  check('按标签筛选后篇数变少', braveList.length > 0 && braveList.length < 18, braveList.length + ' 篇');
  const tagSub = await textOf(page, '.page--story-all .sec-sub');
  check('副标题标出正在按标签筛', tagSub.indexOf('只看「勇气」') >= 0, tagSub);

  /* 带标签进详情：跳过不记已讲，按来源列表接下一篇；顶栏返回恢复分段、标签与筛选 */
  const braveIds = await page.$$eval('.st-card', function (n) {
    return n.map(function (x) {
      return x.getAttribute('data-story-id') || '';
    });
  });
  await page.evaluate(function () {
    const c = document.querySelector('.st-card');
    if (c) c.click();
  });
  await sleep(460);
  const firstDetail = await page.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    return root ? root.getAttribute('data-story-id') : '';
  });
  check('带标签打开第 1 张卡进入对应详情', !!firstDetail && firstDetail === braveIds[0], String(firstDetail));
  await clickSelOn(page, '[data-story-skip]');
  const afterSkip = await page.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    const meta = document.querySelector('.st-meta');
    return {
      id: root ? root.getAttribute('data-story-id') : '',
      meta: meta ? String(meta.innerText).replace(/\s+/g, ' ').trim() : '',
    };
  });
  check(
    '全部列表里跳过不写记录并按列表接下一篇',
    afterSkip.id === braveIds[1] && afterSkip.meta.indexOf('讲过') < 0 && afterSkip.meta.indexOf('今天') < 0,
    JSON.stringify(afterSkip)
  );

  await clickSelOn(page, '.page--story-detail .topbar__actions .iconbtn');
  const backTag = await page.evaluate(function () {
    const h = window.location.hash;
    const on = document.querySelector('.page--story-all .chip--tag.chip--on');
    const ch = document.querySelector('[data-stage-chip].chip--on');
    const cards = Array.prototype.slice.call(document.querySelectorAll('.st-card'));
    return {
      hash: h,
      tagOn: on ? String(on.textContent || '').trim() : '',
      stageOn: ch ? String(ch.textContent || '').trim() : '',
      allTag: cards.length > 0 && cards.every(function (c) { return String(c.innerText).indexOf('勇气') >= 0; }),
    };
  });
  check(
    '从收藏/全部返回时恢复分段、标签与筛选',
    backTag.hash.indexOf('stage=Y3') >= 0 && backTag.hash.indexOf('&tag=') >= 0 && backTag.tagOn === '勇气' && backTag.stageOn === '3–6 岁' && backTag.allTag,
    JSON.stringify(backTag)
  );

  /* 再进刚跳过的第 1 张卡：确实没被记成已讲 */
  await page.evaluate(function (id) {
    const c = document.querySelector('.st-card[data-story-id="' + id + '"]') || document.querySelector('.st-card');
    if (c) c.click();
  }, braveIds[0]);
  await sleep(460);
  const skippedMeta = await textOf(page, '.st-meta');
  check('跳过的篇目重进仍没记已讲', skippedMeta.indexOf('讲过') < 0 && skippedMeta.indexOf('今天') < 0, skippedMeta);
  await clickSelOn(page, '.page--story-detail .topbar__actions .iconbtn');
  await sleep(200);

  await clickTextOn(page, '全部', '.st-tagbar');
  const backList = await titlesOf(page);
  check('点「全部」恢复整段', backList.length === 18, backList.length + ' 篇');

  /* ---------- 5a. 来源筛选（原创 / 改编）：第三个维度，与标签、年龄段正交 ---------- */
  const orgChips = await page.$$eval('.page--story-all .st-orgbar .chip--org', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('来源筛选有「全部来源」+ 原创 + 改编', orgChips.length === 3 && orgChips[0] === '全部来源' && orgChips[1] === '原创' && orgChips[2] === '改编', orgChips.join(' / '));
  const cardOrgText = await page.$$eval('.st-card .st-tag--origin', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('每张故事卡都标了原创/改编', cardOrgText.length === 18 && cardOrgText.every(function (x) { return x === '原创' || x === '改编'; }), cardOrgText.join(','));

  await clickTextOn(page, '改编', '.st-orgbar');
  await sleep(300);
  const orgAdapt = await page.evaluate(function () {
    const cards = Array.prototype.slice.call(document.querySelectorAll('.st-card'));
    return {
      n: cards.length,
      hash: window.location.hash,
      all: cards.length > 0 && cards.every(function (c) {
        const o = c.querySelector('.st-tag--origin');
        return o && String(o.textContent || '').trim() === '改编';
      }),
      series: document.querySelectorAll('.st-series__card').length,
      sub: String((document.querySelector('.page--story-all .sec-sub') || {}).innerText || ''),
    };
  });
  check('Y3 按「改编」筛选只剩改编篇且每张卡都是改编', orgAdapt.all && orgAdapt.n === 17 && orgAdapt.series === 0, JSON.stringify(orgAdapt));
  check('来源筛选写进 URL 与副标题', orgAdapt.hash.indexOf('origin=') >= 0 && orgAdapt.sub.indexOf('只看改编') >= 0, orgAdapt.hash + ' | ' + orgAdapt.sub);

  await clickTextOn(page, '原创', '.st-orgbar');
  await sleep(300);
  const orgOrig = await titlesOf(page);
  check('Y3 切到「原创」只剩 1 篇', orgOrig.length === 1, orgOrig.join(' / '));

  await page.evaluate(function () {
    const c = document.querySelector('.st-card');
    if (c) c.click();
  });
  await sleep(460);
  const orgDetail = await page.evaluate(function () {
    const el = document.querySelector('.st-meta__origin');
    const root = document.querySelector('.page--story-detail');
    return {
      id: root ? root.getAttribute('data-story-id') : '',
      origin: el ? String(el.textContent || '').trim() : '',
      attr: el ? el.getAttribute('data-story-origin') : '',
    };
  });
  check('详情页元信息标出来源', orgDetail.origin === '原创' && orgDetail.attr === '原创', JSON.stringify(orgDetail));
  await clickSelOn(page, '.page--story-detail .topbar__actions .iconbtn');
  await sleep(300);
  const orgBack = await page.evaluate(function () {
    const on = document.querySelector('.st-orgbar .chip--org.chip--on');
    const cards = Array.prototype.slice.call(document.querySelectorAll('.st-card'));
    return {
      hash: window.location.hash,
      on: on ? String(on.textContent || '').trim() : '',
      n: cards.length,
    };
  });
  check('从详情返回保留来源筛选', orgBack.hash.indexOf('origin=') >= 0 && orgBack.on === '原创' && orgBack.n === 1, JSON.stringify(orgBack));

  await clickTextOn(page, '全部来源', '.st-orgbar');
  await sleep(250);
  check('点「全部来源」恢复整段 18 篇', (await titlesOf(page)).length === 18);

  /* 回到 P1 截全部故事图（展示四组系列） */
  await clickTextOn(page, '胎教 · 熟悉', '.page--story-all');
  await sleep(300);
  check('切回 P1 重新显示系列', (await page.$$eval('.st-series__card', function (n) { return n.length; })) === 4);
  await page.screenshot({ path: OUT + 'story-all.png', fullPage: false });

  /* ---------- 5b. 长篇 ---------- */
  await clickTextOn(page, '长篇', '.page--story-all');
  const longChip = await page.evaluate(function () {
    const el = document.querySelector('[data-stage-chip="LONG"]');
    return {
      hash: window.location.hash,
      on: el ? String(el.className).indexOf('chip--on') >= 0 : false,
      chip: el ? String(el.textContent || '').trim() : '',
    };
  });
  check('长篇入口选中 LONG（URL + 高亮）', longChip.on && longChip.chip === '长篇' && longChip.hash.indexOf('stage=LONG') >= 0, JSON.stringify(longChip));
  const listLong = await titlesOf(page);
  check('长篇列出全部 9 篇', listLong.length === 9, listLong.length + ' 篇');
  const longMin = await page.$$eval('.st-card__time', function (n) {
    return n.map(function (x) {
      return parseInt(String(x.textContent || '').replace(/[^0-9]/g, ''), 10);
    });
  });
  check('长篇卡片都标 5 分钟以上', longMin.every(function (m) { return m >= 5; }), longMin.join(','));
  await page.screenshot({ path: OUT + 'story-long.png', fullPage: false });

  await clickTextOn(page, '白雪皇后', '.page--story-all');
  const longMeta = await textOf(page, '.st-meta');
  const longParas = await page.$$eval('.st-read__p', function (n) {
    return n.length;
  });
  check('长篇详情字数过千', /(\d{4,}) 字/.test(longMeta), longMeta);
  check('长篇分段不少于 50 段', longParas >= 50, longParas + ' 段');
  const longAsk = await page.$$eval('.st-ask__q', function (n) {
    return n.length;
  });
  check('长篇带提问块', longAsk >= 1, longAsk + ' 个问题');
  const longFrom = await page.evaluate(function () {
    const t = document.querySelector('.page--story-detail');
    return !!t && String(t.innerText).indexOf('公有领域') >= 0;
  });
  check('长篇标注公有领域出处', longFrom);
  const longCtx = await page.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    const where = document.querySelector('.st-ctx__where');
    return { source: root ? root.getAttribute('data-story-source') : '', where: where ? String(where.innerText).trim() : '' };
  });
  check('长篇详情按全部故事来源连读', longCtx.source === 'all' && longCtx.where.indexOf('全部故事') >= 0 && longCtx.where.indexOf('长篇') >= 0, JSON.stringify(longCtx));
  await page.screenshot({ path: OUT + 'story-long-detail.png', fullPage: false });

  const tiny = await page.evaluate(function () {
    return Array.prototype.slice
      .call(document.querySelectorAll('.page--story p, .page--story span, .page--story button'))
      .filter(function (el) {
        const cls = String(el.className || '');
        if (cls.indexOf('st-tag') >= 0) return false;
        const txt = String(el.textContent || '').trim();
        if (!txt) return false;
        let hasChildText = false;
        Array.prototype.slice.call(el.children).forEach(function (c) {
          if (String(c.textContent || '').trim()) hasChildText = true;
        });
        if (hasChildText) return false;
        return parseFloat(getComputedStyle(el).fontSize) < 12.5;
      }).length;
  });
  check('故事页无 <12.5px 正文', tiny === 0, tiny + ' 处');

  const overflow = await page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('移动端无横向溢出', overflow <= 1, overflow + 'px');

  /* 长篇里跳过：按全部故事的长篇列表接下一篇（不记已讲）；顶栏返回必须回到 stage=LONG 且仍选中长篇 */
  await clickSelOn(page, '[data-story-skip]');
  await sleep(480);
  const longNext = await page.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    const where = document.querySelector('.st-ctx__where');
    return {
      id: root ? root.getAttribute('data-story-id') : '',
      where: where ? String(where.innerText).trim() : '',
    };
  });
  check(
    '长篇列表里跳过不记并按列表接下一篇',
    longNext.id === 'long-firtree' && longNext.where.indexOf('全部故事') >= 0 && longNext.where.indexOf('长篇') >= 0 && longNext.where.indexOf('第 2/9 篇') >= 0,
    JSON.stringify(longNext)
  );
  await clickSelOn(page, '.page--story-detail .topbar__actions .iconbtn');
  await sleep(300);
  const backLong = await page.evaluate(function () {
    const h = window.location.hash;
    const el = document.querySelector('[data-stage-chip="LONG"]');
    return {
      hash: h,
      on: el ? String(el.className).indexOf('chip--on') >= 0 : false,
      cards: document.querySelectorAll('.st-card').length,
    };
  });
  check('长篇详情返回恢复 LONG 分段与 9 篇列表', backLong.hash.indexOf('stage=LONG') >= 0 && backLong.on && backLong.cards === 9, JSON.stringify(backLong));

  /* ====================================================================
     6. 首页入口
     ==================================================================== */
  await page.goto(BASE + '#/', { waitUntil: 'domcontentloaded' });
  await sleep(480);
  const entry = await page.evaluate(function () {
    const btns = Array.prototype.slice.call(document.querySelectorAll('.entry'));
    const hit = btns.filter(function (b) {
      return String(b.innerText).indexOf('睡前故事') >= 0;
    })[0];
    if (!hit) return null;
    const grid = document.querySelector('.entries');
    return {
      wide: hit.className.indexOf('entry--wide') >= 0,
      w: Math.round(hit.getBoundingClientRect().width),
      gw: grid ? Math.round(grid.getBoundingClientRect().width) : 0,
      sub: String(hit.innerText).replace(/\n/g, ' '),
    };
  });
  check('首页有「睡前故事」入口', !!entry, entry ? entry.sub.slice(0, 40) : 'missing');
  check('入口独占整行（不与两列网格挤）', !!entry && entry.wide && Math.abs(entry.w + 0 - entry.gw) <= 2, entry ? entry.w + '/' + entry.gw : '');
  check('首页文案已改为「今天讲故事」而非「今天 3 篇」', !!entry && entry.sub.indexOf('今天讲故事') >= 0 && entry.sub.indexOf('今天 3 篇') < 0, entry ? entry.sub : '');

  await clickTextOn(page, '睡前故事', '.entries');
  check('点入口进入故事页', (await hashOf(page)).indexOf('/story') === 0, await hashOf(page));

  /* ====================================================================
     7. 有声绘本回归（假库塞 localStorage）
     ==================================================================== */
  const FIXTURE = {
    format: 'nurture-desk-stories',
    schemaVersion: 1,
    generatedAt: '2026-12-09T18:00:00+08:00',
    source: {
      name: 'Storybooks Canada',
      url: 'https://storybookscanada.ca/stories/zh/',
      lang: 'zh',
      langName: '中文（普通话）',
      license: 'CC BY-NC 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-nc/4.0/',
      note: '故事与插画来自 African Storybook',
    },
    stories: [
      {
        id: 'sc-0001', sid: '0001', title: '气象书', level: 1, chars: 36,
        pages: [
          { n: 2, text: '天气很干燥。', audio: 'https://example.invalid/a.mp3' },
          { n: 3, text: '下雨了。', audio: 'https://example.invalid/b.mp3' },
        ],
        credits: { author: 'Clare Verbeek', illustrator: 'Sandra McDougall', translator: 'dohliam', reader: 'Zhuo Sun' },
        url: 'https://storybookscanada.ca/stories/zh/0001/',
      },
      {
        id: 'sc-0110', sid: '0110', title: '一粒小种子', level: 3, chars: 712,
        pages: [
          { n: 2, text: '在东非肯尼亚山的山腰上，有一座小村庄。', audio: 'https://example.invalid/c.mp3' },
          { n: 3, text: '旺加里很喜欢呆在户外。', audio: 'https://example.invalid/d.mp3' },
          { n: 4, text: '她一天中最喜欢的时候就是日落时分。', audio: 'https://example.invalid/e.mp3' },
        ],
        credits: { author: 'Kobe', illustrator: 'Wiehan de Jager', translator: 'Vicky Liu', reader: 'Zhuo Sun' },
        url: 'https://storybookscanada.ca/stories/zh/0110/',
      },
      {
        id: 'sc-0052', sid: '0052', title: '辛波薇亚', level: 5, chars: 1666,
        pages: [
          { n: 2, text: '辛波薇亚的妈妈过世的时候，她非常伤心。', audio: 'https://example.invalid/f.mp3' },
          { n: 3, text: '辛波薇亚的爸爸尽全力照顾孩子。', audio: 'https://example.invalid/g.mp3' },
        ],
        credits: { author: 'Rukia Nantale', illustrator: 'Benjamin Mitchley', translator: 'Vicky Liu', reader: 'Zhuo Sun' },
        url: 'https://storybookscanada.ca/stories/zh/0052/',
      },
    ],
    stats: { total: 3 },
  };
  await page.evaluate(function (f) {
    window.localStorage.setItem('nd_picture_cache', JSON.stringify(f));
  }, FIXTURE);

  await page.goto(BASE + '#/story/picture', { waitUntil: 'domcontentloaded' });
  await sleep(520);
  check('绘本页标题', (await titleOf(page)) === '有声绘本', await titleOf(page));
  const picN = await page.$$eval('.section:not(.pic-daily-sec) .pic-card__title', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('绘本库三本已渲染', picN.length === 3, picN.join(' / '));
  const picHead = await textOf(page, '.pic-head');
  check('库信息带来源与篇数', picHead.indexOf('Storybooks Canada') >= 0 && picHead.indexOf('3 本') >= 0, picHead.slice(0, 60));
  const lvChips = await page.$$eval('.page--picture .chip--tag', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('级别筛选只列有内容的级别', lvChips.length === 4, lvChips.join('/'));
  await clickTextOn(page, '长篇', '.page--picture .st-tagbar');
  const lvOne = await page.$$eval('.section:not(.pic-daily-sec) .pic-card__title', function (n) {
    return n.length;
  });
  check('筛「长篇」只剩一本', lvOne === 1, lvOne + ' 本');
  await clickSelOn(page, '.section:not(.pic-daily-sec) .pic-card');
  check('进入绘本详情', (await hashOf(page)) === '/story/picture/0052', await hashOf(page));
  check('详情页标题', (await titleOf(page)) === '辛波薇亚', await titleOf(page));
  const pg = await page.evaluate(function () {
    const pages = Array.prototype.slice.call(document.querySelectorAll('.pic-page'));
    const credit = document.querySelector('.pic-credit__text');
    return {
      n: pages.length,
      no: pages.map(function (x) {
        const el = x.querySelector('.pic-page__no');
        return el ? String(el.textContent || '').trim() : '';
      }),
      play: document.querySelectorAll('.pic-play').length,
      credit: credit ? String(credit.textContent || '').trim() : '',
    };
  });
  check('详情按页拆开（两页两句）', pg.n === 2, pg.n + ' 页');
  check('每页有页号', pg.no.join(',') === '1,2', pg.no.join(','));
  check('每页一个朗读键', pg.play === 2, pg.play + ' 个');
  check('署名条含文/图/译/读', pg.credit.indexOf('文 ') === 0 && pg.credit.indexOf('读 ') > 0, pg.credit);
  const picOverflow = await page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('绘本页无横向溢出', picOverflow <= 1, picOverflow + 'px');
  await page.screenshot({ path: OUT + 'story-picture-detail.png', fullPage: false });
  await page.goto(BASE + '#/story/picture', { waitUntil: 'domcontentloaded' });
  await sleep(420);
  await page.screenshot({ path: OUT + 'story-picture.png', fullPage: false });

  /* ====================================================================
     8. 系列入口顺序读（独立上下文，干净记录）
     ==================================================================== */
  const spage = await newMobilePage('series');
  await spage.goto(BASE + '#/story/all', { waitUntil: 'domcontentloaded' });
  await passGate(spage);
  await sleep(560);
  check('系列：全部故事落地并显示四组', (await spage.$$eval('.st-series__card', function (n) { return n.length; })) === 4);
  await clickSelOn(spage, '.st-series__card[data-series="night-bus"]');
  const s1 = {
    id: await detailIdOf(spage),
    title: await titleOf(spage),
    where: await textOf(spage, '.st-ctx__where'),
    next: await textOf(spage, '.st-ctx__next'),
    primary: await textOf(spage, '[data-story-primary]'),
    endName: await textOf(spage, '.st-end__name'),
  };
  check('系列第 1 篇是《最后一站，栗子树》', s1.id === 'p1-night-stop' && s1.title === '最后一站，栗子树', s1.id + ' ' + s1.title);
  check('系列第 1 篇上下文标第 1/3 并预告下一篇', s1.where.indexOf('系列 · 榛子镇夜班车 · 第 1/3 篇') >= 0 && s1.next.indexOf('接下来《车票湿了一角》') >= 0 && s1.endName.indexOf('车票湿了一角') >= 0, JSON.stringify(s1));
  check('系列第 1 篇主按钮「讲完了，下一篇」', s1.primary.indexOf('讲完了，下一篇') >= 0, s1.primary.trim());

  await clickSelOn(spage, '[data-story-primary]');
  const s2 = { id: await detailIdOf(spage), title: await titleOf(spage), where: await textOf(spage, '.st-ctx__where') };
  check('系列一次点击记一笔并切到第 2 篇《车票湿了一角》', s2.id === 'p1-puddle-ferry' && s2.title === '车票湿了一角' && s2.where.indexOf('第 2/3 篇') >= 0, JSON.stringify(s2));
  check('第 2 篇还没讲过不虚报', (await textOf(spage, '.st-meta')).indexOf('讲过') < 0, await textOf(spage, '.st-meta'));

  /* 翻回第 1 篇确认刚才那次点击确实记了一笔；翻页本身不再记 */
  await clickSelOn(spage, '.st-nav__btn--prev');
  const s1back = await textOf(spage, '.st-meta');
  check('系列第 1 篇已记 1 次（今天 1 次）', s1back.indexOf('讲过 1 次') >= 0 && s1back.indexOf('今天 1 次') >= 0, s1back);
  await clickSelOn(spage, '.st-nav__btn--next');

  await clickSelOn(spage, '[data-story-primary]');
  const s3 = {
    id: await detailIdOf(spage),
    title: await titleOf(spage),
    where: await textOf(spage, '.st-ctx__where'),
    next: await textOf(spage, '.st-ctx__next'),
    cap: await textOf(spage, '.st-end__cap'),
    endName: await textOf(spage, '.st-end__name'),
    primary: await textOf(spage, '[data-story-primary]'),
  };
  check('系列切到第 3 篇《借一声叮咚》', s3.id === 'p1-quiet-bell' && s3.title === '借一声叮咚' && s3.where.indexOf('第 3/3 篇') >= 0, JSON.stringify(s3));
  check('系列组末预告下一组《楼上和楼下》《面粉里的小路》', s3.cap.indexOf('下一组') >= 0 && s3.cap.indexOf('楼上和楼下') >= 0 && s3.next.indexOf('下一组《面粉里的小路》') >= 0 && s3.endName.indexOf('面粉里的小路') >= 0, JSON.stringify(s3));
  check('系列组末主按钮「讲完了，接着下一组」', s3.primary.indexOf('讲完了，接着下一组') >= 0, s3.primary.trim());
  await spage.screenshot({ path: OUT + 'story-series-end.png', fullPage: false });

  await clickSelOn(spage, '[data-story-primary]');
  const s4 = { id: await detailIdOf(spage), title: await titleOf(spage), where: await textOf(spage, '.st-ctx__where') };
  check('系列组末一次点击打开第 4 篇《面粉里的小路》', s4.id === 'p1-flour-map' && s4.title === '面粉里的小路' && s4.where.indexOf('系列 · 楼上和楼下 · 第 1/3 篇') >= 0, JSON.stringify(s4));

  /* 从系列详情顶栏返回：回到 P1 的全部故事（系列卡片所在处），不退成孩子当前分段 */
  await clickSelOn(spage, '.page--story-detail .topbar__actions .iconbtn');
  const backSeries = await spage.evaluate(function () {
    return {
      hash: window.location.hash,
      cards: document.querySelectorAll('.st-series__card').length,
      on: (function () {
        const el = document.querySelector('[data-stage-chip].chip--on');
        return el ? String(el.textContent || '').trim() : '';
      })(),
    };
  });
  check('系列详情返回回到 P1 全部故事并仍显示四组', backSeries.hash.indexOf('stage=P1') >= 0 && backSeries.cards === 4 && backSeries.on === '胎教 · 熟悉', JSON.stringify(backSeries));

  await spage.goto(BASE + '#/story/mine', { waitUntil: 'domcontentloaded' });
  await sleep(460);
  const mineSeries = await textOf(spage, '.page--story-mine');
  check(
    '系列连读三篇都已落入常讲最近讲过',
    mineSeries.indexOf('最后一站，栗子树') >= 0 && mineSeries.indexOf('车票湿了一角') >= 0 && mineSeries.indexOf('借一声叮咚') >= 0,
    mineSeries.slice(0, 96)
  );

  /* ====================================================================
     9. 今日故事单连续讲：3→4、6→7、9→10；第七篇歇会儿、
        刷新后从第八篇继续、返回不复位、跳过可捡回
     ==================================================================== */
  const tpage = await newMobilePage('today-flow');
  await tpage.goto(BASE + '#/story', { waitUntil: 'domcontentloaded' });
  await passGate(tpage);
  await sleep(560);
  const tFirstCards = await cardsOf(tpage);
  const tFirstIds = tFirstCards.map(function (c) { return c.id; });
  const tFirstTitles = tFirstCards.map(function (c) { return c.title; });
  check('今日连讲：初始三篇', tFirstIds.length === 3 && new Set(tFirstIds).size === 3, tFirstIds.join(' / '));

  await tpage.evaluate(function () {
    const el = document.querySelector('.st-card');
    if (el) el.click();
  });
  await sleep(460);
  await clickSelOn(tpage, '[data-story-primary]');
  check('今日第 1 篇点击一次切到第 2 篇', (await detailIdOf(tpage)) === tFirstIds[1] && (await titleOf(tpage)) === tFirstTitles[1], (await detailIdOf(tpage)) + ' ' + (await titleOf(tpage)));
  await clickSelOn(tpage, '[data-story-primary]');
  const at3 = await detailIdOf(tpage);
  check('今日第 2 篇点击一次切到第 3 篇', at3 === tFirstIds[2], at3);

  const thirdEnd = await tpage.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    return {
      ctx: root ? root.getAttribute('data-story-ctx') || '' : '',
      where: (document.querySelector('.st-ctx__where') || {}).textContent || '',
      cap: (document.querySelector('.st-end__cap') || {}).textContent || '',
      name: (document.querySelector('.st-end__name') || {}).textContent || '',
      primary: (document.querySelector('[data-story-primary]') || {}).textContent || '',
      nextAttr: root ? root.getAttribute('data-story-next') || '' : '',
    };
  });
  const fourthTitle = thirdEnd.nextAttr;
  check('第 3 篇末尾显示「讲完了，再接三篇」与第 4 篇篇名', thirdEnd.where.indexOf('第 3/3 篇') >= 0 && thirdEnd.cap.indexOf('再接三篇') >= 0 && thirdEnd.name.indexOf('《') === 0 && thirdEnd.primary.indexOf('讲完了，再接三篇') >= 0, JSON.stringify(thirdEnd));

  await clickSelOn(tpage, '[data-story-primary]');
  const at4 = { id: await detailIdOf(tpage), title: await titleOf(tpage), where: await textOf(tpage, '.st-ctx__where') };
  check('第 3 篇一次点击完成记录 + 追加 + 打开第 4 篇', at4.id !== '' && tFirstIds.indexOf(at4.id) < 0 && at4.title === fourthTitle && at4.where.indexOf('第 4/6 篇') >= 0, JSON.stringify(at4));

  await clickSelOn(tpage, '[data-story-primary]');
  await clickSelOn(tpage, '[data-story-primary]');
  const at6 = { id: await detailIdOf(tpage), where: await textOf(tpage, '.st-ctx__where') };
  const sixthEnd = await tpage.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    return {
      cap: (document.querySelector('.st-end__cap') || {}).textContent || '',
      primary: (document.querySelector('[data-story-primary]') || {}).textContent || '',
      nextAttr: root ? root.getAttribute('data-story-next') || '' : '',
    };
  });
  const seventhTitle = sixthEnd.nextAttr;
  check('第 6 篇末尾同样是「讲完了，再接三篇」', at6.where.indexOf('第 6/6 篇') >= 0 && sixthEnd.cap.indexOf('再接三篇') >= 0 && sixthEnd.primary.indexOf('讲完了，再接三篇') >= 0, JSON.stringify(sixthEnd));

  await clickSelOn(tpage, '[data-story-primary]');
  const at7 = { id: await detailIdOf(tpage), title: await titleOf(tpage), where: await textOf(tpage, '.st-ctx__where') };
  check('第 6 篇一次点击追加并打开第 7 篇', at7.title === seventhTitle && at7.where.indexOf('第 7/9 篇') >= 0, JSON.stringify(at7));

  const rest7 = await textOf(tpage, '[data-story-rest]');
  check('第 7 篇有「讲完，先歇一会儿」', rest7.indexOf('讲完，先歇一会儿') >= 0, rest7.trim());
  await clickSelOn(tpage, '[data-story-rest]');
  await sleep(520);
  check('点先歇一会儿回到今日列表', (await hashOf(tpage)) === '/story', await hashOf(tpage));

  async function listState(p) {
    return p.evaluate(function () {
      const cards = Array.prototype.slice.call(document.querySelectorAll('.st-card')).map(function (n) {
        const t = n.querySelector('.st-card__title');
        return {
          id: n.getAttribute('data-story-id') || '',
          title: t ? String(t.textContent || '').trim() : '',
          cur: String(n.className).indexOf('st-card--cur') >= 0,
          skip: String(n.className).indexOf('st-card--skip') >= 0,
          mark: Array.prototype.slice
            .call(n.querySelectorAll('.st-card__mark'))
            .map(function (m) { return String(m.textContent || '').trim(); })
            .join(','),
        };
      });
      const fold = document.querySelector('[data-story-fold]');
      const start = document.querySelector('[data-story-start]');
      const tally = document.querySelector('[data-story-tally]');
      return {
        cards: cards,
        fold: fold ? String(fold.innerText || '').replace(/\s+/g, ' ').trim() : '',
        start: start ? String(start.innerText || '').replace(/\s+/g, ' ').trim() : '',
        tally: tally ? String(tally.innerText || '').replace(/\s+/g, ' ').trim() : '',
        title: (document.querySelector('.page--story .sec-title') || {}).textContent || '',
      };
    });
  }

  const list7 = await listState(tpage);
  check('回到列表仍是 9 篇故事单（不复位）', list7.title === '今天这 9 篇', list7.title);
  check('已讲 7 篇折叠成可展开按钮', list7.fold.indexOf('已讲 7 篇') >= 0, list7.fold);
  check('折叠后只露 2 篇未讲（第 8、9 篇）', list7.cards.length === 2 && list7.cards.every(function (c) { return overlap(tFirstIds.concat(at4.id, at6.id, at7.id), [c.id]) === 0; }), list7.cards.map(function (c) { return c.id; }).join(' / '));
  const eighth = list7.cards[0];
  const ninth = list7.cards[1];
  check('列表停在下一篇（第 8 篇）并标「接着讲」', eighth.cur && eighth.mark.indexOf('接着讲') >= 0 && list7.start.indexOf('接着讲《' + eighth.title + '》') >= 0, JSON.stringify({ eighth: eighth, start: list7.start }));
  check('今天已讲 7 篇 · 7 次', list7.tally.indexOf('今天已讲 7 篇') >= 0 && list7.tally.indexOf('7 次') >= 0, list7.tally);
  await tpage.screenshot({ path: OUT + 'story-resume.png', fullPage: false });

  await tpage.reload({ waitUntil: 'domcontentloaded' });
  await sleep(620);
  const list7b = await listState(tpage);
  check(
    '刷新后仍从第 8 篇继续（列表不复位）',
    list7b.title === '今天这 9 篇' && list7b.fold.indexOf('已讲 7 篇') >= 0 && list7b.cards.length === 2 && list7b.cards[0].id === eighth.id && list7b.cards[0].cur && list7b.start.indexOf('接着讲《' + eighth.title + '》') >= 0,
    JSON.stringify({ title: list7b.title, fold: list7b.fold, cards: list7b.cards.map(function (c) { return c.id; }), start: list7b.start })
  );

  await clickSelOn(tpage, '[data-story-start]');
  check('点「接着讲」打开第 8 篇', (await detailIdOf(tpage)) === eighth.id && (await titleOf(tpage)) === eighth.title, (await detailIdOf(tpage)) + ' ' + (await titleOf(tpage)));

  await clickSelOn(tpage, '[data-story-skip]');
  const at9 = { id: await detailIdOf(tpage), title: await titleOf(tpage), meta: await textOf(tpage, '.st-meta') };
  check('跳过第 8 篇不写记录并继续到第 9 篇', at9.id === ninth.id && at9.meta.indexOf('讲过') < 0, JSON.stringify(at9));
  const ninthEnd = await tpage.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    return {
      cap: (document.querySelector('.st-end__cap') || {}).textContent || '',
      primary: (document.querySelector('[data-story-primary]') || {}).textContent || '',
      nextAttr: root ? root.getAttribute('data-story-next') || '' : '',
    };
  });
  const tenthTitle = ninthEnd.nextAttr;
  check('第 9 篇末尾是「讲完了，再接三篇」', ninthEnd.cap.indexOf('再接三篇') >= 0 && ninthEnd.primary.indexOf('讲完了，再接三篇') >= 0, JSON.stringify(ninthEnd));

  await clickSelOn(tpage, '[data-story-primary]');
  const at10 = { title: await titleOf(tpage), where: await textOf(tpage, '.st-ctx__where') };
  check('第 9 篇一次点击追加并打开第 10 篇', at10.title === tenthTitle && at10.where.indexOf('第 10/12 篇') >= 0, JSON.stringify(at10));

  await clickSelOn(tpage, '.page--story-detail .topbar__actions .iconbtn');
  await sleep(460);
  const list12 = await listState(tpage);
  check('回到列表显示 12 篇（追加不回卷）', list12.title === '今天这 12 篇', list12.title);
  check('跳过第 8 篇后已讲 8 篇，第 8 篇仍在列表可捡回', list12.fold.indexOf('已讲 8 篇') >= 0 && list12.cards.length === 4 && list12.cards[0].id === eighth.id && list12.cards[0].skip && list12.cards[0].mark.indexOf('跳过了') >= 0, JSON.stringify({ fold: list12.fold, cards: list12.cards.map(function (c) { return c.id + ':' + c.mark; }) }));
  check('已讲统计 8 篇 · 8 次（跳过不算）', list12.tally.indexOf('今天已讲 8 篇') >= 0 && list12.tally.indexOf('8 次') >= 0, list12.tally);
  check('第 10 篇成为当前篇并显示接着讲', list12.cards.some(function (c) { return c.title === tenthTitle && c.cur; }) && list12.start.indexOf('接着讲《' + tenthTitle + '》') >= 0, list12.start);
  await tpage.screenshot({ path: OUT + 'story-resume-12.png', fullPage: false });

  await clickSelOn(tpage, '[data-story-fold]');
  const foldOpen = await tpage.evaluate(function () {
    const foldCards = Array.prototype.slice.call(document.querySelectorAll('.st-list--fold .st-card'));
    return {
      fold: foldCards.length,
      all: document.querySelectorAll('.st-card').length,
      aria: document.querySelector('[data-story-fold]').getAttribute('aria-expanded'),
      uniq: new Set(Array.prototype.slice.call(document.querySelectorAll('.st-card')).map(function (n) { return n.getAttribute('data-story-id'); })).size,
    };
  });
  check('展开「已讲 8 篇」看到全部 12 篇且不重复', foldOpen.fold === 8 && foldOpen.all === 12 && foldOpen.uniq === 12 && foldOpen.aria === 'true', JSON.stringify(foldOpen));

  /* 重进已讲篇目：不自动重记，只有显式「再记一次」才新增 */
  await tpage.evaluate(function () {
    const el = document.querySelector('.st-list--fold .st-card');
    if (el) el.click();
  });
  await sleep(480);
  const reTold = await textOf(tpage, '.st-meta');
  const reAct = await textOf(tpage, '.st-act--done');
  check('重进已讲篇目只显示 1 次且不自动重记', reTold.indexOf('讲过 1 次') >= 0 && reAct.indexOf('再记一次') >= 0, reTold + ' | ' + reAct);
  await clickTextOn(tpage, '再记一次', '.page--story-detail');
  const reTold2 = await textOf(tpage, '.st-meta');
  check('显式再记一次才加到 2 次', reTold2.indexOf('讲过 2 次') >= 0 && reTold2.indexOf('今天 2 次') >= 0, reTold2);

  /* ====================================================================
     10. 游客（服务端在、未登录）只读：能浏览连读，不能写记录/收藏
     ==================================================================== */
  const gpage = await newMobilePage('guest');
  await gpage.goto(BASE + '#/story', { waitUntil: 'domcontentloaded' });
  await passGate(gpage);
  await sleep(420);
  await gpage.evaluate(function () {
    window.localStorage.removeItem('nd_mode');
  });
  await mockAnon(gpage);
  await gpage.reload({ waitUntil: 'networkidle2' });
  await sleep(1000);

  const guestState = await gpage.evaluate(function () {
    return {
      app: !!document.querySelector('.app'),
      bar: !!document.querySelector('[data-guest-bar]'),
      title: (document.querySelector('.topbar__title') || {}).textContent || '',
      cards: document.querySelectorAll('.st-card').length,
    };
  });
  check('游客落地能浏览故事页', guestState.app && guestState.bar && guestState.title.trim() === '今天讲这个' && guestState.cards === 3, JSON.stringify(guestState));

  const guestCards = await cardsOf(gpage);
  await gpage.evaluate(function () {
    const el = document.querySelector('.st-card');
    if (el) el.click();
  });
  await sleep(480);
  const guestRo = await textOf(gpage, '.page--story-detail [data-story-ro]');
  const guestActs = await gpage.evaluate(function () {
    const acts = Array.prototype.slice.call(document.querySelectorAll('.st-acts .st-act')).map(function (b) {
      return { text: String(b.innerText || '').trim(), disabled: b.disabled, cls: b.className };
    });
    return {
      acts: acts,
      primary: ((document.querySelector('[data-story-primary]') || {}).textContent || '').trim(),
      rest: ((document.querySelector('[data-story-rest]') || {}).textContent || '').trim(),
    };
  });
  check('游客看到只读说明，按钮用「下一篇」等准确文案', guestRo.indexOf('只读') >= 0 && guestActs.primary === '下一篇' && guestActs.rest === '先歇一会儿', JSON.stringify({ ro: guestRo, acts: guestActs }));
  check('游客「讲过了」按钮禁用且标只读不记录', guestActs.acts[0] && guestActs.acts[0].disabled && guestActs.acts[0].cls.indexOf('st-act--off') >= 0 && guestActs.acts[0].text.indexOf('只读不记录') >= 0, JSON.stringify(guestActs.acts[0]));

  await clickSelOn(gpage, '[data-story-primary]');
  const guestAt2 = { id: await detailIdOf(gpage), meta: await textOf(gpage, '.st-meta') };
  check('游客点「下一篇」可以连读但不写记录', guestAt2.id === guestCards[1].id && guestAt2.meta.indexOf('讲过') < 0 && guestAt2.meta.indexOf('今天') < 0, JSON.stringify(guestAt2));

  await clickSelOn(gpage, '.page--story-detail .topbar__actions .iconbtn');
  await sleep(460);
  const guestList = await listState(gpage);
  check('游客回列表仍停在当前篇且无已讲统计', guestList.start.indexOf('接着讲《' + guestCards[1].title + '》') >= 0 && (await gpage.$('[data-story-tally]')) === null, JSON.stringify({ start: guestList.start, tally: guestList.tally }));

  await gpage.reload({ waitUntil: 'networkidle2' });
  await sleep(760);
  const guestReload = await listState(gpage);
  check('游客刷新后仍保留本地阅读位置', guestReload.start.indexOf('接着讲《' + guestCards[1].title + '》') >= 0, guestReload.start);

  await clickSelOn(gpage, '.st-card--cur');
  await sleep(460);
  await clickTextOn(gpage, '收藏', '.page--story-detail');
  const guestGate = await gpage.evaluate(function () {
    const g = document.querySelector('[data-blocked]');
    const act = Array.prototype.slice.call(document.querySelectorAll('.st-acts .st-act')).filter(function (b) {
      return String(b.innerText || '').indexOf('收藏') >= 0;
    })[0];
    return {
      blocked: g ? g.getAttribute('data-blocked') : '',
      viewer: g ? g.getAttribute('data-viewer-gate') : null,
      act: act ? String(act.innerText || '').trim() : '',
    };
  });
  check('游客点收藏被挡下且数据未变', guestGate.blocked === '收藏故事' && guestGate.viewer === null && guestGate.act === '收藏', JSON.stringify(guestGate));
  await gpage.screenshot({ path: OUT + 'story-guest.png', fullPage: false });

  /* ====================================================================
     11. 只读成员（viewer）：临时服务端 + 合成账号
     ==================================================================== */
  const VPORT = process.env.STORY_VIEWER_PORT || '8813';
  const VBASE = 'http://127.0.0.1:' + VPORT + '/';
  viewerData = path.join(ROOT, '.tmp', 'story-viewer-' + Date.now());
  mkdirSync(viewerData, { recursive: true });
  viewerSrv = spawn(process.env.PYTHON || 'python', ['deploy/server.py'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      WORKBENCH_PORT: VPORT,
      WORKBENCH_DATA: viewerData,
      WORKBENCH_ROOT: path.join(ROOT, 'dist'),
      WORKBENCH_STRICT_PORT: '1',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  viewerSrv.stdout.on('data', function () {});
  viewerSrv.stderr.on('data', function () {});
  let vUp = false;
  for (let wait = 0; wait < 75; wait++) {
    try {
      const r = await fetch(VBASE + 'healthz');
      if (r.ok) {
        vUp = true;
        break;
      }
    } catch {
      // 还没起来
    }
    await sleep(200);
  }
  check('只读成员：临时服务端已启动', vUp, VBASE);
  if (vUp) {
    const VPW = 'Story#2026x';
    const regO = await api(VBASE, '/api/auth/register', {
      method: 'POST',
      body: { username: 'mama', password: VPW, displayName: '妈妈', device: 'phone' },
    });
    const ownerToken = regO.json && regO.json.token;
    const invite = regO.json && regO.json.household ? regO.json.household.code : '';
    const rcs = await api(VBASE, '/api/regcodes', { token: ownerToken });
    const rc = ((rcs.json && rcs.json.codes) || []).filter(function (c) {
      return c.remaining > 0 && (c.kind || 'family') === 'family';
    })[0];
    const regM = await api(VBASE, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'baba',
        password: VPW,
        displayName: '爸爸',
        invite: invite,
        regCode: rc ? rc.code : '',
        device: 'pad',
      },
    });
    check('只读成员：合成账号注册成功', !!ownerToken && regM.status === 200 && regM.json && regM.json.user && regM.json.user.role === 'member', 'register=' + regM.status);

    const vpage = await newMobilePage('viewer');
    await vpage.goto(VBASE + '#/login', { waitUntil: 'domcontentloaded' });
    await vpage.waitForSelector('.login', { timeout: 15000 });
    await setInput(vpage, 'input[autocomplete="username"]', 'baba');
    await setInput(vpage, '.login input[type="password"]', VPW);
    await vpage.evaluate(function () {
      const b = document.querySelector('.login form button[type="submit"]');
      if (b) b.click();
    });
    await sleep(600);
    await passGate(vpage);
    await sleep(700);

    /* 成员先以普通成员建档完成，再由发起人切成只读 */
    const demote = await api(VBASE, '/api/household/member-role', {
      method: 'POST',
      token: ownerToken,
      body: { username: 'baba', role: 'viewer' },
    });
    check('只读成员：发起人设为只读成功', demote.status === 200, String(demote.status));

    await vpage.reload({ waitUntil: 'networkidle2' });
    await sleep(1100);
    const vBar = await vpage.evaluate(function () {
      return {
        app: !!document.querySelector('.app'),
        bar: !!document.querySelector('[data-readonly-bar]'),
      };
    });
    check('只读成员登录后显示只读提示条', vBar.app && vBar.bar, JSON.stringify(vBar));

    await vpage.evaluate(function () {
      window.location.hash = '/story';
    });
    await sleep(620);
    const vCards = await cardsOf(vpage);
    check('只读成员能浏览今日三篇', vCards.length === 3, String(vCards.length));
    await vpage.evaluate(function () {
      const el = document.querySelector('.st-card');
      if (el) el.click();
    });
    await sleep(520);
    const vInfo = await vpage.evaluate(function () {
      const acts = Array.prototype.slice.call(document.querySelectorAll('.st-acts .st-act')).map(function (b) {
        return { text: String(b.innerText || '').trim(), disabled: b.disabled, cls: b.className };
      });
      const ro = document.querySelector('.page--story-detail [data-story-ro]');
      return {
        primary: ((document.querySelector('[data-story-primary]') || {}).textContent || '').trim(),
        rest: ((document.querySelector('[data-story-rest]') || {}).textContent || '').trim(),
        ro: ro ? String(ro.innerText || '').trim() : '',
        acts: acts,
        meta: String((document.querySelector('.st-meta') || {}).innerText || '').replace(/\n/g, ' '),
      };
    });
    check('只读成员详情用「下一篇」「先歇一会儿」且说明只读', vInfo.primary === '下一篇' && vInfo.rest === '先歇一会儿' && vInfo.ro.indexOf('只读') >= 0, JSON.stringify({ p: vInfo.primary, r: vInfo.rest, ro: vInfo.ro }));
    check('只读成员「讲过了」禁用且标只读不记录', vInfo.acts[0] && vInfo.acts[0].disabled && vInfo.acts[0].cls.indexOf('st-act--off') >= 0 && vInfo.acts[0].text.indexOf('只读不记录') >= 0, JSON.stringify(vInfo.acts[0]));

    await clickSelOn(vpage, '[data-story-primary]');
    const vNext = { id: await detailIdOf(vpage), meta: await textOf(vpage, '.st-meta') };
    check('只读成员点「下一篇」能连读且不记已讲', vNext.id === vCards[1].id && vNext.meta.indexOf('讲过') < 0 && vNext.meta.indexOf('今天') < 0, JSON.stringify(vNext));

    await clickTextOn(vpage, '收藏', '.page--story-detail');
    const vGate = await vpage.evaluate(function () {
      const g = document.querySelector('[data-viewer-gate="1"]');
      const act = Array.prototype.slice.call(document.querySelectorAll('.st-acts .st-act')).filter(function (b) {
        return String(b.innerText || '').indexOf('收藏') >= 0;
      })[0];
      return {
        blocked: g ? g.getAttribute('data-blocked') : '',
        text: g ? String(g.innerText || '').trim() : '',
        act: act ? String(act.innerText || '').trim() : '',
      };
    });
    check('只读成员点收藏被只读门禁挡下', vGate.blocked === '收藏故事' && vGate.text.indexOf('只读成员') >= 0 && vGate.act === '收藏', JSON.stringify(vGate));

    const vState = await api(VBASE, '/api/state', { token: ownerToken });
    const vEvents = ((vState.json && vState.json.events) || []).filter(function (e) {
      return (e.type === 'story_told' || e.type === 'story_fav') && !e.deletedAt;
    });
    check('只读成员全程未写入故事记录/收藏到服务端', vEvents.length === 0, 'story_events=' + vEvents.length);
    await vpage.screenshot({ path: OUT + 'story-viewer.png', fullPage: false });
  }

  /* ====================================================================
     12. 桌面 1280×900：侧栏、两列、正文行宽、首屏看见当前篇与接下来
     ==================================================================== */
  const dctx = await browser.createBrowserContext();
  const desk = await dctx.newPage();
  await desk.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  watch(desk, 'desktop');
  await desk.goto(BASE + '#/story/all', { waitUntil: 'domcontentloaded' });
  await passGate(desk);
  await sleep(560);

  const side = await desk.evaluate(function () {
    const grp = document.querySelector('[data-side-group="tools"]');
    const nav = document.querySelector('.sidebar__nav--tools');
    const items = nav ? Array.prototype.slice.call(nav.querySelectorAll('.sidebar__item')) : [];
    return {
      group: grp ? String(grp.innerText || '').trim() : '',
      n: items.length,
      hasStory: items.some(function (i) { return i.getAttribute('data-side-id') === 'story'; }),
    };
  });
  check('桌面侧栏常用工具有故事入口', side.group === '常用工具' && side.n === 3 && side.hasStory, JSON.stringify(side));

  await clickSelOn(desk, '.sidebar__nav--tools [data-side-id="story"]');
  await sleep(360);
  const sideOn = await desk.evaluate(function () {
    const on = document.querySelector('.sidebar__item--on');
    return {
      hash: window.location.hash,
      id: on ? on.getAttribute('data-side-id') : '',
    };
  });
  check('点侧栏故事进入今日页并高亮', sideOn.hash === '#/story' && sideOn.id === 'story', JSON.stringify(sideOn));

  await desk.goto(BASE + '#/story/all', { waitUntil: 'domcontentloaded' });
  await sleep(520);
  const cols = await desk.evaluate(function () {
    const el = document.querySelector('.page--story-all .st-list');
    if (!el) return 0;
    const tpl = getComputedStyle(el).gridTemplateColumns || '';
    return tpl ? tpl.split(' ').length : 0;
  });
  check('桌面端全部故事两列', cols === 2, cols + ' 列');
  const deskOverflow = await desk.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('桌面端无横向溢出', deskOverflow <= 1, deskOverflow + 'px');
  await desk.screenshot({ path: OUT + 'story-desktop.png', fullPage: false });

  await desk.goto(BASE + '#/story', { waitUntil: 'domcontentloaded' });
  await sleep(480);
  await desk.evaluate(function () {
    const el = document.querySelector('.st-card');
    if (el) el.click();
  });
  await sleep(480);
  const deskDetail = await desk.evaluate(function () {
    const root = document.querySelector('.page--story-detail');
    const read = document.querySelector('.st-read');
    const p = document.querySelector('.st-read__p');
    const ctx = document.querySelector('.st-ctx__next');
    const title = document.querySelector('.topbar__title');
    if (!root || !read || !p) return null;
    const cs = getComputedStyle(p);
    return {
      pageW: Math.round(root.getBoundingClientRect().width),
      readW: Math.round(read.getBoundingClientRect().width),
      size: parseFloat(cs.fontSize),
      topTitle: title ? Math.round(title.getBoundingClientRect().top) : -1,
      ctxTop: ctx ? Math.round(ctx.getBoundingClientRect().top) : -1,
      ctxText: ctx ? String(ctx.textContent || '').trim() : '',
      vh: window.innerHeight,
    };
  });
  check('桌面详情限制正文行宽（≤680px）', !!deskDetail && deskDetail.pageW <= 700 && deskDetail.readW <= 680 && deskDetail.readW >= 480, JSON.stringify(deskDetail));
  check('桌面首屏直接看见当前篇标题与接下来读什么', !!deskDetail && deskDetail.topTitle >= 0 && deskDetail.topTitle < deskDetail.vh && deskDetail.ctxTop > deskDetail.topTitle && deskDetail.ctxTop < deskDetail.vh && deskDetail.ctxText.indexOf('接下来《') >= 0, JSON.stringify(deskDetail));
  const deskDetailOverflow = await desk.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('桌面详情无横向溢出', deskDetailOverflow <= 1, deskDetailOverflow + 'px');
  await desk.screenshot({ path: OUT + 'story-desktop-detail.png', fullPage: false });

  /* 手机详情底部不被底栏遮挡：滚到底后最后一个块在 tabbar 上方 */
  await page.goto(BASE + '#/story/p1-night-stop', { waitUntil: 'domcontentloaded' });
  await sleep(460);
  const bottomInfo = await page.evaluate(function () {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const dis = document.querySelector('.page--story-detail .disclaimer') || document.querySelector('.page--story-detail .note:last-of-type');
    const tab = document.querySelector('.tabbar');
    const vh = window.innerHeight;
    const dr = dis ? dis.getBoundingClientRect() : null;
    const tr = tab ? tab.getBoundingClientRect() : null;
    return {
      disBottom: dr ? Math.round(dr.bottom) : -1,
      tabTop: tr ? Math.round(tr.top) : vh,
      vh: vh,
    };
  });
  check('手机详情滚到底不被底栏遮挡', bottomInfo.disBottom > 0 && bottomInfo.disBottom <= bottomInfo.tabTop + 1, JSON.stringify(bottomInfo));

  check('无脚本错误', errors.length === 0, errors.slice(0, 3).join(' | '));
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
