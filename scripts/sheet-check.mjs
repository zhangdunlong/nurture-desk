/**
 * 底部弹层「下拉关闭」的回归（参考 Stringers 的 multi-detent-spring-sheet）。
 *
 * 为什么单独一条：这个应用里弹层（数据来源、编辑表单、各种说明）到处都是，
 * 而把手一直是**画在那里但拖不动**的假把手 —— 手指压上去没反应，人会以为卡住了。
 * 更麻烦的是原先只有一道入场动画，关闭时整块瞬间消失，看着像「崩了」。
 *
 * 这套手势有三个容易写错、且肉眼不容易发现的地方，正是这里要钉住的：
 *  1. 拖动必须真的跟手（而且不能被浏览器当成页面滚动抢走）；
 *  2. 松手后要按**速度投影**判定去留 —— 只按位移判，「轻轻一甩」就永远关不掉；
 *  3. 手指停住再松开时速度必须作废 —— 否则「拖一半又犹豫」会被判成关闭。
 *
 * 判定阈值随弹层高度变化（max(90, 高度×0.3)），所以每段都先读高度再算距离，
 * 不写死像素，免得换个表单就被判错。
 */
import { cpSync, existsSync, createReadStream, statSync, rmSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { passGate } from './lib/gate.mjs';

const ROOT = process.cwd();
const SITE = path.join(ROOT, '.tmp', 'sheetsite');
const PORT = 5291;
const BASE = 'http://127.0.0.1:' + PORT + '/';

if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) {
  console.log('先跑 npm run build —— dist 不存在，测的是空壳');
  process.exit(1);
}
cpSync(path.join(ROOT, 'dist'), SITE, { recursive: true, force: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer(function (req, res) {
  let p = decodeURIComponent(String(req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(SITE, p);
  if (!existsSync(f) || !statSync(f).isFile()) {
    res.writeHead(404).end('no');
    return;
  }
  const h = { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' };
  res.writeHead(200, h);
  createReadStream(f).pipe(res);
});

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
function sleep(ms) {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
}

await new Promise(function (r) {
  server.listen(PORT, '127.0.0.1', r);
});

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox'],
});

try {
  const page = await browser.newPage();
  // hasTouch 是为了后面那段真实触摸：合成事件证明不了 touch-action 有没有写对
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await page.goto(BASE + '#/', { waitUntil: 'domcontentloaded' });
  // 首页现在有一道「先建档」的门禁，走完才有内容（各验收脚本共用这个助手）
  await passGate(page);
  await sleep(400);

  /* 页面内的小工具：按位置派发指针事件、读弹层位移。
     位移统一在页面里折成数字再返回 —— getComputedStyle 给的是 matrix()，
     在 node 里反复正则匹配比在页面里算一次要啰嗦得多。 */
  await page.evaluate(function () {
    window.__pt = function (el, type, y) {
      const r = el.getBoundingClientRect();
      const up = type === 'pointerup' || type === 'pointercancel';
      el.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 7,
          pointerType: 'touch',
          isPrimary: true,
          clientX: Math.round(r.left + r.width / 2),
          clientY: Math.round(y),
          button: 0,
          buttons: up ? 0 : 1,
        })
      );
    };
    window.__drag = async function (fromY, toY, steps, gap) {
      const el = document.querySelector('[data-sheet-drag]');
      if (!el) return false;
      window.__pt(el, 'pointerdown', fromY);
      for (let i = 1; i <= steps; i++) {
        if (gap) await new Promise(function (r) { setTimeout(r, gap); });
        window.__pt(el, 'pointermove', fromY + ((toY - fromY) * i) / steps);
      }
      return true;
    };
    window.__up = function (y) {
      const el = document.querySelector('[data-sheet-drag]');
      if (!el) return false;
      window.__pt(el, 'pointerup', y);
      return true;
    };
    window.__ty = function () {
      const el = document.querySelector('[data-sheet]');
      if (!el) return null;
      const m = getComputedStyle(el).transform;
      const p = m.match(/matrix\(([^)]+)\)/);
      if (!p) return 0;
      return Math.round(parseFloat(p[1].split(',')[5]));
    };
  });

  async function ty() {
    return page.evaluate(function () {
      return window.__ty();
    });
  }
  async function openSheet() {
    const ok = await page.evaluate(function () {
      const b = document.querySelector('.src');
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(360);
    return ok && (await ty()) !== null;
  }
  async function closeSheet() {
    await page.evaluate(function () {
      const b = document.querySelector('.sheet__close');
      if (b) b.click();
    });
    await sleep(300);
  }

  // ---------- 1. 入场 ----------
  const opened = await openSheet();
  check('分娩页能动起「数据从哪来」弹层', opened);

  const enterTy = await ty();
  check('入场滑到位（translateY 归零）', enterTy === 0, 'transform 位移 ' + enterTy + 'px');

  const dur = await page.evaluate(function () {
    const el = document.querySelector('[data-sheet]');
    return el ? getComputedStyle(el).transitionDuration : '';
  });
  check('入场是有过渡的，不是硬切', parseFloat(dur) > 0, dur);

  // ---------- 2. 拖动跟手 ----------
  const box = await page.evaluate(function () {
    const el = document.querySelector('[data-sheet-drag]');
    const s = document.querySelector('[data-sheet]');
    if (!el || !s) return null;
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
      h: Math.round(s.getBoundingClientRect().height),
    };
  });
  check('弹层高度可读（判定阈值要用）', !!box && box.h > 0, box ? box.h + 'px' : '无');
  if (!box) throw new Error('拿不到弹层尺寸，后面的手势断言没有意义');

  // 阈值与组件里保持一致：max(90, 高度 × 0.3)
  const thr = Math.max(90, Math.round(box.h * 0.3));
  const small = Math.max(30, Math.round(thr * 0.4));

  await page.evaluate(
    function (y, dy) {
      return window.__drag(y, y + dy, 4, 20);
    },
    box.y,
    small
  );
  await sleep(60);
  const followTy = await ty();
  check('往下拖时弹层跟着走', Math.abs(followTy - small) <= 4, '拖 ' + small + 'px，实测 ' + followTy + 'px');

  const grabbed = await page.evaluate(function () {
    const el = document.querySelector('.sheet__grab');
    return el ? el.className : '';
  });
  check('按住时把手有反馈（拖不动也看得见）', grabbed.indexOf('sheet__grab--on') >= 0, grabbed);

  const veil = await page.evaluate(function () {
    const m = document.querySelector('.sheet-mask');
    return m ? Number(getComputedStyle(m).opacity) : -1;
  });
  check('蒙层跟着变浅（不然像拖了个假弹层）', veil > 0.3 && veil < 0.95, 'opacity ' + veil);

  // ---------- 3. 停手再松：速度必须作废 ----------
  await sleep(150);
  await page.evaluate(
    function (y, dy) {
      return window.__up(y + dy);
    },
    box.y,
    small
  );
  await sleep(340);
  const backTy = await ty();
  check('拖一点点、停一下再松手 → 弹回原位', backTy === 0, 'transform 位移 ' + backTy + 'px');
  check('弹回之后弹层还在（没被误判成关闭）', backTy !== null);

  // ---------- 4. 拖过阈值就关 ----------
  const far = thr + 40;
  await page.evaluate(
    function (y, dy) {
      return window.__drag(y, y + dy, 6, 20);
    },
    box.y,
    far
  );
  await sleep(160); // 停手，让速度过期 —— 这一条只验「位移够了就关」
  await page.evaluate(
    function (y, dy) {
      return window.__up(y + dy);
    },
    box.y,
    far
  );
  await sleep(260);
  const closedByDist = await ty();
  check('拖过 ' + thr + 'px 松手 → 关闭', closedByDist === null, closedByDist === null ? '已卸载' : '还在，位移 ' + closedByDist);

  // ---------- 5. 轻甩一把也关（速度投影） ----------
  await openSheet();
  const box2 = await page.evaluate(function () {
    const el = document.querySelector('[data-sheet-drag]');
    const s = document.querySelector('[data-sheet]');
    if (!el || !s) return null;
    const r = el.getBoundingClientRect();
    return { y: Math.round(r.top + r.height / 2), h: Math.round(s.getBoundingClientRect().height) };
  });
  const thr2 = Math.max(90, Math.round(box2.h * 0.3));
  // 只拖到阈值的零头，但几乎不停顿地松手：位移判不出来，只有速度能判
  const flick = Math.max(20, Math.round(thr2 * 0.25));
  await page.evaluate(
    function (y, dy) {
      return window.__drag(y, y + dy, 3, 0);
    },
    box2.y,
    flick
  );
  await page.evaluate(
    function (y, dy) {
      return window.__up(y + dy);
    },
    box2.y,
    flick
  );
  await sleep(280);
  const closedByFlick = await ty();
  check('只拖 ' + flick + 'px 但快速甩 → 也关闭（阈值 ' + thr2 + 'px）', closedByFlick === null, closedByFlick === null ? '已卸载' : '还在，位移 ' + closedByFlick);

  // ---------- 6. 真实触摸：不能把页面拖滚 ----------
  await openSheet();
  const box3 = await page.evaluate(function () {
    const el = document.querySelector('[data-sheet-drag]');
    const s = document.querySelector('[data-sheet]');
    if (!el || !s) return null;
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
      h: Math.round(s.getBoundingClientRect().height),
    };
  });
  const cdp = await page.createCDPSession();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box3.x, y: box3.y, id: 1 }] });
  for (const dy of [10, 20, 30, 45, 60]) {
    await sleep(45);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: box3.x, y: box3.y + dy, id: 1 }],
    });
  }
  await sleep(150);
  const touchTy = await ty();
  check(
    '真实手指拖动也跟手（touch-action 没被浏览器抢走）',
    touchTy !== null && touchTy >= 40,
    'transform 位移 ' + touchTy + 'px'
  );
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(340);
  const touchBack = await ty();
  check('手指松开后回到原位', touchBack === 0, 'transform 位移 ' + touchBack + 'px');

  // ---------- 7. 点 × 也要有退场 ----------
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  const rightAfter = await page.evaluate(function () {
    return !!document.querySelector('[data-sheet]');
  });
  await sleep(280);
  const goneAfter = await page.evaluate(function () {
    return !!document.querySelector('[data-sheet]');
  });
  check('点 × 之后弹层不立刻消失（留出退场的时间）', rightAfter === true);
  check('退场结束再卸载，不留残影', goneAfter === false);

  // ---------- 8. 键盘/读屏不受影响 ----------
  const a11y = await page.evaluate(function () {
    const b = document.querySelector('.src');
    if (!b) return null;
    b.click();
    return new Promise(function (res) {
      setTimeout(function () {
        const d = document.querySelector('[data-sheet]');
        const drag = document.querySelector('[data-sheet-drag]');
        res({
          role: d ? d.getAttribute('role') : '',
          modal: d ? d.getAttribute('aria-modal') : '',
          dragHidden: drag ? drag.getAttribute('aria-hidden') : '',
          focused: document.activeElement ? document.activeElement.className : '',
        });
      }, 320);
    });
  });
  check('拖动区对读屏是隐藏的（只是手势，不是控件）', a11y && a11y.dragHidden === 'true', a11y ? String(a11y.dragHidden) : '无');
  check('弹层仍把焦点接过去', !!a11y && a11y.focused.indexOf('sheet') >= 0, a11y ? a11y.focused : '无');

  // ---------- 9. 减弱动态效果：动作退掉，功能还在 ----------
  /* 这一段是补漏。降级规则原先写在 app.css 开头，被后面定义的 .sheet 压住了 ——
     同优先级、后写的赢，于是「打开系统里的减弱动态效果」之后弹层照样滑，
     等于那条规则从来没生效过。这种失效不报错、也看不出来，
     只能靠这里把「过渡真的是 0」量出来。 */
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const calm = await page.evaluate(function () {
    const close = document.querySelector('.sheet__close');
    if (close) close.click();
    return new Promise(function (res) {
      setTimeout(function () {
        const src = document.querySelector('.src');
        if (src) src.click();
        setTimeout(function () {
          const d = document.querySelector('[data-sheet]');
          const mask = document.querySelector('.sheet-mask');
          res({
            open: !!d,
            dur: d ? getComputedStyle(d).transitionDuration : '',
            tf: d ? getComputedStyle(d).transform : '',
            maskDur: mask ? getComputedStyle(mask).transitionDuration : '',
          });
        }, 340);
      }, 300);
    });
  });
  check('开了「减弱动态效果」弹层仍然能打开（去的是动作，不是功能）', !!calm && calm.open);
  check('降级后弹层不再滑入（过渡时长为 0）', !!calm && parseFloat(calm.dur) === 0, calm ? calm.dur : '无');
  check('降级后蒙层也不再淡入', !!calm && parseFloat(calm.maskDur) === 0, calm ? calm.maskDur : '无');
  check('降级后弹层直接停在正位', !!calm && (calm.tf === 'none' || calm.tf === 'matrix(1, 0, 0, 1, 0, 0)'), calm ? calm.tf : '无');
} finally {
  await browser.close();
  server.close();
}

const bad = results.filter(function (r) {
  return !r.ok;
}).length;
try {
  rmSync(SITE, { recursive: true, force: true });
} catch (e) {
  console.log('  （临时副本 ' + SITE + ' 未能删除，可手动清理）');
}
console.log('\n' + (results.length - bad) + '/' + results.length + ' 通过');
process.exit(bad ? 1 : 0);
