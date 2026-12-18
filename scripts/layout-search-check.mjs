#!/usr/bin/env node
/**
 * 界面布局配置页：搜索 + 分组折叠验收。
 *
 * 验的是长列表下「找得到、收得起、不乱改」：
 *   初始 10 组 41 行全展开 → 单组折叠/展开 → 全部收起/展开
 *   → 搜索「喂养」（标题 + 首页别名都算命中）→ 搜索态不能折叠
 *   → 清空恢复 → 搜索「常讲」后下移（过滤后只有 1 行，但位置要按整组算）
 *   → 搜索「故事」看整组命中 → 搜不存在的词给空态 → 在搜索结果里关掉一个入口
 *   → 关掉弹层再开 / 刷新后状态还在 → 恢复默认收尾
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
  results.push({ name: name, ok: !!ok, detail: detail || '' });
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

async function open(route) {
  await page.goto(BASE + '#' + route, { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(
    function () {
      return document.body.innerText.indexOf('正在读取本机数据') < 0;
    },
    { timeout: 20000 }
  );
  await sleep(460);
}

async function openLayoutSheet() {
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-open]');
    if (b) b.click();
  });
  await page.waitForSelector('.sheet .layout-set', { timeout: 4000 });
  await sleep(360);
}

async function closeSheet() {
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(360);
}

async function snapshot() {
  return page.evaluate(function () {
    const set = document.querySelector('.layout-set');
    const countEl = document.querySelector('.layout-set__count');
    const foldEl = document.querySelector('[data-layout-fold-all]');
    const input = document.querySelector('[data-layout-search]');
    const groups = Array.prototype.slice.call(document.querySelectorAll('.layout-group'));
    const rows = Array.prototype.slice.call(document.querySelectorAll('.layout-row'));
    return {
      input: input ? input.value : null,
      placeholder: input ? String(input.getAttribute('placeholder') || '') : '',
      count: countEl ? String(countEl.innerText).replace(/\s+/g, ' ').trim() : '',
      countKind: countEl ? countEl.getAttribute('data-layout-count') : '',
      foldBtn: foldEl ? String(foldEl.innerText).trim() : '',
      foldAttr: foldEl ? foldEl.getAttribute('data-layout-fold-all') : '',
      foldDisabled: foldEl ? !!foldEl.disabled : false,
      groups: groups.map(function (g) {
        return g.getAttribute('data-layout-group') + ':' + g.getAttribute('data-layout-folded');
      }),
      rowIds: rows
        .filter(function (r) {
          return r.className.indexOf('layout-row--locked') < 0;
        })
        .map(function (r) {
          return r.getAttribute('data-layout-id');
        }),
      locked: rows.filter(function (r) {
        return r.className.indexOf('layout-row--locked') >= 0;
      }).length,
      empty: document.querySelector('[data-layout-empty]')
        ? String(document.querySelector('[data-layout-empty]').innerText).replace(/\s+/g, ' ').trim()
        : '',
      docW: set ? set.scrollWidth : 0,
      clientW: set ? set.clientWidth : 0,
    };
  });
}

async function storyIds() {
  return page.$$eval('.layout-group[data-layout-group="story"] .layout-row[data-layout-id]', function (els) {
    return els
      .filter(function (e) {
        return e.className.indexOf('layout-row--locked') < 0;
      })
      .map(function (e) {
        return String(e.getAttribute('data-layout-id'));
      });
  });
}

async function typeSearch(text) {
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-search-clear]');
    if (b) b.click();
  });
  await sleep(140);
  await page.click('[data-layout-search]');
  await page.type('[data-layout-search]', text);
  await sleep(280);
}

async function clearSearch() {
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-search-clear]');
    if (b) b.click();
  });
  await sleep(260);
}

try {
  await open('/me');
  await openLayoutSheet();

  /* ---------- 1. 初始：工具条 + 10 组 41 行全展开 ---------- */
  const init = await snapshot();
  check(
    '配置页有搜索框，提示语说明可搜入口名',
    init.input === '' && init.placeholder.indexOf('搜索入口') >= 0,
    init.placeholder
  );
  check(
    '有「全部收起」按钮，默认未折叠（data-layout-fold-all=0）',
    init.foldBtn === '全部收起' && init.foldAttr === '0',
    init.foldBtn + '|' + init.foldAttr
  );
  const allExpanded = init.groups.length === 10 && init.groups.every(function (g) {
    return g.slice(-2) === ':0';
  });
  check('10 个分组默认全部展开', allExpanded, init.groups.join(','));
  check('41 行 = 35 个开关 + 6 个固定', init.rowIds.length === 35 && init.locked === 6, init.rowIds.length + '+' + init.locked);
  check('初始已隐藏 0 项', init.count === '已隐藏 0 项' && init.countKind === 'hidden', init.count);
  check('配置页无横向溢出', init.docW <= init.clientW + 1, init.docW + '/' + init.clientW);

  const headMeta = await page.evaluate(function () {
    function t(k) {
      const b = document.querySelector('[data-layout-group-toggle="' + k + '"]');
      return b ? String(b.innerText).replace(/\s+/g, ' ').trim() : '';
    }
    return { story: t('story'), extra: t('extra'), coop: t('coop') };
  });
  check('分组头写出可配置项数（故事 4 项 / 参考与支持 3 项）', headMeta.story.indexOf('4 项') >= 0 && headMeta.extra.indexOf('3 项') >= 0, headMeta.story + ' | ' + headMeta.extra);
  await page.screenshot({ path: OUT + 'layout-search-init.png', fullPage: false });

  /* ---------- 2. 单组折叠 / 展开 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-group-toggle="story"]');
    if (b) b.click();
  });
  await sleep(300);
  const fold1 = await snapshot();
  const storyRowGone = await page.evaluate(function () {
    return !document.querySelector('.layout-row[data-layout-id="story"]');
  });
  const storyAria = await page.evaluate(function () {
    const b = document.querySelector('[data-layout-group-toggle="story"]');
    return b ? b.getAttribute('aria-expanded') : '';
  });
  check(
    '点分组头折叠故事组：只收起这一组（31 行，故事行不在 DOM）',
    fold1.groups.indexOf('story:1') >= 0 &&
      fold1.rowIds.length === 31 &&
      fold1.rowIds.indexOf('story') < 0 &&
      storyRowGone &&
      fold1.rowIds.indexOf('nb') >= 0 && fold1.rowIds.indexOf('meal') >= 0,
    fold1.rowIds.length + ' 行'
  );
  check('折叠的分组头 aria-expanded=false', storyAria === 'false', storyAria);
  check('折叠不改变入口显隐（仍已隐藏 0 项）', fold1.count === '已隐藏 0 项', fold1.count);

  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-group-toggle="story"]');
    if (b) b.click();
  });
  await sleep(300);
  const unfold1 = await snapshot();
  check('再点一次展开：回到 35 行', unfold1.rowIds.length === 35 && unfold1.groups.indexOf('story:0') >= 0, unfold1.rowIds.length + ' 行');

  /* ---------- 3. 全部收起 / 全部展开 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-fold-all]');
    if (b) b.click();
  });
  await sleep(320);
  const allFold = await snapshot();
  check(
    '点「全部收起」：10 组全折叠、列表 0 行、按钮变「全部展开」',
    allFold.rowIds.length === 0 &&
      allFold.groups.length === 10 &&
      allFold.groups.every(function (g) {
        return g.slice(-2) === ':1';
      }) &&
      allFold.foldBtn === '全部展开' &&
      allFold.foldAttr === '1',
    allFold.foldBtn + '|' + allFold.rowIds.length
  );
  check('全部收起后分组头仍可数出项数', (await page.evaluate(function () {
    const b = document.querySelector('[data-layout-group-toggle="nb"]');
    return b ? String(b.innerText).replace(/\s+/g, ' ').trim() : '';
  })).indexOf('项') >= 0);
  await page.screenshot({ path: OUT + 'layout-search-folded.png', fullPage: false });

  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-fold-all]');
    if (b) b.click();
  });
  await sleep(320);
  const allUnfold = await snapshot();
  check('点「全部展开」：回到 35 行，按钮变回「全部收起」', allUnfold.rowIds.length === 35 && allUnfold.foldBtn === '全部收起' && allUnfold.foldAttr === '0', allUnfold.foldBtn + '|' + allUnfold.rowIds.length);

  /* ---------- 4. 搜索：标题 + 首页别名都算命中 ---------- */
  await typeSearch('喂养');
  const s1 = await snapshot();
  check('搜索「喂养」：匹配 2 项（新生儿入口别名 + 喂养页）', s1.count === '匹配 2 项' && s1.countKind === 'match', s1.count);
  check('搜索时只剩命中的 1 个分组（新生儿）', s1.groups.length === 1 && s1.groups[0] === 'nb:0', s1.groups.join(','));
  check('搜出的两行是 nb / nb-feed', s1.rowIds.join(',') === 'nb,nb-feed', s1.rowIds.join(','));
  check('搜索时不显示固定行', s1.locked === 0, String(s1.locked));
  check('搜索时「全部收起」按钮禁用', s1.foldDisabled && s1.foldBtn === '全部收起', s1.foldBtn + '|' + s1.foldDisabled);
  await page.screenshot({ path: OUT + 'layout-search-hits.png', fullPage: false });

  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-group-toggle="nb"]');
    if (b) b.click();
  });
  await sleep(260);
  const s1b = await snapshot();
  check('搜索态点分组头不会折叠', s1b.groups.join(',') === 'nb:0' && s1b.rowIds.length === 2, s1b.groups.join(','));

  /* ---------- 5. 清空搜索恢复全量 ---------- */
  await clearSearch();
  const cleared = await snapshot();
  check(
    '清空搜索：输入框清空、10 组 35 行恢复、空态消失',
    cleared.input === '' && cleared.rowIds.length === 35 && cleared.groups.length === 10 && cleared.empty === '' && cleared.count === '已隐藏 0 项',
    cleared.input + '|' + cleared.rowIds.length
  );

  /* ---------- 6. 过滤成 1 行时下移：位置仍按整组算 ---------- */
  await typeSearch('故事');
  const sStory = await snapshot();
  check('搜索「故事」命中整组 4 项', sStory.count === '匹配 4 项' && sStory.rowIds.join(',') === 'story,story-all,story-mine,story-picture', sStory.count + ' ' + sStory.rowIds.join(','));

  await typeSearch('常讲');
  const sMine = await snapshot();
  const mineBtns = await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="story-mine"]');
    if (!r) return null;
    const up = r.querySelector('[data-move="up"]');
    const down = r.querySelector('[data-move="down"]');
    return { up: up ? !!up.disabled : null, down: down ? !!down.disabled : null };
  });
  check('搜索「常讲」只剩 1 项（story-mine）', sMine.count === '匹配 1 项' && sMine.rowIds.join(',') === 'story-mine', sMine.count + ' ' + sMine.rowIds.join(','));
  check('过滤成 1 行时上下移仍按整组位置启用（↑↓ 都可用）', mineBtns && mineBtns.up === false && mineBtns.down === false, JSON.stringify(mineBtns));
  await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="story-mine"]');
    const b = r ? r.querySelector('[data-move="down"]') : null;
    if (b) b.click();
  });
  await sleep(340);
  await clearSearch();
  const afterMove = await storyIds();
  check(
    '在搜索结果里下移生效：常讲与有声绘本换位',
    afterMove.join(',') === 'story,story-all,story-picture,story-mine',
    afterMove.join(',')
  );

  /* ---------- 7. 搜不到：空态 ---------- */
  await typeSearch('zzz不存在');
  const none = await snapshot();
  check(
    '搜不到时显示空态说明，不渲染分组和行',
    none.count === '匹配 0 项' && none.groups.length === 0 && none.rowIds.length === 0 && none.empty.indexOf('没有找到') >= 0,
    none.count + ' | ' + none.empty.slice(0, 30)
  );
  await page.screenshot({ path: OUT + 'layout-search-empty.png', fullPage: false });

  /* ---------- 8. 在搜索结果里关掉入口，清空后计数与行状态同步 ---------- */
  await typeSearch('八字');
  const sName = await snapshot();
  check('搜索「八字」命中 1 项（八字取名）', sName.count === '匹配 1 项' && sName.rowIds.join(',') === 'name', sName.count + ' ' + sName.rowIds.join(','));
  await page.evaluate(function () {
    const c = document.querySelector('[data-layout-toggle="name"]');
    if (c) c.click();
  });
  await sleep(340);
  const nameOff = await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="name"]');
    return {
      on: r ? r.getAttribute('data-layout-on') : '',
      off: r ? r.className.indexOf('layout-row--off') >= 0 : false,
      checked: r && r.querySelector('[data-layout-toggle]') ? r.querySelector('[data-layout-toggle]').checked : null,
    };
  });
  check('搜索结果里能直接关掉八字取名（行变灰且未勾选）', nameOff.on === '0' && nameOff.off && nameOff.checked === false, JSON.stringify(nameOff));
  await clearSearch();
  const afterName = await snapshot();
  check(
    '清空后：已隐藏 1 项，35 行都在、八字取名保持关闭',
    afterName.count === '已隐藏 1 项' && afterName.rowIds.length === 35 && afterName.rowIds.indexOf('name') >= 0,
    afterName.count + '|' + afterName.rowIds.length
  );
  const nameRowAfter = await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="name"]');
    return r ? r.getAttribute('data-layout-on') : '';
  });
  check('八字取名行仍是关闭态', nameRowAfter === '0', String(nameRowAfter));

  /* ---------- 9. 关掉弹层再开：搜索词清掉、设置还在 ---------- */
  await closeSheet();
  await openLayoutSheet();
  const reopen = await snapshot();
  check(
    '关闭再打开：搜索框为空、35 行、已隐藏 1 项仍在',
    reopen.input === '' && reopen.rowIds.length === 35 && reopen.count === '已隐藏 1 项' && reopen.groups.length === 10,
    reopen.input + '|' + reopen.count + '|' + reopen.rowIds.length
  );

  /* ---------- 10. 刷新后仍持久 ---------- */
  await open('/me');
  await openLayoutSheet();
  const reloaded = await snapshot();
  const reloadName = await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="name"]');
    return r ? r.getAttribute('data-layout-on') : '';
  });
  check(
    '刷新后设置仍在：已隐藏 1 项、八字取名关闭、搜索框为空',
    reloaded.count === '已隐藏 1 项' && reloaded.input === '' && reloadName === '0' && reloaded.rowIds.length === 35,
    reloaded.count + '|' + reloadName
  );

  /* 收尾：恢复默认（角色 + 顺序 + 显隐），别把设置留给后续脚本 */
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-reset]');
    if (b) b.click();
  });
  await sleep(420);
  const reset = await snapshot();
  const storyReset = await storyIds();
  check('恢复默认：已隐藏 0 项、故事组回到默认顺序', reset.count === '已隐藏 0 项' && storyReset.join(',') === 'story,story-all,story-mine,story-picture', reset.count + ' ' + storyReset.join(','));
  await closeSheet();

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
console.log('\n配置页搜索与折叠  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
