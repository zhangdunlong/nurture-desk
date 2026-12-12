#!/usr/bin/env node
/**
 * 体征录入回归：体重 / 血压 / 血糖（OGTT 三时点）。
 *
 * 这一版修的是「只能看、不能记」：三块图表原来都只有折线、没有任何写入入口，
 * 事件流里一条 kind=metric 的记录都没有，所以图恒空。验收必须真点一遍：
 *   体征 tab → 记 OGTT → 三个数填进去 → 保存 → 行里能看到三项明细与判定
 *   → 血糖图出现 → 撤销两步生效 → 体重超出旧固定区间也能画出来
 *   → 时间轴按「体征」筛出来的标题不带 undefined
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

async function setValue(sel, value) {
  const ok = await page.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    sel,
    value
  );
  await sleep(140);
  return ok;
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

async function textOf(sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText) : '';
  }, sel);
}

/** 三块各有「记一次」，全局点会永远命中第一个（体重），必须按区块标题定位 */
async function clickSecAction(title, action) {
  const ok = await page.evaluate(
    function (t, a) {
      const secs = Array.prototype.slice.call(document.querySelectorAll('.page--log .section'));
      const hit = secs.filter(function (s) {
        const h = s.querySelector('.sec-title');
        return h && String(h.innerText).trim() === t;
      })[0];
      if (!hit) return false;
      const btn = Array.prototype.slice.call(hit.querySelectorAll('.sec-action')).filter(function (b) {
        return String(b.innerText).trim().indexOf(a) >= 0;
      })[0];
      if (!btn) return false;
      btn.click();
      return true;
    },
    title,
    action
  );
  await sleep(420);
  return ok;
}

/** hash 带前导 #，判前缀要先剥掉 */
async function hashPath() {
  return page.evaluate(function () {
    const h = window.location.hash;
    return h.charAt(0) === '#' ? h.slice(1) : h;
  });
}

async function rowsText() {  return page.evaluate(function () {
    return Array.prototype.slice
      .call(document.querySelectorAll('.page--log .rows .row'))
      .map(function (r) {
        return String(r.innerText).replace(/\s+/g, ' ').trim();
      });
  });
}

async function clickInRow(rowText, btnText) {
  const ok = await page.evaluate(
    function (rt, bt) {
      const rows = Array.prototype.slice.call(document.querySelectorAll('.page--log .rows .row'));
      const hit = rows.filter(function (r) {
        return String(r.innerText).indexOf(rt) >= 0;
      })[0];
      if (!hit) return false;
      const btn = Array.prototype.slice.call(hit.querySelectorAll('button')).filter(function (b) {
        return String(b.innerText).trim().indexOf(bt) >= 0;
      })[0];
      if (!btn) return false;
      btn.click();
      return true;
    },
    rowText,
    btnText
  );
  await sleep(360);
  return ok;
}

try {
  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(500);

  /* ---------- 1. 体征 tab ---------- */
  check('落地孕期记录页', await page.$('.page--log') !== null);
  const toVital = await clickText('体征');
  check('切到体征 tab', toVital);
  const vitalText = await textOf('.page--log');
  check('三块体征都在', ['体重', '血压', '血糖'].every(function (t) {
    return vitalText.indexOf(t) >= 0;
  }));
  const actions = await page.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.page--log .sec-action')).map(function (b) {
      return String(b.innerText).trim();
    });
  });
  check(
    '三块都有录入入口',
    actions.filter(function (a) {
      return a === '记一次';
    }).length === 2 && actions.indexOf('记 OGTT') >= 0,
    actions.join(',')
  );
  check('血糖空态让人去填 OGTT 三项', vitalText.indexOf('把空腹 / 1 小时 / 2 小时三个数一起填进来') >= 0);

  /* ---------- 2. 记一组 OGTT ---------- */
  const opened = await clickSecAction('血糖', '记 OGTT');
  check('点开 OGTT 表单', opened);
  check('表单有日期', await page.$('.sheet input[type="date"]') !== null);
  const labels = await page.$$eval('.sheet input[aria-label]', function (n) {
    return n.map(function (x) {
      return x.getAttribute('aria-label');
    });
  });
  check('表单有三个时点输入', labels.length === 3, labels.join(','));
  check(
    '三个时点标签正确',
    labels.join(',') === '空腹血糖,服糖后 1 小时血糖,服糖后 2 小时血糖',
    labels.join(',')
  );

  await setValue('.sheet input[aria-label="空腹血糖"]', '4.6');
  await setValue('.sheet input[aria-label="服糖后 1 小时血糖"]', '10.2');
  await setValue('.sheet input[aria-label="服糖后 2 小时血糖"]', '7.4');
  const warnBefore = await page.$('.sheet .note--warn');
  check('数值正常时不出警告', warnBefore === null);
  await page.screenshot({ path: OUT + 'vital-ogtt-form.png', fullPage: false });

  await clickText('保存', '.sheet');
  check('保存后弹层关闭', (await page.$('.sheet')) === null);

  const rows1 = await rowsText();
  check('记录行出现', rows1.length === 1, rows1.join(' | '));
  check(
    '行里带三项明细',
    rows1[0] && rows1[0].indexOf('空腹 4.6') >= 0 && rows1[0].indexOf('1h 10.2') >= 0 && rows1[0].indexOf('2h 7.4') >= 0,
    rows1[0]
  );
  check('行里带判定徽章', rows1[0] && rows1[0].indexOf('1 项达到切点') >= 0, rows1[0]);
  check('行里带孕周', rows1[0] && rows1[0].indexOf('孕 28 周') >= 0, rows1[0]);

  const afterGlu = await textOf('.page--log');
  check('血糖图出现', (await page.$('.page--log .chart')) !== null);
  check('最近空腹值带出来', afterGlu.indexOf('最近空腹 4.6 mmol/L') >= 0, '');
  check('空态提示消失', afterGlu.indexOf('还没有血糖记录') < 0);

  /* ---------- 3. 指标参考 ↔ 体征 双向联动 ---------- */
  await page.goto(BASE + '#/metrics?node=ogtt', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(520);
  const mineBlock = await page.evaluate(function () {
    const el = document.querySelector('#metric-m-ogtt .metric__mine');
    return el ? String(el.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('指标卡里出现「我的记录」', mineBlock.indexOf('我的记录') >= 0, mineBlock);
  check(
    '联动显示最近一组 OGTT',
    mineBlock.indexOf('空腹 4.6') >= 0 && mineBlock.indexOf('2h 7.4') >= 0,
    mineBlock
  );
  check('联动带判定', mineBlock.indexOf('1 项达到切点') >= 0, mineBlock);
  await page.screenshot({ path: OUT + 'vital-metrics.png', fullPage: false });
  check('从指标卡能跳到录入', await clickText('再记一次', '#metric-m-ogtt'));
  await sleep(520);
  const deepHash = await hashPath();
  check('深链落在孕期记录', deepHash.indexOf('/log') === 0, deepHash);
  const deepTab = await page.evaluate(function () {
    const b = document.querySelector('.page--log .seg__btn--on');
    return b ? String(b.innerText).trim() : '';
  });
  check('深链自动切到体征 tab', deepTab === '体征', deepTab);
  const deepInputs = await page.$$eval('.sheet input[aria-label]', function (n) {
    return n.length;
  });
  check('深链直接打开 OGTT 表单', deepInputs === 3, deepInputs + ' 个输入');
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(320);

  /* ---------- 4. 体重：超出旧固定区间也要画得出来 + 增重判读 ---------- */
  check('体重区块能打开表单', await clickSecAction('体重', '记一次'));
  await setValue('.sheet .input--num', '72');
  const wLabels = await page.$$eval('.sheet input[aria-label]', function (n) {
    return n.map(function (x) {
      return x.getAttribute('aria-label');
    });
  });
  check('体重表单带孕前体重与身高', wLabels.join(',') === '孕前体重,身高', wLabels.join(','));
  await setValue('.sheet input[aria-label="孕前体重"]', '55.5');
  await setValue('.sheet input[aria-label="身高"]', '165');
  await clickText('保存', '.sheet');

  const afterWeight = await textOf('.page--log');
  check('体重存进去了', afterWeight.indexOf('最近 72 kg') >= 0, '');
  check(
    '算出增重与推荐区间',
    afterWeight.indexOf('已增 16.5 kg') >= 0 && afterWeight.indexOf('11.5–16.0 kg') >= 0,
    ''
  );
  check('BMI 档位来自孕前体重', afterWeight.indexOf('BMI 20.4') >= 0, '');
  check(
    '超上限给徽章与解释',
    afterWeight.indexOf('超上限') >= 0 && afterWeight.indexOf('超过全孕期推荐上限') >= 0,
    ''
  );
  await page.evaluate(function () {
    const el = document.querySelector('.page--log .section');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' });
  });
  await sleep(220);
  await page.screenshot({ path: OUT + 'vital-weight.png', fullPage: false });

  /* 孕前体重填过一次就该记住，下次只填体重 */
  await clickSecAction('体重', '记一次');
  const prefilled = await page.$eval('.sheet input[aria-label="孕前体重"]', function (el) {
    return el.value;
  });
  check('孕前体重记住复用', prefilled === '55.5', prefilled);
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(320);

  const charts = await page.$$eval('.page--log .chart', function (n) {
    return n.length;
  });
  check('两张图都渲染了', charts >= 2, charts + ' 张');

  /* ---------- 4. 血压 ---------- */
  check('血压区块能打开表单', await clickSecAction('血压', '记一次'));
  const bps = await page.$$('.sheet input[aria-label]');
  check('血压表单有两个输入', bps.length === 2, bps.length + ' 个');
  await setValue('.sheet input[aria-label="收缩压"]', '76');
  await setValue('.sheet input[aria-label="舒张压"]', '118');
  const warnBp = await page.$('.sheet .note--warn');
  check('数填反了会提示', warnBp !== null);
  await setValue('.sheet input[aria-label="收缩压"]', '118');
  await setValue('.sheet input[aria-label="舒张压"]', '76');
  check('改对后提示消失', (await page.$('.sheet .note--warn')) === null);
  await clickText('保存', '.sheet');

  const rows2 = await rowsText();
  check('三条记录都在', rows2.length === 3, rows2.join(' | '));
  check('血压读数正确', rows2.some(function (r) {
    return r.indexOf('118/76 mmHg') >= 0;
  }), rows2.join(' | '));

  /* 行尾「撤销」是这一页唯一新增的小按钮，顺手量一下别踩到 32px 阈值与横向溢出 */
  const layout = await page.evaluate(function () {
    const small = Array.prototype.slice.call(document.querySelectorAll('.page--log button')).filter(function (b) {
      if (b.classList.contains('sec-action')) return false;
      const r = b.getBoundingClientRect();
      return r.height > 0 && r.height < 32;
    });
    return { small: small.length, docW: document.documentElement.scrollWidth, vw: window.innerWidth };
  });
  check('体征 tab 无过小点击目标', layout.small === 0, layout.small + ' 个');
  check('体征 tab 无横向溢出', layout.docW <= layout.vw + 1, layout.docW + '/' + layout.vw);
  await page.screenshot({ path: OUT + 'vital-list.png', fullPage: true });

  /* ---------- 5. 撤销两步 ---------- */
  const step1 = await clickInRow('空腹 4.6', '撤销');
  check('点撤销进入待确认', step1);
  const pending = await rowsText();
  check('待确认文字变成「确认撤销」', pending.some(function (r) {
    return r.indexOf('确认撤销') >= 0;
  }), pending.join(' | '));
  check('第一下没删掉', pending.length === 3, pending.length + ' 条');
  await clickInRow('空腹 4.6', '确认撤销');
  const rows3 = await rowsText();
  check('确认后记录消失', rows3.length === 2, rows3.join(' | '));
  const afterUndo = await textOf('.page--log');
  check('血糖回到空态', afterUndo.indexOf('还没有血糖记录') >= 0);
  check('体重血压不受影响', afterUndo.indexOf('最近 72 kg') >= 0 && afterUndo.indexOf('118/76') >= 0);

  /* ---------- 6. 从产检节点直接进录入 ---------- */
  await clickText('产检');
  check('回到产检时间轴', await page.$('.tl') !== null);
  const openedNode = await clickText('75g OGTT');
  check('点开 OGTT 节点', openedNode);
  const nodeText = await textOf('.sheet');
  check('节点弹层有录入入口', nodeText.indexOf('记录这次结果') >= 0);
  await page.evaluate(function () {
    const b = document.querySelector('.sheet .jump');
    if (b && b.scrollIntoView) b.scrollIntoView({ block: 'center' });
  });
  await sleep(260);
  await page.screenshot({ path: OUT + 'vital-node.png', fullPage: false });
  await clickText('记录这次结果', '.sheet');
  const activeTab = await page.evaluate(function () {
    const b = document.querySelector('.page--log .seg__btn--on');
    return b ? String(b.innerText).trim() : '';
  });
  check('自动切到体征 tab', activeTab === '体征', activeTab);
  const nodeInputs = await page.$$eval('.sheet input[aria-label]', function (n) {
    return n.length;
  });
  check('并直接打开 OGTT 表单', nodeInputs === 3, nodeInputs + ' 个输入');
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(320);

  /* ---------- 7. 事件流里的标题要人话 ---------- */
  await page.goto(BASE + '#/timeline', { waitUntil: 'domcontentloaded' });
  await sleep(520);
  await clickText('体征');
  const flow = await textOf('.page--timeline');
  check('事件流标题带单位', flow.indexOf('体重 72 kg') >= 0 && flow.indexOf('血压 118/76 mmHg') >= 0, flow.slice(0, 0) || '');
  check('事件流不出现 undefined', flow.indexOf('undefined') < 0);
  await page.screenshot({ path: OUT + 'vital-timeline.png', fullPage: false });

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
console.log('\n体征录入  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
