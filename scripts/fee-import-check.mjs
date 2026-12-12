#!/usr/bin/env node
/**
 * 「从表格导入」的端到端验收。
 *
 * 用的是一份脱敏后的仿真费用表（26 行、13 次就诊），跑完整条路：
 * 粘贴 → 预览 → 导入 → 汇总 → 明细节。
 *
 * 为什么要用一整张表，而不是换成几条好算的假数据：
 * 这张表里几乎每种恶心情况都有 —— 日期只在一次就诊的第一行写、个账那格是空的、
 * 项目名里全角加号和没闭合的括号、一行里混着检查和药、三段加起来正好等于总计。
 * 换成 `2026-01-01 / 挂号费 / 100` 这种数据，测的就不是这个功能了。
 * 医院、日期、金额全部是虚构的，只保留这些结构怪癖。
 *
 * 验收的三个数必须和表格自己对上：
 *   总额 6,090.73 · 其中医保 4,039.57 · 自己付 2,051.16（中间差额正好是个账+现金）
 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = 'shots/';
mkdirSync(OUT, { recursive: true });
mkdirSync('.tmp', { recursive: true });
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

/** '6090.73' → '¥6,090.73'，跟界面上 fmtMoney 的输出对齐后再比 */
function money(s) {
  const parts = String(s).split('.');
  return '¥' + parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (parts[1] ? '.' + parts[1] : '');
}

/* 表格原文放在 scripts/data 里，脚本和「生成给主人的 CSV」共用这一份，
   改数据只改一处。空字符串是「这一格空着」—— 日期列在后续行是空的，
   个账在 3/19 那次也是空的，两处都有意保留，因为解析器要能处理它们。 */
const SHEET = JSON.parse(readFileSync(new URL('./data/fee-2026.json', import.meta.url), 'utf8'));
const EXPECT = SHEET.expect;

const TSV = [SHEET.head]
  .concat(SHEET.rows)
  .map(function (r) {
    return r.join('\t');
  })
  .join('\n');

/** 带 BOM 的 UTF-8 CSV：Excel「另存为 CSV」就是这条路，
 *  同时也能验一下解码器碰到 BOM 会不会把 \uFEFF 当成第一列的列名 */
const CSV_PATH = '.tmp/tmp-fee-import.csv';
writeFileSync(
  CSV_PATH,
  '\uFEFF' +
    [SHEET.head]
      .concat(SHEET.rows)
      .map(function (r) {
        return r
          .map(function (c) {
            return '"' + String(c).replace(/"/g, '""') + '"';
          })
          .join(',');
      })
      .join('\r\n'),
  'utf8'
);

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

/** textarea 也要走 native setter，React 的受控组件才认这次修改 */
async function setArea(page, sel, v) {
  const ok = await page.evaluate(
    function (s, val) {
      const el = document.querySelector(s);
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    sel,
    v
  );
  await sleep(400);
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
  await sleep(450);
  return ok;
}

async function clickSel(page, sel) {
  const ok = await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await sleep(420);
  return ok;
}

async function textOf(page, sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText || '').trim() : '';
  }, sel);
}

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

/* ===================== 第零幕：选 CSV 文件这条路 ===================== */
/* 粘贴是主路径，但「我把表另存成了 CSV」同样常见，而且这条路要过一遍文件解码
   （Windows 版 Excel 存的是 GBK，带 BOM 的 UTF-8 又会把 \uFEFF 塞进第一个列名）。
   这一幕**不点导入**，只验读得对不对 —— 后面第一幕要保持库是空的。 */
{
  const page = await browser.newPage();
  watch(page, 'CSV 文件');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await passGate(page);
  await sleep(300);

  await page.evaluate(function () {
    window.location.hash = '/log';
  });
  await sleep(700);
  await clickText(page, '花费', '.page--log');
  await clickSel(page, '[data-fee-import]');

  const input = await page.$('[data-fee-import-file]');
  check('导入弹层里给了选文件的位置', !!input);
  if (input) await input.uploadFile(path.resolve(CSV_PATH));
  await sleep(900);

  const file = await page.evaluate(function () {
    const g = function (s) {
      const el = document.querySelector(s);
      return el ? String(el.innerText || '').trim() : '';
    };
    return {
      count: g('[data-fee-import-count]'),
      total: g('[data-fee-import-total]'),
      cols: g('.fimp__sum + .small'),
      err: document.querySelector('.note--danger') ? g('.note--danger') : '',
    };
  });
  check('CSV 文件读出来也是 26 笔', file.count === EXPECT.count + ' 笔', file.count + ' / ' + file.err.slice(0, 30));
  check('CSV 文件的合计也是 ' + money(EXPECT.total), file.total === money(EXPECT.total), file.total);
  /* BOM 去掉之后第一个列名应该就是「日期」；留着的话会是「\ufeff日期」，
     这一列就再也匹配不上别名，整张表会变成「没找到表头」 */
  check('文件开头的 BOM 没混进列名', file.cols.indexOf('\ufeff') < 0, file.cols.slice(0, 26));

  await clickSel(page, '.sheet-close');
  await sleep(300);
  await page.close();
}

/* ========================= 第一幕：把那张表导进去 ========================= */
{
  const page = await browser.newPage();
  watch(page, '导入');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await passGate(page);
  await sleep(300);

  await page.evaluate(function () {
    window.location.hash = '/log';
  });
  await sleep(700);
  await clickText(page, '花费', '.page--log');

  /* 空态里就该有导入入口：第一次打开这一页的人，往往正是手里有张旧表要补录的人 */
  const emptyEntry = await page.evaluate(function () {
    return !!document.querySelector('[data-fee-import]');
  });
  check('空态里就有「从表格导入」入口', emptyEntry);

  await clickSel(page, '[data-fee-import]');
  const sheetOpen = await page.evaluate(function () {
    return !!document.querySelector('[data-fee-import-area]');
  });
  check('导入弹层打得开，里面是粘贴框', sheetOpen);

  await setArea(page, '[data-fee-import-area]', TSV);
  await sleep(300);

  /* 预览必须在点击之前就说清「要导进去几条、多少钱」。
     这条断言如果只查「有没有文字」，一个写着「0 笔 ¥0」的坏预览也能过，
     所以直接把三个数都取出来对。 */
  const prev = await page.evaluate(function () {
    const g = function (s) {
      const el = document.querySelector(s);
      return el ? String(el.innerText || '').trim() : '';
    };
    return {
      count: g('[data-fee-import-count]'),
      total: g('[data-fee-import-total]'),
      cols: g('.fimp__sum + .small'),
      skipped: document.querySelectorAll('.note--danger').length,
    };
  });
  check('预览认出 ' + EXPECT.count + ' 笔', prev.count === EXPECT.count + ' 笔', prev.count);
  check('预览合计 ' + money(EXPECT.total), prev.total === money(EXPECT.total), prev.total);
  check('预览没说有行读不进来', prev.skipped === 0, String(prev.skipped));
  check('预览列出了认出的列', prev.cols.indexOf('日期') >= 0 && prev.cols.indexOf('总计') >= 0, prev.cols.slice(0, 40));

  const previewRows = await page.evaluate(function () {
    return document.querySelectorAll('.fimp__prow').length;
  });
  check('预览给出前几条的模样', previewRows === 5, String(previewRows));
  await page.screenshot({ path: OUT + 'fee-import-preview.png', fullPage: true });

  const goLabel = await textOf(page, '[data-fee-import-go]');
  check('按钮写着「导入这 26 笔」', goLabel.indexOf('26') >= 0, goLabel);

  await clickSel(page, '[data-fee-import-go]');
  await sleep(900);

  const doneText = await textOf(page, '.fimp__donetitle');
  check('导完给出「已导入 26 笔」', doneText.indexOf('26') >= 0, doneText);
  await page.screenshot({ path: OUT + 'fee-import-done.png' });
  await clickSel(page, '[data-fee-import-done]');
  await sleep(600);

  /* 三个数逐一对照表格自己算的结果。差一分都算不对 —— 这张表是人工对过的。 */
  const sum = await page.evaluate(function () {
    const cells = Array.prototype.slice.call(document.querySelectorAll('.feecard__cell'));
    const get = function (k) {
      const hit = cells.filter(function (c) {
        const t = String(c.querySelector('.feecard__k').innerText || '').trim();
        return t === k;
      })[0];
      return hit ? String(hit.querySelector('.feecard__v').innerText || '').trim() : '';
    };
    const big = document.querySelector('.bigmoney');
    return {
      total: big ? String(big.innerText || '').replace(/\s/g, '') : '',
      self: get('自己付'),
      insured: get('医保 / 商保'),
      count: get('共'),
    };
  });
  check('总花费 = ' + money(EXPECT.total), sum.total === money(EXPECT.total), sum.total);
  check('自己付 = ' + money(EXPECT.self), sum.self === money(EXPECT.self), sum.self);
  check('医保 / 商保 = ' + money(EXPECT.ins), sum.insured === money(EXPECT.ins), sum.insured);
  check('共 ' + EXPECT.count + ' 笔', sum.count.indexOf(String(EXPECT.count)) >= 0, sum.count);

  const rows = await page.evaluate(function () {
    return {
      n: document.querySelectorAll('[data-fee-row]').length,
      ins: document.querySelectorAll('.frow__ins').length,
      /* 整笔都是医保的那三条不该多写一行「统筹 ¥410」——
         金额本身已经灰显了，同一件事说两遍是噪音 */
      off: document.querySelectorAll('.frow__amt--off').length,
      months: document.querySelectorAll('.fmonth__col').length,
    };
  });
  check('明细里 26 条都在', rows.n === 26, String(rows.n));
  /* 26 条里 3 条是整笔医保（建档 410 / 超声 180 / 超声+尿常规 460），其余 23 条是混合支付 */
  check('混合支付的 23 条标出了统筹额', rows.ins === 23, String(rows.ins));
  check('整笔医保的 3 条金额灰显', rows.off === 3, String(rows.off));
  /* 表里 4/30 之后直接跳到 6/18（中间 5 月没账），所以只有 5 个月有柱，
     不是 6 个月 —— 按月图不该为那个空月份补一根 0 的柱，那会让趋势看着像「花得少了」 */
  check('按月柱状图覆盖 5 个有账的月份（5 月没账）', rows.months === 5, String(rows.months));

  /* 明细默认按日期倒序，第一条应该是最后一次产检 */
  const first = await page.evaluate(function () {
    const el = document.querySelector('[data-fee-row]');
    return el ? String(el.innerText || '').replace(/\s+/g, ' ') : '';
  });
  check('明细按日期倒序，最上面是 7/9 那次', first.indexOf('07/09') >= 0, first.slice(0, 36));
  await page.screenshot({ path: OUT + 'fee-import-imported.png', fullPage: true });

  /* 导进来的是能改的账，不是只读的展示：点开一条要能改。
     最上面一条是「超声+尿常规」，整笔医保统筹 —— 这种情况表单里不该出现统筹输入框，
     整笔都算统筹，再填一次等于重复。 */
  await clickSel(page, '[data-fee-row]');
  await sleep(400);
  const wholeIns = await page.evaluate(function () {
    return {
      form: !!document.querySelector('#fee-amount'),
      ins: !!document.querySelector('[data-fee-ins]'),
    };
  });
  check('导入的账点得开、能改', wholeIns.form);
  check('整笔医保的那条不显示统筹输入框（不重复问）', !wholeIns.ins);
  await clickSel(page, '.sheet-close');
  await sleep(300);

  /* 第二条是同一天的挂号费（医保统筹 12 + 个账 6，属于混合支付），
     点开时统筹额要回填进表单，否则改金额会把统筹那截悄悄抹掉。 */
  await page.evaluate(function () {
    const all = document.querySelectorAll('[data-fee-row]');
    if (all[1]) all[1].click();
  });
  await sleep(500);
  const mixed = await page.evaluate(function () {
    const ins = document.querySelector('[data-fee-ins]');
    const amt = document.querySelector('#fee-amount');
    return {
      ins: ins ? String(ins.value || '') : '',
      amt: amt ? String(amt.value || '') : '',
    };
  });
  check('混合支付那条的统筹额回填到了表单里', mixed.ins === '12', mixed.ins + ' / 总额 ' + mixed.amt);

  await clickSel(page, '.sheet-close');
  await sleep(300);
  await page.close();
}

/* ====================== 第二幕：读不进来的行要说清是哪行 ====================== */
{
  const page = await browser.newPage();
  watch(page, '脏数据');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await passGate(page);
  await sleep(300);

  await page.evaluate(function () {
    window.location.hash = '/log';
  });
  await sleep(700);
  await clickText(page, '花费', '.page--log');
  await clickSel(page, '[data-fee-import]');

  /* 一行金额是「待定」，另一行日期空着 —— 但前一行给了日期，所以那行该继承 7/5 正常读进来。
     要验的是「只报真正读不了的那行」，不能连带把能读的也说成有问题。 */
  await setArea(
    page,
    '[data-fee-import-area]',
    ['日期\t项目\t金额', '2026/7/4\t挂号费\t25.00', '2026/7/5\t彩超\t待定', '\t血常规\t80.00'].join('\n')
  );

  const bad = await page.evaluate(function () {
    const el = document.querySelector('.note--danger');
    return {
      text: el ? String(el.innerText || '').replace(/\s+/g, ' ') : '',
      count: (function () {
        const g = document.querySelector('[data-fee-import-count]');
        return g ? String(g.innerText || '').trim() : '';
      })(),
    };
  });
  check('金额读不出来的那行被点名（第 3 行）', bad.text.indexOf('第 3 行') >= 0, bad.text.slice(0, 70));
  check('没把「日期空着但能继承」的那行也算成坏行', bad.text.indexOf('第 4 行') < 0, bad.text.slice(0, 70));
  /* 剩下的两行照样能导 —— 不能因为一行脏就整批不给导 */
  check('干净的 2 行仍然算进预览', bad.count === '2 笔', bad.count);
  await page.screenshot({ path: OUT + 'fee-import-badrows.png' });

  /* 整表第一行就没日期时，下面每一行都没有归属，只能跳过 —— 这时候不能猜成「今天」 */
  await setArea(page, '[data-fee-import-area]', ['日期\t项目\t金额', '\t挂号费\t25.00'].join('\n'));
  const noDate = await textOf(page, '.note--danger');
  check('没有可继承的日期时说清原因', noDate.indexOf('日期') >= 0, noDate.slice(0, 50));

  /* 没表头时给的是「没找到表头」，不是「格式不对」——
     用户改得动前一种，改不动后一种 */
  await setArea(page, '[data-fee-import-area]', '2026/7/4\t挂号费\t25.00');
  const noHead = await textOf(page, '.note--danger');
  check('没有表头时明确说「没找到表头」', noHead.indexOf('表头') >= 0, noHead.slice(0, 40));
  await page.close();
}

/* ===================== 第三幕：游客点导入，一条都不许进库 ===================== */
{
  const page = await browser.newPage();
  watch(page, '游客');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  // 先在本机把档案建起来，再摘掉本机标记 + 模拟「服务端在、未登录」
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await passGate(page);
  await sleep(300);
  await page.evaluate(function () {
    window.localStorage.removeItem('nd_mode');
  });
  await mockAnon(page);
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(1200);

  await page.evaluate(function () {
    window.location.hash = '/log';
  });
  await sleep(700);
  await clickText(page, '花费', '.page--log');

  /* 同一个 origin 下 IndexedDB 是共用的，第一幕导进去的 26 条还在这儿。
     所以不能断言「0 条」，要断言「一条都没多」—— 这才是门禁该保证的事。 */
  const before = await page.evaluate(function () {
    return document.querySelectorAll('[data-fee-row]').length;
  });

  await clickSel(page, '[data-fee-import]');
  await setArea(page, '[data-fee-import-area]', ['日期\t项目\t金额', '2026/7/4\t挂号费\t25.00'].join('\n'));
  await clickSel(page, '[data-fee-import-go]');
  await sleep(700);

  const gate = await textOf(page, '.gate');
  check('游客导入被挡下，提示说的是「导入花费」', gate.indexOf('导入花费') >= 0, gate.slice(0, 46));

  const after = await page.evaluate(function () {
    return document.querySelectorAll('[data-fee-row]').length;
  });
  check('被挡下之后库里一条都没多', after === before, before + ' → ' + after);
  await page.screenshot({ path: OUT + 'fee-import-guest-blocked.png' });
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
