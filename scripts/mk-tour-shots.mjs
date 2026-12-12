#!/usr/bin/env node
/**
 * 重新生成「看几眼界面」的四张预览图（public/tour/*.webp）。
 *
 * 为什么要有这个脚本，而不是手工截图：
 *
 * 2026-12-12 主人换新手机时发现，宣传页那四张图里印着他自己的真实数据 ——
 * 「28 周 4 天 / 预产期 2027.02.28 / 75g OGTT 糖耐量筛查 / 12 月 10 日 星期四」。
 * 新设备没登录也能看到这一页，于是他的原话是「不登录新手机带出了我登录用户的信息」。
 * 不是接口漏了，是**素材本身带个人信息**，而且图还是几个月前截的旧界面。
 *
 * 所以：
 *  1. 用一份明确的演示档案（固定的 LMP、编出来的记录），不碰任何真实数据；
 *  2. 每次发布前重跑一次，图跟着界面走，不会再出现「宣传的是老版本」；
 *  3. 输出直接写进 public/tour/，构建时自动带进 dist —— CF Pages 与自建站点都不会漏。
 *
 * 用法（先 npm run build && npm run preview）：
 *   node scripts/mk-tour-shots.mjs
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:5199/';
const OUT = path.join('public', 'tour');
mkdirSync(OUT, { recursive: true });

/** 演示档案：LMP 与真实档案无关，纯为「今天正好 28 周 4 天」这个观感挑的 */
const DEMO_LMP = '2026-05-26';
/** 分娩时间：用来拍月子餐与喂养两页（预产期之后，与孕期两页互不冲突） */
const DEMO_BIRTH = '2026-12-15T09:20';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const shots = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', function (e) {
    console.error('pageerror: ' + e.message);
  });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  /* 断掉 /api/*：预览服务上没有后端，拦掉之后应用直接落到「本机模式」，
     这样建出来的档案是真的 IndexedDB 档案，截图与用户首屏一致。 */
  await page.setRequestInterception(true);
  page.on('request', function (req) {
    if (req.url().indexOf('/api/') >= 0) {
      req.abort();
      return;
    }
    req.continue();
  });

  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 30000 });
  await page.evaluate(function () {
    localStorage.removeItem('nd_token');
    localStorage.removeItem('nd_preview_date');
  });
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise(function (r) {
    setTimeout(r, 900);
  });

  /* 建档：直接用 React 认的那种 setter 写日期 */
  const onSetup = await page.evaluate(function () {
    return !!document.querySelector('.setup');
  });
  if (!onSetup) throw new Error('没有进到建档页，先确认预览服务是刚 build 的产物');

  await page.evaluate(function (lmp) {
    const inp = document.querySelector('.setup input[type="date"]') || document.querySelector('.setup input');
    const setv = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setv.call(inp, lmp);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, DEMO_LMP);
  await new Promise(function (r) {
    setTimeout(r, 300);
  });
  await page.evaluate(function () {
    const b = Array.prototype.slice.call(document.querySelectorAll('.setup button')).filter(function (x) {
      return String(x.innerText || '').indexOf('保存') >= 0;
    })[0];
    if (b) b.click();
  });
  await new Promise(function (r) {
    setTimeout(r, 1200);
  });

  /* 铺几条编出来的记录：首页与时间轴空着不好看，但这几条必须是中性的 */
  await page.evaluate(function () {
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open('nurture');
      req.onsuccess = function () {
        const db = req.result;
        const tx = db.transaction('events', 'readwrite');
        const st = tx.objectStore('events');
        const now = new Date().toISOString();
        const rows = [
          ['demo-w1', 'metric', '2026-12-09', { kind: 'weight', value: 58.6, unit: 'kg' }],
          ['demo-bp1', 'metric', '2026-12-11', { kind: 'bp', sys: 112, dia: 68 }],
          ['demo-k1', 'metric', '2026-12-11', { kind: 'kick', count: 10 }],
          ['demo-t1', 'todo', '2026-12-18', { title: '下次产检：B 超估重' }],
          ['demo-n1', 'symptom', '2026-12-10', { text: '晚上偶尔腰酸' }],
          /* 月子餐页没有「点一下就出来」的按钮 —— 它读的是最新一条 meal_plan 事件。
             不铺这条，拍到的就是「先定一份计划」的空白表单，不像在用的界面。
             起始日必须 <= 预览日（12.20），否则页面会说「计划尚未开始」。 */
          ['demo-mp1', 'meal_plan', '2026-12-15', { startDate: '2026-12-15', days: 42, delivery: 'vaginal', avoid: [], conditions: [], seed: 7 }],
        ];
        rows.forEach(function (r) {
          st.put({
            id: r[0],
            type: r[1],
            at: r[2],
            payload: r[3],
            source: 'manual',
            createdAt: now,
            updatedAt: now,
            deviceId: 'demo',
          });
        });
        tx.oncomplete = function () {
          resolve(true);
        };
        tx.onerror = function () {
          reject(tx.error);
        };
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
  });

  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise(function (r) {
    setTimeout(r, 1200);
  });

  async function shot(name, hash, waitSel, before) {
    await page.evaluate(function (h) {
      window.location.hash = h;
    }, hash);
    if (before) {
      await page.evaluate(before);
      await page.reload({ waitUntil: 'networkidle2' });
    }
    await new Promise(function (r) {
      setTimeout(r, 1400);
    });
    const ok = await page.evaluate(function (sel) {
      return !!document.querySelector(sel);
    }, waitSel);
    if (!ok) throw new Error('第 ' + name + ' 张：没等到 ' + waitSel);
    const file = path.join(OUT, name);
    await page.screenshot({ path: file, type: 'webp', quality: 82 });
    shots.push(name + ' ← ' + hash + (before ? '（含预先设置）' : ''));
    console.log('  OK   ' + name);
  }

  /* 孕期两页：不要预览日期，就是「今天」的界面 */
  await shot('01-home.webp', '#/', '[data-babynow]');
  await shot('02-timeline.webp', '#/timeline', '.page');

  /* 产后两页：先补一条分娩记录，再把「今天」挪到产后，
     走的是应用自己的预览机制（localStorage 的 nd_preview_date），
     与用户点「预览」看到的东西完全一致。 */
  await page.evaluate(function (bornAt) {
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open('nurture');
      req.onsuccess = function () {
        const db = req.result;
        const tx = db.transaction('profile', 'readwrite');
        const st = tx.objectStore('profile');
        const g = st.get('main');
        g.onsuccess = function () {
          const rec = g.result || { key: 'main', value: {} };
          rec.value = Object.assign({}, rec.value, {
            birth: { at: bornAt, mode: 'vaginal', babyWeightG: 3250, gaWeeks: 39 },
            nbBirth: { bornAt: bornAt, birthWeightG: 3250, deliveryMode: 'vaginal' },
          });
          st.put(rec);
        };
        tx.oncomplete = function () {
          resolve(true);
        };
        tx.onerror = function () {
          reject(tx.error);
        };
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
  }, DEMO_BIRTH);

  /* 月子餐：计划在上面事件块里已经铺好了，这里只剩把「今天」挪到产后第 6 天 */
  await shot('03-meal.webp', '#/meal', '.page', function () {
    localStorage.setItem('nd_preview_date', '2026-12-20');
  });
  await shot('04-feed.webp', '#/nb', '.page', function () {
    localStorage.setItem('nd_preview_date', '2026-12-18');
  });

  /* 收尾：把演示痕迹留在浏览器里没有意义，清掉以免下次跑出奇怪状态 */
  await page.evaluate(function () {
    localStorage.removeItem('nd_preview_date');
  });
} finally {
  await browser.close();
}

/* 干净重来时用：node scripts/mk-tour-shots.mjs --clean 会在跑之前删掉旧图 */
if (process.argv.includes('--clean')) {
  ['01-home.webp', '02-timeline.webp', '03-meal.webp', '04-feed.webp'].forEach(function (f) {
    try {
      rmSync(path.join(OUT, f));
    } catch {
      // 不存在就算了
    }
  });
}

console.log('\n写出 ' + shots.length + ' 张到 ' + OUT + '/');
