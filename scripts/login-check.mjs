#!/usr/bin/env node
/**
 * 「登录成功后卡死」的复现与验收（2026-12-12）。
 *
 * 现场：新手机上账号密码明明是对的（服务端 sessions.json 里连着 5 次成功记录），
 * 但界面停在「处理中…」/「正在读取本机数据…」不动，用户只能重开。
 * 真因是登录后那一次全量拉取：跨域 + 隧道最坏两条链路各等 20 秒，
 * 而界面上只有一行静止的文字。
 *
 * 这个脚本不碰真实账号：把 /api/* 拦截掉，让 /api/state 延迟 12 秒再回，
 * 于是「慢」这件事被稳定复现出来。要验的是三件事：
 *   1. 登录成功立刻离开登录页（按钮不再写着「处理中…」）
 *   2. 等待期间说的是「正在取你家的记录…」，有转圈，不是死字
 *   3. 6 秒后给得出「先进入」，点了就真能进首页
 *
 * 用法：先起预览（npm run preview），再 node scripts/login-check.mjs
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const OUT = 'shots/';
mkdirSync(OUT, { recursive: true });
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

const USER = { username: 'demo', displayName: '爸爸', role: 'owner', createdAt: '2026-12-01', lastSeenAt: '2026-12-12' };
const HH = { id: '', name: '演示的家', code: 'ABC123', createdAt: '2026-12-01', members: [USER] };
const STATE = {
  format: 'nurture-desk-state',
  schemaVersion: 1,
  profile: { lmp: '2026-06-06', eddSource: 'lmp' },
  events: [
    { id: 'e1', type: 'metric', at: '2026-12-01', payload: { kind: 'weight', value: 60.2, unit: 'kg' } },
    { id: 'e2', type: 'check_fee', at: '2026-12-02', payload: { item: '挂号费', amountFen: 2500, category: '挂号诊疗', pay: '现金', insFen: 0 } },
  ],
  updatedAt: '2026-12-12T00:00:00Z',
};

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

try {
  const page = await browser.newPage();
  page.on('pageerror', function (e) {
    errors.push('pageerror: ' + e.message);
  });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setRequestInterception(true);

  let stateHit = 0;
  page.on('request', function (req) {
    const url = req.url();
    const p = url.indexOf('/api/') >= 0 ? url.split('/api/')[1].split('?')[0] : '';
    if (!p) {
      req.continue();
      return;
    }
    const json = function (body, code) {
      req.respond({ status: code || 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
    };
    if (p === 'auth/status') {
      json({ authRequired: true, hasUsers: true, user: null, household: null });
      return;
    }
    if (p === 'auth/login') {
      json({ ok: true, token: 'tok-demo', user: USER, household: HH });
      return;
    }
    if (p === 'state') {
      stateHit += 1;
      /* 这就是复现：服务端 12 秒后才给。真实链路上跨域 + 隧道也就这个量级。 */
      sleep(12000).then(function () {
        try {
          json(STATE);
        } catch {
          // 页面可能已经关闭
        }
      });
      return;
    }
    json({ ok: true });
  });

  await page.goto(BASE + '#/login', { waitUntil: 'networkidle2', timeout: 30000 });
  await sleep(600);

  const onLogin = await page.evaluate(function () {
    return !!document.querySelector('.login');
  });
  check('进到登录页', onLogin);

  await page.evaluate(function () {
    const setv = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const ins = document.querySelectorAll('.login input');
    setv.call(ins[0], 'demo');
    ins[0].dispatchEvent(new Event('input', { bubbles: true }));
    setv.call(ins[1], 'demo123456');
    ins[1].dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(200);
  await page.evaluate(function () {
    const b = Array.prototype.slice.call(document.querySelectorAll('.login button')).filter(function (x) {
      return String(x.getAttribute('type')) === 'submit' || String(x.innerText || '').indexOf('登录') === 0;
    })[0];
    if (b) b.click();
  });
  await sleep(1200);

  /* 1. 登录页必须已经消失。留着它、按钮还写着「处理中…」就是老毛病。 */
  const after = await page.evaluate(function () {
    const card = document.querySelector('.login');
    const btn = Array.prototype.slice.call(document.querySelectorAll('button')).filter(function (x) {
      return String(x.innerText || '').indexOf('处理中') >= 0;
    })[0];
    return {
      login: !!card,
      busy: !!btn,
      pulling: !!document.querySelector('[data-pulling]'),
      pullingText: String((document.querySelector('.pulling__text') || {}).innerText || '').trim(),
      ring: !!document.querySelector('.pulling__ring'),
      shell: !!document.querySelector('.app-shell'),
      hash: window.location.hash,
    };
  });
  check('登录成功立刻离开登录页', !after.login);
  /* 这一条是那个真 bug 的靶心：token 已经签了，路径却还停在 /login。
     表现出来就是「登录成功后卡死」——数据一回来，登录卡片又原样出现。 */
  check('登录成功会把路径从 /login 挪走', after.hash !== '#/login', after.hash);
  check('按钮不再停在「处理中…」', !after.busy);
  check('等待期间说的是「正在取你家的记录…」', after.pulling && after.pullingText.indexOf('取你家的记录') >= 0, after.pullingText);
  check('等待时有转圈，不是一行死字', after.ring);
  check('已经进了应用外壳（不是白屏）', after.shell);

  /* 2. 6 秒内不该给退路（太快会让人以为「可以不等」，其实马上就回来了） */
  await sleep(2500);
  const early = await page.evaluate(function () {
    return !!document.querySelector('.pulling__skip');
  });
  check('前几秒还没冒出出路按钮', !early);

  /* 3. 熬到 6 秒后必须给得出路。
        这台「新手机」本机没有任何档案，唯一的数据来源是服务端那份，
        所以给的应该是「再试一次」，而不是把人送去建档页。 */
  await sleep(4500);
  const late = await page.evaluate(function () {
    const retry = document.querySelector('.pulling__skip');
    const minor = document.querySelector('.pulling__minor');
    return {
      retry: retry ? String(retry.innerText || '').trim() : '',
      minor: minor ? String(minor.innerText || '').trim() : '',
      setup: !!document.querySelector('.setup'),
    };
  });
  check('超过 6 秒给出「再试一次」', late.retry.indexOf('再试') >= 0, late.retry);
  check('本机没档案时不会把人送去建档页', !late.setup && late.minor.indexOf('本机建档') >= 0, late.minor);
  await page.screenshot({ path: OUT + 'login-pulling.png' });

  /* 4. 点重试要真的再发一次请求，并且数据到了以后自己落到首页 */
  const before = stateHit;
  await page.evaluate(function () {
    const b = document.querySelector('.pulling__skip');
    if (b) b.click();
  });
  await sleep(500);
  check('点「再试一次」会重新拉一次', stateHit > before, before + ' → ' + stateHit);

  let landed = { pulling: true, setup: false, home: false };
  for (let i = 0; i < 60 && landed.pulling; i++) {
    await sleep(500);
    landed = await page.evaluate(function () {
      return {
        pulling: !!document.querySelector('[data-pulling]'),
        setup: !!document.querySelector('.setup'),
        home: !!document.querySelector('.page'),
        text: document.body.innerText.slice(0, 40).replace(/\s+/g, ' '),
      };
    });
  }
  check('数据到手后自己进了首页（没停在等待页）', !landed.pulling && landed.home, landed.text);
  check('没被误导去建档', !landed.setup, landed.text);
  await page.screenshot({ path: OUT + 'login-entered.png' });

  check('服务端那份数据确实被请求过（说明是在等它，不是没发）', stateHit > 0, stateHit + ' 次');
  check('全程没有脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));
} finally {
  await browser.close();
}

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
