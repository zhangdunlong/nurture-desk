#!/usr/bin/env node
/**
 * 「邀请码能设邀请人数」的界面验收（2026-12-12）。
 *
 * 要验的是界面上每一步都真的接上了：
 *   1. 「生成新的」先问人数，默认 3 人，加减与快捷值都能改
 *   2. 生成时把 maxUses 发到服务端（不是页面上算完就完）
 *   3. 清单上每张码写清「还能邀请 N 人」
 *   4. 发出去之后还能改名额，且减不到已用人数以下
 *   5. 用满的码归到「已完成」，不是消失
 *
 * 全程拦截 /api/*，不碰手机上那份真实数据。
 * 用法：先 npm run build && npm run preview，再 node scripts/regcode-ui-check.mjs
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

const USER = { username: 'demo', displayName: '爸爸', role: 'owner', createdAt: '2026-12-01', lastSeenAt: '2026-12-12T09:00:00Z' };
const MEMBER = { username: 'pa', displayName: '妈妈', role: 'member', createdAt: '2026-12-05', lastSeenAt: '2026-12-11T09:00:00Z' };
const HH = { id: '', name: '演示的家', code: 'ABC123', createdAt: '2026-12-01', members: [USER, MEMBER], isHost: true };
const STATE = {
  format: 'nurture-desk-state',
  schemaVersion: 1,
  profile: { lmp: '2026-06-06', eddSource: 'lmp' },
  events: [],
  updatedAt: '2026-12-12T00:00:00Z',
};

/* 服务端那张表：一张已用满（验「已完成」分组），一张 3 人码还在用 */
let CODES = [
  { code: 'AAA22222', createdAt: '2026-12-01T10:00:00Z', used: true, usedBy: 'pa', usedAt: '2026-12-05T10:00:00Z', maxUses: 1, usedCount: 1, usedNames: ['pa'], remaining: 0, kind: 'family' },
  { code: 'BBB33333', createdAt: '2026-12-10T10:00:00Z', used: false, usedBy: '', usedAt: '', maxUses: 3, usedCount: 0, usedNames: [], remaining: 3, kind: 'family' },
];

const posted = { newCode: null, setCode: null, setCount: 0 };
let newSeq = 0;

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

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate(function () {
    localStorage.setItem('nd_token', 'tok-demo');
  });
  await page.setRequestInterception(true);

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
      json({ authRequired: true, hasUsers: true, user: USER, household: HH });
      return;
    }
    if (p === 'auth/me') {
      json({ ok: true, user: USER, household: HH });
      return;
    }
    if (p === 'household') {
      json({ ok: true, household: HH });
      return;
    }
    if (p === 'state') {
      json(STATE);
      return;
    }
    if (p === 'regcodes') {
      json({ ok: true, codes: CODES, isHost: true });
      return;
    }
    if (p === 'regcodes/new') {
      const body = JSON.parse(req.postData() || '{}');
      posted.newCode = body;
      newSeq += 1;
      const code = 'NEW' + String(newSeq).padStart(5, '0');
      const n = Number(body.maxUses) || 1;
      CODES = CODES.concat([
        { code: code, createdAt: new Date().toISOString(), used: false, usedBy: '', usedAt: '', maxUses: n, usedCount: 0, usedNames: [], remaining: n, kind: body.kind || 'family' },
      ]);
      json({ ok: true, code: code, kind: body.kind || 'family', maxUses: n });
      return;
    }
    if (p === 'regcodes/set') {
      const body = JSON.parse(req.postData() || '{}');
      posted.setCode = body;
      posted.setCount += 1;
      const n = Number(body.maxUses) || 1;
      CODES = CODES.map(function (c) {
        if (c.code !== body.code) return c;
        return { ...c, maxUses: n, remaining: Math.max(0, n - c.usedCount), used: c.usedCount >= n };
      });
      const cur = CODES.filter(function (c) {
        return c.code === body.code;
      })[0];
      json({ ok: true, code: body.code, maxUses: n, usedCount: cur.usedCount, remaining: cur.remaining });
      return;
    }
    json({ ok: true });
  });

  await page.goto(BASE + '#/coop', { waitUntil: 'networkidle2', timeout: 30000 });
  await sleep(1500);

  check('进到双亲协作页', await page.evaluate(function () {
    return !!document.querySelector('.page--coop');
  }));

  const rows = await page.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('[data-regcopy]')).map(function (b) {
      return b.getAttribute('data-regcopy');
    });
  });
  check('只列还有名额的码（用满的不占位）', rows.length === 1 && rows[0] === 'BBB33333', rows.join(','));

  const subTexts = await page.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.coop__code-row .row__sub')).map(function (s) {
      return String(s.innerText || '');
    });
  });
  check('行上写清还能邀请几人', subTexts.length === 1 && subTexts[0].indexOf('还能邀请 3 人') >= 0, subTexts.join(' | '));

  const headSub = await page.evaluate(function () {
    const el = Array.prototype.slice.call(document.querySelectorAll('.sec-sub')).filter(function (s) {
      return String(s.innerText || '').indexOf('8 位') >= 0;
    })[0];
    return el ? String(el.innerText || '') : '';
  });
  check('小标题按「人」汇总而不是按「张」', headSub.indexOf('还能邀请 3 人') >= 0, headSub);

  const usedText = await page.evaluate(function () {
    const el = document.querySelector('.coop__regcode-used');
    return el ? String(el.innerText || '') : '';
  });
  check(
    '用满的码归到「已完成」并写明是谁用的',
    usedText.indexOf('已完成 1 张') >= 0 && usedText.indexOf('妈妈') >= 0,
    usedText.replace(/\n/g, ' ')
  );

  /* --- 生成新的：先选人数 --- */
  await page.evaluate(function () {
    const b = Array.prototype.slice.call(document.querySelectorAll('.sec-action')).filter(function (x) {
      return String(x.innerText || '').indexOf('生成新的') >= 0;
    })[0];
    if (b) b.click();
  });
  await sleep(600);
  check('点「生成新的」先弹人数选择，不直接生成', await page.evaluate(function () {
    return !!document.querySelector('[data-regnew-go]');
  }));
  const defText = await page.evaluate(function () {
    const el = document.querySelector('[data-regnew-go]');
    return el ? String(el.innerText || '') : '';
  });
  check('弹层默认 3 人', defText.indexOf('3 人') >= 0, defText);

  await page.evaluate(function () {
    document.querySelector('[data-quota-inc]').click();
  });
  await sleep(250);
  let shown = await page.evaluate(function () {
    return String(document.querySelector('[data-quota-val]').innerText || '');
  });
  check('加号能加一人', shown === '4', shown);

  await page.evaluate(function () {
    Array.prototype.slice.call(document.querySelectorAll('[data-quota-preset]')).filter(function (b) {
      return b.getAttribute('data-quota-preset') === '1';
    })[0].click();
  });
  await sleep(250);
  shown = await page.evaluate(function () {
    return String(document.querySelector('[data-quota-val]').innerText || '');
  });
  check('快捷值「就 1 人」能选', shown === '1', shown);

  /* 选 5 人再生成，验请求体 */
  await page.evaluate(function () {
    Array.prototype.slice.call(document.querySelectorAll('[data-quota-preset]')).filter(function (b) {
      return b.getAttribute('data-quota-preset') === '5';
    })[0].click();
  });
  await sleep(200);
  await page.evaluate(function () {
    document.querySelector('[data-regnew-go]').click();
  });
  await sleep(1000);
  check('生成时把 maxUses 发给服务端', posted.newCode && posted.newCode.maxUses === 5, JSON.stringify(posted.newCode));
  check('生成的码带上人数出现在清单里', await page.evaluate(function () {
    const sub = Array.prototype.slice.call(document.querySelectorAll('.coop__code-row .row__sub')).map(function (s) {
      return String(s.innerText || '');
    });
    return sub.some(function (t) {
      return t.indexOf('还能邀请 5 人') >= 0;
    });
  }));

  /* --- 改名额：能改，且带对参数 --- */
  await page.evaluate(function () {
    const b = Array.prototype.slice.call(document.querySelectorAll('[data-regquota]')).filter(function (x) {
      return x.getAttribute('data-regquota') === 'NEW00001';
    })[0];
    if (b) b.click();
  });
  await sleep(500);
  check('点「名额」打开设置弹层', await page.evaluate(function () {
    return !!document.querySelector('[data-regquota-save]');
  }));
  const preVal = await page.evaluate(function () {
    const el = document.querySelector('[data-quota-val]');
    return el ? String(el.innerText || '') : '';
  });
  check('弹层里带出当前名额', preVal === '5', preVal);

  await page.evaluate(function () {
    document.querySelector('[data-quota-dec]').click();
  });
  await sleep(200);
  await page.evaluate(function () {
    document.querySelector('[data-regquota-save]').click();
  });
  await sleep(800);
  check(
    '保存名额把 code + maxUses 发给服务端',
    posted.setCode && posted.setCode.code === 'NEW00001' && posted.setCode.maxUses === 4,
    JSON.stringify(posted.setCode)
  );

  /* --- 已用过 1 人的码：减不到 1 以下 --- */
  CODES = CODES.map(function (c) {
    if (c.code !== 'AAA22222') return c;
    return { ...c, maxUses: 2, remaining: 1, used: false };
  });
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(1400);
  await page.evaluate(function () {
    const b = Array.prototype.slice.call(document.querySelectorAll('[data-regquota]')).filter(function (x) {
      return x.getAttribute('data-regquota') === 'AAA22222';
    })[0];
    if (b) b.click();
  });
  await sleep(500);
  /* 这张码已用 1 人、当前名额 2：先减到 1，再确认减不动了 */
  await page.evaluate(function () {
    document.querySelector('[data-quota-dec]').click();
  });
  await sleep(200);
  const decState = await page.evaluate(function () {
    const dec = document.querySelector('[data-quota-dec]');
    return { v: String(document.querySelector('[data-quota-val]').innerText || ''), disabled: Boolean(dec.disabled) };
  });
  check('已用 1 人的码，名额减到 1 就减不动了', decState.v === '1' && decState.disabled, JSON.stringify(decState));
  const hint = await page.evaluate(function () {
    const el = document.querySelector('.field__hint');
    return el ? String(el.innerText || '') : '';
  });
  check('弹层说明写清「不能小于已用人数」', hint.indexOf('不能小于') >= 0, hint);

  await page.screenshot({ path: OUT + 'regcode-quota.png' });
} finally {
  await browser.close();
}

if (errors.length) {
  console.log('\n页面报错：');
  errors.forEach(function (e) {
    console.log('  ' + e);
  });
}
const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length || errors.length ? 1 : 0);
