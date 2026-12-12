#!/usr/bin/env node
/**
 * 产检预约 + 指标参考 回归。
 *
 * 覆盖的是一条完整的用户路径，而不是四个孤立断言：
 *   产检时间轴 → 点开节点 → 填预约时间 → 保存 → 列表显示已约
 *   → 改期 / 取消 → 从节点跳到指标参考（带 node 定位）→ 从节点跳到相关资料（带 k 定位）
 *
 * 为什么必须跑浏览器：预约状态要经过「写事件 → 重新读 → 时间轴行重渲染」三跳，
 * 而深链依赖 hash 里的查询串被 App 分发正确识别 —— 这两处都只能在真实 DOM 上验证。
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
    // 静态预览没有后端，/api/* 的 4xx/5xx 是预期内的，不算脚本错误
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
    errors.push('console: ' + t);
  }
});

/** React 受控 input 必须用原生 setter 赋值，否则 onChange 收不到 */
async function setValue(sel, value) {
  await page.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) return;
      const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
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

async function hash() {
  return page.evaluate(function () {
    return window.location.hash;
  });
}

/** hash 带前导 #，判前缀必须先剥掉；上版本直接在 '#/log' 上比 indexOf === 0，全线误判 */
async function hashPath() {
  const h = await hash();
  return h.charAt(0) === '#' ? h.slice(1) : h;
}

/** 界面上的日期用 fmtCN（12月12日），断言也按这个格式比 */
function cnDate(ymd) {
  const parts = ymd.split('-');
  return Number(parts[1]) + '月' + Number(parts[2]) + '日';
}

/* 目标日期：当前孕周窗口内的某天。NT 节点在 11–13 周，建档 200 天后是 28 周，
   所以 NT 已逾期；用「每 2 周产检」（28–36 周）作为预约对象，日期一定落在窗口内。 */
const APPT_DATE = await page.evaluate(function () {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  const p = function (x) {
    return x < 10 ? '0' + x : String(x);
  };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
});

try {
  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(500);

  /* ---------- 1. 时间轴本身 ---------- */
  check('落地产检页', (await hashPath()).indexOf('/log') === 0, await hashPath());
  const nodeCount = await page.$$eval('.tl__item', function (n) {
    return n.length;
  });
  check('时间轴节点已渲染', nodeCount >= 10, nodeCount + ' 个节点');

  /* ---------- 2. 打开节点，预约块在首位 ---------- */
  const opened = await clickText('每 2 周产检');
  check('点开节点弹层', opened);
  const hasApptBlock = await page.$('.sheet .appt');
  check('弹层里有预约块', !!hasApptBlock);
  const hasPrep = await page.evaluate(function () {
    const t = document.querySelector('.sheet');
    return !!t && String(t.innerText).indexOf('来之前') >= 0;
  });
  check('弹层给出「来之前」准备提示', hasPrep);
  await page.screenshot({ path: OUT + 'checkup-sheet.png', fullPage: false });

  const dateInputs = await page.$$('.sheet input[type="date"]');
  check('预约表格有日期输入', dateInputs.length >= 1, dateInputs.length + ' 个');

  /* ---------- 3. 填写并保存 ---------- */
  await setValue('#appt-date', APPT_DATE);
  await setValue('#appt-time', '08:40');
  await setValue('#appt-place', '市妇幼 产科门诊 3 楼');
  await clickText('保存预约');

  const savedText = await page.evaluate(function () {
    const el = document.querySelector('.sheet .appt');
    return el ? String(el.innerText) : '';
  });
  check('保存后切到「已预约」查看态', savedText.indexOf('我的预约') >= 0, savedText.slice(0, 40).replace(/\n/g, ' '));
  check('已预约显示日期', savedText.indexOf(cnDate(APPT_DATE)) >= 0, savedText.slice(0, 60).replace(/\n/g, ' '));
  check('已预约显示地点', savedText.indexOf('产科门诊') >= 0);
  await page.screenshot({ path: OUT + 'checkup-sheet-booked.png', fullPage: false });

  /* ---------- 4. 关闭弹层，时间轴上要能看到已约 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(360);
  const rowText = await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('每 2 周产检') >= 0;
    })[0];
    return hit ? String(hit.innerText) : '';
  });
  check('时间轴行显示「已约」', rowText.indexOf('已约') >= 0, rowText.split('\n').join(' | ').slice(0, 60));
  const bookedDots = await page.$$eval('.tl__dot--booked', function (n) {
    return n.length;
  });
  check('已约节点圆点单独标识', bookedDots >= 1, bookedDots + ' 个');
  const headSub = await page.evaluate(function () {
    const el = document.querySelector('.page--log .sec-sub') || document.querySelector('.page--log .section');
    return el ? String(el.innerText).split('\n').slice(0, 2).join(' ') : '';
  });
  check('标题副说明带出下次预约', headSub.indexOf('下次') >= 0, headSub.slice(0, 40));
  /* 滚到已约那一行再截图：它排在第 7 位，不滚的话截图里根本看不到 */
  await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('已约') >= 0;
    })[0];
    if (hit && hit.scrollIntoView) hit.scrollIntoView({ block: 'center' });
  });
  await sleep(260);
  await page.screenshot({ path: OUT + 'checkup-timeline.png', fullPage: false });

  /* ---------- 4b. 统一事件流里预约要有人话标题 ---------- */
  await page.goto(BASE + '#/timeline', { waitUntil: 'domcontentloaded' });
  await sleep(450);
  const flow = await page.evaluate(function () {
    const el = document.querySelector('.page--timeline');
    return el ? String(el.innerText) : '';
  });
  check('事件流显示预约人话标题', flow.indexOf('预约：每 2 周产检') >= 0, flow.slice(0, 0) || '');
  check('事件流不出现裸类型名', flow.indexOf('check_appt') < 0);
  const apptChip = await page.evaluate(function () {
    const chips = Array.prototype.slice.call(document.querySelectorAll('.page--timeline .chip'));
    return chips.map(function (c) {
      return String(c.innerText).trim();
    }).join(',');
  });
  check('事件流有「预约」筛选', apptChip.indexOf('预约') >= 0, apptChip);

  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await sleep(450);

  /* ---------- 5. 改期与取消 ---------- */
  await clickText('每 2 周产检');
  const edited = await clickText('改期');
  check('可以改期', edited);
  const LATER = await page.evaluate(function () {
    const d = new Date();
    d.setDate(d.getDate() + 10);
    const p = function (x) {
      return x < 10 ? '0' + x : String(x);
    };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  });
  await setValue('#appt-date', LATER);
  await clickText('保存改期');
  const afterEdit = await page.evaluate(function () {
    const el = document.querySelector('.sheet .appt');
    return el ? String(el.innerText) : '';
  });
  check('改期后日期已更新', afterEdit.indexOf(cnDate(LATER)) >= 0, afterEdit.slice(0, 40).replace(/\n/g, ' '));

  const cancelled = await clickText('取消预约');
  check('可以取消预约', cancelled);
  await sleep(300);
  const afterCancel = await page.evaluate(function () {
    const el = document.querySelector('.sheet .appt');
    return el ? String(el.innerText) : '';
  });
  check('取消后回到未预约', afterCancel.indexOf('预约这个检查') >= 0, afterCancel.slice(0, 30).replace(/\n/g, ' '));

  /* ---------- 6. 从节点跳到指标参考 ---------- */
  const jumpRows = await page.$$eval('.sheet .jump__row', function (n) {
    return n.length;
  });
  check('节点里有「指标参考 / 相关资料」两个入口', jumpRows === 2, jumpRows + ' 个');
  await clickText('指标参考', '.sheet');
  const mHash = await hashPath();
  check('跳到指标参考并带 node 参数', mHash.indexOf('/metrics?node=') === 0, mHash);
  const metricsCount = await page.$$eval('.metric', function (n) {
    return n.length;
  });
  check('指标卡片已渲染', metricsCount >= 8, metricsCount + ' 项');
  const hitCount = await page.$$eval('.metric--hit', function (n) {
    return n.length;
  });
  check('相关指标被高亮（不是全部）', hitCount >= 1 && hitCount < metricsCount, hitCount + '/' + metricsCount);
  const focusText = await page.evaluate(function () {
    const el = document.querySelector('.focusbar');
    return el ? String(el.innerText) : '';
  });
  check('顶部说明已定位到该检查', focusText.indexOf('已定位到') === 0, focusText.slice(0, 30));

  await page.screenshot({ path: OUT + 'metrics-mobile.png', fullPage: false });

  /* ---------- 7. 从节点跳到相关资料 ---------- */
  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await clickText('OGTT');
  const jumped = await clickText('相关资料', '.sheet');
  check('节点里有「相关资料」入口', jumped);
  const kHash = await hashPath();
  check('跳到知识库并带 k 参数', kHash.indexOf('/knowledge?k=') === 0, kHash);
  const kHit = await page.evaluate(function () {
    const el = document.querySelector('.kcard--hit');
    return el ? String(el.innerText).split('\n')[0] : '';
  });
  check('目标知识条目被定位并高亮', kHit.length > 0, kHit.slice(0, 30));

  /* ---------- 8. 不带参数的指标页 / 侧栏入口 ---------- */
  await page.goto(BASE + '#/metrics', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  const plainFocus = await page.$('.focusbar');
  check('直接进指标页不显示定位条', !plainFocus);
  await page.screenshot({ path: OUT + 'metrics-plain.png', fullPage: false });

  /* ---------- 9. 布局与脚本错误 ---------- */
  const overflow = await page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('指标页无横向溢出', overflow <= 1, overflow + 'px');

  const tiny = await page.$$eval('.page--metrics *', function (els) {
    return els.filter(function (el) {
      const has = Array.prototype.some.call(el.childNodes, function (n) {
        return n.nodeType === 3 && String(n.nodeValue || '').trim().length > 0;
      });
      if (!has) return false;
      return parseFloat(getComputedStyle(el).fontSize) < 12.5;
    }).length;
  });
  check('指标页无 <12.5px 正文', tiny === 0, tiny + ' 处');

  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));

  /* ---------- 10. 桌面端：指标页两列、节点弹层不铺满整屏 ---------- */
  const desk = await browser.newPage();
  await desk.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  desk.on('pageerror', function (e) {
    errors.push('desktop pageerror: ' + e.message);
  });
  await desk.goto(BASE + '#/metrics', { waitUntil: 'domcontentloaded' });
  await passGate(desk);
  await sleep(500);
  const cols = await desk.evaluate(function () {
    const el = document.querySelector('.page--metrics .metrics');
    if (!el) return 0;
    const tpl = getComputedStyle(el).gridTemplateColumns || '';
    return tpl ? tpl.split(' ').length : 0;
  });
  check('桌面端指标卡片两列', cols === 2, cols + ' 列');
  const deskOverflow = await desk.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('桌面端无横向溢出', deskOverflow <= 1, deskOverflow + 'px');
  await desk.screenshot({ path: OUT + 'metrics-desktop.png', fullPage: false });

  await desk.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await desk.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('每 2 周产检') >= 0;
    })[0];
    if (hit) hit.querySelector('.tl__body').click();
  });
  await sleep(500);
  const deskSheet = await desk.evaluate(function () {
    const el = document.querySelector('.sheet');
    return el ? Math.round(el.getBoundingClientRect().width) : 0;
  });
  check('桌面端弹层不铺满整屏', deskSheet > 0 && deskSheet <= 560, deskSheet + 'px');
  await desk.screenshot({ path: OUT + 'checkup-sheet-desktop.png', fullPage: false });
  await desk.close();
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
