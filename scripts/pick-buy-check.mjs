#!/usr/bin/env node
/**
 * 选品清单「记价格 + 自选采购」验收。
 *
 * 验的是用户拿到手能不能用：
 *   已备后出现「记价格」 → 非法金额被拦 → 记下实付后行内与汇总都更新、刷新还在
 *   → 改价 → 清除价格 → 再加自选（必填名称、分类、数量、备注、选填价格）
 *   → 不填价格的自选是待买，勾上后才出现「记价格」 → 记价后汇总累加
 *   → 编辑自选（改名、换类、清备注）跨分类移动 → 删除自选进回收站
 *   → 取消已备（带价格）时提示可撤销，撤销后价格回来
 *   → 手机无溢出 / 按钮够大 → 桌面两列 → 无脚本错误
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

async function ready() {
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(
    function () {
      return document.body.innerText.indexOf('正在读取本机数据') < 0;
    },
    { timeout: 20000 }
  );
  await page.waitForSelector('.page--pick .pickstat__num', { timeout: 20000 });
  await sleep(460);
}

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

async function openPick(route) {
  await open(route);
  await page.waitForSelector('.page--pick .pickstat__num', { timeout: 20000 });
  await sleep(200);
}

async function reloadPick() {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await ready();
}

async function txt(sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText).replace(/\s+/g, ' ').trim() : '';
  }, sel);
}

/** 受控输入：走原生 setter + input 事件，React 才收得到 */
async function setInput(sel, value) {
  const ok = await page.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    sel,
    value
  );
  await sleep(80);
  return ok;
}

async function inputVal(sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.value) : '';
  }, sel);
}

async function rowInfo(name) {
  return page.evaluate(function (n) {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
    const hit = rows.filter(function (r) {
      const el = r.querySelector('.pick__name');
      return el && String(el.innerText).trim() === n;
    })[0];
    if (!hit) return null;
    const q = function (s) {
      const e = hit.querySelector(s);
      return e ? String(e.innerText).replace(/\s+/g, ' ').trim() : '';
    };
    const price = hit.querySelector('.pick__price');
    const toggle = hit.querySelector('.pick__toggle');
    return {
      cls: hit.className,
      custom: hit.hasAttribute('data-pick-custom-row'),
      badge: q('.badge'),
      flag: q('.pick__flag'),
      price: price ? String(price.innerText).trim() : '',
      toggle: toggle ? String(toggle.innerText).trim() : '',
      qty: q('.pick__qty'),
      tips: q('.pick__tips'),
      buynote: q('.pick__buynote'),
      edit: !!hit.querySelector('.pick__edit'),
    };
  }, name);
}

async function clickInRow(name, sel) {
  const ok = await page.evaluate(
    function (n, s) {
      const rows = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
      const hit = rows.filter(function (r) {
        const el = r.querySelector('.pick__name');
        return el && String(el.innerText).trim() === n;
      })[0];
      if (!hit) return false;
      const b = hit.querySelector(s);
      if (!b) return false;
      b.click();
      return true;
    },
    name,
    sel
  );
  await sleep(300);
  return ok;
}

async function clickChip(label) {
  const ok = await page.evaluate(function (l) {
    const cs = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__chips .chip'));
    const hit = cs.filter(function (c) {
      return String(c.innerText).trim() === l;
    })[0];
    if (!hit) return false;
    hit.click();
    return true;
  }, label);
  await sleep(420);
  return ok;
}

async function sheetTitle() {
  return txt('.sheet .sheet__title');
}

async function waitSheetGone() {
  await page.waitForFunction(
    function () {
      return !document.querySelector('.sheet');
    },
    { timeout: 8000 }
  );
  await sleep(160);
}

async function sheetSaveDisabled() {
  return page.evaluate(function () {
    const b = document.querySelector('.sheet .btn--primary');
    return b ? !!b.disabled : null;
  });
}

async function clickSheetSave() {
  await page.evaluate(function () {
    const b = document.querySelector('.sheet .btn--primary');
    if (b) b.click();
  });
}

async function customNames() {
  return page.$$eval('.page--pick .pick__item--custom .pick__name', function (els) {
    return els.map(function (e) {
      return String(e.innerText).trim();
    });
  });
}

try {
  await openPick('/pick');

  /* ---------- 1. 初始状态 ---------- */
  const spend0 = await txt('[data-pick-spend]');
  check('初始汇总提示「还没记价格」', spend0.indexOf('还没记价格') >= 0, spend0);
  const addText = await txt('[data-pick-add]');
  check('有「添加要买的东西」按钮', addText.indexOf('添加要买的东西') >= 0, addText);
  check('初始没有自选条目', (await customNames()).length === 0);

  /* ---------- 2. 勾一件必需项 → 出现「记价格」 ---------- */
  const firstName = await page.evaluate(function () {
    const items = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
    const hit = items.filter(function (it) {
      const b = it.querySelector('.badge');
      return b && String(b.innerText).trim() === '必需';
    })[0];
    return hit ? String(hit.querySelector('.pick__name').innerText).trim() : '';
  });
  check('能定位到一条必需项', !!firstName, firstName);
  check('未勾时不出现价格按钮', (await rowInfo(firstName)).price === '');
  await clickInRow(firstName, '.pick__toggle');
  await sleep(260);
  let r = await rowInfo(firstName);
  check('勾上后出现「记价格」按钮', r.price === '记价格', r.price);
  check('勾上后按钮是「取消已备」', r.toggle === '取消已备', r.toggle);

  /* ---------- 3. 记价格：非法拦截 → 记下 → 刷新还在 ---------- */
  await clickInRow(firstName, '.pick__price');
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  check('打开的是「记价格」弹层', (await sheetTitle()) === '记价格', await sheetTitle());
  await page.screenshot({ path: OUT + 'pick-buy-price.png', fullPage: false });

  await setInput('#pick-price', '12.345');
  const badText = await txt('.sheet .fbad');
  check('三位小数当场提示金额格式', badText.indexOf('最多两位小数') >= 0, badText);
  check('非法金额时保存按钮不可点', (await sheetSaveDisabled()) === true);

  await setInput('#pick-price', '128.5');
  check('改成合法金额后提示消失', (await txt('.sheet .fbad')) === '');
  check('合法金额时保存按钮可点', (await sheetSaveDisabled()) === false);
  await setInput('#pick-buynote', '2 包');
  await clickSheetSave();
  await waitSheetGone();

  r = await rowInfo(firstName);
  check('行内价格显示「¥128.50」', r.price === '¥128.50', r.price);
  check('行内显示购买备注', r.buynote.indexOf('2 包') >= 0, r.buynote);
  let spend = await txt('[data-pick-spend]');
  check('汇总显示已记录花费 ¥128.50', spend.indexOf('¥128.50') >= 0, spend);
  check('汇总显示 1 件记了价', spend.indexOf('1 件记了价') >= 0, spend);

  await reloadPick();
  r = await rowInfo(firstName);
  check('刷新后价格还在', r.price === '¥128.50', r.price);
  check('刷新后仍是已备', r.toggle === '取消已备', r.toggle);
  spend = await txt('[data-pick-spend]');
  check('刷新后汇总还在', spend.indexOf('¥128.50') >= 0 && spend.indexOf('1 件记了价') >= 0, spend);

  /* ---------- 4. 改价 → 清除价格 → 重新记价 ---------- */
  await clickInRow(firstName, '.pick__price');
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  check('已有价格时弹层标题是「改价格」', (await sheetTitle()) === '改价格', await sheetTitle());
  check('弹层预填已记金额', (await inputVal('#pick-price')) === '128.50', await inputVal('#pick-price'));
  await setInput('#pick-price', '99');
  await clickSheetSave();
  await waitSheetGone();
  check('改价后行内变 ¥99', (await rowInfo(firstName)).price === '¥99');
  spend = await txt('[data-pick-spend]');
  check('改价后汇总变 ¥99', spend.indexOf('¥99') >= 0, spend);

  await clickInRow(firstName, '.pick__price');
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  await page.evaluate(function () {
    const b = document.querySelector('[data-pick-price-clear]');
    if (b) b.click();
  });
  await waitSheetGone();
  r = await rowInfo(firstName);
  check('清除价格后按钮回到「记价格」', r.price === '记价格', r.price);
  check('清除价格后汇总回到提示态', (await txt('[data-pick-spend]')).indexOf('还没记价格') >= 0);

  await clickInRow(firstName, '.pick__price');
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  await setInput('#pick-price', '66');
  await clickSheetSave();
  await waitSheetGone();
  check('重新记价 ¥66', (await rowInfo(firstName)).price === '¥66');

  /* ---------- 5. 添加自选（带价格 → 直接已备） ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('[data-pick-add]');
    if (b) b.click();
  });
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  check('打开「添加要买的东西」弹层', (await sheetTitle()) === '添加要买的东西', await sheetTitle());
  check('没填名称时不能保存', (await sheetSaveDisabled()) === true);

  await setInput('#pick-cname', '测试：婴儿指甲剪');
  await page.evaluate(function () {
    const b = document.querySelector('[data-pick-ccat="sleep"]');
    if (b) b.click();
  });
  await sleep(120);
  check('选中的分类芯片写进 aria-pressed', await page.evaluate(function () {
    const b = document.querySelector('[data-pick-ccat="sleep"]');
    return b ? b.getAttribute('aria-pressed') === 'true' : false;
  }));
  await setInput('#pick-cqty', '1 个');
  await setInput('#pick-cnote', '药店买');
  await setInput('#pick-cprice', 'abc');
  check('自选价格写成非数字被拦', (await sheetSaveDisabled()) === true && (await txt('.sheet .fbad')).indexOf('最多两位小数') >= 0);
  await setInput('#pick-cprice', '45.9');
  check('自选价格合法后可保存', (await sheetSaveDisabled()) === false);
  await page.screenshot({ path: OUT + 'pick-buy-custom-form.png', fullPage: false });
  await clickSheetSave();
  await waitSheetGone();

  check('出现「自选采购」分组', (await txt('[data-pick-custom]')).indexOf('自选采购') >= 0, await txt('[data-pick-custom]'));
  r = await rowInfo('测试：婴儿指甲剪');
  check('自选条目出现在清单里', !!r && r.custom);
  check('自选徽章是「自选」', !!r && r.badge === '自选', r ? r.badge : '');
  check('自选显示数量与备注', !!r && r.qty === '1 个' && r.tips === '药店买', r ? r.qty + ' / ' + r.tips : '');
  check('填了价格的自选直接记为已备', !!r && r.cls.indexOf('pick__item--done') >= 0 && r.toggle === '取消已备' && r.flag === '已备');
  check('自选行内显示价格 ¥45.90', !!r && r.price === '¥45.90', r ? r.price : '');
  check('自选行有编辑按钮', !!r && r.edit);
  spend = await txt('[data-pick-spend]');
  check('汇总累加为 ¥111.90', spend.indexOf('¥111.90') >= 0, spend);
  check('汇总记价件数为 2', spend.indexOf('2 件记了价') >= 0, spend);
  const sleepSub = await page.evaluate(function () {
    const secs = Array.prototype.slice.call(document.querySelectorAll('.page--pick .section'));
    const hit = secs.filter(function (s) {
      const t = s.querySelector('.sec-title');
      return t && String(t.innerText).trim() === '睡眠';
    })[0];
    return hit && hit.querySelector('.sec-sub') ? String(hit.querySelector('.sec-sub').innerText).trim() : '';
  });
  check('睡眠分区标题写着自选 1 件', sleepSub.indexOf('自选 1 件') >= 0, sleepSub);
  await page.screenshot({ path: OUT + 'pick-buy-custom-row.png', fullPage: false });

  await reloadPick();
  r = await rowInfo('测试：婴儿指甲剪');
  check('刷新后自选条目还在', !!r && r.custom && r.price === '¥45.90', r ? r.price : 'missing');
  spend = await txt('[data-pick-spend]');
  check('刷新后自选花费还在', spend.indexOf('¥111.90') >= 0, spend);

  /* ---------- 6. 添加不填价格的自选 → 待买 → 勾上 → 记价 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('[data-pick-add]');
    if (b) b.click();
  });
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  check('再次打开添加弹层', (await sheetTitle()) === '添加要买的东西', await sheetTitle());
  await setInput('#pick-cname', '测试：背奶冰包');
  await page.evaluate(function () {
    const b = document.querySelector('[data-pick-ccat="feed"]');
    if (b) b.click();
  });
  await sleep(120);
  await setInput('#pick-cqty', '1 个');
  await clickSheetSave();
  await waitSheetGone();

  r = await rowInfo('测试：背奶冰包');
  check('没填价格的自选是待买状态', !!r && r.custom && r.cls.indexOf('pick__item--done') < 0 && r.toggle === '标记已备', r ? r.cls : '');
  check('待买的自选不出现记价格按钮', !!r && r.price === '' && r.flag === '');
  spend = await txt('[data-pick-spend]');
  check('待买的自选不改变花费汇总', spend.indexOf('¥111.90') >= 0 && spend.indexOf('2 件记了价') >= 0, spend);

  await clickChip('喂养');
  const feedNames = await page.$$eval('.page--pick .pick__name', function (els) {
    return els.map(function (e) {
      return String(e.innerText).trim();
    });
  });
  check('切到「喂养」后自选条目也按类出现', feedNames.indexOf('测试：背奶冰包') >= 0 && feedNames.indexOf('奶瓶') >= 0);
  check('切到「喂养」后看不到睡眠里的自选', feedNames.indexOf('测试：婴儿指甲剪') < 0);

  await clickInRow('测试：背奶冰包', '.pick__toggle');
  await sleep(280);
  r = await rowInfo('测试：背奶冰包');
  check('自选可标记已备', !!r && r.cls.indexOf('pick__item--done') >= 0 && r.flag === '已备' && r.toggle === '取消已备');
  check('已备后出现「记价格」', !!r && r.price === '记价格', r ? r.price : '');
  await clickInRow('测试：背奶冰包', '.pick__price');
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  await setInput('#pick-price', '30');
  await clickSheetSave();
  await waitSheetGone();
  r = await rowInfo('测试：背奶冰包');
  check('自选记价后行内显示 ¥30', !!r && r.price === '¥30', r ? r.price : '');
  spend = await txt('[data-pick-spend]');
  check('汇总累加到 ¥141.90（3 件）', spend.indexOf('¥141.90') >= 0 && spend.indexOf('3 件记了价') >= 0, spend);

  /* ---------- 7. 编辑自选：改名、换分类、清备注 ---------- */
  await clickChip('全部');
  await clickInRow('测试：婴儿指甲剪', '.pick__edit');
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  check('打开「改这件自选」弹层', (await sheetTitle()) === '改这件自选', await sheetTitle());
  check('编辑弹层预填名称', (await inputVal('#pick-cname')) === '测试：婴儿指甲剪', await inputVal('#pick-cname'));
  check('编辑弹层预填价格', (await inputVal('#pick-cprice')) === '45.90', await inputVal('#pick-cprice'));
  check('编辑弹层预选原分类', await page.evaluate(function () {
    const b = document.querySelector('[data-pick-ccat="sleep"]');
    return b ? b.getAttribute('aria-pressed') === 'true' : false;
  }));
  await setInput('#pick-cname', '测试：婴儿安全指甲剪');
  await setInput('#pick-cqty', '2 个');
  await setInput('#pick-cnote', '');
  await page.evaluate(function () {
    const b = document.querySelector('[data-pick-ccat="wash"]');
    if (b) b.click();
  });
  await sleep(150);
  await clickSheetSave();
  await waitSheetGone();

  check('改名后旧名字不在了', (await rowInfo('测试：婴儿指甲剪')) === null);
  r = await rowInfo('测试：婴儿安全指甲剪');
  check('改名后新名字在清单里', !!r && r.custom);
  check('编辑保留了已备与价格', !!r && r.flag === '已备' && r.price === '¥45.90' && r.toggle === '取消已备', r ? r.price : '');
  check('编辑清掉备注与数量更新', !!r && r.tips === '' && r.qty === '2 个', r ? r.tips + ' / ' + r.qty : '');
  spend = await txt('[data-pick-spend]');
  check('编辑后花费汇总不变', spend.indexOf('¥141.90') >= 0 && spend.indexOf('3 件记了价') >= 0, spend);

  /* 换了分类：按类筛选时只在新的类里出现 */
  await clickChip('洗护');
  check('换分类后新分类里能找到', (await customNames()).indexOf('测试：婴儿安全指甲剪') >= 0);
  await clickChip('睡眠');
  check('原分类（睡眠）里不再有这件自选', (await customNames()).length === 0);
  await clickChip('全部');

  /* ---------- 8. 删除自选进回收站 ---------- */
  await clickInRow('测试：背奶冰包', '.pick__edit');
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  const undoText0 = await txt('.sheet .undo');
  check('删除按钮是两段确认（第一下只亮确认）', undoText0 === '删掉这件自选', undoText0);
  await page.evaluate(function () {
    const b = document.querySelector('.sheet .undo');
    if (b) b.click();
  });
  await sleep(200);
  check('点第一下变成「确认删掉？」', (await txt('.sheet .undo')) === '确认删掉？', await txt('.sheet .undo'));
  await page.evaluate(function () {
    const b = document.querySelector('.sheet .undo');
    if (b) b.click();
  });
  await sleep(600);
  await waitSheetGone();
  check('删除后自选条目消失', (await rowInfo('测试：背奶冰包')) === null);
  spend = await txt('[data-pick-spend]');
  check('删除自选后汇总减回 ¥111.90', spend.indexOf('¥111.90') >= 0 && spend.indexOf('2 件记了价') >= 0, spend);

  await open('/timeline');
  await page.evaluate(function () {
    const b = document.querySelector('[data-trash-open="1"]');
    if (b) b.click();
  });
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await sleep(420);
  const trashText = await txt('.sheet');
  check('回收站里有被删的自选标识', trashText.indexOf('背奶冰包') >= 0, trashText.slice(0, 80));
  check('回收站标题带已买与金额', trashText.indexOf('背奶冰包 · 已买 ¥30') >= 0);
  await page.evaluate(function () {
    const b = document.querySelector('.sheet .sheet__close');
    if (b) b.click();
  });
  await sleep(500);

  /* ---------- 9. 取消带价格的已备 → 提示可撤销 → 撤销后价格回来 ---------- */
  await openPick('/pick');
  await clickInRow(firstName, '.pick__toggle');
  await sleep(420);
  r = await rowInfo(firstName);
  check('取消已备后价格按钮消失', !!r && r.price === '' && r.toggle === '标记已备', r ? r.toggle : '');
  const toastTxt = await txt('.toast');
  check('取消带价格的已备时提示价格进回收站', toastTxt.indexOf('记的价格可在回收站找回') >= 0, toastTxt);
  await page.evaluate(function () {
    const b = document.querySelector('.toast__act');
    if (b) b.click();
  });
  await sleep(520);
  r = await rowInfo(firstName);
  check('撤销后恢复已备且价格还在', !!r && r.toggle === '取消已备' && r.price === '¥66', r ? r.price : '');
  spend = await txt('[data-pick-spend]');
  check('撤销后汇总恢复 ¥111.90', spend.indexOf('¥111.90') >= 0, spend);

  /* ---------- 10. 手机版面 ---------- */
  await page.evaluate(function () {
    window.scrollTo(0, 0);
  });
  await sleep(200);
  const m = await page.evaluate(function () {
    const vw = window.innerWidth;
    const wide = [];
    const all = document.querySelectorAll('.page--pick *');
    for (let i = 0; i < all.length; i++) {
      const rc = all[i].getBoundingClientRect();
      if (rc.width > 0 && (rc.right > vw + 1 || rc.left < -1)) wide.push(all[i].className);
    }
    const small = [];
    const btns = document.querySelectorAll('.page--pick button');
    for (let i = 0; i < btns.length; i++) {
      const rc = btns[i].getBoundingClientRect();
      if (rc.width > 0 && rc.height > 0 && rc.height < 32) small.push((btns[i].innerText || btns[i].className).slice(0, 16) + ' ' + Math.round(rc.height));
    }
    return {
      vw: vw,
      docW: document.documentElement.scrollWidth,
      wide: wide.slice(0, 5),
      small: small.slice(0, 5),
    };
  });
  check('手机无横向溢出', m.docW <= m.vw + 1, m.docW + ' / ' + m.vw);
  check('手机无越界元素', m.wide.length === 0, m.wide.join(' | '));
  check('手机按钮点击区都不小于 32', m.small.length === 0, m.small.join(' | '));
  await page.screenshot({ path: OUT + 'pick-buy-mobile.png', fullPage: false });

  /* ---------- 11. 桌面两列 ---------- */
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
  await reloadPick();
  const d = await page.evaluate(function () {
    const items = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
    const a = items[0] ? items[0].getBoundingClientRect() : null;
    const b = items[1] ? items[1].getBoundingClientRect() : null;
    const washSec = Array.prototype.slice.call(document.querySelectorAll('.page--pick .section')).filter(function (s) {
      const t = s.querySelector('.sec-title');
      return t && String(t.innerText).trim() === '洗护';
    })[0];
    const wItems = washSec ? Array.prototype.slice.call(washSec.querySelectorAll('.pick__item')) : [];
    const wCustom = wItems.filter(function (x) {
      return x.hasAttribute('data-pick-custom-row');
    })[0];
    const wBuiltin = wItems.filter(function (x) {
      return !x.hasAttribute('data-pick-custom-row');
    })[0];
    const c = wCustom ? wCustom.getBoundingClientRect() : null;
    const e = wBuiltin ? wBuiltin.getBoundingClientRect() : null;
    return {
      sameRow: !!(a && b) && Math.abs(a.top - b.top) < 2 && b.left > a.left,
      customHalf: !!(c && e) && Math.abs(c.width - e.width) < 4 && Math.abs(c.left - e.left) < 2,
      docW: document.documentElement.scrollWidth,
      vw: window.innerWidth,
      items: items.length,
    };
  });
  check('桌面端内置条目两列排布', d.sameRow, d.items + ' 条');
  check('桌面端自选条目也按半宽网格排布', d.customHalf, JSON.stringify(d));
  check('桌面无横向溢出', d.docW <= d.vw + 1, d.docW + ' / ' + d.vw);
  await page.screenshot({ path: OUT + 'pick-buy-desktop.png', fullPage: false });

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
console.log('\n选品清单·记价格与自选  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
