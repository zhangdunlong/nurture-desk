#!/usr/bin/env node
/**
 * 界面布局：大分类（分组）拖动排序 + 长按拖动入口 + 改动提示 验收。
 *
 * 验的是「拖得动、有反馈、存得住、不误触」：
 *   显隐/箭头操作都有 toast → 短按分组头仍折叠 → 长按分组标题拖到别组之后（鼠标）
 *   → 拖动时不误触折叠 → 触摸长按拖到别组之前（CDP touch 事件）
 *   → 刷新后组序仍在 → 桌面侧栏与「全部功能」跟随组序
 *   → 长按 ⋮⋮ 拖组内入口、toast 报第几位、不误触复选框
 *   → 短按把手不激活拖动 → 搜索态不可拖 → 最近使用优先开启时入口不可拖、分组仍可拖
 *   → 恢复默认回到目录顺序 → 无横向溢出 / 无脚本错误
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';
const DEFAULT_GROUPS = ['daily', 'birth', 'nb', 'meal', 'growth', 'pick', 'story', 'name', 'coop', 'extra'];
const GROUP_TITLE = {
  work: '工作台',
  daily: '记录与知识',
  birth: '分娩与产褥',
  nb: '新生儿',
  meal: '月子',
  growth: '婴儿成长',
  pick: '准备与采购',
  story: '故事 · 睡前',
  name: '取名 · 民俗',
  coop: '账号与协作',
  extra: '参考与支持',
};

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

async function groupOrder() {
  return page.$$eval('.layout-group', function (els) {
    return els.map(function (e) {
      return e.getAttribute('data-layout-group');
    });
  });
}

async function rowOrder(group) {
  return page.$$eval('.layout-group[data-layout-group="' + group + '"] .layout-row[data-layout-id]', function (els) {
    return els
      .filter(function (e) {
        return e.className.indexOf('layout-row--locked') < 0;
      })
      .map(function (e) {
        return e.getAttribute('data-layout-id');
      });
  });
}

async function homeEntries() {
  return page.$$eval('.entry[data-entry]', function (els) {
    return els.map(function (e) {
      return e.getAttribute('data-entry');
    });
  });
}

async function toastText() {
  return page.evaluate(function () {
    const t = document.querySelector('.toast');
    return t ? String(t.innerText).replace(/\s+/g, ' ').trim() : '';
  });
}

/** 等提示条自己退场（3.2s + 退场动画）。不要手动 remove DOM —— 那会让 React 的 fiber 与真实节点脱节。 */
async function clearToast() {
  for (let i = 0; i < 90; i++) {
    const has = await page.evaluate(function () {
      return !!document.querySelector('.toast');
    });
    if (!has) return;
    await sleep(100);
  }
}

async function rectOf(sel) {
  return page.evaluate(function (s) {
    const e = document.querySelector(s);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom, left: r.left, width: r.width, height: r.height };
  }, sel);
}

async function scrollBodyToBottom() {
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__body');
    if (b) b.scrollTop = b.scrollHeight;
  });
  await sleep(180);
}

async function scrollIntoCenter(sel) {
  await page.evaluate(function (s) {
    const e = document.querySelector(s);
    const b = document.querySelector('.sheet__body');
    if (!e || !b) return;
    const er = e.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    b.scrollTop += er.top - br.top - Math.max(20, (br.height - er.height) / 2);
  }, sel);
  await sleep(180);
}

async function foldAll() {
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-fold-all]');
    if (b && b.getAttribute('data-layout-fold-all') === '0') b.click();
  });
  await sleep(320);
}

async function dragMouse(from, toY, holdMs) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await sleep(holdMs === undefined ? 440 : holdMs);
  await page.mouse.move(from.x, toY, { steps: 10 });
  await sleep(140);
  const mid = await page.evaluate(function () {
    const set = document.querySelector('.layout-set');
    return {
      dragging: document.querySelectorAll('.layout-group--dragging,.layout-row--dragging').length,
      ghosts: document.querySelectorAll('.drag-ghost').length,
      kind: set ? set.getAttribute('data-drag-kind') : '',
      id: set ? set.getAttribute('data-drag-id') : '',
      drop: set ? set.getAttribute('data-drag-drop') : '',
      before: Array.prototype.slice.call(document.querySelectorAll('.layout-group--drop-before,.layout-row--drop-before')).map(function (e) {
        return e.getAttribute('data-layout-group') || e.getAttribute('data-layout-id');
      }),
      after: Array.prototype.slice.call(document.querySelectorAll('.layout-group--drop-after,.layout-row--drop-after')).map(function (e) {
        return e.getAttribute('data-layout-group') || e.getAttribute('data-layout-id');
      }),
      ghostRow: document.querySelectorAll('.drag-ghost--row').length,
    };
  });
  await page.mouse.up();
  await sleep(420);
  return mid;
}

const cdp = await page.target().createCDPSession();
async function touch(type, x, y) {
  await cdp.send('Input.dispatchTouchEvent', {
    type: type,
    touchPoints: type === 'touchEnd' ? [] : [{ x: x, y: y, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
  });
}

async function dragTouch(from, toY) {
  await touch('touchStart', from.x, from.y);
  await sleep(440);
  const armed = await page.evaluate(function () {
    const set = document.querySelector('.layout-set');
    return {
      kind: set ? set.getAttribute('data-drag-kind') : '',
      ghosts: document.querySelectorAll('.drag-ghost').length,
    };
  });
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', from.x, from.y + ((toY - from.y) * i) / 8);
    await sleep(28);
  }
  await sleep(120);
  const mid = await page.evaluate(function () {
    const set = document.querySelector('.layout-set');
    return {
      kind: set ? set.getAttribute('data-drag-kind') : '',
      id: set ? set.getAttribute('data-drag-id') : '',
      drop: set ? set.getAttribute('data-drag-drop') : '',
      before: Array.prototype.slice.call(document.querySelectorAll('.layout-group--drop-before')).map(function (e) {
        return e.getAttribute('data-layout-group');
      }),
    };
  });
  await touch('touchEnd', from.x, toY);
  await sleep(420);
  return { armed: armed, mid: mid };
}

try {
  /* 先记下未调分组时首页的阶段默认序：调了分组后首页要跟随，恢复默认后要回到它 */
  await open('/');
  const homeDefault = await homeEntries();
  const STAGES = [
    ['birth', 'birth-checkup', 'birth-nanny', 'meal', 'pick', 'name', 'nb', 'growth', 'coop', 'story'],
    ['birth', 'meal', 'birth-checkup', 'birth-nanny', 'nb', 'pick', 'story', 'growth', 'coop', 'name'],
    ['nb', 'growth', 'story', 'pick', 'meal', 'coop', 'birth', 'birth-checkup', 'birth-nanny', 'name'],
  ];
  check(
    '未调分组时首页仍是阶段默认序（不被默认分组序改写）',
    STAGES.some(function (s) {
      return s.join(',') === homeDefault.join(',');
    }),
    homeDefault.join(',')
  );
  await open('/me');
  await openLayoutSheet();

  /* ---------- 1. 初始：分组默认顺序 + 拖动手柄 + 提示 ---------- */
  const g0 = await groupOrder();
  check('初始分组顺序为默认 10 组', g0.join(',') === DEFAULT_GROUPS.join(','), g0.join(','));
  const handles = await page.evaluate(function () {
    return {
      group: document.querySelectorAll('[data-drag-handle="group"]').length,
      row: document.querySelectorAll('[data-drag-handle="row"]').length,
      tip: document.querySelector('[data-drag-tip]') ? String(document.querySelector('[data-drag-tip]').innerText) : '',
    };
  });
  check('10 个分组把手 + 35 个入口把手', handles.group === 10 && handles.row === 35, handles.group + '/' + handles.row);
  check('有长按拖动说明', handles.tip.indexOf('长按') >= 0 && handles.tip.indexOf('拖动') >= 0 && handles.tip.indexOf('分组') >= 0, handles.tip.slice(0, 40));

  /* ---------- 2. 显隐开关与箭头操作都有提示 ---------- */
  await page.evaluate(function () {
    const c = document.querySelector('[data-layout-toggle="name"]');
    if (c) c.click();
  });
  await sleep(280);
  check('隐藏入口有提示', (await toastText()).indexOf('已隐藏「八字取名」') >= 0, await toastText());
  await clearToast();
  await page.evaluate(function () {
    const c = document.querySelector('[data-layout-toggle="name"]');
    if (c) c.click();
  });
  await sleep(280);
  check('重新显示入口有提示', (await toastText()).indexOf('已显示「八字取名」') >= 0, await toastText());
  await clearToast();
  await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="story"]');
    const b = r ? r.querySelector('[data-move="down"]') : null;
    if (b) b.click();
  });
  await sleep(300);
  check('箭头下移有提示', (await toastText()).indexOf('已把「今天」下移一位') >= 0, await toastText());
  await clearToast();
  await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="story"]');
    const b = r ? r.querySelector('[data-move="up"]') : null;
    if (b) b.click();
  });
  await sleep(300);
  check('箭头上移有提示', (await toastText()).indexOf('已把「今天」上移一位') >= 0, await toastText());
  check('箭头换位后又回到默认组内顺序', (await rowOrder('story')).join(',') === 'story,story-all,story-mine,story-picture', (await rowOrder('story')).join(','));

  /* ---------- 3. 短按分组头仍能折叠（没被拖动逻辑抢走） ---------- */
  // 先等上一条提示退场：提示条固定在底部，会盖住下方分组头的点击落点。
  await clearToast();
  await scrollIntoCenter('[data-layout-group-toggle="story"]');
  const headStory = await rectOf('[data-layout-group-toggle="story"]');
  await page.mouse.click(headStory.x, headStory.y);
  await sleep(300);
  const fold1 = await page.evaluate(function () {
    const g = document.querySelector('.layout-group[data-layout-group="story"]');
    return g ? g.getAttribute('data-layout-folded') : '';
  });
  check('短按分组头：折叠正常', fold1 === '1', fold1);
  await page.mouse.click(headStory.x, headStory.y);
  await sleep(300);
  const fold2 = await page.evaluate(function () {
    const g = document.querySelector('.layout-group[data-layout-group="story"]');
    return g ? g.getAttribute('data-layout-folded') : '';
  });
  check('短按分组头：再次展开正常', fold2 === '0', fold2);

  /* ---------- 4. 鼠标长按分组标题拖动：把「分娩与产褥」拖到「新生儿」之后 ---------- */
  await foldAll();
  await scrollBodyToBottom();
  const headBirth = await rectOf('[data-layout-group-toggle="birth"]');
  const barNb = await rectOf('.layout-group[data-layout-group="nb"] .layout-group__bar');
  const vis = await page.evaluate(function () {
    const b = document.querySelector('.sheet__body').getBoundingClientRect();
    return { top: b.top, bottom: b.bottom };
  });
  check(
    '折叠后分组头都在可视区内（便于拖动）',
    headBirth.y > vis.top && barNb.bottom < vis.bottom,
    JSON.stringify({ headBirth: headBirth.y, nbBottom: barNb.bottom, sheetTop: vis.top, sheetBottom: vis.bottom })
  );
  await clearToast();
  const drag1 = await dragMouse(headBirth, barNb.bottom - 4);
  check('鼠标长按标题进入拖动（有浮层、原项变淡）', drag1.dragging === 1 && drag1.ghosts === 1 && drag1.kind === 'group' && drag1.id === 'birth', JSON.stringify(drag1));
  check('拖动中出现落点插入线（新生儿之后 = 月子之前）', drag1.drop === '2' && drag1.before.join(',') === 'meal', JSON.stringify(drag1));
  const g1 = await groupOrder();
  check('松手后分组顺序变为「记录与知识、新生儿、分娩与产褥、…」', g1.join(',') === 'daily,nb,birth,meal,growth,pick,story,name,coop,extra', g1.join(','));
  check('分组拖动有落位提示', (await toastText()).indexOf('已把「分娩与产褥」移到第 3 位') >= 0, await toastText());
  const birthFoldedAfter = await page.evaluate(function () {
    const g = document.querySelector('.layout-group[data-layout-group="birth"]');
    return g ? g.getAttribute('data-layout-folded') : '';
  });
  check('拖动松手不会误触分组折叠', birthFoldedAfter === '1', birthFoldedAfter);

  /* ---------- 5. 触摸长按分组把手拖动：把「参考与支持」拖到「月子」之前 ---------- */
  await clearToast();
  const gripExtra = await rectOf('.layout-group[data-layout-group="extra"] .layout-group__grip');
  const barMeal = await rectOf('.layout-group[data-layout-group="meal"] .layout-group__bar');
  const drag2 = await dragTouch(gripExtra, barMeal.y - 6);
  check('触摸长按把手进入拖动', drag2.armed.kind === 'group' && drag2.armed.ghosts === 1, JSON.stringify(drag2.armed));
  check('触摸拖动落点正确（参考与支持插到月子之前）', drag2.mid.kind === 'group' && drag2.mid.id === 'extra' && drag2.mid.drop === '3' && drag2.mid.before.join(',') === 'meal', JSON.stringify(drag2.mid));
  const g2 = await groupOrder();
  check('触摸松手后组序：参考与支持排第 4', g2.join(',') === 'daily,nb,birth,extra,meal,growth,pick,story,name,coop', g2.join(','));
  check('触摸拖动有落位提示', (await toastText()).indexOf('已把「参考与支持」移到第 4 位') >= 0, await toastText());
  await page.screenshot({ path: OUT + 'layout-drag-groups.png', fullPage: false });

  /* ---------- 6. 刷新后分组顺序仍在 ---------- */
  await open('/me');
  await openLayoutSheet();
  const g3 = await groupOrder();
  check('刷新后分组顺序仍在', g3.join(',') === 'daily,nb,birth,extra,meal,growth,pick,story,name,coop', g3.join(','));

  /* ---------- 7. 桌面侧栏与功能中心跟随分组顺序（2026-12-18 暖橙改版） ----------
     旧断言要求桌面侧栏把 11 个大分类按拖动后的顺序全列出来。
     改版后侧栏固定为 工作台 + 常用工具 + 就医红线，不再承载大分类顺序；
     大分类顺序的统一落点变成「功能中心」的分组列表。这里分别验证：
       1) 桌面侧栏确实是新的短结构（不再随分组重排）；
       2) 功能中心的分组顺序与拖动后的配置一致，且 11 组都在。 */
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
  await open('/');
  const side = await page.$$eval('.sidebar__group', function (els) {
    return els.map(function (e) {
      return String(e.innerText).trim();
    });
  });
  check('桌面侧栏不随大分类重排（固定 工作台 / 常用工具 + 就医红线）', side.join('/') === '工作台/常用工具' && (await page.$('.sidebar__item--red')) !== null, side.join('/'));
  await open('/func');
  const funcOrder = await page.$$eval('[data-func-center] [data-all-group]', function (els) {
    return els.map(function (e) {
      return e.getAttribute('data-all-group');
    });
  });
  const expectSide = ['work', 'daily', 'nb', 'birth', 'extra', 'meal', 'growth', 'pick', 'story', 'name', 'coop'];
  check('功能中心分组顺序跟随拖动配置（工作台固定最前、共 11 组）', funcOrder.join(',') === expectSide.join(','), funcOrder.join(','));
  await page.screenshot({ path: OUT + 'layout-drag-sidebar.png', fullPage: false });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  /* ---------- 7b. 手机端可见效果：首页「更多功能」跟随大分类顺序 ---------- */
  await open('/');
  const homeGrouped = await homeEntries();
  check(
    '调过大分类后：手机端首页「更多功能」跟随大分类顺序（新生儿排最前）',
    homeGrouped.join(',') === 'nb,birth,birth-checkup,birth-nanny,meal,growth,pick,story,name,coop',
    homeGrouped.join(',')
  );
  const allBtnText = await page.evaluate(function () {
    const b = document.querySelector('[data-all-entries]');
    return b ? String(b.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('首页始终有「全部功能」入口（默认无已收起时也显示）', allBtnText === '全部功能', allBtnText);
  await page.screenshot({ path: OUT + 'layout-drag-home.png', fullPage: false });

  /* ---------- 8. 「全部功能」分组顺序也跟随 ---------- */
  await open('/me');
  await openLayoutSheet();
  await page.evaluate(function () {
    const c = document.querySelector('[data-layout-toggle="name"]');
    if (c) c.click();
  });
  await sleep(300);
  await closeSheet();
  await open('/');
  await page.evaluate(function () {
    const b = document.querySelector('[data-all-entries]');
    if (b) b.click();
  });
  await page.waitForSelector('.layout-all[data-all-entries-sheet]', { timeout: 4000 });
  await sleep(300);
  const allGroups = await page.$$eval('.layout-all .layout-all__group', function (els) {
    return els
      .filter(function (e) {
        return String(e.className).indexOf('layout-all__group--recent') < 0;
      })
      .map(function (e) {
        return String(e.querySelector('.layout-all__title').innerText).trim();
      });
  });
  const allItems = await page.$$eval('.layout-all__item', function (els) {
    return els.length;
  });
  const expectAll = ['工作台', '记录与知识', '新生儿', '分娩与产褥', '参考与支持', '月子', '婴儿成长', '准备与采购', '故事 · 睡前', '取名 · 民俗', '账号与协作'];
  check('全部功能分组顺序跟随配置', allGroups.join('/') === expectAll.join('/'), allGroups.join('/'));
  check('全部功能仍是 45 项', allItems === 45, String(allItems));
  await closeSheet();

  /* ---------- 9. 长按 ⋮⋮ 拖组内入口：把「今天」拖到「全部故事」之后 ---------- */
  await open('/me');
  await openLayoutSheet();
  const storySel = '.layout-group[data-layout-group="story"]';
  await scrollIntoCenter(storySel + ' .layout-row[data-layout-id="story"]');
  const gripStory = await rectOf(storySel + ' .layout-row[data-layout-id="story"] .layout-row__grip');
  const rowAll = await rectOf(storySel + ' .layout-row[data-layout-id="story-all"]');
  await clearToast();
  const drag3 = await dragMouse(gripStory, rowAll.bottom - 5);
  check('长按入口把手进入拖动（浮层是行样式）', drag3.dragging === 1 && drag3.ghosts === 1 && drag3.ghostRow === 1 && drag3.kind === 'row' && drag3.id === 'story', JSON.stringify(drag3));
  check('入口拖动落点正确（全部故事之后 = 常讲之前）', drag3.drop === '1' && drag3.before.join(',') === 'story-mine', JSON.stringify(drag3));
  const storyRows = await rowOrder('story');
  check('松手后故事组顺序变为「全部故事、今天、常讲、有声绘本」', storyRows.join(',') === 'story-all,story,story-mine,story-picture', storyRows.join(','));
  check('入口拖动有落位提示', (await toastText()).indexOf('已把「今天」移到第 2 位') >= 0, await toastText());
  const storyOn = await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="story"]');
    return r ? r.getAttribute('data-layout-on') : '';
  });
  check('拖动入口不会误触显隐复选框', storyOn === '1', storyOn);

  /* ---------- 10. 短按把手不激活拖动 ---------- */
  await clearToast();
  const beforeShort = await rowOrder('story');
  const gripMine = await rectOf(storySel + ' .layout-row[data-layout-id="story-mine"] .layout-row__grip');
  await page.mouse.move(gripMine.x, gripMine.y);
  await page.mouse.down();
  await sleep(120);
  const midShort = await page.evaluate(function () {
    return { dragging: document.querySelectorAll('.layout-group--dragging,.layout-row--dragging').length, ghosts: document.querySelectorAll('.drag-ghost').length };
  });
  await page.mouse.up();
  await sleep(260);
  const afterShort = await rowOrder('story');
  check('短按把手不进入拖动、顺序不变', midShort.dragging === 0 && midShort.ghosts === 0 && afterShort.join(',') === beforeShort.join(','), JSON.stringify(midShort) + ' ' + afterShort.join(','));

  /* ---------- 11. 搜索态不可拖动 ---------- */
  await page.click('[data-layout-search]');
  await page.type('[data-layout-search]', '故事');
  await sleep(320);
  const tipSearch = await page.evaluate(function () {
    const t = document.querySelector('[data-drag-tip]');
    return t ? String(t.innerText) : '';
  });
  check('搜索态提示暂不支持拖动', tipSearch.indexOf('搜索状态') >= 0, tipSearch.slice(0, 30));
  const searchGrip = await rectOf('.layout-group[data-layout-group="story"] .layout-group__grip');
  const searchBar = await rectOf('.layout-group[data-layout-group="story"] .layout-group__bar');
  await page.mouse.move(searchGrip.x, searchGrip.y);
  await page.mouse.down();
  await sleep(430);
  await page.mouse.move(searchGrip.x, searchBar.bottom + 24, { steps: 4 });
  const midSearch = await page.evaluate(function () {
    return { dragging: document.querySelectorAll('.layout-group--dragging,.layout-row--dragging').length, ghosts: document.querySelectorAll('.drag-ghost').length };
  });
  await page.mouse.up();
  await sleep(260);
  check('搜索态长按不会进入拖动', midSearch.dragging === 0 && midSearch.ghosts === 0, JSON.stringify(midSearch));
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-search-clear]');
    if (b) b.click();
  });
  await sleep(320);

  /* ---------- 12. 最近使用优先开启：入口不可拖、分组仍可拖 ---------- */
  await page.evaluate(function () {
    const c = document.querySelector('[data-recent-first]');
    if (c) c.click();
  });
  await sleep(320);
  check('开启最近使用优先有提示', (await toastText()).indexOf('已开启最近使用优先') >= 0, await toastText());
  const offGrips = await page.evaluate(function () {
    return {
      off: document.querySelectorAll('.layout-row__grip--off').length,
      arrowsDisabled: document.querySelectorAll('.layout-row__btn:disabled').length,
    };
  });
  check('开启后 35 个入口把手禁用、箭头禁用', offGrips.off === 35 && offGrips.arrowsDisabled === 70, JSON.stringify(offGrips));
  await scrollIntoCenter(storySel + ' .layout-row[data-layout-id="story"]');
  const beforeRecent = await rowOrder('story');
  const gripRecent = await rectOf(storySel + ' .layout-row[data-layout-id="story"] .layout-row__grip');
  const rowNext = await rectOf(storySel + ' .layout-row[data-layout-id="story-all"]');
  await page.mouse.move(gripRecent.x, gripRecent.y);
  await page.mouse.down();
  await sleep(430);
  await page.mouse.move(gripRecent.x, rowNext.bottom - 5, { steps: 4 });
  const midRecent = await page.evaluate(function () {
    return { dragging: document.querySelectorAll('.layout-group--dragging,.layout-row--dragging').length, ghosts: document.querySelectorAll('.drag-ghost').length };
  });
  await page.mouse.up();
  await sleep(260);
  const afterRecent = await rowOrder('story');
  check('最近使用优先开启时入口不可拖', midRecent.dragging === 0 && midRecent.ghosts === 0 && afterRecent.join(',') === beforeRecent.join(','), JSON.stringify(midRecent) + ' ' + afterRecent.join(','));
  // 分组仍可拖：把「故事 · 睡前」拖到最底（账号与协作之后）
  await foldAll();
  await scrollBodyToBottom();
  const gripStoryG = await rectOf('.layout-group[data-layout-group="story"] .layout-group__grip');
  const barCoop = await rectOf('.layout-group[data-layout-group="coop"] .layout-group__bar');
  await clearToast();
  const dragG = await dragMouse(gripStoryG, barCoop.bottom - 4);
  const gRecent = await groupOrder();
  check('最近使用优先开启时分组仍可拖动', dragG.kind === 'group' && dragG.id === 'story' && gRecent[gRecent.length - 1] === 'story', gRecent.join(','));
  check('分组拖动提示仍在', (await toastText()).indexOf('已把「故事 · 睡前」移到第 ') >= 0, await toastText());
  await page.evaluate(function () {
    const c = document.querySelector('[data-recent-first]');
    if (c) c.click();
  });
  await sleep(300);

  /* ---------- 13. 恢复默认：分组与入口都回到目录顺序 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-reset]');
    if (b) b.click();
  });
  await sleep(420);
  check('恢复默认有提示', (await toastText()).indexOf('恢复默认') >= 0, await toastText());
  const gReset = await groupOrder();
  check('恢复默认后分组顺序回到目录顺序', gReset.join(',') === DEFAULT_GROUPS.join(','), gReset.join(','));
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-fold-all]');
    if (b) b.click();
  });
  await sleep(320);
  await scrollIntoCenter(storySel + ' .layout-row[data-layout-id="story"]');
  const storyReset = await rowOrder('story');
  check('恢复默认后故事组顺序回到默认', storyReset.join(',') === 'story,story-all,story-mine,story-picture', storyReset.join(','));

  const overflow = await page.evaluate(function () {
    const set = document.querySelector('.layout-set');
    return { docW: set.scrollWidth, clientW: set.clientWidth };
  });
  check('配置页无横向溢出', overflow.docW <= overflow.clientW + 1, overflow.docW + '/' + overflow.clientW);
  await closeSheet();

  await open('/me');
  await openLayoutSheet();
  const gFinal = await groupOrder();
  check('刷新后恢复默认的分组顺序保持默认', gFinal.join(',') === DEFAULT_GROUPS.join(','), gFinal.join(','));
  await closeSheet();

  await open('/');
  const homeReset = await homeEntries();
  check('恢复默认后首页回到阶段默认序', homeReset.join(',') === homeDefault.join(','), homeReset.join(','));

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
console.log('\n分组拖动与提示  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
