#!/usr/bin/env node
/**
 * 界面布局配置（我的 › 工作台与界面）验收。
 *
 * 验的是「看得见、改得动、存得住、不挡路」：
 *   默认全量 → 角色模板（月嫂）隐藏与置顶 → 首页「全部功能」常驻入口（按分类看全量） → 刷新仍在
 *   → 恢复默认 → 单独隐藏一个入口 + 组内排序（首页不乱跳）→ 隐藏入口直链仍可进
 *   → 桌面侧栏同步（整组隐空时不渲染、组内换位）→ 无溢出 / 无 console 错误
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
  await page.waitForFunction(function () {
    return document.body.innerText.indexOf('正在读取本机数据') < 0;
  }, { timeout: 20000 });
  await sleep(460);
}

async function clickText(sel, text) {
  return page.evaluate(
    function (s, t) {
      const nodes = Array.prototype.slice.call(document.querySelectorAll(s));
      const hit = nodes.filter(function (n) {
        return String(n.innerText || '').indexOf(t) >= 0;
      })[0];
      if (!hit) return false;
      hit.click();
      return true;
    },
    sel,
    text
  );
}

async function entries() {
  return page.$$eval('.entry[data-entry]', function (els) {
    return els.map(function (e) {
      return String(e.getAttribute('data-entry'));
    });
  });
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

async function rowState(id) {
  return page.evaluate(function (i) {
    const r = document.querySelector('.layout-row[data-layout-id="' + i + '"]');
    if (!r) return null;
    return {
      on: r.getAttribute('data-layout-on'),
      off: r.className.indexOf('layout-row--off') >= 0,
      title: r.querySelector('.layout-row__title') ? String(r.querySelector('.layout-row__title').innerText).trim() : '',
    };
  }, id);
}

async function groupIds(group) {
  return page.$$eval('.layout-group[data-layout-group="' + group + '"] .layout-row[data-layout-id]', function (els) {
    return els
      .filter(function (e) {
        return e.className.indexOf('layout-row--locked') < 0;
      })
      .map(function (e) {
        return String(e.getAttribute('data-layout-id'));
      });
  });
}

async function countText() {
  return page.evaluate(function () {
    const el = document.querySelector('.layout-set__count');
    return el ? String(el.innerText).replace(/\s+/g, ' ').trim() : '';
  });
}

async function homeSnapshot() {
  return page.evaluate(function () {
    return {
      entries: Array.prototype.slice.call(document.querySelectorAll('.entry[data-entry]')).map(function (e) {
        return String(e.getAttribute('data-entry'));
      }),
      allBtn: document.querySelector('[data-all-entries]')
        ? String(document.querySelector('[data-all-entries]').innerText).replace(/\s+/g, ' ').trim()
        : '',
    };
  });
}

try {
  /* ---------- 1. 默认：全量入口、无「全部功能」按钮 ---------- */
  await open('/');
  const home0 = await homeSnapshot();
  const STAGES = [
    ['birth', 'birth-checkup', 'birth-nanny', 'meal', 'pick', 'name', 'nb', 'growth', 'coop', 'story'],
    ['birth', 'meal', 'birth-checkup', 'birth-nanny', 'nb', 'pick', 'story', 'growth', 'coop', 'name'],
    ['nb', 'growth', 'story', 'pick', 'meal', 'coop', 'birth', 'birth-checkup', 'birth-nanny', 'name'],
  ];
  check('首页默认 10 个入口', home0.entries.length === 10, home0.entries.join(','));
  check(
    '首页顺序是某一阶段的默认序',
    STAGES.some(function (s) {
      return s.join(',') === home0.entries.join(',');
    }),
    home0.entries.join(',')
  );
  check('默认也常驻「全部功能」入口（手机端唯一按分类看全量的入口）', home0.allBtn === '全部功能', home0.allBtn);

  /* ---------- 2. 打开「我的 › 界面与入口」 ---------- */
  await open('/me');
  const openOk = await page.evaluate(function () {
    const el = document.querySelector('[data-layout-open]');
    if (!el) return '';
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? String(el.innerText) : '';
  });
  check('「我的」有「界面与入口」入口', openOk.indexOf('界面与入口') >= 0, openOk.replace(/\n/g, ' ').slice(0, 40));
  await page.screenshot({ path: OUT + 'layout-me-entry.png', fullPage: false });

  await openLayoutSheet();
  const sheet0 = await page.evaluate(function () {
    const set = document.querySelector('.layout-set');
    if (!set) return null;
    return {
      title: document.querySelector('.sheet__title') ? String(document.querySelector('.sheet__title').innerText).trim() : '',
      roles: Array.prototype.slice.call(document.querySelectorAll('[data-role-tpl]')).map(function (b) {
        return b.getAttribute('data-role-tpl') + (b.getAttribute('aria-pressed') === 'true' ? '*' : '');
      }),
      groups: Array.prototype.slice.call(document.querySelectorAll('.layout-group')).map(function (g) {
        return g.getAttribute('data-layout-group');
      }),
      rows: document.querySelectorAll('.layout-row').length,
      boxes: document.querySelectorAll('[data-layout-toggle]').length,
      locked: Array.prototype.slice.call(document.querySelectorAll('.layout-row--locked')).map(function (r) {
        return r.getAttribute('data-layout-id') + ':' + (r.querySelector('.badge') ? String(r.querySelector('.badge').innerText).trim() : '');
      }),
      familyBtn: !!document.querySelector('[data-layout-scope="family"]'),
      txt: String(set.innerText),
      docW: set.scrollWidth,
      clientW: set.clientWidth,
    };
  });
  check('弹层标题是「界面与入口」', sheet0 && sheet0.title === '界面与入口', sheet0 && sheet0.title);
  check('5 个角色模板，默认选中通用', sheet0 && sheet0.roles.join(',') === 'general*,mom,partner,grandparent,nanny', sheet0 && sheet0.roles.join(','));
  check('分组 10 个（工作台底栏固定不列，含记录与知识）', sheet0 && sheet0.groups.length === 10 && sheet0.groups.indexOf('daily') >= 0, sheet0 && sheet0.groups.join(','));
  check('可配置开关 35 个 + 固定 6 项 = 41 行', sheet0 && sheet0.boxes === 35 && sheet0.rows === 41, sheet0 && sheet0.boxes + '/' + sheet0.rows);
  check(
    '保护项都标「固定」：红线 / 依据 / 协作 / 来源 / 免责',
    sheet0 &&
      ['birth-know', 'nb-red', 'meal-know', 'coop', 'sources', 'redflags'].every(function (id) {
        return sheet0.locked.indexOf(id + ':固定') >= 0;
      }),
    sheet0 && sheet0.locked.join(' | ')
  );
  check('本机未登录时不出现「整个家庭」范围开关', sheet0 && !sheet0.familyBtn);
  check('说明了家庭布局由发起人设置', sheet0 && sheet0.txt.indexOf('家庭布局由发起人统一设置') >= 0);
  check('初始「已隐藏 0 项」', (await countText()) === '已隐藏 0 项', await countText());
  check('弹层内无横向溢出', sheet0 && sheet0.docW <= sheet0.clientW + 1, sheet0 && sheet0.docW + '/' + sheet0.clientW);
  await page.screenshot({ path: OUT + 'layout-sheet.png', fullPage: false });

  /* ---------- 3. 套用「月嫂」模板 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('[data-role-tpl="nanny"]');
    if (b) b.click();
  });
  await sleep(480);
  check('月嫂模板：隐藏 20 项', (await countText()) === '已隐藏 20 项', await countText());
  const nannyMeal = await rowState('meal');
  const nannyNb = await rowState('nb');
  check('月嫂模板：月子餐被收起（虚线 + 未勾选）', nannyMeal && nannyMeal.on === '0' && nannyMeal.off, JSON.stringify(nannyMeal));
  check('月嫂模板：新生儿喂养仍开启', nannyNb && nannyNb.on === '1' && !nannyNb.off, JSON.stringify(nannyNb));
  const nannyPicked = await page.evaluate(function () {
    const b = document.querySelector('[data-role-tpl="nanny"]');
    return b ? b.getAttribute('aria-pressed') : '';
  });
  check('月嫂模板按钮高亮', nannyPicked === 'true', String(nannyPicked));
  const toastTxt = await page.evaluate(function () {
    const t = document.querySelector('.toast');
    return t ? String(t.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('切换模板有提示', toastTxt.indexOf('月嫂') >= 0, toastTxt.slice(0, 30));
  await page.screenshot({ path: OUT + 'layout-nanny.png', fullPage: false });

  /* ---------- 4. 首页：只剩 3 个入口 + 「全部功能」兜底 ---------- */
  await closeSheet();
  await page.evaluate(function () {
    const b = Array.prototype.slice.call(document.querySelectorAll('.tabbar button')).filter(function (x) {
      return String(x.innerText || '').indexOf('首页') >= 0;
    })[0];
    if (b) b.click();
  });
  await sleep(520);
  const home1 = await homeSnapshot();
  check('月嫂模板首页只剩 3 个入口', home1.entries.join(',') === 'nb,coop,story', home1.entries.join(','));
  check('首页出现「全部功能」按钮，写清还有 7 个入口已收起', home1.allBtn.indexOf('全部功能') >= 0 && home1.allBtn.indexOf('7') >= 0, home1.allBtn);
  await page.screenshot({ path: OUT + 'layout-home-nanny.png', fullPage: false });

  await page.evaluate(function () {
    const b = document.querySelector('[data-all-entries]');
    if (b) b.click();
  });
  await page.waitForSelector('.layout-all[data-all-entries-sheet]', { timeout: 4000 });
  await sleep(360);
  const all1 = await page.evaluate(function () {
    const root = document.querySelector('.layout-all');
    const meal = root.querySelector('[data-all-id="meal"]');
    return {
      title: document.querySelector('.sheet__title') ? String(document.querySelector('.sheet__title').innerText).trim() : '',
      items: root.querySelectorAll('.layout-all__item').length,
      off: root.querySelectorAll('.layout-all__item--off').length,
      mealOff: meal ? meal.className.indexOf('layout-all__item--off') >= 0 : false,
      mealTag: meal && meal.querySelector('.layout-all__tag') ? String(meal.querySelector('.layout-all__tag').innerText).trim() : '',
    };
  });
  check('「全部功能」列出 45 个入口（含已被隐藏的）', all1.items === 45, String(all1.items));
  check('被收起的 20 项标了「已隐藏」', all1.off === 20, String(all1.off));
  check('月子餐条目标已隐藏', all1.mealOff && all1.mealTag === '已隐藏', JSON.stringify(all1));
  await page.screenshot({ path: OUT + 'layout-all-entries.png', fullPage: false });
  await page.evaluate(function () {
    const b = document.querySelector('.layout-all [data-all-id="meal"]');
    if (b) b.click();
  });
  await sleep(520);
  const jumped = await page.evaluate(function () {
    return {
      hash: window.location.hash,
      hasPage: !!document.querySelector('.page'),
      len: String(document.querySelector('.page') ? document.querySelector('.page').innerText : '').length,
      sheetOpen: !!document.querySelector('.layout-all'),
    };
  });
  check('从「全部功能」能直达被隐藏的月子餐', jumped.hash === '#/meal' && jumped.hasPage && jumped.len > 20, JSON.stringify(jumped));
  check('跳转后弹层已关闭', jumped.sheetOpen === false);

  /* ---------- 5. 刷新后设置还在（落本机库） ---------- */
  await open('/');
  const home2 = await homeSnapshot();
  check('刷新后月嫂模板仍生效（首页 3 个入口）', home2.entries.join(',') === 'nb,coop,story', home2.entries.join(','));

  /* ---------- 6. 恢复默认 ---------- */
  await open('/me');
  await openLayoutSheet();
  check('重开弹层仍是 20 项隐藏', (await countText()) === '已隐藏 20 项', await countText());
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-reset]');
    if (b) b.click();
  });
  await sleep(500);
  check('恢复默认后已隐藏 0 项', (await countText()) === '已隐藏 0 项', await countText());
  const afterReset = await page.evaluate(function () {
    const g = document.querySelector('[data-role-tpl="general"]');
    return g ? g.getAttribute('aria-pressed') : '';
  });
  check('恢复默认后角色回到通用', afterReset === 'true', String(afterReset));
  const resetMeal = await rowState('meal');
  check('恢复默认后月子餐重新开启', resetMeal && resetMeal.on === '1' && !resetMeal.off, JSON.stringify(resetMeal));

  /* ---------- 7. 单独隐藏「八字取名」+ 故事组内换位 ---------- */
  const storyBefore = await groupIds('story');
  await page.evaluate(function () {
    const c = document.querySelector('[data-layout-toggle="name"]');
    if (c) c.click();
  });
  await sleep(420);
  check('隐藏单项后计数写「已隐藏 1 项」', (await countText()) === '已隐藏 1 项', await countText());
  const nameRow = await rowState('name');
  check('八字取名这一行变灰', nameRow && nameRow.on === '0' && nameRow.off, JSON.stringify(nameRow));
  await page.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="story"]');
    const b = r ? r.querySelector('[data-move="down"]') : null;
    if (b) b.click();
  });
  await sleep(420);
  const storyAfter = await groupIds('story');
  check(
    '故事组内下移一格：故事与故事集换位',
    storyBefore.join(',') === 'story,story-all,story-mine,story-picture' &&
      storyAfter.join(',') === 'story-all,story,story-mine,story-picture',
    storyBefore.join(',') + ' → ' + storyAfter.join(',')
  );
  await page.screenshot({ path: OUT + 'layout-edited.png', fullPage: false });
  await closeSheet();

  /* ---------- 8. 首页：少一个入口；故事仍在最后（不乱跳到第一） ---------- */
  await open('/');
  const home3 = await homeSnapshot();
  check('首页少了八字取名，剩 9 个入口', home3.entries.length === 9 && home3.entries.indexOf('name') < 0, home3.entries.join(','));
  check('组内换位不会把故事顶到首页第一', home3.entries[0] !== 'story' && home3.entries[home3.entries.length - 1] === 'story', home3.entries.join(','));
  check('首页「全部功能」按钮写还有 1 个入口已收起', home3.allBtn.indexOf('1') >= 0, home3.allBtn);

  await page.evaluate(function () {
    const b = document.querySelector('[data-all-entries]');
    if (b) b.click();
  });
  await page.waitForSelector('.layout-all[data-all-entries-sheet]', { timeout: 4000 });
  await sleep(300);
  const all2 = await page.evaluate(function () {
    const n = document.querySelector('.layout-all [data-all-id="name"]');
    return {
      off: n ? n.className.indexOf('layout-all__item--off') >= 0 : false,
      tag: n && n.querySelector('.layout-all__tag') ? String(n.querySelector('.layout-all__tag').innerText).trim() : '',
    };
  });
  check('全部功能里八字取名标「已隐藏」', all2.off && all2.tag === '已隐藏', JSON.stringify(all2));
  await page.evaluate(function () {
    const b = document.querySelector('.layout-all [data-all-id="name"]');
    if (b) b.click();
  });
  await sleep(520);
  const nameJump = await page.evaluate(function () {
    return {
      hash: window.location.hash,
      hasPage: !!document.querySelector('.page'),
      len: String(document.querySelector('.page') ? document.querySelector('.page').innerText : '').length,
    };
  });
  check('隐藏的入口仍能从「全部功能」进', nameJump.hash === '#/name' && nameJump.hasPage && nameJump.len > 20, JSON.stringify(nameJump));

  /* 直链也能进（收起入口 ≠ 封路） */
  await open('/name');
  const direct = await page.evaluate(function () {
    return {
      hash: window.location.hash,
      hasPage: !!document.querySelector('.page'),
      len: String(document.querySelector('.page') ? document.querySelector('.page').innerText : '').length,
    };
  });
  check('隐藏的入口用网址直链仍能打开', direct.hash === '#/name' && direct.hasPage && direct.len > 20, JSON.stringify(direct));

  /* 「我的」入口副标题反映当前状态 */
  await open('/me');
  const meSub = await page.evaluate(function () {
    const b = document.querySelector('[data-layout-open]');
    return b ? String(b.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('「我的」入口副标题显示已隐藏 1 项', meSub.indexOf('当前模板：通用') >= 0 && meSub.indexOf('已隐藏 1 项') >= 0, meSub.slice(0, 60));

  /* ---------- 9. 桌面侧栏（2026-12-18 暖橙改版：短侧栏 + 功能中心承载全部分组） ----------
     旧断言验证「侧栏镜像 10/11 个布局分组、故事组在侧栏内换位、隐藏入口所在分组整体收起」。
     改版后桌面侧栏只保留 工作台 4 项 + 常用工具 3 项 + 就医红线，分组不再常驻侧栏，
     谈「侧栏里整组消失 / 故事组在侧栏内的顺序」已无从谈起。这些偏好没有失效，只是换了落地处：
       1) 侧栏本身不再是长分组列表（2 个分组头、工作台 4 项、常用工具 3 项 + 红线）；
       2) 隐藏的「八字取名」不在常用工具里，也不出现在 功能中心 以外的侧栏里；
       3) 故事组内换位仍按配置生效 —— 改到「功能中心」的故事分组里逐项核对顺序；
       4) 「取名 · 民俗」分组在功能中心仍可整组看到（隐藏项标「已隐藏」），入口没有被删。 */
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
  await open('/');
  const desk = await page.evaluate(function () {
    const groups = Array.prototype.slice.call(document.querySelectorAll('.sidebar__group')).map(function (g) {
      return String(g.innerText).trim();
    });
    const work = Array.prototype.slice.call(document.querySelectorAll('.sidebar__nav[aria-label="主导航"] .sidebar__item')).map(function (b) {
      return String(b.innerText).trim();
    });
    const tools = Array.prototype.slice.call(document.querySelectorAll('.sidebar__nav[aria-label="常用工具"] .sidebar__item')).map(function (b) {
      return String(b.innerText).trim();
    });
    return {
      groups: groups,
      work: work,
      tools: tools,
      red: !!document.querySelector('.sidebar__item--red'),
      docW: document.documentElement.scrollWidth,
      vw: window.innerWidth,
    };
  });
  check(
    '桌面侧栏为短结构：工作台 + 常用工具两个分组 + 就医红线',
    desk.groups.join('/') === '工作台/常用工具' && desk.red,
    JSON.stringify(desk.groups)
  );
  check('工作台固定 4 项（首页 / 记录 / 功能 / 我的）', desk.work.join('/') === '首页/记录/功能/我的', desk.work.join('/'));
  check('常用工具按阶段给 3 项且不含已隐藏的八字取名', desk.tools.length === 3 && desk.tools.indexOf('八字取名') < 0, desk.tools.join('/'));
  check('桌面无横向溢出', desk.docW <= desk.vw + 1, desk.docW + '/' + desk.vw);
  await page.screenshot({ path: OUT + 'layout-desktop-sidebar.png', fullPage: false });

  await open('/func');
  const fc = await page.evaluate(function () {
    const story = Array.prototype.slice.call(document.querySelectorAll('[data-all-group="story"] .layout-all__item')).map(function (b) {
      return b.getAttribute('data-all-id');
    });
    const nameItem = document.querySelector('[data-all-group="name"] [data-all-id="name"]');
    return {
      groups: document.querySelectorAll('[data-all-group]').length,
      story: story,
      nameOff: nameItem ? nameItem.className.indexOf('layout-all__item--off') >= 0 : false,
      nameTag: nameItem && nameItem.querySelector('.layout-all__tag') ? String(nameItem.querySelector('.layout-all__tag').innerText).trim() : '',
    };
  });
  check('功能中心仍列出 11 个分组（旧侧栏分组全部在此可找）', fc.groups === 11, String(fc.groups));
  check('故事组内换位在功能中心按配置顺序排列', fc.story.join(',') === 'story-all,story,story-mine,story-picture', fc.story.join(','));
  check('隐藏的八字取名在功能中心标「已隐藏」', fc.nameOff && fc.nameTag === '已隐藏', JSON.stringify(fc));

  /* 收尾：恢复默认，别把设置留给后续脚本 */
  await open('/me');
  await openLayoutSheet();
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-reset]');
    if (b) b.click();
  });
  await sleep(420);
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
console.log('\n界面布局  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
