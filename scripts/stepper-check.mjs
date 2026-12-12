/**
 * 数字步进器的回归。
 *
 * 这个控件的失败模式几乎全是「看起来正常」的那种：
 * 数字换了但那几位根本没动、动的其实是没变的那几位、按住连发不生效、
 * 时间一长把值顶到边界外、以及最要命的一条 —— 输入框还在，但打进去的字
 * 因为字符透明而看不见了。这些都不会报错。
 *
 * 所以断言分三层：
 * 1. 值对不对（起点、步长、边界、连发、键入）；
 * 2. 动效真的是逐位滚动（变的位有动画、没变的位没有、方向跟着走）；
 * 3. 降级与可达性（reduce-motion 下不演但仍要能改值、按钮 ≥44px、按钮有名字）。
 *
 * 要先起 npm run dev（和 check:toast 一样，直接打 5199）。
 */
import puppeteer from 'puppeteer-core';
import { passGate } from './lib/gate.mjs';

const BASE = 'http://127.0.0.1:5199/';
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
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
  args: ['--disable-gpu', '--no-sandbox'],
});

const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', function (e) {
    errors.push(String(e).slice(0, 200));
  });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

  /* 页面内小工具：按读屏名找步进器、读值、读那几位的动画状态 */
  async function prep() {
    await page.evaluate(function () {
      window.__st = function (label) {
        const inp = document.querySelector('input[aria-label="' + label + '"]');
        return inp ? inp.closest('.stepper') : null;
      };
      window.__val = function (label) {
        const s = window.__st(label);
        const inp = s ? s.querySelector('input') : null;
        return inp ? inp.value : null;
      };
      window.__btn = function (label, dir) {
        const s = window.__st(label);
        return s ? s.querySelector('[data-stepper-dir="' + dir + '"]') : null;
      };
      window.__tap = function (label, dir) {
        const b = window.__btn(label, dir);
        if (b) b.click();
        return !!b;
      };
      /* 只看「真的在动」的那几位：有动画名、且不是 none */
      window.__motion = function (label) {
        const s = window.__st(label);
        if (!s) return null;
        const ds = Array.prototype.slice.call(s.querySelectorAll('.stepper__d'));
        return ds.map(function (d) {
          const cs = getComputedStyle(d);
          return {
            ch: String(d.textContent),
            name: cs.animationName,
            dur: cs.animationDuration,
            up: d.className.indexOf('--up') >= 0,
            down: d.className.indexOf('--down') >= 0,
          };
        });
      };
    });
  }

  await page.goto(BASE + '#/birth', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(700);
  await prep();

  const found = await page.evaluate(function () {
    const s = window.__st('出生体重');
    const w = window.__st('分娩孕周');
    const box = function (el) {
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    };
    const btn = s ? s.querySelector('.stepper__btn') : null;
    return {
      hasWeight: !!s,
      hasWeeks: !!w,
      btn: btn ? box(btn) : null,
      labels: s
        ? Array.prototype.slice.call(s.querySelectorAll('.stepper__btn')).map(function (b) {
            return b.getAttribute('aria-label') || '';
          })
        : [],
      weightVal: window.__val('出生体重'),
      weeksVal: window.__val('分娩孕周'),
    };
  });

  check('出生体重与分娩孕周都用上了步进器', found.hasWeight && found.hasWeeks, found.hasWeight + '/' + found.hasWeeks);
  check('两个按钮都有读屏名字（不是光一个 + / −）', found.labels.join('|') === '减少出生体重|增加出生体重', found.labels.join('|'));
  check(
    '按钮够大（手指按得准，≥44px）',
    !!found.btn && found.btn.w >= 44 && found.btn.h >= 44,
    found.btn ? found.btn.w + '×' + found.btn.h : '无'
  );
  check('一进来是空的（不预填一个假体重）', found.weightVal === '' && found.weeksVal === '', found.weightVal + '/' + found.weeksVal);

  /* ---- 起点：空着的时候按一下，落在最常用那一档，不是 min ---- */
  await page.evaluate(function () {
    window.__tap('出生体重', '1');
  });
  await sleep(400);
  const firstTap = await page.evaluate(function () {
    return window.__val('出生体重');
  });
  check('空着按 + 落在 3300（最常用那一档），不是 500（下界）', firstTap === '3300', firstTap);

  await page.evaluate(function () {
    window.__tap('分娩孕周', '-1');
  });
  await sleep(400);
  const weeksMinus = await page.evaluate(function () {
    return window.__val('分娩孕周');
  });
  check('空着按 − 也落在起点（39 周），不是 20（下界）', weeksMinus === '39', weeksMinus);

  /* ---- 逐位滚动：只动变了的那一位 ---- */
  await page.evaluate(function () {
    window.__tap('出生体重', '1');
  });
  await sleep(60);
  const up = await page.evaluate(function () {
    return { v: window.__val('出生体重'), m: window.__motion('出生体重') };
  });
  const upMoved = up.m ? up.m.filter(function (d) { return d.name !== 'none'; }) : [];
  check('按 + 走一档（3300 → 3350）', up.v === '3350', up.v);
  check('只有变了的那一位在动（不是整块刷新）', up.m && upMoved.length === 1, upMoved.length + ' 位');
  check('动的那位用的是向上滚动', upMoved.length === 1 && upMoved[0].name === 'stepper-up' && upMoved[0].up, upMoved.length ? upMoved[0].name : '无');
  check('滚动不是硬切（有动画时长）', upMoved.length === 1 && parseFloat(upMoved[0].dur) > 0.1, upMoved.length ? upMoved[0].dur : '无');

  await sleep(420);
  const settled = await page.evaluate(function () {
    const s = window.__st('出生体重');
    const d = s.querySelector('.stepper__d--up');
    /* 动画 fill 是 both，名字会一直留着；看的是它最后有没有停在正位 ——
       偏移没归零的话数字会一直悬在半个字的位置上，而且没人会报错 */
    return d ? getComputedStyle(d).transform : '';
  });
  check('动画收尾停在正位（不留半格偏移）', settled === 'none' || settled === 'matrix(1, 0, 0, 1, 0, 0)', settled);

  /* ---- 反向 ---- */
  await page.evaluate(function () {
    window.__tap('出生体重', '-1');
  });
  await sleep(60);
  const down = await page.evaluate(function () {
    return { v: window.__val('出生体重'), m: window.__motion('出生体重') };
  });
  const downMoved = down.m ? down.m.filter(function (d) { return d.name !== 'none'; }) : [];
  check('按 − 走一档（3350 → 3300）', down.v === '3300', down.v);
  check(
    '反向时用向下滚动',
    downMoved.length > 0 && downMoved.every(function (d) { return d.name === 'stepper-down' && d.down; }),
    downMoved.map(function (d) { return d.name; }).join(',') || '没动'
  );

  /* ---- 键入：输入框还在，而且看得见 ---- */
  await page.click('input[aria-label="出生体重"]');
  await sleep(160);
  const focused = await page.evaluate(function () {
    const s = window.__st('出生体重');
    const roll = s.querySelector('.stepper__roll');
    const inp = s.querySelector('input');
    return {
      rollOpacity: getComputedStyle(roll).opacity,
      ink: getComputedStyle(inp).color,
      active: document.activeElement === inp,
    };
  });
  check('点进去能聚焦到真输入框', focused.active, String(focused.active));
  check('聚焦时滚动层让位（不然两层数字叠在一起）', parseFloat(focused.rollOpacity) === 0, focused.rollOpacity);
  check('聚焦时输入框的字不再是透明的（打进去看得见）', focused.ink !== 'rgba(0, 0, 0, 0)', focused.ink);

  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.type('3400', { delay: 30 });
  await sleep(320);
  const typed = await page.evaluate(function () {
    return window.__val('出生体重');
  });
  check('手打仍然生效（3400 打进去就是 3400）', typed === '3400', typed);

  /* 失焦之后滚动层要回来，否则就是「打完字数字凭空消失」 */
  await page.evaluate(function () {
    document.body.focus();
    const inp = document.querySelector('input[aria-label="出生体重"]');
    if (inp) inp.blur();
  });
  await sleep(260);
  const blurred = await page.evaluate(function () {
    const s = window.__st('出生体重');
    const roll = s.querySelector('.stepper__roll');
    return { opacity: getComputedStyle(roll).opacity, text: String(roll.innerText).replace(/\s/g, '') };
  });
  check('失焦后数字还看得见（滚动层回来）', parseFloat(blurred.opacity) > 0.9, blurred.opacity);
  check('滚动层显示的就是输入框里的值', blurred.text === '3400', blurred.text);

  /* ---- 边界 ---- */
  await page.click('input[aria-label="出生体重"]');
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.type('6000', { delay: 20 });
  await sleep(240);
  await page.evaluate(function () {
    const inp = document.querySelector('input[aria-label="出生体重"]');
    if (inp) inp.blur();
  });
  await sleep(200);
  const cap = await page.evaluate(function () {
    const s = window.__st('出生体重');
    const plus = s.querySelector('[data-stepper-dir="1"]');
    const minus = s.querySelector('[data-stepper-dir="-1"]');
    window.__tap('出生体重', '1');
    return { plusOff: plus.disabled, minusOff: minus.disabled };
  });
  await sleep(200);
  const afterCap = await page.evaluate(function () {
    return window.__val('出生体重');
  });
  check('到上界时 + 变灰（不能一路点出 6000 以外）', cap.plusOff === true && cap.minusOff === false, JSON.stringify(cap));
  check('到了上界再点也不会越界', afterCap === '6000', afterCap);

  /* ---- 长按连发 —— 从 6000 往回按住 900ms ---- */
  const holdFrom = await page.evaluate(function () {
    const b = window.__btn('出生体重', '-1');
    const r = b.getBoundingClientRect();
    b.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: r.left + 10, clientY: r.top + 10 })
    );
    return window.__val('出生体重');
  });
  await sleep(950);
  await page.evaluate(function () {
    const b = window.__btn('出生体重', '-1');
    b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true }));
  });
  await sleep(220);
  const heldTo = await page.evaluate(function () {
    return window.__val('出生体重');
  });
  const steps = (Number(holdFrom) - Number(heldTo)) / 50;
  check('按住不放会连发（900ms 走过 3 档以上）', steps >= 3, '走了 ' + steps + ' 档：' + holdFrom + ' → ' + heldTo);

  /* 松手之后必须停下：多等一会儿，值不许再变 */
  await sleep(700);
  const afterRelease = await page.evaluate(function () {
    return window.__val('出生体重');
  });
  check('松手就停（不会自己继续跑）', afterRelease === heldTo, afterRelease + ' / ' + heldTo);

  /* ---- 版面 ---- */
  const layout = await page.evaluate(function () {
    const s = window.__st('出生体重');
    const box = s.querySelector('.stepper__box').getBoundingClientRect();
    const btn = s.querySelector('.stepper__btn').getBoundingClientRect();
    const input = s.querySelector('input').getBoundingClientRect();
    return {
      docW: document.documentElement.scrollWidth,
      vw: window.innerWidth,
      boxW: Math.round(box.width),
      inW: Math.round(input.width),
      gap: Math.round(input.left - btn.right),
    };
  });
  check('不横向溢出', layout.docW <= layout.vw + 1, layout.docW + ' / ' + layout.vw);
  check('数字框留了足够宽度（四位数放得下）', layout.inW >= 80, layout.inW + 'px');

  /* ---- reduce-motion：不演动画，但必须照样能改值 ---- */
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await sleep(160);
  const before = await page.evaluate(function () {
    return window.__val('出生体重');
  });
  await page.evaluate(function () {
    window.__tap('出生体重', '1');
  });
  await sleep(40);
  const calm = await page.evaluate(function () {
    return { v: window.__val('出生体重'), m: window.__motion('出生体重') };
  });
  const calmMoved = calm.m ? calm.m.filter(function (d) { return d.name !== 'none'; }) : [];
  check('降级后仍然能改值（去掉的只是动作，不是功能）', Number(calm.v) - Number(before) === 50, before + ' → ' + calm.v);
  check('降级后不演滚动动画', calmMoved.length === 0, calmMoved.map(function (d) { return d.name; }).join(',') || '没有动画');
  await page.emulateMediaFeatures([]);
} finally {
  await browser.close();
}

console.log('errors:', errors.length ? errors.slice(0, 5) : 'none');

const bad = results.filter(function (r) {
  return !r.ok;
}).length;
console.log('\n' + (results.length - bad) + '/' + results.length + ' 通过');
if (bad || errors.length) process.exitCode = 1;
