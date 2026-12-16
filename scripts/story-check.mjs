#!/usr/bin/env node
/**
 * 故事模块回归。
 *
 * 覆盖的是「每天都有不同故事」这条承诺能不能真的成立：
 *   今日三篇 → 换一批（与上一批不重合）→ 转一圈回到第一批
 *   → 点开详情（正文/时长/讲法/提问）→ 上一篇下一篇 → 深链兜底 → 全部故事筛选
 *   → 首页入口 → 侧栏分组 → 桌面两列
 *
 * 为什么必须跑浏览器：轮换只在渲染期用日期算，DOM 上呈现的才是用户看到的；
 * 「换一批」是组件内部 state，静态检查看不出它是否真的换掉了三篇。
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

async function hashPath() {
  const h = await page.evaluate(function () {
    return window.location.hash;
  });
  return h.charAt(0) === '#' ? h.slice(1) : h;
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

async function clickSel(sel) {
  const ok = await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await sleep(420);
  return ok;
}

async function titles() {
  return page.$$eval('.st-card__title', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
}

async function pageTitle() {
  return page.evaluate(function () {
    const el = document.querySelector('.topbar__title');
    return el ? String(el.innerText).trim() : '';
  });
}

function overlap(a, b) {
  let n = 0;
  a.forEach(function (x) {
    if (b.indexOf(x) >= 0) n++;
  });
  return n;
}

try {
  /* ---------- 1. 今日页 ---------- */
  await page.goto(BASE + '#/story', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(520);

  check('落地故事页', (await hashPath()).indexOf('/story') === 0, await hashPath());
  check('页头标题', (await pageTitle()) === '今天讲这个', await pageTitle());

  /* gate 里把末次月经设在 200 天前 → 28 周 4 天 → 胎教·熟悉（P1）。
     这条同时验证了「按孕周切段」在真实页面上生效，而不只是单测里成立。 */
  const stageName = await page.evaluate(function () {
    const el = document.querySelector('.st-stage__name');
    return el ? String(el.innerText).trim() : '';
  });
  check('阶段卡显示当前段位', stageName.length > 0, stageName);
  check('孕期落在胎教·熟悉', stageName === '胎教 · 熟悉', stageName);
  const stageNote = await page.evaluate(function () {
    const el = document.querySelector('.st-stage__note');
    return el ? String(el.innerText).trim() : '';
  });
  check('阶段卡带讲法提示', stageNote.length > 10, stageNote.slice(0, 24));

  const first = await titles();
  check('今日三篇已渲染', first.length === 3, first.join(' / '));
  check('三篇互不相同', new Set(first).size === 3, first.join(' / '));

  const peekLen = await page.$$eval('.st-card__peek', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim().length;
    });
  });
  /* 开头只露一句：露两句就等于把故事讲了一半，卡片也不是正文 */
  check('卡片只露开头（不出整篇）', peekLen.every(function (n) { return n > 0 && n <= 70; }), peekLen.join(','));
  const hasMin = await page.$$eval('.st-card__time', function (n) {
    return n.every(function (x) {
      return String(x.textContent || '').indexOf('分钟') >= 0;
    });
  });
  check('卡片标注朗读时长', hasMin);

  const sub = await page.evaluate(function () {
    const el = document.querySelector('.page--story .sec-sub');
    return el ? String(el.innerText).trim() : '';
  });
  /* 数字写死是有意的：6 篇 2 批的时候用户的原话是「每日的故事有点少」，
     池子哪天悄悄缩回去，这里要立刻红，而不是又变回两天转一圈。 */
  check('副标题给出本段篇数与批数', sub.indexOf('48 篇') >= 0 && sub.indexOf('16 批') >= 0, sub);

  await page.screenshot({ path: OUT + 'story-today.png', fullPage: false });

  /* ---------- 2. 换一批：必须真的换掉 ---------- */
  await clickText('换一批');
  const second = await titles();
  check('换一批后仍是三篇', second.length === 3, second.join(' / '));
  check('换一批后与上一批完全不重合', overlap(first, second) === 0, '重叠 ' + overlap(first, second) + ' 篇');
  const headAfter = await page.evaluate(function () {
    const el = document.querySelector('.page--story .sec-title');
    return el ? String(el.innerText).trim() : '';
  });
  check('标题改为「换的第 2 批」', headAfter.indexOf('第 2 批') >= 0, headAfter);
  await page.screenshot({ path: OUT + 'story-batch2.png', fullPage: false });

  /* 转一整圈：16 批全点一遍。
     前提是 48 篇 / 每批 3 篇正好整除，所以一圈下来 48 篇应该一篇不重全出现；
     有任何一批和别的批重叠，去重后的篇数就会小于 48。
     旧断言是「再点一次就回到第一批」，那是 6 篇 2 批时代的形状，扩量后已经不成立。 */
  const seen = first.concat(second);
  for (let i = 0; i < 14; i++) {
    await clickText('换一批');
    (await titles()).forEach(function (t) { seen.push(t); });
  }
  check('转一圈把本段 48 篇都讲到了、一篇不重', seen.length === 48 && new Set(seen).size === 48,
    '共 ' + seen.length + ' 次，去重 ' + new Set(seen).size + ' 篇');

  await clickText('换一批');
  const roundBack = await titles();
  check('转满一圈回到第一批', overlap(roundBack, first) === 3, roundBack.join(' / '));

  /* ---------- 3. 详情页 ---------- */
  const pickedTitle = roundBack[0];
  await page.evaluate(function () {
    const el = document.querySelector('.st-card');
    if (el) el.click();
  });
  await sleep(480);
  const detailHash = await hashPath();
  check('点卡片进入详情', detailHash.indexOf('/story/') === 0, detailHash);
  check('详情页标题与卡片一致', (await pageTitle()) === pickedTitle, (await pageTitle()) + ' vs ' + pickedTitle);

  const paraCount = await page.$$eval('.st-read__p', function (n) {
    return n.length;
  });
  check('正文分段渲染', paraCount >= 5, paraCount + ' 段');
  const meta = await page.evaluate(function () {
    const el = document.querySelector('.st-meta');
    return el ? String(el.innerText).replace(/\n/g, ' ') : '';
  });
  check('标注时长与字数', meta.indexOf('分钟') >= 0 && meta.indexOf('字') >= 0, meta);

  const readStyle = await page.evaluate(function () {
    const el = document.querySelector('.st-read__p');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { size: parseFloat(cs.fontSize), lh: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize), indent: parseFloat(cs.textIndent) };
  });
  check('正文可朗读：字号 ≥ 17px', readStyle && readStyle.size >= 17, readStyle ? readStyle.size + 'px' : 'null');
  check('正文行高 ≥ 1.9（朗读时视线会离开屏幕）', readStyle && readStyle.lh >= 1.9, readStyle ? readStyle.lh.toFixed(2) : 'null');
  check('正文首行缩进两字', readStyle && readStyle.indent >= 30, readStyle ? readStyle.indent + 'px' : 'null');

  const hasHowTo = await page.evaluate(function () {
    const t = document.querySelector('.page--story-detail');
    return !!t && String(t.innerText).indexOf('讲法：') >= 0;
  });
  check('详情页给出讲法提示', hasHowTo);
  /* 念法条：这一篇具体怎么做（指哪、在哪停），不是整段的通例 */
  const tipText = await page.evaluate(function () {
    const el = document.querySelector('.st-tip__text');
    return el ? String(el.innerText).trim() : '';
  });
  check('详情页给出这一篇的念法', tipText.length >= 8, tipText);
  const tipPos = await page.evaluate(function () {
    const t = document.querySelector('.st-tip');
    const r = document.querySelector('.st-read');
    if (!t || !r) return null;
    return t.getBoundingClientRect().top < r.getBoundingClientRect().top;
  });
  check('念法排在正文之前（念到一半不用往上翻）', tipPos === true, String(tipPos));
  /* P1 段不该有提问块：这个月龄还接不住问题，给了反而让念的人分心 */
  const hasAskP1 = await page.evaluate(function () {
    return !!document.querySelector('.st-ask');
  });
  check('胎教段没有提问块', !hasAskP1);
  await page.screenshot({ path: OUT + 'story-detail.png', fullPage: false });

  const navText = await page.evaluate(function () {
    const el = document.querySelector('.st-nav');
    return el ? String(el.innerText).replace(/\n/g, ' ') : '';
  });
  check('详情页有上一篇/下一篇', navText.indexOf('篇') >= 0, navText.slice(0, 40));

  const beforeTitle = await pageTitle();
  const movedNext = await clickSel('.st-nav__btn--next');
  check('点下一篇换到别的一篇', movedNext && (await pageTitle()) !== beforeTitle, (await pageTitle()) + ' ← ' + beforeTitle);

  const movedPrev = await clickSel('.st-nav__btn--prev');
  check('点上一篇能回到前一篇', movedPrev && (await pageTitle()) === beforeTitle, await pageTitle());

  /* ---------- 3b. 讲过了 / 收藏 ---------- */
  await clickText('讲过了', '.page--story-detail');
  const metaTold = await page.evaluate(function () {
    const el = document.querySelector('.st-meta');
    return el ? String(el.innerText).replace(/\n/g, ' ') : '';
  });
  check('记一次后标注讲过 1 次', metaTold.indexOf('讲过 1 次') >= 0, metaTold);
  const actDone = await page.evaluate(function () {
    const el = document.querySelector('.st-act--done');
    return el ? String(el.innerText).trim() : '';
  });
  check('讲过之后按钮改口「再记一次」', actDone.indexOf('再记一次') >= 0, actDone);

  await clickText('收藏', '.page--story-detail');
  const actFav = await page.evaluate(function () {
    const el = document.querySelector('.st-act--on');
    return el ? String(el.innerText).trim() : '';
  });
  check('收藏后按钮变「已收藏」', actFav.indexOf('已收藏') >= 0, actFav);
  await page.screenshot({ path: OUT + 'story-detail-acts.png', fullPage: false });

  /* ---------- 3c. 常讲 ---------- */
  await page.goto(BASE + '#/story/mine', { waitUntil: 'domcontentloaded' });
  await sleep(460);
  check('常讲页能打开', (await pageTitle()) === '常讲', await pageTitle());
  const mineText = await page.evaluate(function () {
    const el = document.querySelector('.page--story-mine');
    return el ? String(el.innerText).replace(/\n/g, ' ') : '';
  });
  check('常讲页有收藏与最近讲过两段', mineText.indexOf('收藏') >= 0 && mineText.indexOf('最近讲过') >= 0, mineText.slice(0, 60));
  check('刚收藏的那篇出现在常讲页', mineText.indexOf(pickedTitle) >= 0, pickedTitle);
  check('常讲页标出讲过 1 次', mineText.indexOf('讲过 1 次') >= 0, mineText.slice(0, 80));
  await page.screenshot({ path: OUT + 'story-mine.png', fullPage: false });

  await page.goto(BASE + '#/story', { waitUntil: 'domcontentloaded' });
  await sleep(420);
  const cardFlags = await page.$$eval('.st-card__flag', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('今日卡上标出「讲过」', cardFlags.length >= 1, cardFlags.join(' / '));

  /* ---------- 4. 深链与兜底 ---------- */
  await page.goto(BASE + '#/story/y3-duckling', { waitUntil: 'domcontentloaded' });
  await sleep(420);
  check('3–6 岁那篇能直接打开', (await pageTitle()) === '丑小鸭', await pageTitle());
  const askCount = await page.$$eval('.st-ask__q', function (n) {
    return n.length;
  });
  check('2 岁以上有提问块', askCount >= 1, askCount + ' 个问题');
  await page.screenshot({ path: OUT + 'story-detail-ask.png', fullPage: false });

  await page.goto(BASE + '#/story/p0-star', { waitUntil: 'domcontentloaded' });
  await sleep(420);
  const askP0 = await page.$$eval('.st-ask', function (n) {
    return n.length;
  });
  check('胎教初听那篇无提问块', askP0 === 0);

  await page.goto(BASE + '#/story/nope-xx', { waitUntil: 'domcontentloaded' });
  await sleep(420);
  const notFound = await page.evaluate(function () {
    const t = document.querySelector('.page--story');
    return !!t && String(t.innerText).indexOf('没找到这一篇') >= 0;
  });
  check('id 不存在时页面兜底而不是空白', notFound);

  /* ---------- 5. 全部故事 ---------- */
  await page.goto(BASE + '#/story/all', { waitUntil: 'domcontentloaded' });
  await sleep(460);
  /* 排除顶部子导航（今天 / 全部故事）的 chip：它也是 .chip，
     但它们在同一份 class 体系里，靠 closest('.subtabs') 区分；
     标签筛选那一行同为 .chip，靠 chip--tag 区分 */
  const chips = await page.$$eval('.page--story-all .chip', function (n) {
    return n
      .filter(function (x) {
        return !x.closest('.subtabs') && String(x.className).indexOf('chip--tag') < 0;
      })
      .map(function (x) {
        return String(x.textContent || '').trim();
      });
  });
  check('八个分段可选（七段年龄 + 长篇）', chips.length === 8, chips.join(' / '));
  check('分段里有「长篇」这一档', chips.indexOf('长篇') >= 0, chips.join(' / '));

  await clickText('3–6 岁', '.page--story-all');
  const listAll = await titles();
  check('切到 3–6 岁列出全部 12 篇', listAll.length === 12, listAll.length + ' 篇');
  check('列表含丑小鸭', listAll.indexOf('丑小鸭') >= 0, listAll.join(' / '));

  /* 标签筛选：与年龄段正交的第二维，睡前要「安抚」、白天要「认知」时用它收窄 */
  const tagChips = await page.$$eval('.page--story-all .chip--tag', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('标签筛选有「全部」+ 七个标签', tagChips.length === 8 && tagChips[0] === '全部', tagChips.join(' / '));

  await clickText('勇气', '.st-tagbar');
  const braveList = await titles();
  const allTagged = await page.$$eval('.st-card', function (n) {
    return n.every(function (c) {
      return String(c.innerText).indexOf('勇气') >= 0;
    });
  });
  check('按「勇气」筛选后每张卡都带该标签', allTagged, braveList.join(' / '));
  check('按标签筛选后篇数变少', braveList.length > 0 && braveList.length < 12, braveList.length + ' 篇');
  const tagSub = await page.evaluate(function () {
    const el = document.querySelector('.page--story-all .sec-sub');
    return el ? String(el.innerText).trim() : '';
  });
  check('副标题标出正在按标签筛', tagSub.indexOf('只看「勇气」') >= 0, tagSub);

  await clickText('全部', '.st-tagbar');
  const backList = await titles();
  check('点「全部」恢复整段', backList.length === 12, backList.length + ' 篇');
  await page.screenshot({ path: OUT + 'story-all.png', fullPage: false });

  /* ---------- 5b. 长篇 ----------
     用户报的是「故事太短了」，所以这一档必须能在页面上证明它真的长：
     卡片时长、详情页字数、段数三处都要够，只标一句「约 6 分钟」不算数。 */
  await clickText('长篇', '.page--story-all');
  const listLong = await titles();
  check('长篇列出全部 6 篇', listLong.length === 6, listLong.length + ' 篇');
  const longMin = await page.$$eval('.st-card__time', function (n) {
    return n.map(function (x) {
      return parseInt(String(x.textContent || '').replace(/[^0-9]/g, ''), 10);
    });
  });
  check('长篇卡片都标 5 分钟以上', longMin.every(function (m) { return m >= 5; }), longMin.join(','));
  await page.screenshot({ path: OUT + 'story-long.png', fullPage: false });

  await clickText('白雪皇后', '.page--story-all');
  const longMeta = await page.evaluate(function () {
    const el = document.querySelector('.st-meta');
    return el ? String(el.innerText).replace(/\n/g, ' ') : '';
  });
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

  /* ---------- 6. 首页入口 ---------- */
  await page.goto(BASE + '#/', { waitUntil: 'domcontentloaded' });
  await sleep(460);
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

  await clickText('睡前故事', '.entries');
  check('点入口进入故事页', (await hashPath()).indexOf('/story') === 0, await hashPath());

  /* ---------- 6.5 有声绘本 ----------
     这一页的数据来自服务端 /api/stories，vite preview 下没有这个接口，
     所以先用 localStorage 塞一份假库：验的是「拿到数据之后版面对不对」，
     接口本身在手机真机上验（见 tools/story/README 的验收步骤）。 */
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

  check('绘本页标题', (await pageTitle()) === '有声绘本', await pageTitle());
  /* 只数「全部绘本」那段。页面上还有「今晚讲这本」轮换组，它也渲染 .pic-card，
     混着数会变成 6 张 —— 那条断言就永远对不上，也看不出到底哪里坏了 */
  const picN = await page.$$eval('.section:not(.pic-daily-sec) .pic-card__title', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('绘本库三本已渲染', picN.length === 3, picN.join(' / '));
  const picHead = await page.evaluate(function () {
    const el = document.querySelector('.pic-head');
    return el ? String(el.innerText).replace(/\n/g, ' ') : '';
  });
  check('库信息带来源与篇数', picHead.indexOf('Storybooks Canada') >= 0 && picHead.indexOf('3 本') >= 0, picHead.slice(0, 60));

  const lvChips = await page.$$eval('.page--picture .chip--tag', function (n) {
    return n.map(function (x) {
      return String(x.textContent || '').trim();
    });
  });
  check('级别筛选只列有内容的级别', lvChips.length === 4, lvChips.join('/'));

  await clickText('长篇', '.page--picture .st-tagbar');
  const lvOne = await page.$$eval('.section:not(.pic-daily-sec) .pic-card__title', function (n) {
    return n.length;
  });
  check('筛「长篇」只剩一本', lvOne === 1, lvOne + ' 本');

  /* 详情：一页一句、页号、每页一个播放键、署名条 */
  await clickSel('.section:not(.pic-daily-sec) .pic-card');
  check('进入绘本详情', (await hashPath()) === '/story/picture/0052', await hashPath());
  check('详情页标题', (await pageTitle()) === '辛波薇亚', await pageTitle());
  const pg = await page.evaluate(function () {
    const pages = Array.prototype.slice.call(document.querySelectorAll('.pic-page'));
    const credit = document.querySelector('.pic-credit__text');
    return {
      n: pages.length,
      no: pages.map(function (p) {
        const x = p.querySelector('.pic-page__no');
        return x ? String(x.textContent || '').trim() : '';
      }),
      play: document.querySelectorAll('.pic-play').length,
      credit: credit ? String(credit.textContent || '').trim() : '',
    };
  });
  check('详情按页拆开（两页两句）', pg.n === 2, pg.n + ' 页');
  check('每页有页号', pg.no.join(',') === '1,2', pg.no.join(','));
  check('每页一个朗读键', pg.play === 2, pg.play + ' 个');
  check('署名条含文/图/译/读', pg.credit.indexOf('文 ') === 0 && pg.credit.indexOf('读 ') > 0, pg.credit);

  const picTiny = await page.evaluate(function () {
    return Array.prototype.slice
      .call(document.querySelectorAll('.page--picture p, .page--picture span, .page--picture button, .page--picture a'))
      .filter(function (el) {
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
  check('绘本页无 <12.5px 正文', picTiny === 0, picTiny + ' 处');

  const picOverflow = await page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('绘本页无横向溢出', picOverflow <= 1, picOverflow + 'px');
  await page.screenshot({ path: OUT + 'story-picture-detail.png', fullPage: false });

  await page.goto(BASE + '#/story/picture', { waitUntil: 'domcontentloaded' });
  await sleep(420);
  await page.screenshot({ path: OUT + 'story-picture.png', fullPage: false });

  /* ---------- 7. 侧栏（桌面） ---------- */
  const desk = await browser.newPage();
  await desk.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  desk.on('pageerror', function (e) {
    errors.push('desktop pageerror: ' + e.message);
  });
  await desk.goto(BASE + '#/story/all', { waitUntil: 'domcontentloaded' });
  await passGate(desk);
  await sleep(520);

  const sideGroup = await desk.evaluate(function () {
    const groups = Array.prototype.slice.call(document.querySelectorAll('.sidebar__group'));
    const hit = groups.filter(function (g) {
      return String(g.innerText).indexOf('故事') >= 0;
    })[0];
    if (!hit) return null;
    const nav = hit.nextElementSibling;
    const items = nav ? Array.prototype.slice.call(nav.querySelectorAll('.sidebar__item')) : [];
    return { name: String(hit.innerText).trim(), n: items.length, on: items.filter(function (i) { return i.className.indexOf('--on') >= 0; }).length };
  });
  check('侧栏有故事分组', !!sideGroup, sideGroup ? sideGroup.name + ' · ' + sideGroup.n + ' 项' : 'missing');
  /* 四项：今天 / 全部故事 / 常讲 / 有声绘本。有声绘本是抓来的，性质不同但同属故事模块 */
  check('侧栏四项且当前页高亮', !!sideGroup && sideGroup.n === 4 && sideGroup.on === 1, sideGroup ? sideGroup.on + '/' + sideGroup.n : '');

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
  await desk.close();

  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (e) {
  check('脚本执行完成', false, String(e && e.message).slice(0, 120));
} finally {
  const bad = results.filter(function (r) {
    return !r.ok;
  });
  console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
  await browser.close();
  process.exit(bad.length ? 1 : 0);
}
