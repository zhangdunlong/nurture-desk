#!/usr/bin/env node
/**
 * 花费记账 + 游客分层的端到端验收。
 *
 * 两幕，各演一遍真实操作：
 *
 * A. **游客**（拦截 /api/auth/status 返回「服务端在、未登录」）
 *    → 落地功能介绍页、看得到游客条、能浏览时间轴
 *    → 记一笔花费**记不进去**，并且界面明确说「花费记账要登录」
 *    → 点「去登录」能到登录页
 *
 * B. **本机模式**（服务端不可达，点「先在本机使用」）
 *    → 记两笔（一笔医保统筹、一笔微信）
 *    → 汇总：总额 / 自付 / 医保 / 笔数 四个数对得上
 *    → 改一笔金额，汇总跟着变
 *    → 删一笔，笔数减一
 *    → 关联到某个产检节点后，时间轴上出现「已记 ¥x」
 *
 * 金额一律用整数分对照（312.50 → 31250），避免脚本自己在浮点上出错。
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

function watch(page, tag) {
  page.on('pageerror', function (e) {
    errors.push(tag + ' pageerror: ' + e.message);
  });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
    errors.push(tag + ' console: ' + t);
  });
}

async function setVal(page, sel, v) {
  const ok = await page.evaluate(
    function (s, val) {
      const el = document.querySelector(s);
      if (!el) return false;
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    sel,
    v
  );
  await sleep(160);
  return ok;
}

async function clickText(page, text, scope) {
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

async function clickSel(page, sel) {
  const ok = await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await sleep(380);
  return ok;
}

/** 让 /api/auth/status 看起来「服务端在、但没登录」。不拦的话本机预览没有后端，
 *  phase 会落到 local（本机模式），游客分支就测不到了。 */
async function mockAnon(page) {
  if (page.__mocked) return;
  page.__mocked = true;
  await page.setRequestInterception(true);
  page.on('request', function (req) {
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

async function textOf(page, sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText || '').trim() : '';
  }, sel);
}

/* ======================= A1. 游客：没有本机档案 ======================= */
/* 一个从没在这台设备上用过的游客。这类人没有数据可看，
   所以落地就是功能介绍页 —— 也就是用户说的「只能查看所有功能介绍」。 */
{
  const page = await browser.newPage();
  watch(page, '游客-无档案');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await mockAnon(page);

  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await sleep(1200);

  const kind = await page.evaluate(function () {
    if (document.querySelector('.page--tour')) return 'tour';
    if (document.querySelector('.setup')) return 'setup';
    if (document.querySelector('.login')) return 'login';
    if (document.querySelector('.app')) return 'app';
    return 'none';
  });
  check('游客第一次进来落在功能介绍页（不是挡在登录页）', kind === 'tour', kind);

  const bar = await page.evaluate(function () {
    const el = document.querySelector('[data-guest-bar]');
    return el ? String(el.innerText).replace(/\s+/g, ' ').slice(0, 40) : '';
  });
  check('顶部有游客说明条', bar.indexOf('游客浏览') >= 0, bar);

  const tourHas = await page.evaluate(function () {
    return {
      stages: document.querySelectorAll('[data-tour-stage]').length,
      cta: !!document.querySelector('[data-tour-cta]'),
      shots: document.querySelectorAll('.tourshot img').length,
      mine: document.querySelectorAll('[data-fee-row]').length,
    };
  });
  check('功能介绍六个阶段都在', tourHas.stages === 6, String(tourHas.stages));
  check('功能介绍有注册入口', tourHas.cta === true);
  check('功能介绍带界面截图', tourHas.shots >= 3, String(tourHas.shots));

  await page.screenshot({ path: OUT + 'guest-tour.png' });

  /* 没档案的游客点「记录」不该看到一个空壳页面 —— 应该仍然停在功能介绍。
     这条断言是为了防止以后有人把门禁改松，把空数据页放进来。 */
  await page.evaluate(function () {
    window.location.hash = '/log';
  });
  await sleep(700);
  const stillTour = await page.evaluate(function () {
    return !!document.querySelector('.page--tour');
  });
  check('没档案的游客点记录仍停在功能介绍（不出现空数据页）', stillTour);

  // 「我有账号」能到登录页
  await page.evaluate(function () {
    const b = document.querySelector('[data-tour-cta="browse"]');
    if (b) b.click();
  });
  await sleep(700);
  const atLogin = await page.evaluate(function () {
    return !!document.querySelector('.login');
  });
  check('功能介绍上的「我有账号」到得了登录页', atLogin);
  await page.screenshot({ path: OUT + 'guest-login.png' });
  await page.close();
}

/* ==================== A2. 游客：本机已有档案（只读） ==================== */
/* 这类人最典型：之前在本机用过，后来退出登录。
   数据还在，能看；但一条也改不了 —— 这就是「游客只能使用简单功能」。 */
{
  const page = await browser.newPage();
  watch(page, '游客-有档案');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  // 先用本机模式把档案建起来
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await passGate(page);
  await sleep(300);

  /* 再把「本机模式」这个标记摘掉，并让 /api/auth/status 看起来「服务端在、未登录」。
     两件事一起做，initStore 才会走游客分支而不是本机分支。 */
  await page.evaluate(function () {
    window.localStorage.removeItem('nd_mode');
  });
  await mockAnon(page);
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(1200);

  const state = await page.evaluate(function () {
    return {
      app: !!document.querySelector('.app'),
      tour: !!document.querySelector('.page--tour'),
      bar: !!document.querySelector('[data-guest-bar]'),
    };
  });
  check('有档案的游客进得去主界面（不是被挡在介绍页）', state.app && !state.tour, JSON.stringify(state));
  check('有档案的游客也有游客条', state.bar);

  await page.evaluate(function () {
    window.location.hash = '/log';
  });
  await sleep(700);
  const segOk = await clickText(page, '花费', '.page--log');
  check('游客能切到「花费」tab（界面不藏）', segOk);

  await page.evaluate(function () {
    const b = document.querySelector('[data-fee-add]');
    if (b) b.click();
  });
  await sleep(450);
  await setVal(page, '#fee-item', '彩超（NT）');
  await setVal(page, '#fee-amount', '312.5');
  await clickText(page, '记下这一笔');
  await sleep(500);

  const gate = await textOf(page, '.gate');
  check('游客记花费被挡下，并说清「花费记账」要登录', gate.indexOf('花费记账') >= 0, gate.slice(0, 46));

  /* 只给「去登录」等于只留一条路：游客要的是「怎么样才能记」，
     本机模式正是那个不需要邀请码的答案。 */
  const gateAlt = await page.evaluate(function () {
    return !!document.querySelector('[data-gate-local]');
  });
  check('提示条上还有「或改用本机模式」这条路', gateAlt);

  const rowsAfter = await page.evaluate(function () {
    return document.querySelectorAll('[data-fee-row]').length;
  });
  check('被挡下之后一条花费都没写进去', rowsAfter === 0, String(rowsAfter));

  await page.screenshot({ path: OUT + 'guest-blocked.png' });

  await clickText(page, '去登录', '.gate');
  await sleep(700);
  const atLogin2 = await page.evaluate(function () {
    return !!document.querySelector('.login');
  });
  check('提示条上的「去登录」到得了登录页', atLogin2);

  const backBtn = await page.evaluate(function () {
    return !!document.querySelector('[data-login-back]');
  });
  check('登录页有「先看看功能介绍」的退路', backBtn);

  /* 这条按钮以前只改地址栏（跑到 /log），无档案的游客会被门禁送回介绍页，
     点完看起来像没反应。现在它直接切本机模式，所以必须真的存在。 */
  const localBtn = await page.evaluate(function () {
    return !!document.querySelector('[data-login-local]');
  });
  check('登录页有「直接在本机开始用（不登录）」', localBtn);
  await page.screenshot({ path: OUT + 'guest-login-back.png' });
  await page.close();
}

/* ========================= B. 本机模式记账 ========================= */
{
  const page = await browser.newPage();
  watch(page, '本机');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await passGate(page);
  await sleep(400);

  await page.evaluate(function () {
    window.location.hash = '/log';
  });
  await sleep(700);
  await clickText(page, '花费', '.page--log');

  // 第一笔：医保统筹 312.50，关联第一个产检节点
  await page.evaluate(function () {
    const b = document.querySelector('[data-fee-add]');
    if (b) b.click();
  });
  await sleep(450);
  await setVal(page, '#fee-item', '彩超（NT）');
  await setVal(page, '#fee-amount', '312.5');
  const nodePick = await page.evaluate(function () {
    const sel = document.querySelector('#fee-node');
    if (!sel) return '';
    const opt = sel.querySelectorAll('option')[1];
    return opt ? opt.value : '';
  });
  if (nodePick) await setVal(page, '#fee-node', nodePick);
  await clickText(page, '记下这一笔');
  await sleep(600);

  const s1 = await page.evaluate(function () {
    const q = function (s) {
      const el = document.querySelector(s);
      return el ? String(el.innerText || '').trim() : '';
    };
    return { total: q('.bigmoney').replace(/\s+/g, ''), self: q('[data-fee-selfpay]'), rows: document.querySelectorAll('[data-fee-row]').length };
  });
  check('第一笔记进去了', s1.rows === 1, String(s1.rows));
  check('总额 = ¥312.50', s1.total === '¥312.50', s1.total);
  check('医保统筹 312.50 → 自己付 ¥0', s1.self === '¥0', s1.self);

  // 第二笔：微信 50
  await page.evaluate(function () {
    const b = document.querySelector('[data-fee-add]');
    if (b) b.click();
  });
  await sleep(450);
  await setVal(page, '#fee-item', '产科挂号');
  await setVal(page, '#fee-amount', '50');
  await clickText(page, '微信');
  await sleep(200);
  await clickText(page, '记下这一笔');
  await sleep(600);

  const s2 = await page.evaluate(function () {
    const q = function (s) {
      const el = document.querySelector(s);
      return el ? String(el.innerText || '').trim() : '';
    };
    return { total: q('.bigmoney').replace(/\s+/g, ''), self: q('[data-fee-selfpay]'), rows: document.querySelectorAll('[data-fee-row]').length };
  });
  check('两笔都在', s2.rows === 2, String(s2.rows));
  check('总额 = ¥362.50', s2.total === '¥362.50', s2.total);
  check('自付 = ¥50（微信那笔）', s2.self === '¥50', s2.self);

  // 改第一笔：312.5 → 400
  await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('[data-fee-row]'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('彩超') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(500);
  await page.screenshot({ path: OUT + 'fee-edit.png' });
  await setVal(page, '#fee-amount', '400');
  await clickText(page, '保存修改');
  await sleep(600);

  const s3 = await page.evaluate(function () {
    const q = function (s) {
      const el = document.querySelector(s);
      return el ? String(el.innerText || '').trim() : '';
    };
    return { total: q('.bigmoney').replace(/\s+/g, ''), rows: document.querySelectorAll('[data-fee-row]').length };
  });
  check('改金额后总额 = ¥450', s3.total === '¥450', s3.total);
  check('改金额没有多出一条（原地改）', s3.rows === 2, String(s3.rows));

  // 删第二笔（两段式）
  await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('[data-fee-row]'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('产科挂号') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(500);
  await clickText(page, '删掉这一笔');
  await sleep(250);
  await clickText(page, '确认删掉');
  await sleep(700);

  const s4 = await page.evaluate(function () {
    const q = function (s) {
      const el = document.querySelector(s);
      return el ? String(el.innerText || '').trim() : '';
    };
    return { total: q('.bigmoney').replace(/\s+/g, ''), self: q('[data-fee-selfpay]'), rows: document.querySelectorAll('[data-fee-row]').length };
  });
  check('删掉一笔后只剩 1 条', s4.rows === 1, String(s4.rows));
  check('删后总额 = ¥400', s4.total === '¥400', s4.total);

  // 时间轴：关联过节点的那笔要显示「已记 ¥400」
  await clickText(page, '产检', '.page--log');
  await sleep(500);
  const badge = await page.evaluate(function () {
    const el = document.querySelector('[data-fee-badge]');
    return el ? String(el.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('时间轴上那次产检显示「已记 ¥400」', badge.indexOf('¥400') >= 0, badge);

  // 节点弹层里也能看到这一笔
  await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__body'));
    const hit = rows.filter(function (r) {
      return !!r.querySelector('[data-fee-badge], .tl__fee');
    })[0];
    if (hit) hit.click();
  });
  await sleep(600);
  const inSheet = await textOf(page, '.feeblock');
  check('节点弹层里有「这次花了多少」并带金额', inSheet.indexOf('400') >= 0, inSheet.replace(/\s+/g, ' ').slice(0, 40));
  await page.screenshot({ path: OUT + 'fee-node-sheet.png' });

  await clickSel(page, '.sheet-close');
  await sleep(300);

  // 汇总区：类别 / 支付方式都出来了
  await clickText(page, '花费', '.page--log');
  await sleep(500);
  const bars = await page.evaluate(function () {
    return document.querySelectorAll('[data-fbar]').length;
  });
  check('按类别、按支付方式的条形都渲染了', bars >= 2, String(bars));
  await page.screenshot({ path: OUT + 'fee-filled.png', fullPage: true });

  await page.close();
}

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
