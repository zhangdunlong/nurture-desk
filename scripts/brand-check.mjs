#!/usr/bin/env node
/**
 * 「名称与图标」（品牌自定义）端到端验收（dev 5199，本机模式）。
 *
 * 验的是用户拿到手能不能用：
 *   「我的 → 工作台与界面」出现「名称与图标」行（摘要 暖橙育儿台 · 默认图标）
 *   → 弹层有实时预览、默认「育」字块与名称
 *   → 输入自定义名称：预览立刻跟着变（未点应用）→ 应用后侧栏摘要/浏览器标题/localStorage 镜像/IndexedDB 落库
 *   → 超过 12 字被拦并提示；留空/填默认名 = 回默认名
 *   → 上传非图片被拦；上传 800×500 PNG → 中心裁成 256×256 JPEG（不拉伸、白底）、缩略图与预览换图、落库
 *   → 刷新后名称与图标仍在；介绍页 /tour 的图标块与标题同步
 *   → 移除图标回「育」字块；恢复默认 → 全部清空、缓存清掉、标题回产品名
 *   → 12 字长名手机无横向溢出；桌面 1280 侧栏显示自定义名称/图标、不被撑破
 *   → 全程无 /api/ 写请求、无脚本错误
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots');
const TMP = path.join(ROOT, '.tmp');
mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });
const BASE = process.env.BRAND_BASE || 'http://127.0.0.1:5199/';

const TEST_PNG = path.join(TMP, 'brand-icon-test.png');
const BAD_FILE = path.join(TMP, 'brand-not-image.txt');
writeFileSync(BAD_FILE, 'this is not an image\n', 'utf8');

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const results = [];
const errors = [];
const writes = [];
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
    writes.push(m + ' ' + u);
  }
});

/* 空白页 canvas 画一张 800×500 的横向渐变 PNG（非正方形，验中心裁方形） */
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
  for (let i = 0; i < 18; i++) {
    g.beginPath();
    g.arc(40 + i * 43, 80 + ((i * 97) % 340), 18 + (i % 4) * 8, 0, Math.PI * 2);
    g.fill();
  }
  return c.toDataURL('image/png').split(',')[1];
});
writeFileSync(TEST_PNG, Buffer.from(pngData, 'base64'));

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

async function setInput(sel, value) {
  return page.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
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

/* 不能强删 .toast 节点：ToastHost 由 React 管，强删会让下一次 toast 更新时报错崩掉整页。
   每条 toast 文案不同，waitToast 等文案出现即可。 */
async function clearToast() {
  await sleep(40);
}

async function idbBrand() {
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
          const g = tx.objectStore('kv').get('brand');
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

async function brandDom() {
  return page.evaluate(function () {
    const q = function (s) {
      return document.querySelector(s);
    };
    let cache = null;
    try {
      cache = window.localStorage.getItem('nd_brand_cache');
    } catch (e) {}
    const prevMark = q('[data-brand-preview] [data-brand-mark]');
    const prevImg = q('[data-brand-preview] [data-brand-mark] img');
    return {
      title: document.title,
      cache: cache,
      summary: String((q('[data-brand-summary]') || {}).innerText || '').trim(),
      prevNames: Array.prototype.map
        .call(document.querySelectorAll('[data-brand-preview] [data-brand-name]'), function (n) {
          return String(n.innerText).trim();
        })
        .join('|'),
      prevMarkKind: prevMark ? prevMark.getAttribute('data-brand-mark') : '',
      prevMarkText: prevMark ? String(prevMark.innerText).trim() : '',
      prevImgSrc: prevImg ? prevImg.getAttribute('src') : '',
      prevImgOk: prevImg ? prevImg.complete && prevImg.naturalWidth > 0 : false,
      nameNow: String((q('[data-brand-name-now]') || {}).innerText || '').trim(),
      imgNow: String((q('[data-brand-img-now]') || {}).innerText || '').trim(),
      nameInput: q('[data-brand-name-input]') ? q('[data-brand-name-input]').value : '',
      nameErr: String((q('[data-brand-name-err]') || {}).innerText || '').trim(),
      imgErr: String((q('[data-brand-img-err]') || {}).innerText || '').trim(),
      help: String((q('[data-brand-name-help]') || {}).innerText || '').trim(),
      hasRemove: !!q('[data-brand-img-remove]'),
      thumbSrc: (function () {
        const t = q('[data-brand-img-preview]');
        if (!t) return '';
        if (t.tagName === 'IMG') return t.getAttribute('src') || '';
        return 'letter:' + String(t.innerText).trim();
      })(),
    };
  });
}

async function openSheet() {
  await click('[data-brand-open]');
  await page.waitForSelector('[data-brand-sheet]', { timeout: 5000 });
  await sleep(420);
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__body');
    if (b) b.scrollTop = 0;
  });
}

async function closeSheet() {
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    function () {
      return !document.querySelector('[data-brand-sheet]');
    },
    { timeout: 4000 }
  );
  await sleep(360);
}

/* ------------------------------------------------------------ 开始验收 */

await openRoute('/me');

/* 1. 入口 */
const entry = await page.evaluate(function () {
  const b = document.querySelector('[data-brand-open]');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  const s = b.querySelector('[data-brand-summary]');
  return {
    summary: s ? String(s.innerText).trim() : '',
    h: r.height,
    title: String((b.querySelector('.row__title') || {}).innerText || '').trim(),
    prevRow: !!document.querySelector('[data-theme-open]'),
  };
});
check('「我的」出现「名称与图标」入口', !!entry && entry.title === '名称与图标', entry ? entry.title : '未找到');
check('默认摘要为「暖橙育儿台 · 默认图标」', entry && entry.summary === '暖橙育儿台 · 默认图标', entry && entry.summary);
check('入口行高度 ≥ 44', entry && entry.h >= 44, entry ? Math.round(entry.h) + 'px' : '');
check('上方「主题与背景」行仍在', entry && entry.prevRow);

/* 2. 默认态 */
let dom = await brandDom();
check('默认浏览器标题为「暖橙育儿工作台」', dom.title === '暖橙育儿工作台', dom.title);
check('默认无品牌缓存', !dom.cache, String(dom.cache));
check('默认未写过 IndexedDB kv brand', !dom || (await idbBrand()) === null, JSON.stringify(await idbBrand()));

await openSheet();
dom = await brandDom();
check('弹层实时预览：两句默认名称', dom.prevNames === '暖橙育儿台|暖橙育儿台', dom.prevNames);
check('预览默认是「育」字块', dom.prevMarkKind === 'letter' && dom.prevMarkText === '育', dom.prevMarkKind + '/' + dom.prevMarkText);
check('名称当前值显示默认', dom.nameNow === '默认「暖橙育儿台」', dom.nameNow);
check('图标当前值显示默认「育」', dom.imgNow === '默认「育」', dom.imgNow);
check('未设图标时没有「移除图标」按钮', !dom.hasRemove);
check('名称输入框初值为空（占位=默认名）', dom.nameInput === '', dom.nameInput);
check('帮助文字显示 0/12 字数', dom.help.indexOf('现在 0 个') >= 0 && dom.help.indexOf('最多 12 个字') >= 0, dom.help);
const sheetOv = await page.evaluate(function () {
  const sheet = document.querySelector('.sheet');
  const body = document.querySelector('.sheet__body');
  return {
    doc: document.documentElement.scrollWidth - window.innerWidth,
    sheet: sheet.scrollWidth - sheet.clientWidth,
    body: body.scrollWidth - body.clientWidth,
  };
});
check('手机弹层无横向溢出', sheetOv.doc <= 1 && sheetOv.sheet <= 1 && sheetOv.body <= 1, JSON.stringify(sheetOv));
await page.screenshot({ path: path.join(OUT, 'brand-sheet-default.png') });

/* 3. 输入名称：预览先变，点应用才落库 */
await setInput('[data-brand-name-input]', '小满的家');
await sleep(200);
dom = await brandDom();
check('未点应用时预览已跟着输入变', dom.prevNames === '小满的家|小满的家', dom.prevNames);
check('帮助字数实时变 4 个', dom.help.indexOf('现在 4 个') >= 0, dom.help);
const beforeApply = await idbBrand();
check('未点应用时还没落库', beforeApply === null, JSON.stringify(beforeApply));

await click('[data-brand-name-apply]');
await sleep(320);
dom = await brandDom();
const idb1 = await idbBrand();
check('点应用后 toast 提示名称已改', await waitToast('名称已改成「小满的家」'));
check('预览名称保持「小满的家」', dom.prevNames === '小满的家|小满的家', dom.prevNames);
check('名称当前值变「自定义「小满的家」」', dom.nameNow === '自定义「小满的家」', dom.nameNow);
check('「我的」摘要更新为 小满的家 · 默认图标', dom.summary === '小满的家 · 默认图标', dom.summary);
check('浏览器标题变成自定义名「小满的家」', dom.title === '小满的家', dom.title);
check('localStorage 镜像写入 nd_brand_cache', !!dom.cache && dom.cache.indexOf('小满的家') >= 0, String(dom.cache));
check('IndexedDB kv brand.users._local.name = 小满的家', !!idb1 && idb1.users && idb1.users._local && idb1.users._local.name === '小满的家', JSON.stringify(idb1));

/* 4. 超 12 字被拦 */
await clearToast();
await setInput('[data-brand-name-input]', '一二三四五六七八九十十一二');
await sleep(120);
await click('[data-brand-name-apply]');
await sleep(300);
dom = await brandDom();
check('13 字被拦：错误提示「名称最多 12 个字，现在是 13 个。」', dom.nameErr === '名称最多 12 个字，现在是 13 个。', dom.nameErr);
check('被拦后摘要不变', dom.summary === '小满的家 · 默认图标', dom.summary);
const idb2 = await idbBrand();
check('被拦后 IndexedDB 仍是 小满的家', !!idb2 && idb2.users._local.name === '小满的家', JSON.stringify(idb2));

/* 5. 清空 = 回默认名 */
await clearToast();
await setInput('[data-brand-name-input]', '   ');
await sleep(120);
const liveBlank = await brandDom();
check('清空输入时预览回落默认名', liveBlank.prevNames === '暖橙育儿台|暖橙育儿台', liveBlank.prevNames);
await click('[data-brand-name-apply]');
await sleep(320);
dom = await brandDom();
const idb3 = await idbBrand();
check('清空应用后 toast 提示恢复默认名称', await waitToast('已恢复默认名称「暖橙育儿台」'));
check('清空后名称当前值回默认', dom.nameNow === '默认「暖橙育儿台」', dom.nameNow);
check('清空后浏览器标题回「暖橙育儿工作台」', dom.title === '暖橙育儿工作台', dom.title);
check('清空后摘要回默认', dom.summary === '暖橙育儿台 · 默认图标', dom.summary);
check('清空后名称输入框归空', dom.nameInput === '', dom.nameInput);
check('清空后 IndexedDB 条目被删', idb3 === null || !idb3.users || Object.keys(idb3.users).length === 0, JSON.stringify(idb3));

/* 6. 非图片被拦 */
await clearToast();
setInput('[data-brand-name-input]', '小满的家');
await sleep(100);
await click('[data-brand-name-apply]');
await sleep(300);
await clearToast();
const badInput = await page.$('input[data-brand-img-input]');
await badInput.uploadFile(BAD_FILE);
await page.waitForSelector('[data-brand-img-err]', { timeout: 4000 });
await sleep(200);
dom = await brandDom();
check('上传非图片被拦并提示只能选图片', dom.imgErr.indexOf('只能选图片') >= 0, dom.imgErr);
check('被拦后图标仍为默认「育」', dom.prevMarkKind === 'letter' && dom.imgNow === '默认「育」', dom.prevMarkKind + '/' + dom.imgNow);
const idb4 = await idbBrand();
check('被拦后 IndexedDB 无 image', !!idb4 && !!idb4.users._local && !idb4.users._local.image && idb4.users._local.name === '小满的家', JSON.stringify(idb4));

/* 7. 上传 800×500 PNG → 256×256 JPEG */
await clearToast();
const pngInput = await page.$('input[data-brand-img-input]');
await pngInput.uploadFile(TEST_PNG);
await page.waitForFunction(
  function () {
    const t = document.querySelector('[data-brand-img-preview]');
    return t && t.tagName === 'IMG' && /^data:image\/jpeg;base64,/.test(t.getAttribute('src') || '');
  },
  { timeout: 6000 }
);
await sleep(350);
dom = await brandDom();
const imgInfo = await page.evaluate(function () {
  const t = document.querySelector('[data-brand-img-preview]');
  const p = document.querySelector('[data-brand-preview] [data-brand-mark] img');
  return new Promise(function (resolve) {
    const probe = new Image();
    probe.onload = function () {
      resolve({
        thumbSrc: t.getAttribute('src'),
        tw: probe.naturalWidth,
        th: probe.naturalHeight,
        thumbShown: t.complete && t.naturalWidth > 0,
        prevSrc: p ? p.getAttribute('src') : '',
        prevRect: p ? { w: p.getBoundingClientRect().width, h: p.getBoundingClientRect().height } : null,
      });
    };
    probe.onerror = function () {
      resolve({ thumbSrc: t.getAttribute('src'), tw: 0, th: 0 });
    };
    probe.src = t.getAttribute('src');
  });
});
check('上传后 toast 提示图标已换上', await waitToast('图标已换上'));
check('生成的是 JPEG data URL', imgInfo.thumbSrc.indexOf('data:image/jpeg;base64,') === 0, imgInfo.thumbSrc.slice(0, 32));
check('图标裁成 256×256 方形', imgInfo.tw === 256 && imgInfo.th === 256, imgInfo.tw + '×' + imgInfo.th);
check('图标体积在上限内（≤240000 字符）', imgInfo.thumbSrc.length <= 240000, imgInfo.thumbSrc.length + ' chars');
check('缩略图实际显示出来', imgInfo.thumbShown);
check('预览图标块换成图片并铺满 44×44', dom.prevMarkKind === 'img' && imgInfo.prevSrc === imgInfo.thumbSrc && Math.round(imgInfo.prevRect.w) === 44 && Math.round(imgInfo.prevRect.h) === 44, dom.prevMarkKind + ' ' + JSON.stringify(imgInfo.prevRect));
check('图标当前值变「自定义图片」', dom.imgNow === '自定义图片', dom.imgNow);
check('出现「移除图标」按钮', dom.hasRemove);
check('图标错误提示已清掉', dom.imgErr === '', dom.imgErr);
check('摘要更新为 小满的家 · 自定义图标', dom.summary === '小满的家 · 自定义图标', dom.summary);
const idb5 = await idbBrand();
check('IndexedDB 同时有名称与图标', !!idb5 && idb5.users._local.name === '小满的家' && idb5.users._local.image === imgInfo.thumbSrc, idb5 && idb5.users ? Object.keys(idb5.users._local).join(',') : JSON.stringify(idb5));
const cache5 = await page.evaluate(function () {
  return window.localStorage.getItem('nd_brand_cache') || '';
});
check('localStorage 镜像含图标', cache5.indexOf('data:image/jpeg;base64,') >= 0 && cache5.indexOf('小满的家') >= 0, cache5.length + ' chars');
await page.screenshot({ path: path.join(OUT, 'brand-sheet-custom.png') });

/* 8. 关弹层：/tour 介绍页同步图标与名称 */
await closeSheet();
check('按 Esc 关闭弹层', true);
await page.goto(BASE + '#/tour', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.tour-hero', { timeout: 12000 });
await sleep(400);
const tour = await page.evaluate(function () {
  const mark = document.querySelector('.tour-hero__mark');
  const img = mark ? mark.querySelector('img') : null;
  const r = mark ? mark.getBoundingClientRect() : null;
  return {
    kind: mark ? mark.getAttribute('data-brand-mark') : '',
    title: String((document.querySelector('.tour-hero__title') || {}).innerText || '').trim(),
    imgOk: img ? img.complete && img.naturalWidth === 256 : false,
    markRect: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
    imgFit: img ? getComputedStyle(img).objectFit : '',
    docOv: document.documentElement.scrollWidth - window.innerWidth,
    titleDoc: document.title,
  };
});
check('/tour 介绍页图标块换成图片（52×52 铺满裁切）', tour.kind === 'img' && tour.imgOk && tour.markRect.w === 52 && tour.markRect.h === 52 && tour.imgFit === 'cover', JSON.stringify(tour));
check('/tour 标题显示自定义名称「小满的家」', tour.title === '小满的家' && tour.titleDoc === '小满的家', tour.title + ' / ' + tour.titleDoc);
check('/tour 手机无横向溢出', tour.docOv <= 1, String(tour.docOv));

/* 9. 刷新后仍在 */
await openRoute('/me');
await sleep(500);
dom = await brandDom();
check('刷新后「我的」摘要仍是 小满的家 · 自定义图标', dom.summary === '小满的家 · 自定义图标', dom.summary);
check('刷新后浏览器标题仍是「小满的家」', dom.title === '小满的家', dom.title);
const afterReload = await page.evaluate(function () {
  return {
    cache: window.localStorage.getItem('nd_brand_cache') || '',
  };
});
check('刷新后镜像仍含名称与图标', afterReload.cache.indexOf('小满的家') >= 0 && afterReload.cache.indexOf('data:image/jpeg') >= 0, afterReload.cache.length + ' chars');

/* 10. 移除图标回到「育」字块（名字保留） */
await openSheet();
dom = await brandDom();
check('刷新后弹层里图标仍是自定义图片', dom.prevMarkKind === 'img' && dom.hasRemove, dom.prevMarkKind);
await clearToast();
await click('[data-brand-img-remove]');
await sleep(350);
dom = await brandDom();
const idb6 = await idbBrand();
check('移除图标 toast 提示', await waitToast('已恢复「育」字图标'));
check('移除后预览回「育」字块', dom.prevMarkKind === 'letter' && dom.prevMarkText === '育', dom.prevMarkKind + '/' + dom.prevMarkText);
check('移除后图标当前值回默认', dom.imgNow === '默认「育」', dom.imgNow);
check('移除后名称保留：摘要 小满的家 · 默认图标', dom.summary === '小满的家 · 默认图标', dom.summary);
check('移除后「移除图标」按钮消失', !dom.hasRemove);
check('IndexedDB 只删 image 保留 name', !!idb6 && idb6.users._local.name === '小满的家' && !idb6.users._local.image, JSON.stringify(idb6));

/* 11. 恢复默认 */
await clearToast();
await click('[data-brand-reset]');
await sleep(400);
dom = await brandDom();
const idb7 = await idbBrand();
check('恢复默认 toast 提示', await waitToast('已恢复默认名称与图标'));
check('恢复后名称回「暖橙育儿台」', dom.nameNow === '默认「暖橙育儿台」' && dom.prevNames === '暖橙育儿台|暖橙育儿台', dom.nameNow + ' / ' + dom.prevNames);
check('恢复后输入框归空', dom.nameInput === '', dom.nameInput);
check('恢复后浏览器标题回「暖橙育儿工作台」', dom.title === '暖橙育儿工作台', dom.title);
check('恢复后摘要回默认', dom.summary === '暖橙育儿台 · 默认图标', dom.summary);
check('恢复后 localStorage 镜像清掉', !dom.cache, String(dom.cache));
check('恢复后 IndexedDB 条目删除', idb7 === null || !idb7.users || Object.keys(idb7.users).length === 0, JSON.stringify(idb7));
await clearToast();
await click('[data-brand-reset]');
check('已是默认时再点恢复：给出轻提示不报错', await waitToast('现在就是默认名称与图标'));

/* 12. 12 字长名：手机无横向溢出 */
await clearToast();
await setInput('[data-brand-name-input]', '一二三四五六七八九十十一');
await sleep(120);
await click('[data-brand-name-apply]');
await sleep(320);
check('12 字名称可保存', await waitToast('名称已改成「一二三四五六七八九十十一」'));
await page.evaluate(function () {
  const b = document.querySelector('.sheet__body');
  if (b) b.scrollTop = 0;
});
const longOv = await page.evaluate(function () {
  const preview = document.querySelector('[data-brand-preview]');
  return {
    doc: document.documentElement.scrollWidth - window.innerWidth,
    preview: preview ? preview.scrollWidth - preview.clientWidth : 0,
  };
});
check('12 字名称手机弹层预览不溢出', longOv.doc <= 1 && longOv.preview <= 1, JSON.stringify(longOv));
await page.screenshot({ path: path.join(OUT, 'brand-sheet-long.png') });
await closeSheet();
await page.goto(BASE + '#/tour', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.tour-hero', { timeout: 12000 });
await sleep(400);
const tourLong = await page.evaluate(function () {
  return {
    title: String((document.querySelector('.tour-hero__title') || {}).innerText || '').trim(),
    doc: document.documentElement.scrollWidth - window.innerWidth,
  };
});
check('/tour 12 字长名完整显示且无横向溢出', tourLong.title === '一二三四五六七八九十十一' && tourLong.doc <= 1, JSON.stringify(tourLong));
await page.screenshot({ path: path.join(OUT, 'brand-tour-long.png') });

/* 13. 桌面 1280：侧栏品牌区显示自定义名称/图标、不被撑破 */
const dp = await browser.newPage();
await dp.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
const dpErrors = [];
dp.on('pageerror', function (e) {
  dpErrors.push(e.message);
});
await dp.goto(BASE + '#/me', { waitUntil: 'domcontentloaded' });
await passGate(dp);
await dp.waitForSelector('.sidebar__brand', { timeout: 20000 });
await dp.waitForFunction(
  function () {
    return document.body.innerText.indexOf('正在读取本机数据') < 0;
  },
  { timeout: 20000 }
);
await sleep(700);
/* 同一浏览器的 IndexedDB 不跨 page 共享？同源共享 IndexedDB 与 localStorage —— 直接读到的就是刚才设的长名 */
let side = await dp.evaluate(function () {
  const brand = document.querySelector('.sidebar__brand');
  const mark = brand.querySelector('.sidebar__mark');
  const name = brand.querySelector('.sidebar__name');
  const side = document.querySelector('.sidebar');
  const tag = brand.querySelector('.sidebar__tag');
  return {
    name: String(name.innerText).trim(),
    kind: mark.getAttribute('data-brand-mark'),
    markText: String(mark.innerText).trim(),
    brandOv: brand.scrollWidth - brand.clientWidth,
    nameOv: name.scrollWidth - name.clientWidth,
    sideW: Math.round(side.getBoundingClientRect().width),
    brandH: Math.round(brand.getBoundingClientRect().height),
    tag: String(tag.innerText).trim(),
    docOv: document.documentElement.scrollWidth - window.innerWidth,
    title: document.title,
  };
});
check('桌面侧栏显示自定义 12 字名称（自动换行不撑破）', side.name === '一二三四五六七八九十十一' && side.brandOv <= 1 && side.nameOv <= 1 && side.sideW === 236 && side.docOv <= 1, JSON.stringify(side));
check('桌面侧栏保留默认「育」字图标与副标题', side.kind === 'letter' && side.markText === '育' && side.tag === '孕期 · 0–3 岁', side.kind + '/' + side.tag);
await dp.screenshot({ path: path.join(OUT, 'brand-desktop-long.png') });

/* 桌面换回 4 字名并上传图标，看实际侧栏 */
await dp.evaluate(function () {
  const b = document.querySelector('[data-brand-open]');
  b.click();
});
await dp.waitForSelector('[data-brand-sheet]', { timeout: 5000 });
await sleep(450);
await dp.evaluate(function () {
  const el = document.querySelector('[data-brand-name-input]');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(el, '小满的家');
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(150);
await dp.evaluate(function () {
  document.querySelector('[data-brand-name-apply]').click();
});
await sleep(350);
const dInput = await dp.$('input[data-brand-img-input]');
await dInput.uploadFile(TEST_PNG);
await dp.waitForFunction(
  function () {
    const t = document.querySelector('[data-brand-img-preview]');
    return t && t.tagName === 'IMG' && /^data:image\/jpeg;base64,/.test(t.getAttribute('src') || '');
  },
  { timeout: 6000 }
);
await sleep(450);
const dSheet = await dp.evaluate(function () {
  const sheet = document.querySelector('.sheet');
  const r = sheet.getBoundingClientRect();
  return { left: Math.round(r.left), w: Math.round(r.width), right: Math.round(r.right), vw: window.innerWidth };
});
check('桌面弹层贴右 28px、宽 ≤520', dSheet.w <= 520 && dSheet.right === dSheet.vw - 28, JSON.stringify(dSheet));
await dp.screenshot({ path: path.join(OUT, 'brand-desktop-sheet.png') });
await dp.keyboard.press('Escape');
await dp.waitForFunction(
  function () {
    return !document.querySelector('[data-brand-sheet]');
  },
  { timeout: 4000 }
);
await sleep(450);
side = await dp.evaluate(function () {
  const brand = document.querySelector('.sidebar__brand');
  const mark = brand.querySelector('.sidebar__mark');
  const img = mark.querySelector('img');
  const name = brand.querySelector('.sidebar__name');
  const mr = mark.getBoundingClientRect();
  const ir = img ? img.getBoundingClientRect() : null;
  return {
    name: String(name.innerText).trim(),
    kind: mark.getAttribute('data-brand-mark'),
    imgOk: img ? img.complete && img.naturalWidth === 256 : false,
    imgFit: img ? getComputedStyle(img).objectFit : '',
    mark: { w: Math.round(mr.width), h: Math.round(mr.height) },
    img: ir ? { w: Math.round(ir.width), h: Math.round(ir.height) } : null,
    brandOv: brand.scrollWidth - brand.clientWidth,
    nameOv: name.scrollWidth - name.clientWidth,
    docOv: document.documentElement.scrollWidth - window.innerWidth,
    title: document.title,
    summary: String(document.querySelector('[data-brand-summary]').innerText).trim(),
    sideW: Math.round(document.querySelector('.sidebar').getBoundingClientRect().width),
  };
});
check('桌面侧栏品牌区换成自定义图片（40×40 铺满 cover）', side.kind === 'img' && side.imgOk && side.imgFit === 'cover' && side.mark.w === 40 && side.mark.h === 40 && side.img.w === 40 && side.img.h === 40, JSON.stringify(side));
check('桌面侧栏名称显示「小满的家」且布局不破', side.name === '小满的家' && side.brandOv <= 1 && side.nameOv <= 1 && side.sideW === 236 && side.docOv <= 1, JSON.stringify(side));
check('桌面弹层关闭后标题与摘要同步', side.title === '小满的家' && side.summary === '小满的家 · 自定义图标', side.title + ' / ' + side.summary);
await dp.screenshot({ path: path.join(OUT, 'brand-desktop-sidebar.png') });
check('桌面页面无脚本错误', dpErrors.length === 0, dpErrors.join(' | '));
await dp.close();

/* 收尾清理：恢复默认，不把测试状态留给后续脚本 */
await openRoute('/me');
await sleep(400);
await page.evaluate(function () {
  const b = document.querySelector('[data-brand-open]');
  b.click();
});
await page.waitForSelector('[data-brand-sheet]', { timeout: 5000 });
await sleep(400);
await click('[data-brand-reset]');
await sleep(350);
await closeSheet();
await clearToast();

/* 14. 全程无写入与错误 */
check('全程没有 /api/ 写入请求（只存本机）', writes.length === 0, writes.join(' | '));
check('全程无脚本错误', errors.length === 0, errors.slice(0, 4).join(' | '));
check('测试图片文件已生成', existsSync(TEST_PNG));

const passed = results.filter(function (r) {
  return r.ok;
}).length;
console.log('\n品牌自定义验收：' + passed + '/' + results.length + ' 通过');
await browser.close();
process.exit(passed === results.length ? 0 : 1);
