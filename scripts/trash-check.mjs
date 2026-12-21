#!/usr/bin/env node
/**
 * 回收站（撤销的撤销）+ 胎动 / 宫缩就地撤销 + 永久删除 验收。
 *
 * 验的是「删了还能拿回来」这条链路，所以每一步都真的过一遍界面，不直接读库：
 *   时间轴顶栏入口 → 删一条 → 回收站里出现（带「今天删的」和原日期）
 *    → 点恢复 → 回到时间轴原来的位置 → 回收站不再有它
 *    → 再删一条并「彻底删」（两段式）→ 刷新后仍然不在（真删，不是又打了一个标记）
 *    → 我的页也有入口 → 宫缩 / 胎动「最近记录」能就地撤销，撤销后也进回收站
 *    → 「清空回收站」要按住蓄力才动手（轻点、半途松手都不算）
 *    → 手机上不溢出、按钮不瘦、无脚本错误
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';

/** 每轮用不同的待办名：同一个库反复跑，固定名字会撞上历史数据 */
const STAMP = String(Date.now()).slice(-6);
const TODO = '回收站验收 ' + STAMP;
const TODO2 = '永久删除验收 ' + STAMP;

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
  await sleep(420);
}

/** 只在某个页面容器里按精确文字点按钮：全站按钮重名太多（侧栏「全部故事」踩过一次坑） */
async function clickIn(scope, text) {
  const ok = await page.evaluate(
    function (sc, t) {
      const list = Array.prototype.slice.call(document.querySelectorAll(sc + ' button'));
      const hit = list.filter(function (b) {
        return String(b.innerText).trim() === t;
      })[0];
      if (!hit) return false;
      hit.click();
      return true;
    },
    scope,
    text
  );
  await sleep(420);
  return ok;
}

async function textOf(sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText).replace(/\s+/g, ' ').trim() : '';
  }, sel);
}

/** 回收站列表里的每一行文字 */
async function trashRows() {
  return page.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('[data-trash-row]')).map(function (r) {
      return String(r.innerText).replace(/\s+/g, ' ').trim();
    });
  });
}

async function hasTodo() {
  const t = await textOf('.page--timeline');
  return t.indexOf(TODO) >= 0;
}

/** 走真实录入路径加一条待办（顶栏 + 号 → 弹层里填标题 → 保存） */
async function addTodo(name) {
  await page.evaluate(function () {
    const b = document.querySelector('.page--timeline .topbar__actions button[aria-label="添加待办"]');
    if (b) b.click();
  });
  await sleep(360);
  await page.type('#todo-title', name, { delay: 8 });
  await clickIn('.sheet', '保存');
  await sleep(420);
}

/** 在时间轴里把名字含 t 的那条待办撤销掉（两段式：点两下） */
async function undoInTimeline(t) {
  for (let i = 0; i < 2; i++) {
    await page.evaluate(function (name) {
      const items = Array.prototype.slice.call(document.querySelectorAll('.page--timeline .tl__item'));
      const hit = items.filter(function (it) {
        return String(it.innerText).indexOf(name) >= 0;
      })[0];
      if (!hit) return false;
      const b = hit.querySelector('.undo');
      if (b) b.click();
      return true;
    }, t);
    await sleep(340);
  }
  await sleep(200);
}

/** 点某个名字的「彻底删 / 确认删」按钮；返回点到了什么文字 */
async function clickPurge(text, rowName) {
  return page.evaluate(
    function (t, name) {
      const rows = Array.prototype.slice.call(document.querySelectorAll('[data-trash-row]'));
      const row = rows.filter(function (r) {
        return String(r.innerText).indexOf(name) >= 0;
      })[0];
      if (!row) return 'no-row';
      const bs = Array.prototype.slice.call(row.querySelectorAll('button'));
      const hit = bs.filter(function (b) {
        return String(b.innerText).trim() === t;
      })[0];
      if (!hit) return 'no-btn';
      hit.click();
      return 'ok';
    },
    text,
    rowName
  );
}

try {
  /* ---------- 1. 时间轴：入口 + 删除 ---------- */
  await open('/timeline');
  const hasEntry = await page.evaluate(function () {
    return Boolean(document.querySelector('.page--timeline .topbar__actions [data-trash-open]'));
  });
  check('时间轴顶栏有回收站入口', hasEntry);

  // 加一条待办（用弹层，用真实的录入路径）
  await addTodo(TODO);
  check('待办已加进时间轴', await hasTodo(), TODO);

  // 撤销（两段式：第一下变「确认撤销」，第二下才真删）
  await undoInTimeline(TODO);
  check('撤销后时间轴里没有了', !(await hasTodo()));

  /* ---------- 2. 回收站：列出来 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('.page--timeline .topbar__actions [data-trash-open]');
    if (b) b.click();
  });
  await sleep(520);
  const rows1 = await trashRows();
  const hitRow = rows1.filter(function (r) {
    return r.indexOf(TODO) >= 0;
  })[0] || '';
  check('回收站里出现了这条', Boolean(hitRow), hitRow.slice(0, 40));
  check('标注了什么时候删的', hitRow.indexOf('今天删的') >= 0, hitRow);
  check('标注了原记录日期', hitRow.indexOf('原记录') >= 0);
  check('给了恢复按钮', await page.evaluate(function () {
    return Boolean(document.querySelector('[data-trash-row] .undo--restore'));
  }));
  await page.screenshot({ path: OUT + 'trash-list.png', fullPage: false });

  /* ---------- 3. 恢复 ---------- */
  const restoreLabel = await page.evaluate(function () {
    const b = document.querySelector('[data-trash-row] .undo--restore');
    return b ? String(b.getAttribute('aria-label') || '') : '';
  });
  check('恢复按钮的 aria-label 带记录名', restoreLabel.indexOf('恢复：') === 0 && restoreLabel.indexOf(TODO) > 0, restoreLabel.slice(0, 30));

  await page.evaluate(function () {
    const b = document.querySelector('[data-trash-row] .undo--restore');
    if (b) b.click();
  });
  await sleep(560);
  const rows2 = await trashRows();
  check(
    '恢复后从回收站消失',
    !rows2.some(function (r) {
      return r.indexOf(TODO) >= 0;
    }),
    rows2.length + ' 行'
  );
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(420);
  check('恢复后回到时间轴原处', await hasTodo());

  // 恢复的记录不该落在「今天以外」：待办本来就是今天记的，恢复后仍是今天
  const whenLine = await page.evaluate(
    function (t) {
      const items = Array.prototype.slice.call(document.querySelectorAll('.page--timeline .tl__item'));
      const hit = items.filter(function (it) {
        return String(it.innerText).indexOf(t) >= 0;
      })[0];
      if (!hit) return '';
      const w = hit.querySelector('.tl__when');
      return w ? String(w.innerText).replace(/\s+/g, ' ').trim() : '';
    },
    TODO
  );
  check('恢复后仍落在原来的日期上', whenLine.indexOf('今天') >= 0, whenLine);

  /* ---------- 3b. 永久删除：点两下才动手，删完刷新也不回来 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(320);
  await addTodo(TODO2);
  await undoInTimeline(TODO2);
  await page.evaluate(function () {
    const b = document.querySelector('.page--timeline .topbar__actions [data-trash-open]');
    if (b) b.click();
  });
  await sleep(520);

  const labelsOf = function (name) {
    return page.evaluate(function (n) {
      const rows = Array.prototype.slice.call(document.querySelectorAll('[data-trash-row]'));
      const row = rows.filter(function (r) {
        return String(r.innerText).indexOf(n) >= 0;
      })[0];
      if (!row) return [];
      return Array.prototype.slice.call(row.querySelectorAll('button')).map(function (b) {
        return String(b.innerText).trim();
      });
    }, name);
  };
  const labels1 = await labelsOf(TODO2);
  check('回收站一行里同时有「恢复」和「彻底删」', labels1.indexOf('恢复') >= 0 && labels1.indexOf('彻底删') >= 0, labels1.join('/'));

  const purgeAria = await page.evaluate(function (n) {
    const rows = Array.prototype.slice.call(document.querySelectorAll('[data-trash-row]'));
    const row = rows.filter(function (r) {
      return String(r.innerText).indexOf(n) >= 0;
    })[0];
    if (!row) return '';
    const bs = Array.prototype.slice.call(row.querySelectorAll('button'));
    const hit = bs.filter(function (b) {
      return String(b.innerText).trim() === '彻底删';
    })[0];
    return hit ? String(hit.getAttribute('aria-label') || '') : '';
  }, TODO2);
  check(
    '「彻底删」的 aria-label 说清不可恢复',
    purgeAria.indexOf('永久删除') > 0 && purgeAria.indexOf('不可恢复') > 0,
    purgeAria.slice(0, 34)
  );

  check('点「彻底删」进入确认态', (await clickPurge('彻底删', TODO2)) === 'ok');
  await sleep(380);
  const labels2 = await labelsOf(TODO2);
  check('第一下只变「确认删」，这条还在', labels2.indexOf('确认删') >= 0, labels2.join('/'));

  check('第二下才真删', (await clickPurge('确认删', TODO2)) === 'ok');
  await sleep(620);
  const rowsAfterPurge = await trashRows();
  check(
    '彻底删后回收站里没有它',
    !rowsAfterPurge.some(function (r) {
      return r.indexOf(TODO2) >= 0;
    }),
    rowsAfterPurge.length + ' 行'
  );
  await page.screenshot({ path: OUT + 'trash-purge.png', fullPage: false });

  // 刷新再看：软删会留下墓碑（又出现在回收站），真删不会
  await open('/timeline');
  await page.evaluate(function () {
    const b = document.querySelector('.page--timeline .topbar__actions [data-trash-open]');
    if (b) b.click();
  });
  await sleep(520);
  const rowsReload = await trashRows();
  check(
    '刷新后也没有（是删掉，不是又打了个标记）',
    !rowsReload.some(function (r) {
      return r.indexOf(TODO2) >= 0;
    }),
    rowsReload.length + ' 行'
  );
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(360);
  check('彻底删的也没有回到时间轴', (await textOf('.page--timeline')).indexOf(TODO2) < 0);

  /* ---------- 4. 胎动 / 宫缩：就地撤销 ---------- */
  await open('/log');
  await clickIn('.page--log', '胎动宫缩');
  const segOn = await page.evaluate(function () {
    const b = document.querySelector('.page--log .seg__btn--on');
    return b ? String(b.innerText).trim() : '';
  });
  check('切到「胎动宫缩」', segOn === '胎动宫缩', segOn);

  // 数三轮再保存
  for (let i = 0; i < 3; i++) await clickIn('.page--log', '记一次');
  await clickIn('.page--log', '保存本轮');
  const rowsAfterSave = await textOf('.page--log');
  check('胎动记完后「最近记录」有这一轮', rowsAfterSave.indexOf('胎动 3 次') >= 0);
  check('这条胎动在列表里而不是只累计数字', (await page.$$('[data-recent-row]')).length > 0);

  /* 时刻：一天要数好几轮，只写日期的话几轮记录长得一模一样 */
  const kickRowText = await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--log [data-recent-row]'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('胎动 3 次') >= 0;
    })[0];
    return hit ? String(hit.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('胎动列表里带几点几分', /\d{1,2}:\d{2}/.test(kickRowText), kickRowText);

  /* 宫缩同理：`at` 记开始时刻，列表里能看到「09:31」。
     2026-12-19 美柚化后宫缩的大圆按钮文案变为「开始 + 点一下开始计时」复合文本，
     且记录页胎动卡也有同名大圆，旧 clickIn('开始') 无法唯一命中 → 改为按大圆选择器精确点击。 */
  if (await page.$('.page--log [data-contraction-big]')) {
    await page.click('.page--log [data-contraction-big]');
  }
  await sleep(1620);
  await clickIn('.page--log', '结束并记录');
  await sleep(620);
  const conRowText = await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--log [data-recent-row]'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('宫缩') >= 0;
    })[0];
    return hit ? String(hit.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('宫缩列表里带几点几分', /\d{1,2}:\d{2}/.test(conRowText), conRowText);
  check('宫缩没算出来的间隔不写成「间隔 0 分钟」', conRowText.indexOf('间隔 0') < 0, conRowText);

  // 就地撤销（两段式）
  await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--log [data-recent-row]'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('胎动 3 次') >= 0;
    })[0];
    if (hit && hit.querySelector('.undo')) hit.querySelector('.undo').click();
  });
  await sleep(320);
  const askState = await page.evaluate(function () {
    const b = document.querySelector('.page--log [data-recent-row] .undo--ask');
    return b ? String(b.innerText).trim() : '';
  });
  check('第一下只变成「确认撤销」', askState === '确认撤销', askState);
  await page.evaluate(function () {
    const b = document.querySelector('.page--log [data-recent-row] .undo--ask');
    if (b) b.click();
  });
  await sleep(520);
  const afterUndo = await textOf('.page--log');
  check('第二下才真删掉', afterUndo.indexOf('胎动 3 次') < 0);
  await page.screenshot({ path: OUT + 'recent-undo.png', fullPage: false });

  /* ---------- 5. 我的页入口 + 这条胎动进了回收站 ---------- */
  await open('/me');
  const meEntry = await page.evaluate(function () {
    return Boolean(document.querySelector('.page--me [data-trash-open]'));
  });
  check('「我的」页也有回收站入口', meEntry);
  await page.evaluate(function () {
    const b = document.querySelector('.page--me [data-trash-open]');
    if (b) b.click();
  });
  await sleep(520);
  const rows3 = await trashRows();
  check(
    '就地撤销的胎动也在回收站里',
    rows3.some(function (r) {
      return r.indexOf('胎动 3 次') >= 0;
    }),
    rows3.length + ' 行'
  );
  const sheetText = await textOf('.sheet');
  check('说明写清了保留窗口', sheetText.indexOf('30 天') >= 0);

  /* ---------- 5b. 清空回收站：按住蓄力才动手，轻点 / 半途松手都不算 ---------- */
  const holdInfo = await page.evaluate(function () {
    const b = document.querySelector('[data-trash-clear]');
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return {
      text: String(b.innerText).replace(/\s+/g, ' ').trim(),
      state: b.getAttribute('data-hold-state'),
      h: r.height,
    };
  });
  await sleep(240);
  check(
    '回收站底部有「清空回收站」并提示按住',
    !!holdInfo && holdInfo.text.indexOf('清空回收站') >= 0 && holdInfo.text.indexOf('按住') >= 0,
    holdInfo && holdInfo.text
  );
  check('默认是未蓄力态', !!holdInfo && holdInfo.state === 'idle', holdInfo && holdInfo.state);
  check('清空按钮点击区不小于 44', !!holdInfo && holdInfo.h >= 44, holdInfo && String(Math.round(holdInfo.h)));

  async function clearGeom() {
    return page.evaluate(function () {
      const b = document.querySelector('[data-trash-clear]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return {
        state: b.getAttribute('data-hold-state'),
        text: String(b.innerText).replace(/\s+/g, ' ').trim(),
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
      };
    });
  }

  // 1) 轻点一下（按下就松）：不进入就绪、不蓄力、一条不删
  const g0 = await clearGeom();
  await page.mouse.move(g0.x, g0.y);
  await page.mouse.down();
  await sleep(70);
  await page.mouse.up();
  await sleep(240);
  const afterTap = await clearGeom();
  check(
    '轻点一下不蓄力也不动手',
    afterTap && afterTap.state === 'idle' && (await trashRows()).length > 0,
    (afterTap && afterTap.state) + ' / ' + (await trashRows()).length + ' 行'
  );

  // 2) 按住一半松手：中途看得到蓄力态和正在推进的填充条，松手回到 idle
  await page.mouse.down();
  await sleep(330);
  const mid = await page.evaluate(function () {
    const b = document.querySelector('[data-trash-clear]');
    const f = b ? b.querySelector('.holdbtn__fill') : null;
    return {
      state: b ? b.getAttribute('data-hold-state') : '',
      text: b ? String(b.innerText).replace(/\s+/g, ' ').trim() : '',
      fill: f ? getComputedStyle(f).transform : '',
    };
  });
  check('按住时进入蓄力态', mid.state === 'charging' && mid.text.indexOf('继续按住') >= 0, mid.state + ' / ' + mid.text.slice(0, 20));
  check(
    '蓄力时填充条在推进',
    mid.fill !== '' && mid.fill !== 'none' && mid.fill !== 'matrix(0, 0, 0, 1, 0, 0)',
    mid.fill
  );
  await page.mouse.up();
  await sleep(240);
  const afterHalf = await clearGeom();
  check(
    '没按满就松手会取消，一条不删',
    afterHalf && afterHalf.state === 'idle' && (await trashRows()).length > 0,
    (afterHalf && afterHalf.state) + ' / ' + (await trashRows()).length + ' 行'
  );

  // 3) 键盘 / 读屏没有「按住」：程序化点击一下只进入就绪态，失焦退回 idle
  await page.evaluate(function () {
    const b = document.querySelector('[data-trash-clear]');
    if (b) b.click();
  });
  await sleep(170);
  const armed = await clearGeom();
  check(
    '键盘/读屏第一下只进入就绪态',
    armed && armed.state === 'armed' && armed.text.indexOf('确认永久删除') >= 0 && (await trashRows()).length > 0,
    (armed && armed.state) + ' / ' + (armed && armed.text.slice(0, 24))
  );
  await page.evaluate(function () {
    const b = document.querySelector('[data-trash-clear]');
    if (b) b.blur();
  });
  await sleep(170);
  const afterBlur = await clearGeom();
  check('失焦就取消就绪态', afterBlur && afterBlur.state === 'idle', afterBlur && afterBlur.state);

  // 4) 真按住满 0.8 秒：不松手就已经触发清空
  const g1 = await clearGeom();
  await page.mouse.move(g1.x, g1.y);
  await page.mouse.down();
  await sleep(1150);
  const rowsDuringHold = await trashRows();
  await page.mouse.up();
  await sleep(450);
  const rowsAfterHold = await trashRows();
  const sheetNow = await textOf('.sheet');
  check('按住满 0.8 秒就触发清空', rowsDuringHold.length === 0, rowsDuringHold.length + ' 行');
  check('清空后回收站显示空态', rowsAfterHold.length === 0 && sheetNow.indexOf('回收站空了') >= 0, sheetNow.slice(0, 40));

  /* ---------- 6. 版面 ---------- */
  const m = await page.evaluate(function () {
    const vw = window.innerWidth;
    const wide = [];
    const all = document.querySelectorAll('.sheet *');
    for (let i = 0; i < all.length; i++) {
      const r = all[i].getBoundingClientRect();
      if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) wide.push(all[i].className);
    }
    const small = [];
    const btns = document.querySelectorAll('.sheet button');
    for (let i = 0; i < btns.length; i++) {
      const r = btns[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.height < 32) small.push((btns[i].innerText || btns[i].className).slice(0, 16) + ' ' + Math.round(r.height));
    }
    return { vw: vw, docW: document.documentElement.scrollWidth, wide: wide.slice(0, 4), small: small.slice(0, 4) };
  });
  check('回收站弹层不横向溢出', m.docW <= m.vw + 1, m.docW + ' / ' + m.vw);
  check('弹层里没有越界元素', m.wide.length === 0, m.wide.join(' | '));
  check('恢复按钮点击区不小于 32', m.small.length === 0, m.small.join(' | '));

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
console.log('\n回收站与就地撤销  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
