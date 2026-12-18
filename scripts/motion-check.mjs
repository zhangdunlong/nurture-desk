#!/usr/bin/env node
/**
 * 交互与动效验收：把这一轮补的几处「有动作」的地方逐条量一遍（真 Chrome）。
 *
 * 覆盖：
 *   1. 底栏活动指示块：一根会滑的条，从首页滑到「记录」落在第二格；当前格图标切页弹一下；旧的静态 ::after 已撤掉
 *   2. 首页进度环：入场有 stroke-dashoffset 过渡，落点和 aria 上的百分比一致
 *   3. 花费页：柱条从 0 弹性长出（错峰）、按月柱从底部长上来、总额变值时 pop 一下
 *   4. 折叠展开：复查 / 护理步骤 / 新生儿依据 点开后内容有入场动画、箭头有过渡并转向
 *   5. 减弱动态效果（prefers-reduced-motion）：上面这些过渡/动画全部退成「直接到位」
 *
 * 长按蓄力确认（回收站清空）的手势归 trash-check，这里不重复测。
 * 要先起 npm run dev。
 */
import puppeteer from 'puppeteer-core';
import { passGate } from './lib/gate.mjs';

const BASE = 'http://127.0.0.1:5199/';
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

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page.on('pageerror', function (e) {
  errors.push('pageerror: ' + e.message);
});
page.on('console', function (m) {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
  errors.push('console: ' + t);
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
  await sleep(520);
}

function noneZero(d) {
  return String(d || '')
    .split(',')
    .every(function (x) {
      return x.trim() === '0s';
    });
}

async function setVal(sel, v) {
  const ok = await page.evaluate(
    function (s, val) {
      const el = document.querySelector(s);
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    sel,
    v
  );
  await sleep(140);
  return ok;
}

async function clickBtnText(text, scope) {
  const ok = await page.evaluate(
    function (t, sc) {
      const root = sc ? document.querySelector(sc) : document;
      if (!root) return false;
      const hit = Array.prototype.slice.call(root.querySelectorAll('button')).filter(function (b) {
        return String(b.innerText || '').trim() === t;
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

async function addFee(item, amount, date, cat, pay) {
  await page.evaluate(function () {
    const b = document.querySelector('[data-fee-add]');
    if (b) b.click();
  });
  await sleep(460);
  await setVal('#fee-item', item);
  await setVal('#fee-amount', amount);
  if (date) await setVal('#fee-date', date);
  if (cat) {
    await page.evaluate(function (c) {
      const b = document.querySelector('[data-fee-cat="' + c + '"]');
      if (b) b.click();
    }, cat);
    await sleep(80);
  }
  if (pay) {
    await page.evaluate(function (p) {
      const b = document.querySelector('[data-fee-pay="' + p + '"]');
      if (b) b.click();
    }, pay);
    await sleep(80);
  }
  await clickBtnText('记下这一笔', '.sheet');
  await sleep(560);
}

try {
  /* ============ 1. 底栏滑动指示块 ============ */
  await open('/');

  const ind0 = await page.evaluate(function () {
    const el = document.querySelector('.tabbar__ind');
    const bar = el ? el.querySelector('.tabbar__ind-bar') : null;
    const inner = document.querySelector('.tabbar__inner');
    const on = document.querySelector('.tab--on');
    return {
      exists: !!el,
      off: el ? el.classList.contains('tabbar__ind--off') : true,
      w: el ? el.getBoundingClientRect().width : 0,
      innerW: inner ? inner.getBoundingClientRect().width : 0,
      barW: bar ? bar.getBoundingClientRect().width : 0,
      h: bar ? bar.getBoundingClientRect().height : 0,
      transition: el ? getComputedStyle(el).transitionDuration : '',
      transform: el ? getComputedStyle(el).transform : '',
      tabs: document.querySelectorAll('.tabbar .tab').length,
      afterContent: on ? getComputedStyle(on, '::after').content : 'no-on',
    };
  });
  check('底栏有滑动指示块', ind0.exists && !ind0.off && ind0.barW > 0 && ind0.h >= 2, ind0.barW + '×' + ind0.h);
  check(
    '指示块宽一格',
    ind0.tabs > 0 && Math.abs(ind0.w - ind0.innerW / ind0.tabs) <= 1.5,
    ind0.w.toFixed(1) + ' vs ' + (ind0.innerW / ind0.tabs).toFixed(1)
  );
  check('首页时指示块在第 1 格', /matrix\(1, 0, 0, 1, 0, 0\)/.test(ind0.transform), ind0.transform);
  check('指示块带滑动过渡', !noneZero(ind0.transition), ind0.transition);
  check('旧的静态 tab--on::after 已移除', ind0.afterContent === 'none', ind0.afterContent);

  await page.evaluate(function () {
    const hit = Array.prototype.slice.call(document.querySelectorAll('.tabbar .tab')).filter(function (t) {
      return String(t.innerText).indexOf('记录') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(650);
  const ind1 = await page.evaluate(function () {
    const el = document.querySelector('.tabbar__ind');
    const on = document.querySelector('.tab--on');
    const r = el ? el.getBoundingClientRect() : null;
    const cr = on ? on.getBoundingClientRect() : null;
    return {
      hash: window.location.hash,
      same: !!(r && cr && Math.abs(r.left + r.width / 2 - (cr.left + cr.width / 2)) <= 2),
      transform: el ? getComputedStyle(el).transform : '',
      page: !!document.querySelector('.page--timeline'),
    };
  });
  check('点「记录」后指示块滑到第 2 格', ind1.hash.indexOf('/timeline') >= 0 && ind1.page && ind1.same, ind1.hash + ' / ' + ind1.transform);

  /* 光一根 3px 的条滑过去不够显眼：当前格图标同时弹一下，整页也重新入场 */
  const pop = await page.evaluate(function () {
    const svg = document.querySelector('.tabbar .tab--on svg');
    const pg = document.querySelector('.page');
    return {
      anim: svg ? getComputedStyle(svg).animationName : '',
      dur: svg ? getComputedStyle(svg).animationDuration : '',
      pageAnim: pg ? getComputedStyle(pg).animationName : '',
      pageDur: pg ? getComputedStyle(pg).animationDuration : '',
    };
  });
  check('当前格图标切换时弹一下', pop.anim === 'tab-pop' && !noneZero(pop.dur), pop.anim + ' ' + pop.dur);
  check('换页整页入场过渡保持可见节奏', pop.pageAnim === 'fade-up' && parseFloat(pop.pageDur) >= 0.26, pop.pageAnim + ' ' + pop.pageDur);

  /* ============ 2. 首页进度条（2026-12-18 暖橙改版：进度环 → 原型进度条） ============
     旧断言量的是 .ring__arc 的 stroke-dasharray/dashoffset。改版按确认稿把进度环换成
     52% 宽的细进度条（.progress[data-preg-progress] > .track > i），DOM 里不再有圆环。
     这里改为验证同一件事：宽度有过渡（换周/拨预览时平滑走到新值）、落点与 aria 写的
     百分比一致、减弱动态时不过渡。 */
  await open('/');
  const bar = await page.evaluate(function () {
    const box = document.querySelector('[data-preg-progress]');
    const fill = box ? box.querySelector('.track i') : null;
    if (!box || !fill) return null;
    const cs = getComputedStyle(fill);
    const pct = Number(box.getAttribute('data-preg-progress'));
    const w = parseFloat(fill.style.width || '');
    const tw = box.querySelector('.track') ? box.querySelector('.track').getBoundingClientRect().width : 0;
    const fw = fill.getBoundingClientRect().width;
    const aria = String(box.getAttribute('aria-label') || '');
    return { transition: cs.transitionDuration, pct: pct, w: w, tw: tw, fw: fw, aria: aria };
  });
  check('首页进度条有宽度过渡', !!bar && !noneZero(bar.transition), bar && bar.transition);
  check(
    '进度条落点与百分比一致（样式宽度 + 实际像素宽度 + aria）',
    !!bar &&
      bar.pct >= 0 &&
      bar.pct <= 100 &&
      Math.abs(bar.w - bar.pct) < 0.5 &&
      bar.tw > 0 &&
      Math.abs(bar.fw - (bar.tw * bar.pct) / 100) <= 1.5 &&
      bar.aria.indexOf(bar.pct + '%') >= 0,
    bar && 'pct=' + bar.pct + '% w=' + bar.w + '% px=' + bar.fw.toFixed(1) + '/' + bar.tw.toFixed(1)
  );

  /* ============ 3. 花费页：柱条生长 + 总额 pop ============ */
  await open('/log');
  await clickBtnText('花费', '.page--log');
  await addFee('彩超（NT）', '312.5', '', '检查费', '医保统筹');
  await addFee('挂号', '25', '2026-10-12', '挂号诊疗', '微信');

  const fee = await page.evaluate(function () {
    const bars = Array.prototype.slice.call(document.querySelectorAll('.fbar__fill'));
    const months = Array.prototype.slice.call(document.querySelectorAll('.fmonth__bar'));
    const money = document.querySelector('.bigmoney');
    return {
      bars: bars.length,
      barAnim: bars.map(function (b) {
        return getComputedStyle(b).animationName;
      }),
      barDelay: bars.map(function (b) {
        return getComputedStyle(b).animationDelay;
      }),
      barW: bars.map(function (b) {
        return b.getBoundingClientRect().width;
      }),
      months: months.length,
      monthAnim: months.map(function (m) {
        return getComputedStyle(m).animationName;
      }),
      moneyAnim: money ? getComputedStyle(money).animationName : '',
      total: money ? String(money.innerText).replace(/\s+/g, '') : '',
    };
  });
  check('花费页有两组柱条', fee.bars >= 2, fee.bars + ' 条');
  check(
    '柱条入场走 fbar-grow',
    fee.barAnim.length > 0 &&
      fee.barAnim.every(function (n) {
        return n === 'fbar-grow';
      }),
    fee.barAnim.join(',')
  );
  check(
    '柱条错峰起步',
    fee.barDelay.some(function (d) {
      return d !== '0s';
    }),
    fee.barDelay.join(',')
  );
  check(
    '柱条真实宽度不为 0',
    fee.barW.length > 0 &&
      fee.barW.every(function (w) {
        return w > 1;
      }),
    fee.barW
      .map(function (w) {
        return Math.round(w);
      })
      .join(',')
  );
  check('两个月都有月柱', fee.months >= 2, fee.months + ' 根');
  check(
    '月柱从底部长上来',
    fee.monthAnim.length > 0 &&
      fee.monthAnim.every(function (n) {
        return n === 'fmonth-grow';
      }),
    fee.monthAnim.join(',')
  );
  check('总额是两笔之和（337.50）', fee.total === '¥337.50', fee.total);
  check('总额变值时 pop 一下', fee.moneyAnim === 'money-pop', fee.moneyAnim);

  /* ============ 4. 折叠展开：内容入场 + 箭头转向 ============ */
  await page.evaluate(function () {
    window.location.hash = '/birth/checkup';
  });
  await sleep(760);
  const ppBefore = await page.evaluate(function () {
    return { items: document.querySelectorAll('.pp-item').length, openId: document.querySelectorAll('.pp-item--open').length };
  });
  check('复查清单已渲染', ppBefore.items > 0 && ppBefore.openId === 0, ppBefore.items + ' 项');
  await page.evaluate(function () {
    const b = document.querySelector('.pp-item__main');
    if (b) b.click();
  });
  await sleep(340);
  const pp = await page.evaluate(function () {
    const why = document.querySelector('.pp-item--open .pp-item__why');
    const more = document.querySelector('.pp-item--open .pp-item__more');
    return {
      open: !!why,
      anim: why ? getComputedStyle(why).animationName : '',
      moreT: more ? getComputedStyle(more).transitionDuration : '',
      moreM: more ? getComputedStyle(more).transform : '',
    };
  });
  check('复查项展开有内容入场', pp.open && pp.anim === 'disclose-in', pp.anim);
  const ppM = pp.moreM.match(/matrix\(([^)]+)\)/);
  const ppV = ppM ? ppM[1].split(',').map(Number) : [];
  check(
    '展开箭头有过渡并转向 90°',
    !noneZero(pp.moreT) && ppV.length === 6 && Math.abs(ppV[0]) < 0.01 && Math.abs(ppV[1] - 1) < 0.01 && Math.abs(ppV[2] + 1) < 0.01 && Math.abs(ppV[3]) < 0.01,
    pp.moreM
  );

  await page.evaluate(function () {
    window.location.hash = '/nb/care';
  });
  await sleep(760);
  const careBefore = await page.evaluate(function () {
    return document.querySelectorAll('.care-step').length;
  });
  await page.evaluate(function () {
    /* 第一步默认就是展开的（openId 初值是 cord-prepare），要点一个关着的 */
    const b = document.querySelector('.care-step:not(.care-step--open) .care-step__head');
    if (b) b.click();
  });
  await sleep(340);
  const care = await page.evaluate(function () {
    const d = document.querySelector('.care-step--open .care-step__detail');
    const head = document.querySelector('.care-step--open .care-step__head');
    const svg = head ? head.querySelector('svg') : null;
    return {
      open: !!d,
      anim: d ? getComputedStyle(d).animationName : '',
      svgM: svg ? getComputedStyle(svg).transform : '',
      svgT: svg ? getComputedStyle(svg).transitionDuration : '',
    };
  });
  check('护理步骤展开有内容入场', careBefore > 0 && care.open && care.anim === 'disclose-in', careBefore + ' 步 / ' + care.anim);
  const careM = care.svgM.match(/matrix\(([^)]+)\)/);
  const careV = careM ? careM[1].split(',').map(Number) : [];
  check(
    '护理步骤箭头有过渡并转向 90°',
    !noneZero(care.svgT) && careV.length === 6 && Math.abs(careV[0]) < 0.01 && Math.abs(careV[1] - 1) < 0.01 && Math.abs(careV[2] + 1) < 0.01 && Math.abs(careV[3]) < 0.01,
    care.svgM
  );

  await page.evaluate(function () {
    window.location.hash = '/nb/know';
  });
  await sleep(760);
  const nbKnow = await page.evaluate(function () {
    const heads = document.querySelectorAll('.nb-k-head').length;
    return heads;
  });
  await page.evaluate(function () {
    const b = document.querySelector('.nb-k-head');
    if (b) b.click();
  });
  await sleep(340);
  const nb = await page.evaluate(function () {
    const more = document.querySelector('.nb-k--open .nb-k-more');
    const svg = document.querySelector('.nb-k--open .nb-k-right > svg');
    return {
      open: !!more,
      anim: more ? getComputedStyle(more).animationName : '',
      svgM: svg ? getComputedStyle(svg).transform : '',
    };
  });
  check('新生儿依据展开有内容入场', nbKnow > 0 && nb.open && nb.anim === 'disclose-in', nbKnow + ' 条 / ' + nb.anim);
  const nbM = nb.svgM.match(/matrix\(([^)]+)\)/);
  const nbV = nbM ? nbM[1].split(',').map(Number) : [];
  check(
    '新生儿依据箭头转 180°',
    nbV.length === 6 && Math.abs(nbV[0] + 1) < 0.01 && Math.abs(nbV[3] + 1) < 0.01 && Math.abs(nbV[1]) < 0.01 && Math.abs(nbV[2]) < 0.01,
    nb.svgM
  );

  /* ============ 5. 减弱动态效果：全部退成直接到位 ============ */
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

  await open('/');
  const calmHome = await page.evaluate(function () {
    const fill = document.querySelector('.progress .track i');
    const ind = document.querySelector('.tabbar__ind');
    const quick = document.querySelector('.quick-action');
    return {
      barT: fill ? getComputedStyle(fill).transitionDuration : '',
      quickT: quick ? getComputedStyle(quick).transitionDuration : '',
      indT: ind ? getComputedStyle(ind).transitionDuration : '',
      pageAnim: (function () {
        const p = document.querySelector('.page');
        return p ? getComputedStyle(p).animationName : '';
      })(),
    };
  });
  check('减弱动态：进度条不过渡', noneZero(calmHome.barT), calmHome.barT);
  check('减弱动态：快捷记录格不缩放过渡', noneZero(calmHome.quickT), calmHome.quickT);
  check('减弱动态：底栏指示块不滑', noneZero(calmHome.indT), calmHome.indT);
  check('减弱动态：页面不淡入', calmHome.pageAnim === 'none', calmHome.pageAnim);

  await page.evaluate(function () {
    window.location.hash = '/log';
  });
  await sleep(640);
  await clickBtnText('花费', '.page--log');
  const calmFee = await page.evaluate(function () {
    const bars = Array.prototype.slice.call(document.querySelectorAll('.fbar__fill'));
    const money = document.querySelector('.bigmoney');
    return {
      bars: bars.length,
      anims: bars.map(function (b) {
        return getComputedStyle(b).animationName;
      }),
      moneyAnim: money ? getComputedStyle(money).animationName : '',
    };
  });
  check(
    '减弱动态：柱条不动画',
    calmFee.bars > 0 &&
      calmFee.anims.every(function (n) {
        return n === 'none';
      }),
    calmFee.anims.join(',')
  );
  check('减弱动态：总额不 pop', calmFee.moneyAnim === 'none', calmFee.moneyAnim);

  await page.evaluate(function () {
    window.location.hash = '/birth/checkup';
  });
  await sleep(700);
  await page.evaluate(function () {
    const b = document.querySelector('.pp-item__main');
    if (b) b.click();
  });
  await sleep(130);
  const calmPp = await page.evaluate(function () {
    const why = document.querySelector('.pp-item--open .pp-item__why');
    const more = document.querySelector('.pp-item--open .pp-item__more');
    return {
      anim: why ? getComputedStyle(why).animationName : '',
      moreT: more ? getComputedStyle(more).transitionDuration : '',
    };
  });
  check('减弱动态：展开内容不淡入', calmPp.anim === 'none', calmPp.anim);
  check('减弱动态：展开箭头不过渡', noneZero(calmPp.moreT), calmPp.moreT);

  /* ============ 6. 版面与错误 ============ */
  const ov = await page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('无横向溢出', ov <= 1, ov + 'px');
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
console.log('\n交互与动效  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
