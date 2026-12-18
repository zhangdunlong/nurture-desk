#!/usr/bin/env node
/**
 * 「主题与背景」浏览器端到端验收（dev 5199，本机模式）。
 *
 * 验的是用户拿到手能不能用：
 *   「我的」出现「主题与背景」行（摘要 暖白 · 暖橙 · 无背景图）→ 打开弹层有实时预览
 *   → 换背景色预设（html --bg / body 底色 / meta theme-color / 摘要 / toast / aria-pressed）
 *   → 换主色预设（--primary 及派生变量、--primary-rgb、预览按钮变绿、摘要 / toast）
 *   → 自定义背景色：非法格式 / 太深 / 与当前主色链接冲突 都被拦并给原因；合法浅色生效
 *   → 自定义主色：太浅被拦；够深生效
 *   → 上传非图片被拦并提示；上传图片 → 压成 JPEG data URL、铺到 body::before、默认遮罩 30%
 *   → 遮罩拉到 50%、模糊拉到 6 → CSS 变量 / 标签 / 预览同步
 *   → 刷新后仍生效（IndexedDB kv + localStorage 缓存）；本脚本跑本机模式（没有登录 token），
 *     所以全程不会写 /api/state（跨设备同步见 theme-sync-check.mjs）
 *   → 换到 /timeline 页面底色也跟着变
 *   → 移除背景图 → 滑杆消失、回到纯色底
 *   → 恢复默认 → 变量清空、回落到 tokens 默认（--primary-rgb = 180, 71, 43）、缓存清掉
 *   → 手机无横向溢出、弹层无溢出、按钮够高；Esc 关闭；桌面 1040 宽正常；无脚本错误
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots');
const TMP = path.join(ROOT, '.tmp');
mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });
const BASE = process.env.THEME_BASE || 'http://127.0.0.1:5199/';

const TEST_PNG = path.join(TMP, 'theme-bg-test.png');
const BAD_FILE = path.join(TMP, 'theme-not-image.txt');
writeFileSync(BAD_FILE, 'this is not an image\n', 'utf8');

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const results = [];
const errors = [];
const stateWrites = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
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
page.on('request', function (req) {
  const m = req.method();
  const u = req.url();
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS' && u.indexOf('/api/') >= 0) {
    stateWrites.push(m + ' ' + u);
  }
});

/* 先在空白页用 canvas 画一张 800x500 的渐变 PNG，作为上传用的真图片 */
await page.goto('about:blank');
const pngData = await page.evaluate(function () {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 500;
  const g = c.getContext('2d');
  const lg = g.createLinearGradient(0, 0, 800, 500);
  lg.addColorStop(0, '#ffd6e7');
  lg.addColorStop(0.5, '#c7e3ff');
  lg.addColorStop(1, '#d9f5df');
  g.fillStyle = lg;
  g.fillRect(0, 0, 800, 500);
  g.fillStyle = 'rgba(255,255,255,0.55)';
  for (let i = 0; i < 24; i++) {
    g.beginPath();
    g.arc(40 + i * 31, 60 + ((i * 97) % 380), 18 + (i % 4) * 8, 0, Math.PI * 2);
    g.fill();
  }
  return c.toDataURL('image/png').split(',')[1];
});
writeFileSync(TEST_PNG, Buffer.from(pngData, 'base64'));

/** 读取主题在 DOM 上的生效状态 */
async function themeState() {
  return page.evaluate(function () {
    const html = document.documentElement;
    const cs = getComputedStyle(html);
    const bodyCs = getComputedStyle(document.body);
    const before = getComputedStyle(document.body, '::before');
    const meta = document.querySelector('meta[name="theme-color"]');
    let cache = null;
    try {
      cache = window.localStorage.getItem('nd_theme_cache');
    } catch (e) {}
    return {
      attr: html.getAttribute('data-theme'),
      imgAttr: html.getAttribute('data-theme-img'),
      inlineBg: html.style.getPropertyValue('--bg'),
      inlinePrimary: html.style.getPropertyValue('--primary'),
      inlineRgb: html.style.getPropertyValue('--primary-rgb'),
      inlineImg: html.style.getPropertyValue('--theme-img'),
      inlineScrim: html.style.getPropertyValue('--theme-scrim'),
      inlineBlur: html.style.getPropertyValue('--theme-blur'),
      inlineScale: html.style.getPropertyValue('--theme-scale'),
      compPrimary: cs.getPropertyValue('--primary').trim(),
      compRgb: cs.getPropertyValue('--primary-rgb').trim(),
      bodyBg: bodyCs.backgroundColor,
      meta: meta ? meta.getAttribute('content') : '',
      beforeBgImg: before.backgroundImage,
      beforeZ: before.zIndex,
      beforePos: before.position,
      beforeFilter: before.filter,
      beforeTransform: before.transform,
      cache: cache,
    };
  });
}

async function idbTheme() {
  return page.evaluate(function () {
    return new Promise(function (resolve) {
      const req = indexedDB.open('nurture');
      req.onerror = function () {
        resolve(null);
      };
      req.onsuccess = function () {
        const db = req.result;
        try {
          const tx = db.transaction('kv', 'readonly');
          const g = tx.objectStore('kv').get('theme');
          g.onsuccess = function () {
            resolve(g.result ? g.result.value || null : null);
          };
          g.onerror = function () {
            resolve(null);
          };
        } catch (e) {
          resolve(null);
        }
      };
    });
  });
}

async function openRoute(route) {
  await page.goto(BASE + '#' + route, { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(
    function () {
      return document.body.innerText.indexOf('正在读取本机数据') < 0;
    },
    { timeout: 20000 }
  );
  await sleep(500);
}

/** 走原生 input 事件改受控输入（React 才收得到） */
async function setInput(sel, value) {
  return page.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    sel,
    value
  );
}

async function click(sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.click();
    return true;
  }, sel);
}

async function txt(sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText).replace(/\s+/g, ' ').trim() : '';
  }, sel);
}

async function waitToast(part) {
  try {
    await page.waitForFunction(
      function (p) {
        const t = document.querySelector('.toast');
        return !!t && String(t.innerText).indexOf(p) >= 0;
      },
      { timeout: 3500 },
      part
    );
    return true;
  } catch (e) {
    return false;
  }
}

async function openSheet() {
  await click('[data-theme-open]');
  await page.waitForSelector('[data-theme-sheet]', { timeout: 5000 });
  await sleep(420);
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__body');
    if (b) b.scrollTop = 0;
  });
}

async function closeSheet() {
  await page.keyboard.press('Escape');
  await page.waitForFunction(function () {
    return !document.querySelector('[data-theme-sheet]');
  }, { timeout: 4000 });
  await sleep(360);
}

/* ------------------------------------------------------------ 开始验收 */

await openRoute('/me');

/* 1. 入口 */
const entry = await page.evaluate(function () {
  const b = document.querySelector('[data-theme-open]');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  const s = b.querySelector('[data-theme-summary]');
  return {
    summary: s ? String(s.innerText).trim() : '',
    h: r.height,
    title: String((b.querySelector('.row__title') || {}).innerText || '').trim(),
  };
});
check('「我的」出现「主题与背景」入口', !!entry, entry ? entry.title + ' / ' + entry.summary : '未找到');
check('默认摘要为「暖白 · 暖橙 · 无背景图」', entry && entry.summary === '暖白 · 暖橙 · 无背景图', entry && entry.summary);
check('入口行高度 ≥ 44', entry && entry.h >= 44, entry ? Math.round(entry.h) + 'px' : '');
check('入口上方「界面与入口」仍在', (await txt('[data-layout-open] .row__title')) === '界面与入口');

/* 2. 默认状态 */
let st = await themeState();
check('默认 html[data-theme="default"]', st.attr === 'default', st.attr);
check('默认无 background-image 标记', st.imgAttr === null);
check('默认 meta theme-color 回落到默认底色', st.meta === '#fbf7f3', st.meta);
check('默认 --primary-rgb 由 tokens.css 提供（180, 71, 43）', st.compRgb === '180, 71, 43', st.compRgb);

await openSheet();
check('弹层打开且带实时预览', (await page.$('[data-theme-preview]')) !== null);
check('弹层里背景色预设 7 个', (await page.$$('[data-theme-bg]')).length === 7);
check('弹层里主色预设 7 个', (await page.$$('[data-theme-accent]')).length === 7);
const initOverflow = await page.evaluate(function () {
  const sheet = document.querySelector('.sheet');
  const body = document.querySelector('.sheet__body');
  return {
    doc: document.documentElement.scrollWidth - window.innerWidth,
    sheet: sheet.scrollWidth - sheet.clientWidth,
    body: body.scrollWidth - body.clientWidth,
  };
});
check(
  '手机弹层无横向溢出',
  initOverflow.doc <= 1 && initOverflow.sheet <= 1 && initOverflow.body <= 1,
  JSON.stringify(initOverflow)
);
await page.screenshot({ path: path.join(OUT, 'theme-sheet-default.png') });

/* 3. 背景色预设 */
await click('[data-theme-bg="sky"]');
await sleep(260);
st = await themeState();
check('换「天青」后 --bg = #eef4fa', st.inlineBg === '#eef4fa', st.inlineBg);
check('换「天青」后 body 底色 = rgb(238, 244, 250)', st.bodyBg === 'rgb(238, 244, 250)', st.bodyBg);
check('meta theme-color 跟着变 #eef4fa', st.meta === '#eef4fa', st.meta);
check('html[data-theme="custom"]', st.attr === 'custom', st.attr);
const skyPressed = await page.evaluate(function () {
  const sky = document.querySelector('[data-theme-bg="sky"]');
  const def = document.querySelector('[data-theme-bg="default"]');
  const prev = document.querySelector('[data-theme-preview]');
  return {
    sky: sky.getAttribute('aria-pressed'),
    def: def.getAttribute('aria-pressed'),
    now: String(document.querySelector('[data-theme-bg-now]').innerText).trim(),
    prevBg: getComputedStyle(prev).backgroundColor,
  };
});
check('「天青」色块呈选中态、其余取消', skyPressed.sky === 'true' && skyPressed.def === 'false', JSON.stringify(skyPressed));
check('背景色当前值显示 天青', skyPressed.now === '天青', skyPressed.now);
check('预览区底色跟着变', skyPressed.prevBg === 'rgb(238, 244, 250)', skyPressed.prevBg);
check('toast 提示背景色已换', await waitToast('背景色已换成「天青」'));
check('「我的」摘要更新为 天青 · 暖橙', (await txt('[data-theme-summary]')) === '天青 · 暖橙 · 无背景图', await txt('[data-theme-summary]'));

/* 4. 主色预设 */
await click('[data-theme-accent="forest"]');
await sleep(260);
st = await themeState();
check('换「松绿」后 --primary = #2f6b4f', st.inlinePrimary === '#2f6b4f', st.inlinePrimary);
check('主色派生 --primary-rgb = 47, 107, 79', st.inlineRgb === '47, 107, 79', st.inlineRgb);
const greenVars = await page.evaluate(function () {
  const html = document.documentElement;
  const cs = getComputedStyle(html);
  const btn = document.querySelector('.theme-preview__btn');
  return {
    press: cs.getPropertyValue('--primary-press').trim(),
    tint: cs.getPropertyValue('--primary-tint').trim(),
    accent: cs.getPropertyValue('--accent').trim(),
    soft: cs.getPropertyValue('--accent-soft').trim(),
    btnBg: getComputedStyle(btn).backgroundColor,
    forest: document.querySelector('[data-theme-accent="forest"]').getAttribute('aria-pressed'),
    now: String(document.querySelector('[data-theme-accent-now]').innerText).trim(),
    inlinePress: html.style.getPropertyValue('--primary-press'),
  };
});
check('主色派生变量成套写入（按压变深、浅底偏绿）', greenVars.inlinePress === '#275a42' && greenVars.press === '#275a42' && greenVars.tint === '#eaf0ed' && greenVars.accent === '#6d9784' && greenVars.soft === '#d1ded8', JSON.stringify([greenVars.press, greenVars.tint, greenVars.accent, greenVars.soft]));
check('预览按钮底色变松绿 rgb(47, 107, 79)', greenVars.btnBg === 'rgb(47, 107, 79)', greenVars.btnBg);
check('主色色块选中、当前值显示 松绿', greenVars.forest === 'true' && greenVars.now === '松绿', JSON.stringify([greenVars.forest, greenVars.now]));
check('toast 提示主色已换', await waitToast('主色已换成「松绿」'));
check('摘要更新为 天青 · 松绿', (await txt('[data-theme-summary]')) === '天青 · 松绿 · 无背景图', await txt('[data-theme-summary]'));

/* 5. 自定义背景色（含拦截） */
await click('[data-theme-accent="default"]');
await sleep(220);
st = await themeState();
check(
  '主色可切回暖橙（覆盖撤掉、回落 tokens 默认）',
  st.inlinePrimary === '' && st.compPrimary === '#b4472b' && st.compRgb === '180, 71, 43',
  JSON.stringify([st.inlinePrimary, st.compPrimary, st.compRgb])
);

await setInput('[data-theme-bg-hex]', '#zzz');
await click('[data-theme-bg-apply]');
await sleep(150);
let bErr = await txt('[data-theme-bg-err]');
check('非法色值被拦并提示格式', bErr.indexOf('#RRGGBB') >= 0, bErr);

await setInput('[data-theme-bg-hex]', '#111111');
await click('[data-theme-bg-apply]');
await sleep(150);
bErr = await txt('[data-theme-bg-err]');
check('过深的底色被拦并提示看不清', bErr.indexOf('太深') >= 0, bErr);
check('被拦后主题没被改动', (await themeState()).inlineBg === '#eef4fa');

await setInput('[data-theme-bg-hex]', '#cfe0f0');
await click('[data-theme-bg-apply]');
await sleep(150);
bErr = await txt('[data-theme-bg-err]');
check('浅但会让暖橙链接看不清的底色被拦', bErr.indexOf('主色') >= 0, bErr);
check('被拦后 --bg 仍是 #eef4fa', (await themeState()).inlineBg === '#eef4fa');

await setInput('[data-theme-bg-hex]', '#e6f0e8');
await click('[data-theme-bg-apply]');
await sleep(260);
st = await themeState();
check('合法自定义底色 #e6f0e8 生效', st.inlineBg === '#e6f0e8' && st.bodyBg === 'rgb(230, 240, 232)', st.inlineBg + ' / ' + st.bodyBg);
check('自定义底色后错误消失、当前值显示自定义', (await page.$('[data-theme-bg-err]')) === null && (await txt('[data-theme-bg-now]')) === '自定义 #e6f0e8');
check('toast 提示自定义底色', await waitToast('背景色已换成 #e6f0e8'));
check('摘要显示 自定义底色 · 暖橙', (await txt('[data-theme-summary]')) === '自定义底色 · 暖橙 · 无背景图', await txt('[data-theme-summary]'));

/* 6. 自定义主色（含拦截） */
await setInput('[data-theme-accent-hex]', '#ffee88');
await click('[data-theme-accent-apply]');
await sleep(150);
let aErr = await txt('[data-theme-accent-err]');
check('过浅的主色被拦并提示白字看不清', aErr.indexOf('太浅') >= 0, aErr);
st = await themeState();
check('被拦后 --primary 没变', st.inlinePrimary === '' && st.compPrimary === '#b4472b', JSON.stringify([st.inlinePrimary, st.compPrimary]));

await setInput('[data-theme-accent-hex]', '#3d55a5');
await click('[data-theme-accent-apply]');
await sleep(260);
st = await themeState();
check('合法自定义主色 #3d55a5 生效', st.inlinePrimary === '#3d55a5' && st.inlineRgb === '61, 85, 165', st.inlinePrimary + ' / ' + st.inlineRgb);
check('自定义主色后错误消失、当前值显示自定义', (await page.$('[data-theme-accent-err]')) === null && (await txt('[data-theme-accent-now]')) === '自定义 #3d55a5');
check('toast 提示自定义主色', await waitToast('主色已换成 #3d55a5'));
check('摘要显示 自定义底色 · 自定义主色', (await txt('[data-theme-summary]')) === '自定义底色 · 自定义主色 · 无背景图', await txt('[data-theme-summary]'));

/* 7. 背景图：先传非图片被拦 */
let fileInput = await page.$('[data-theme-img-input]');
await fileInput.uploadFile(BAD_FILE);
await page.waitForSelector('[data-theme-img-err]', { timeout: 5000 });
const badImgErr = await txt('[data-theme-img-err]');
check('上传非图片被拦并提示换一张', badImgErr.indexOf('图片') >= 0 || badImgErr.indexOf('解不开') >= 0 || badImgErr.indexOf('换一张') >= 0, badImgErr);
st = await themeState();
check('上传失败后没有背景图标记', st.imgAttr === null && st.inlineImg === '');

/* 8. 上传真图片 */
fileInput = await page.$('[data-theme-img-input]');
await fileInput.uploadFile(TEST_PNG);
await page.waitForSelector('html[data-theme-img="1"]', { timeout: 15000 });
await page.waitForSelector('[data-theme-img-preview]', { timeout: 15000 });
await sleep(400);
st = await themeState();
check('上传后 html[data-theme-img="1"]', st.imgAttr === '1');
check('背景图压成 JPEG data URL 写入 --theme-img', st.inlineImg.indexOf('url("data:image/jpeg;base64,') === 0, st.inlineImg.slice(0, 46));
check('图片 data URL 在 900000 字符上限内', st.inlineImg.length > 2000 && st.inlineImg.length < 900000, String(st.inlineImg.length));
check('默认白色遮罩 30%（rgba(255, 255, 255, 0.30)）', st.inlineScrim === 'rgba(255, 255, 255, 0.30)', st.inlineScrim);
check('默认模糊 0px、缩放 1', st.inlineBlur === '0px' && st.inlineScale === '1', st.inlineBlur + ' / ' + st.inlineScale);
check('body::before 是固定的底层（fixed / z-index -1）', st.beforePos === 'fixed' && st.beforeZ === '-1', st.beforePos + ' / ' + st.beforeZ);
check(
  'body::before 叠了遮罩与背景图',
  st.beforeBgImg.indexOf('linear-gradient') >= 0 && st.beforeBgImg.indexOf('data:image/jpeg;base64,') >= 0,
  st.beforeBgImg.slice(0, 80)
);
const imgUi = await page.evaluate(function () {
  const now = document.querySelector('[data-theme-img-now]');
  const thumb = document.querySelector('[data-theme-img-preview]');
  return {
    now: now ? String(now.innerText).trim() : '',
    thumbOk: !!thumb && thumb.complete && thumb.naturalWidth > 0,
    hasRemove: !!document.querySelector('[data-theme-img-remove]'),
    scrimVal: String((document.querySelector('[data-theme-scrim-val]') || {}).innerText || '').trim(),
    blurVal: String((document.querySelector('[data-theme-blur-val]') || {}).innerText || '').trim(),
  };
});
check('背景图状态显示「已设置」且有缩略图/移除按钮', imgUi.now === '已设置' && imgUi.thumbOk && imgUi.hasRemove, JSON.stringify(imgUi));
check('遮罩/模糊标签显示 30% 与 0px', imgUi.scrimVal === '30%' && imgUi.blurVal === '0px', imgUi.scrimVal + ' / ' + imgUi.blurVal);
check('toast 提示背景图已换上', await waitToast('背景图已换上'));
check('摘要显示 自定义底色 · 自定义主色 · 自定义背景图', (await txt('[data-theme-summary]')) === '自定义底色 · 自定义主色 · 自定义背景图', await txt('[data-theme-summary]'));

/* 9. 遮罩与模糊 */
await setInput('[data-theme-scrim]', '50');
await sleep(240);
st = await themeState();
check('遮罩拉到 50 后 --theme-scrim = 0.50', st.inlineScrim === 'rgba(255, 255, 255, 0.50)', st.inlineScrim);
check('遮罩标签显示 50%', (await txt('[data-theme-scrim-val]')) === '50%', await txt('[data-theme-scrim-val]'));
await setInput('[data-theme-blur]', '6');
await sleep(240);
st = await themeState();
check('模糊拉到 6 后 --theme-blur = 6px', st.inlineBlur === '6px', st.inlineBlur);
check('模糊时 --theme-scale 放大到 1.09（1 + 6*0.015）', st.inlineScale === '1.09', st.inlineScale);
check('模糊标签显示 6px', (await txt('[data-theme-blur-val]')) === '6px', await txt('[data-theme-blur-val]'));
const prevImg = await page.evaluate(function () {
  const el = document.querySelector('.theme-preview__img');
  if (!el) return null;
  const cs = getComputedStyle(el);
  return { filter: cs.filter, transform: cs.transform };
});
check('预览里的背景图同步模糊与放大', !!prevImg && prevImg.filter === 'blur(6px)' && /matrix\(1\.09/.test(prevImg.transform), prevImg ? prevImg.filter + ' / ' + prevImg.transform : '无');
const cacheNow = await page.evaluate(function () {
  try {
    return JSON.parse(window.localStorage.getItem('nd_theme_cache') || 'null');
  } catch (e) {
    return null;
  }
});
check(
  'localStorage 缓存了颜色与图片参数（供首屏预涂）',
  !!cacheNow && cacheNow.bg === 'custom' && cacheNow.bgColor === '#e6f0e8' && cacheNow.accent === 'custom' && cacheNow.scrim === 50 && cacheNow.blur === 6 && String(cacheNow.image || '').indexOf('data:image/jpeg;base64,') === 0,
  cacheNow ? JSON.stringify({ bg: cacheNow.bg, bgColor: cacheNow.bgColor, accent: cacheNow.accent, scrim: cacheNow.scrim, blur: cacheNow.blur, imgLen: String(cacheNow.image || '').length }) : 'null'
);

/* 截图：弹层（滚到顶，看预览 + 背景色区） */
await page.evaluate(function () {
  const b = document.querySelector('.sheet__body');
  if (b) b.scrollTop = 0;
});
await sleep(200);
await page.screenshot({ path: path.join(OUT, 'theme-sheet.png') });
await page.evaluate(function () {
  const b = document.querySelector('.sheet__body');
  if (b) b.scrollTop = b.scrollHeight;
});
await sleep(200);
await page.screenshot({ path: path.join(OUT, 'theme-sheet-bottom.png') });

/* Esc 关闭 + 页面观感截图 */
await closeSheet();
check('Esc 能关闭主题弹层', (await page.$('[data-theme-sheet]')) === null);
const overflowClosed = await page.evaluate(function () {
  return document.documentElement.scrollWidth - window.innerWidth;
});
check('关闭弹层后手机页面无横向溢出', overflowClosed <= 1, String(overflowClosed));
await page.screenshot({ path: path.join(OUT, 'theme-page.png') });

/* 10. IndexedDB 持久化 + 刷新后生效 */
const stored = await idbTheme();
const localScope = stored && stored.users && stored.users._local;
check(
  '主题写入本机 IndexedDB（kv theme.users._local）',
  !!localScope && localScope.bg === 'custom' && localScope.bgColor === '#e6f0e8' && localScope.accent === 'custom' && localScope.accentColor === '#3d55a5' && localScope.scrim === 50 && localScope.blur === 6 && String(localScope.image || '').indexOf('data:image/jpeg;base64,') === 0,
  localScope ? JSON.stringify(Object.keys(localScope)) : 'null'
);

await page.reload({ waitUntil: 'domcontentloaded' });
await passGate(page);
await page.waitForSelector('.app', { timeout: 20000 });
await page.waitForFunction(
  function () {
    return document.body.innerText.indexOf('正在读取本机数据') < 0;
  },
  { timeout: 20000 }
);
await sleep(600);
st = await themeState();
check('刷新后背景色/主色仍在', st.inlineBg === '#e6f0e8' && st.inlinePrimary === '#3d55a5', st.inlineBg + ' / ' + st.inlinePrimary);
check('刷新后背景图/遮罩/模糊仍在', st.imgAttr === '1' && st.inlineScrim === 'rgba(255, 255, 255, 0.50)' && st.inlineBlur === '6px' && st.inlineScale === '1.09', st.inlineScrim + ' / ' + st.inlineBlur);
check('刷新后摘要仍是 自定义底色 · 自定义主色 · 自定义背景图', (await txt('[data-theme-summary]')) === '自定义底色 · 自定义主色 · 自定义背景图', await txt('[data-theme-summary]'));
check('本机模式下刷新过程中没有向 /api/state 写入（无 token 不推送）', stateWrites.length === 0, stateWrites.join(', '));

/* 11. 主题跨页面生效 */
await page.goto(BASE + '#/timeline', { waitUntil: 'domcontentloaded' });
await passGate(page);
await page.waitForSelector('.app', { timeout: 20000 });
await sleep(550);
st = await themeState();
check('切到时间线页面背景色/背景图仍生效', st.inlineBg === '#e6f0e8' && st.imgAttr === '1' && st.meta === '#e6f0e8', st.inlineBg + ' / ' + st.meta);
const tlPrimary = await page.evaluate(function () {
  const cs = getComputedStyle(document.documentElement);
  return cs.getPropertyValue('--primary').trim() + ' | ' + cs.getPropertyValue('--primary-rgb').trim();
});
check('切页后主色变量仍生效', tlPrimary === '#3d55a5 | 61, 85, 165', tlPrimary);

/* 12. 回「我的」移除背景图 */
await openRoute('/me');
await openSheet();
await click('[data-theme-img-remove]');
await page.waitForFunction(function () {
  return document.documentElement.getAttribute('data-theme-img') === null;
}, { timeout: 5000 });
await sleep(300);
st = await themeState();
check('移除背景图后 html 不再带 data-theme-img', st.imgAttr === null && st.inlineImg === '', String(st.imgAttr));
check('移除后纯色底回到 rgb(230, 240, 232)', st.bodyBg === 'rgb(230, 240, 232)', st.bodyBg);
const afterRemove = await page.evaluate(function () {
  return {
    now: String(document.querySelector('[data-theme-img-now]').innerText).trim(),
    scrim: !!document.querySelector('#theme-scrim'),
    blur: !!document.querySelector('#theme-blur'),
    summary: String(document.querySelector('[data-theme-summary]').innerText).trim(),
  };
});
check('移除后状态显示「未设置」且滑杆消失', afterRemove.now === '未设置' && !afterRemove.scrim && !afterRemove.blur, JSON.stringify(afterRemove));
check('移除后摘要去掉背景图', afterRemove.summary === '自定义底色 · 自定义主色 · 无背景图', afterRemove.summary);
check('toast 提示已移除背景图', await waitToast('已移除背景图'));

/* 13. 恢复默认 */
await click('[data-theme-reset]');
await sleep(320);
st = await themeState();
check('恢复默认后颜色内联变量全清空', st.inlineBg === '' && st.inlinePrimary === '' && st.inlineRgb === '' && st.inlineImg === '', JSON.stringify([st.inlineBg, st.inlinePrimary, st.inlineRgb]));
check('恢复默认后回落到 tokens 默认（--primary-rgb 180, 71, 43）', st.compRgb === '180, 71, 43' && st.compPrimary === '#b4472b', st.compRgb + ' / ' + st.compPrimary);
check('恢复默认后 html[data-theme="default"] 且 meta theme-color 回默认', st.attr === 'default' && st.meta === '#fbf7f3', st.attr + ' / ' + st.meta);
check('恢复默认后 body 底色回暖白 rgb(251, 247, 243)', st.bodyBg === 'rgb(251, 247, 243)', st.bodyBg);
check('恢复默认后本地缓存被清掉', st.cache === null, String(st.cache));
check('恢复默认后摘要回默认', (await txt('[data-theme-summary]')) === '暖白 · 暖橙 · 无背景图', await txt('[data-theme-summary]'));
check('toast 提示已恢复默认主题', await waitToast('已恢复默认主题'));
const pressedDef = await page.evaluate(function () {
  return {
    bg: document.querySelector('[data-theme-bg="default"]').getAttribute('aria-pressed'),
    ac: document.querySelector('[data-theme-accent="default"]').getAttribute('aria-pressed'),
  };
});
check('恢复默认后两个默认色块回到选中态', pressedDef.bg === 'true' && pressedDef.ac === 'true', JSON.stringify(pressedDef));
await closeSheet();
await page.reload({ waitUntil: 'domcontentloaded' });
await passGate(page);
await page.waitForSelector('.app', { timeout: 20000 });
await sleep(600);
st = await themeState();
check('恢复默认后刷新不再带回旧主题', st.attr === 'default' && st.inlineBg === '' && st.meta === '#fbf7f3', st.attr + ' / ' + st.inlineBg);

/* 14. 桌面 1040 宽 */
await page.setViewport({ width: 1040, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
await openRoute('/me');
await openSheet();
await click('[data-theme-bg="mint"]');
await sleep(250);
await click('[data-theme-accent="plum"]');
await sleep(250);
const desk = await page.evaluate(function () {
  const sheet = document.querySelector('.sheet');
  const r = sheet.getBoundingClientRect();
  const sw = Array.prototype.slice.call(document.querySelectorAll('[data-theme-bg]')).map(function (el) {
    const b = el.getBoundingClientRect();
    return { w: Math.round(b.width), h: Math.round(b.height) };
  });
  return {
    sheetW: Math.round(r.width),
    sheetLeft: Math.round(r.left),
    overflow: sheet.scrollWidth - sheet.clientWidth,
    docOverflow: document.documentElement.scrollWidth - window.innerWidth,
    sw: sw,
  };
});
check('桌面弹层贴右（右距 28、宽 ≤ 520）', desk.sheetW <= 520 && Math.abs(desk.sheetLeft + desk.sheetW - (1040 - 28)) <= 2, JSON.stringify(desk));
check('桌面无横向溢出', desk.overflow <= 1 && desk.docOverflow <= 1, desk.overflow + ' / ' + desk.docOverflow);
check('色块尺寸合理（≥44 宽高）', desk.sw.every(function (x) { return x.w >= 44 && x.h >= 44; }), JSON.stringify(desk.sw[0]));
await page.screenshot({ path: path.join(OUT, 'theme-desktop.png') });
await closeSheet();
await page.screenshot({ path: path.join(OUT, 'theme-desktop-page.png') });

/* 收拾现场：恢复默认 */
await openSheet();
await click('[data-theme-reset]');
await sleep(300);
await closeSheet();

/* 15. 错误汇总 */
check('无脚本错误 / console error', errors.length === 0, errors.join(' | '));

await browser.close();

const passed = results.filter(function (r) { return r.ok; }).length;
console.log('\n--- 主题与背景验收：' + passed + '/' + results.length + ' ---');
if (passed !== results.length) {
  process.exitCode = 1;
}
