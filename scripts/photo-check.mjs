#!/usr/bin/env node
/**
 * 产检报告照片归档回归。
 *
 * 要验的是一条真实动作：从医院回来 → 打开那次产检 → 把单子拍照存进去
 *   → 时间轴上出现角标 → 过一会儿再点开还在 → 放大看清楚 → 不要了能删干净。
 *
 * 为什么必须跑浏览器：
 *  · 压缩走 canvas，Node 里没有实现，只能在真内核里压；
 *  · 存进 IndexedDB 的是 Blob，能不能读回来、缩略图有没有内容，只有 DOM 说得清；
 *  · 库版本要从 1 升到 2 建出 files 表 —— 升级逻辑写错时页面上完全看不出来，
 *    只有「传一张然后刷新，照片还在不在」能暴露。
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
    errors.push('console: ' + t);
  }
});

/** 造一张「化验单照片」：2400×3000 的白底黑字，比存进去的目标尺寸大，顺便验压缩 */
const JPG = join(tmpdir(), 'nb-report-test.jpg');
{
  const gen = await browser.newPage();
  const dataUrl = await gen.evaluate(function () {
    const cv = document.createElement('canvas');
    cv.width = 2400;
    cv.height = 3000;
    const c = cv.getContext('2d');
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, 2400, 3000);
    c.fillStyle = '#1a1a1a';
    c.font = 'bold 96px sans-serif';
    c.fillText('B 超检查报告单', 160, 260);
    c.font = '54px sans-serif';
    const rows = ['姓名：测试', '孕周：24+3 周', 'BPD 6.1 cm', 'AC 20.4 cm', 'FL 4.4 cm', 'AFV 5.2 cm'];
    for (let i = 0; i < rows.length; i++) c.fillText(rows[i], 160, 460 + i * 130);
    c.strokeStyle = '#999';
    c.lineWidth = 4;
    c.strokeRect(100, 120, 2200, 1100);
    return cv.toDataURL('image/jpeg', 0.92);
  });
  writeFileSync(JPG, Buffer.from(dataUrl.split(',')[1], 'base64'));
  await gen.close();
}

async function openNode() {
  await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('每 2 周产检') >= 0;
    })[0];
    if (hit) {
      const b = hit.querySelector('.tl__body');
      if (b) b.click();
    }
  });
  await sleep(420);
}

async function closeSheet() {
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(320);
}

try {
  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(500);

  /* ---------- 0. 库升级：files 表要真的建出来 ---------- */
  const stores = await page.evaluate(function () {
    return new Promise(function (resolve) {
      const req = indexedDB.open('nurture');
      req.onsuccess = function () {
        const db = req.result;
        const names = Array.prototype.slice.call(db.objectStoreNames);
        const ver = db.version;
        db.close();
        resolve({ names: names, ver: ver });
      };
      req.onerror = function () {
        resolve({ names: [], ver: 0 });
      };
    });
  });
  check('IndexedDB 升到 v2', stores.ver >= 2, 'v' + stores.ver);
  check('建出 files 表', stores.names.indexOf('files') >= 0, stores.names.join(','));
  check('老表没被清掉', stores.names.indexOf('events') >= 0 && stores.names.indexOf('profile') >= 0);

  /* ---------- 1. 节点里有照片区，空态不摆缩略图 ---------- */
  await openNode();
  const addBtn = await page.$('.sheet [data-photo-add]');
  check('节点弹层里有「添加」入口', !!addBtn);
  const emptyTxt = await page.evaluate(function () {
    const el = document.querySelector('.sheet');
    return el ? String(el.innerText) : '';
  });
  check('空态给出「拍下来跟着节点存」的说明', emptyTxt.indexOf('拍下来') >= 0);
  /* 这条原先是「明说照片只在本机」——照片后来改成了存云端（换机可看），
     那句话按现在的实现已经是错的，断言跟着改成现在真正给出的承诺：
     换手机登录同一个账号能看见。 */
  check('明说照片会跟着账号走（换手机能看见）', emptyTxt.indexOf('换手机登录同一个账号') >= 0);
  const thumbs0 = await page.$$eval('.sheet .photo-cell__box img', function (n) {
    return n.length;
  });
  check('空态没有缩略图', thumbs0 === 0, thumbs0 + ' 张');
  await page.screenshot({ path: OUT + 'photo-empty.png', fullPage: false });

  /* ---------- 2. 传一张 ---------- */
  const input = await page.$('.sheet input.photo-input');
  check('有可用的文件输入', !!input);
  await input.uploadFile(JPG);
  await sleep(2200);

  const after = await page.evaluate(function () {
    const msg = document.querySelector('.sheet [data-photo-msg]');
    const imgs = Array.prototype.slice.call(document.querySelectorAll('.sheet .photo-cell__box img'));
    return {
      msg: msg ? String(msg.innerText) : '',
      imgs: imgs.length,
      natW: imgs.length ? imgs[0].naturalWidth : 0,
    };
  });
  check('提示已存 1 张', after.msg.indexOf('已存 1 张') >= 0, after.msg);
  check('出现 1 个缩略图', after.imgs === 1, after.imgs + ' 张');
  check('缩略图真的有像素（不是空 img）', after.natW > 0, 'naturalWidth=' + after.natW);
  await page.screenshot({ path: OUT + 'photo-one.png', fullPage: false });

  /* ---------- 3. 压到 1600 长边、体积被压下来 ---------- */
  await page.evaluate(function () {
    const b = document.querySelector('.sheet .photo-cell');
    if (b) b.click();
  });
  await sleep(500);
  const view = await page.evaluate(function () {
    const top = document.querySelector('.photo-modal');
    const img = top ? top.querySelector('.photo-modal__stage img') : null;
    return {
      hasImg: !!img,
      natW: img ? img.naturalWidth : 0,
      natH: img ? img.naturalHeight : 0,
      text: top ? String(top.innerText) : '',
      overflowsViewport: img ? img.getBoundingClientRect().bottom > window.innerHeight + 1 : true,
    };
  });
  check('点缩略图打开大图', view.hasImg);
  check('大图不受弹层干扰，占满屏（不是叠两层弹层）', !view.overflowsViewport);
  check('长边压到 1600', Math.max(view.natW, view.natH) === 1600, view.natW + '×' + view.natH);
  const kb = (view.text.match(/(\d+) KB/) || [])[1];
  check('压缩后体积在 1 MB 以内', !!kb && Number(kb) < 1024, kb ? kb + ' KB' : '未显示体积');
  const dl = await page.evaluate(function () {
    const top = document.querySelector('.photo-modal');
    const a = top ? top.querySelector('a[download]') : null;
    return a ? { href: a.getAttribute('href') || '', name: a.getAttribute('download') || '' } : null;
  });
  check('给得出「存到相册」的下载链接', !!dl && dl.href.indexOf('blob:') === 0, dl ? dl.name : '无');
  await page.screenshot({ path: OUT + 'photo-view.png', fullPage: false });

  /* 大图按 Esc 能关（桌面端够不着右上角的叉时用） */
  await page.keyboard.press('Escape');
  await sleep(260);
  const escClosed = await page.evaluate(function () {
    return !document.querySelector('.photo-modal');
  });
  check('Esc 关闭大图', escClosed);
  await page.evaluate(function () {
    const b = document.querySelector('.sheet .photo-cell');
    if (b) b.click();
  });
  await sleep(320);
  await page.evaluate(function () {
    const b = document.querySelector('.photo-modal__close');
    if (b) b.click();
  });
  await sleep(260);

  /* ---------- 4. 关掉再进来还在（真的落库了，不是内存态） ---------- */
  await closeSheet();
  await sleep(200);
  const badge = await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('每 2 周产检') >= 0;
    })[0];
    return hit ? String(hit.innerText) : '';
  });
  check('时间轴行标出「1 张报告单」', badge.indexOf('1 张报告单') >= 0, badge.split('\n').join(' | ').slice(0, 60));

  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(600);
  const kept = await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('每 2 周产检') >= 0;
    })[0];
    return hit ? String(hit.innerText) : '';
  });
  check('刷新后角标还在（写入过库）', kept.indexOf('1 张报告单') >= 0, kept.split('\n').join(' | ').slice(0, 60));
  await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('每 2 周产检') >= 0;
    })[0];
    if (hit) hit.scrollIntoView({ block: 'center' });
  });
  await sleep(260);
  await page.screenshot({ path: OUT + 'photo-badge.png', fullPage: false });

  /* ---------- 5. 删掉：两步确认，删完角标消失 ---------- */
  await openNode();
  await page.evaluate(function () {
    const b = document.querySelector('.sheet .photo-cell');
    if (b) b.click();
  });
  await sleep(400);
  const firstClick = await page.evaluate(function () {
    const top = document.querySelector('.photo-modal');
    if (!top) return '';
    const btns = Array.prototype.slice.call(top.querySelectorAll('.btn'));
    const del = btns.filter(function (b) {
      return String(b.innerText).trim() === '删除';
    })[0];
    if (!del) return '';
    del.click();
    return 'ok';
  });
  check('删除第一次点击只进入确认态', firstClick === 'ok');
  await sleep(250);
  const confirmTxt = await page.evaluate(function () {
    const top = document.querySelector('.photo-modal');
    return top ? String(top.innerText) : '';
  });
  check('第二次要按「确认删除」', confirmTxt.indexOf('确认删除') >= 0);

  await page.evaluate(function () {
    const top = document.querySelector('.photo-modal');
    if (!top) return;
    const btns = Array.prototype.slice.call(top.querySelectorAll('.btn'));
    const del = btns.filter(function (b) {
      return String(b.innerText).trim() === '确认删除';
    })[0];
    if (del) del.click();
  });
  await sleep(600);
  const afterDel = await page.evaluate(function () {
    return {
      modal: document.querySelectorAll('.photo-modal').length,
      thumbs: document.querySelectorAll('.sheet .photo-cell__box img').length,
    };
  });
  check('删完大图收起', afterDel.modal === 0, '剩 ' + afterDel.modal + ' 层');
  check('删完缩略图没了', afterDel.thumbs === 0, afterDel.thumbs + ' 张');

  await closeSheet();
  await sleep(300);
  const badgeGone = await page.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.tl__item'));
    const hit = rows.filter(function (r) {
      return String(r.innerText).indexOf('每 2 周产检') >= 0;
    })[0];
    return hit ? String(hit.innerText) : '';
  });
  check('删完时间轴角标消失', badgeGone.indexOf('张报告单') < 0, badgeGone.split('\n').join(' | ').slice(0, 50));

  /* ---------- 6. 版面 ---------- */
  const layout = await page.evaluate(function () {
    const grid = document.querySelector('.photo-grid');
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      grid: !!grid,
    };
  });
  check('无横向溢出', layout.overflow <= 1, layout.overflow + 'px');

  await openNode();
  const cellH = await page.evaluate(function () {
    const box = document.querySelector('.sheet .photo-cell__box');
    return box ? Math.round(box.getBoundingClientRect().height) : 0;
  });
  check('缩略图触控区够大（>=44px）', cellH >= 44, cellH + 'px');
  await closeSheet();

  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (e) {
  check('脚本执行完成', false, String(e && e.message).slice(0, 160));
} finally {
  try {
    unlinkSync(JPG);
  } catch (e) {
    /* 临时文件删不掉不影响结论 */
  }
  const bad = results.filter(function (r) {
    return !r.ok;
  });
  console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
  await browser.close();
  process.exit(bad.length ? 1 : 0);
}
