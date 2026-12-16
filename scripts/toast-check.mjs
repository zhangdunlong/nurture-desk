/**
 * 底部轻提示（胶囊）的回归。
 *
 * 为什么值得单独一条：这个提示存在的理由就是「保存成功以前是没有反应的」，
 * 所以它的失败模式也都是「看起来正常」的那种 ——
 * 提示被底栏盖住、被截断、自己消失得太快、抢走了焦点、
 * 或者「撤销」按钮点下去其实没删掉。这些都不会报错，只会让人以为记上了。
 *
 * 动效部分只钉两件事：入场真的有过渡（不是硬切）、按住时倒计时会停。
 * 前者是这次改动的目的，后者是「别让按钮在我瞄准的时候消失」——这条最容易在
 * 重构时被顺手删掉，而删掉之后没有任何报错。
 *
 * 要先起 npm run dev（和 check:a11y 一样，这个脚本直接打 5199）。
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
  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(700);

  /* 切到「胎动宫缩」，记一次胎动并保存 —— 这是最短的一条真实写入路径 */
  async function saveFetal() {
    await page.evaluate(function () {
      const seg = Array.prototype.slice
        .call(document.querySelectorAll('.seg__btn'))
        .filter(function (x) {
          return String(x.textContent).indexOf('胎动') >= 0;
        })[0];
      if (seg && seg.className.indexOf('--on') < 0) seg.click();
    });
    await sleep(260);
    await page.evaluate(function () {
      const all = Array.prototype.slice.call(document.querySelectorAll('button'));
      const one = all.filter(function (x) {
        return String(x.textContent).indexOf('记一次') >= 0;
      })[0];
      if (one) one.click();
    });
    await sleep(200);
    await page.evaluate(function () {
      const all = Array.prototype.slice.call(document.querySelectorAll('button'));
      const save = all.filter(function (x) {
        return String(x.textContent).indexOf('保存本轮') >= 0;
      })[0];
      if (save) save.click();
    });
    await sleep(380);
  }

  await saveFetal();

  const first = await page.evaluate(function () {
    const el = document.querySelector('[data-toast]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const act = el.querySelector('.toast__act');
    return {
      text: String(el.innerText).replace(/\s+/g, ' ').trim(),
      role: el.getAttribute('role'),
      live: el.getAttribute('aria-live'),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      left: Math.round(r.left),
      right: Math.round(r.right),
      vw: window.innerWidth,
      vh: window.innerHeight,
      actLabel: act ? act.getAttribute('aria-label') : '',
      transform: getComputedStyle(el).transform,
      dur: getComputedStyle(el).transitionDuration,
      focus: document.activeElement ? document.activeElement.className : '',
    };
  });

  check('保存后出现提示', !!first, first ? first.text : '没有提示');
  check('提示说清楚记了什么', !!first && first.text.indexOf('胎动') >= 0 && first.text.indexOf('已记录') >= 0, first ? first.text : '');
  check('提示是读屏能播报的状态区', !!first && first.role === 'status' && first.live === 'polite', first ? first.role + '/' + first.live : '');
  check(
    '提示在视口内、底栏之上',
    !!first && first.bottom <= first.vh && first.top < first.vh - 62,
    first ? 'top ' + first.top + ' / bottom ' + first.bottom + ' / 视口 ' + first.vh : '无'
  );
  check(
    '提示不横向溢出',
    !!first && first.left >= 0 && first.right <= first.vw,
    first ? first.left + '~' + first.right + ' / ' + first.vw : '无'
  );
  check('入场是有过渡的（不是硬切）', !!first && parseFloat(first.dur) > 0, first ? first.dur : '');
  check('入场结束停在正位（水平居中、不偏移）', !!first && /\)$/.test(first.transform) && first.transform.indexOf('1, 0, 0, 1') >= 0, first ? first.transform : '');
  check('不抢焦点（别把键盘用户从表单上拽走）', !!first && first.focus !== 'toast__act', first ? first.focus || '（焦点没动）' : '');

  /* 「撤销」必须带名字：一屏可能出现多个撤销入口（时间轴行左滑露出的槽里也有），
     读屏要能分清点的是哪一个 */
  check('撤销按钮带具体名字', !!first && first.actLabel.indexOf('撤销：') === 0, first ? first.actLabel : '');

  // 连点第二次：只该有一条，新的顶掉旧的，不排队
  await saveFetal();
  const count = await page.evaluate(function () {
    return document.querySelectorAll('[data-toast]').length;
  });
  check('连续保存不会叠出两条提示', count === 1, count + ' 条');

  // 按住不放：倒计时应该停住（手指压着的时候不许消失）
  const box = await page.evaluate(function () {
    const el = document.querySelector('[data-toast]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.evaluate(function (b) {
    const el = document.querySelector('[data-toast]');
    if (!el) return;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 3, pointerType: 'touch', clientX: b.x, clientY: b.y }));
  }, box);
  await sleep(4200); // 比 3.2 秒的自动关闭长
  const heldOrNot = await page.evaluate(function () {
    return document.querySelectorAll('[data-toast]').length;
  });
  check('按住时提示不会自己消失', heldOrNot === 1, heldOrNot + ' 条');

  // 松手后再给一会儿，然后该走了
  await page.evaluate(function (b) {
    const el = document.querySelector('[data-toast]');
    if (!el) return;
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 3, pointerType: 'touch', clientX: b.x, clientY: b.y }));
  }, box);
  await sleep(2300);
  const gone = await page.evaluate(function () {
    return document.querySelectorAll('[data-toast]').length;
  });
  check('松手后到点自己收走（不留一条常驻条）', gone === 0, gone + ' 条');

  /* 撤销：点下去要真的删掉。判据是提示换成了「已撤销」——
     toastSaved 里是 deleteEvent().then(...) 之后才换的文案，
     所以文案变了就说明那次删除已经走完，不是只在界面上消失了。 */
  await saveFetal();
  await page.evaluate(function () {
    const act = document.querySelector('.toast__act');
    if (act) act.click();
  });
  await sleep(600);
  const undone = await page.evaluate(function () {
    const el = document.querySelector('[data-toast]');
    return el ? String(el.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('点撤销真的删掉了（提示换成「已撤销」）', undone.indexOf('已撤销') >= 0, undone || '没有提示');

  /* 减弱动态效果：这条断言是补漏 —— 降级规则原先在 app.css 开头，
     被后面定义的 .toast 压住，其实从没生效过，而且没有任何报错。 */
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await saveFetal();
  const calm = await page.evaluate(function () {
    const el = document.querySelector('[data-toast]');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { dur: cs.transitionDuration, anim: cs.animationName, text: String(el.innerText).trim() };
  });
  check('开了「减弱动态效果」提示照样出现（去的是动作，不是功能）', !!calm && calm.text.length > 0, calm ? calm.text : '没有提示');
  check('降级后提示不滑不弹（过渡与动画都是 none）', !!calm && parseFloat(calm.dur) === 0 && calm.anim === 'none', calm ? calm.dur + ' / ' + calm.anim : '无');
} finally {
  await browser.close();
}

console.log('errors:', errors.length ? errors.slice(0, 5) : 'none');

const bad = results.filter(function (r) {
  return !r.ok;
}).length;
console.log('\n' + (results.length - bad) + '/' + results.length + ' 通过');
if (bad || errors.length) process.exitCode = 1;
