#!/usr/bin/env node
/**
 * 「名称与图标」（品牌自定义）多账号 + 不推云端验收（自起临时服务端，跑 dist 产物）。
 *
 * 验的是跨账号与同步边界：
 *   - 发起人 mama 注册 → 设名称「妈妈的家」+ 自定义图标
 *   - 服务端 /api/state 里不出现任何 brand 字段、名称或图标数据（只存本机）
 *   - 同一台设备退出换 baba（成员）注册登录 → 看到默认名称与「育」字块
 *   - baba 设自己的品牌（爸爸的家，无图标）→ 刷新后仍是 baba 的
 *   - 再换回 mama 登录 → 恢复 mama 的名称与图标
 *   - 本机 IndexedDB 的 brand.users 同时记着 mama 与 baba 两份、互不覆盖
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.BRAND_SYNC_PORT || '8814';
const BASE = 'http://127.0.0.1:' + PORT + '/';
const PW = 'Brand#2026x';
const DATA = path.join(ROOT, '.tmp', 'brand-e2e-' + Date.now());
const IMG = path.join(ROOT, '.tmp', 'brand-icon-test.png');
mkdirSync(DATA, { recursive: true });

if (!existsSync(IMG)) {
  console.log('[fail] 缺少测试图片 .tmp/brand-icon-test.png（先跑 scripts/brand-check.mjs 会生成）');
  process.exit(1);
}

const srv = spawn(process.env.PYTHON || 'python', ['deploy/server.py'], {
  cwd: ROOT,
  env: Object.assign({}, process.env, {
    WORKBENCH_PORT: PORT,
    WORKBENCH_DATA: DATA,
    WORKBENCH_ROOT: path.join(ROOT, 'dist'),
    WORKBENCH_STRICT_PORT: '1',
  }),
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stdout.on('data', function () {});
srv.stderr.on('data', function () {});
process.on('exit', function () {
  srv.kill();
});

const results = [];
const errors = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

async function api(p, opts = {}) {
  const res = await fetch(BASE + p.replace(/^\//, ''), {
    method: opts.method || 'GET',
    headers: Object.assign(
      { 'Content-Type': 'application/json' },
      opts.token ? { Authorization: 'Bearer ' + opts.token } : {}
    ),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch (e) {
    json = null;
  }
  return { status: res.status, json: json };
}

{
  const limit = Date.now() + 15000;
  let up = false;
  while (Date.now() < limit) {
    try {
      const r = await fetch(BASE + 'healthz');
      if (r.ok) {
        up = true;
        break;
      }
    } catch (e) {}
    await sleep(200);
  }
  if (!up) {
    console.log('[fail] 临时服务端没起来（端口 ' + PORT + ' 可能被占）');
    process.exit(1);
  }
}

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
  if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0 || t.indexOf('Failed to load resource') >= 0) return;
  errors.push('console: ' + t);
});

async function setInput(sel, value) {
  await page.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) throw new Error('找不到输入框 ' + s);
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    sel,
    value
  );
  await sleep(90);
}

async function clickByText(sel, text) {
  const ok = await page.evaluate(
    function (s, t) {
      const nodes = Array.prototype.slice.call(document.querySelectorAll(s));
      const hit = nodes.filter(function (n) {
        return String(n.innerText || '').replace(/\s+/g, '').indexOf(t.replace(/\s+/g, '')) >= 0;
      })[0];
      if (!hit) return false;
      hit.click();
      return true;
    },
    sel,
    text
  );
  if (!ok) throw new Error('点不到「' + text + '」');
  await sleep(360);
}

async function waitApp() {
  const limit = Date.now() + 25000;
  while (Date.now() < limit) {
    const st = await page.evaluate(function () {
      if (document.querySelector('.setup')) return 'setup';
      const app = document.querySelector('.app');
      if (app && !app.querySelector('[data-pulling]') && app.querySelector('.page')) return 'app';
      const err = document.querySelector('.login .note--danger');
      if (err) return 'err:' + String(err.innerText || '').trim();
      return '';
    });
    if (st === 'app' || st === 'setup') {
      if (st === 'setup') await passGate(page);
      await page.waitForFunction(
        function () {
          const app = document.querySelector('.app');
          return Boolean(app && !app.querySelector('[data-pulling]') && app.querySelector('.page'));
        },
        { timeout: 20000 }
      );
      await sleep(520);
      return;
    }
    if (st.indexOf('err:') === 0) throw new Error('登录/注册失败：' + st.slice(4));
    await sleep(160);
  }
  throw new Error('等待进入应用超时');
}

async function logout() {
  await page.evaluate(function () {
    window.localStorage.removeItem('nd_token');
    window.localStorage.removeItem('nd_mode');
  });
  await page.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.login', { timeout: 12000 });
  await sleep(500);
}

async function loginAs(username) {
  await logout();
  const regCode = await page.$('input[name="regCode"]');
  if (regCode) await clickByText('.login__switch button', '已经有账号');
  await setInput('input[autocomplete="username"]', username);
  await setInput('.login input[type="password"]', PW);
  await page.evaluate(function () {
    const b = document.querySelector('.login form button[type="submit"]');
    if (b) b.click();
  });
  await waitApp();
}

async function visit(hash) {
  await page.evaluate(function (h) {
    window.location.hash = h;
  }, hash);
  await sleep(640);
}

async function openBrandSheet() {
  await page.evaluate(function () {
    const b = document.querySelector('[data-brand-open]');
    if (b) b.scrollIntoView({ block: 'center' });
  });
  await page.evaluate(function () {
    const b = document.querySelector('[data-brand-open]');
    if (b) b.click();
  });
  await page.waitForSelector('[data-brand-sheet]', { timeout: 8000 });
  await sleep(440);
}

async function closeBrandSheet() {
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    function () {
      return !document.querySelector('[data-brand-sheet]');
    },
    { timeout: 4000 }
  );
  await sleep(340);
}

async function summary() {
  return page.evaluate(function () {
    const el = document.querySelector('[data-brand-summary]');
    return el ? String(el.innerText).trim() : '';
  });
}

async function look() {
  return page.evaluate(function () {
    const mark = document.querySelector('.brand-preview__mark');
    return {
      title: document.title,
      previewKind: mark ? mark.getAttribute('data-brand-mark') : '',
      previewImg: mark && mark.querySelector('img') ? mark.querySelector('img').naturalWidth : 0,
    };
  });
}

async function idbUsers() {
  return page.evaluate(function () {
    return new Promise(function (resolve) {
      const req = indexedDB.open('nurture');
      req.onsuccess = function () {
        const db = req.result;
        try {
          const g = db.transaction('kv', 'readonly').objectStore('kv').get('brand');
          g.onsuccess = function () {
            const v = g.result && g.result.value;
            resolve(v && v.users ? Object.keys(v.users) : []);
          };
          g.onerror = function () {
            resolve([]);
          };
        } catch (e) {
          resolve([]);
        }
      };
      req.onerror = function () {
        resolve([]);
      };
    });
  });
}

async function setBrandName(name) {
  await openBrandSheet();
  await setInput('[data-brand-name-input]', name);
  await page.evaluate(function () {
    const b = document.querySelector('[data-brand-name-apply]');
    if (b) b.click();
  });
  await sleep(360);
}

try {
  /* 1. 发起人 mama 注册 */
  await page.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.login', { timeout: 15000 });
  await setInput('input[autocomplete="username"]', 'mama');
  await setInput('input[placeholder^="例如 妈妈"]', '妈妈');
  await setInput('.login input[type="password"]', PW);
  await page.evaluate(function () {
    const b = document.querySelector('.login form button[type="submit"]');
    if (b) b.click();
  });
  await waitApp();
  check('发起人 mama 注册并进入应用', (await page.$('.app')) !== null);

  const lg = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: PW, device: 'node' } });
  const ownerToken = lg.json && lg.json.token;
  const hhCode = lg.json && lg.json.household && lg.json.household.code;
  const rcs = await api('/api/regcodes', { token: ownerToken });
  const rc = ((rcs.json && rcs.json.codes) || []).filter(function (c) {
    return c.remaining > 0 && (c.kind || 'family') === 'family';
  })[0];
  check('取到 mama token / 家庭码 / 注册码', Boolean(ownerToken && hhCode && rc && rc.code));

  /* 2. mama 设名称与图标 */
  await visit('#/me');
  check('mama 初始摘要为默认', (await summary()) === '暖橙育儿台 · 默认图标', await summary());
  await setBrandName('妈妈的家');
  const bImg = await page.$('[data-brand-img-input]');
  await bImg.uploadFile(IMG);
  await page.waitForFunction(
    function () {
      const t = document.querySelector('[data-brand-img-preview]');
      return t && t.tagName === 'IMG' && /^data:image\/jpeg;base64,/.test(t.getAttribute('src') || '');
    },
    { timeout: 12000 }
  );
  await sleep(420);
  await closeBrandSheet();
  check('mama 名称与图标生效', (await summary()) === '妈妈的家 · 自定义图标', await summary());
  check('mama 浏览器标题为「妈妈的家」', (await page.evaluate(function () { return document.title; })) === '妈妈的家');

  /* 3. 品牌不进 /api/state */
  await sleep(700);
  const st = await api('/api/state', { token: ownerToken });
  const stStr = JSON.stringify(st.json || {});
  check(
    '服务端 /api/state 里没有 brand 字段与名称/图标数据',
    stStr.indexOf('"brand"') < 0 && stStr.indexOf('nd_brand') < 0 && stStr.indexOf('data:image') < 0 && stStr.indexOf('妈妈的家') < 0,
    'len=' + stStr.length
  );
  check(
    '服务端 ui 仍只有家庭成员与角色（没多出品牌字段）',
    st.json && st.json.ui && Object.keys(st.json.ui).sort().join(',') === 'family,users',
    st.json && st.json.ui ? Object.keys(st.json.ui).sort().join(',') : '无 ui'
  );

  /* 4. 同一设备换 baba 注册登录：默认品牌，不串 mama 的 */
  await logout();
  await clickByText('.login__switch button', '还没有账号');
  await page.waitForSelector('input[name="regCode"]', { timeout: 5000 });
  await setInput('input[autocomplete="username"]', 'baba');
  await setInput('input[placeholder^="例如 妈妈"]', '爸爸');
  await setInput('.login input[type="password"]', PW);
  await setInput('input[name="regCode"]', rc.code);
  await setInput('input[name="invite"]', hhCode);
  await page.evaluate(function () {
    const b = document.querySelector('.login form button[type="submit"]');
    if (b) b.click();
  });
  await waitApp();
  check('成员 baba 注册并进入应用', (await page.$('.app')) !== null);
  await visit('#/me');
  const babaInit = await look();
  check(
    'baba 在这台设备上看到的是默认名称与「育」字块（不串 mama 的）',
    babaInit.title === '暖橙育儿工作台' && (await summary()) === '暖橙育儿台 · 默认图标',
    babaInit.title + ' / ' + (await summary())
  );

  /* 5. baba 设自己的品牌（只改名称）→ 刷新后仍是 baba 的 */
  await setBrandName('爸爸的家');
  await closeBrandSheet();
  check('baba 摘要为 爸爸的家 · 默认图标', (await summary()) === '爸爸的家 · 默认图标', await summary());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitApp();
  await visit('#/me');
  check(
    'baba 刷新后仍是自己的名称（无图标）',
    (await summary()) === '爸爸的家 · 默认图标' && (await page.evaluate(function () { return document.title; })) === '爸爸的家',
    (await summary()) + ' / ' + (await page.evaluate(function () { return document.title; }))
  );

  /* 6. 换回 mama：恢复 mama 的名称与图标 */
  await loginAs('mama');
  await visit('#/me');
  const mamaBack = await look();
  check(
    '换回 mama 恢复 mama 的名称与图标',
    (await summary()) === '妈妈的家 · 自定义图标' && mamaBack.title === '妈妈的家',
    (await summary()) + ' / ' + mamaBack.title
  );
  await openBrandSheet();
  const mamaMark = await page.evaluate(function () {
    const m = document.querySelector('[data-brand-preview] [data-brand-mark]');
    const img = m ? m.querySelector('img') : null;
    return { kind: m ? m.getAttribute('data-brand-mark') : '', w: img ? img.naturalWidth : 0 };
  });
  check('mama 弹层预览里图标是 256px 自定义图片', mamaMark.kind === 'img' && mamaMark.w === 256, JSON.stringify(mamaMark));
  await closeBrandSheet();

  /* 7. 本机 kv 同时存着两份、互不覆盖 */
  const users = await idbUsers();
  check('本机 IndexedDB brand.users 同时存 mama 与 baba', users.indexOf('mama') >= 0 && users.indexOf('baba') >= 0 && users.length === 2, users.join(','));

  /* 8. 再次确认服务端仍无品牌数据 */
  const st2 = await api('/api/state', { token: ownerToken });
  const st2Str = JSON.stringify(st2.json || {});
  check(
    '两账号都设过品牌后服务端仍无名称/图标数据',
    st2Str.indexOf('data:image') < 0 && st2Str.indexOf('"brand"') < 0 && st2Str.indexOf('妈妈的家') < 0 && st2Str.indexOf('爸爸的家') < 0
  );

  check('全程无脚本错误', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('运行中断：' + (e && e.message ? e.message : String(e)), false);
}

await browser.close();
srv.kill();

const passed = results.filter(function (r) { return r.ok; }).length;
console.log('\n--- 名称与图标多账号与同步边界验收：' + passed + '/' + results.length + ' ---');
process.exit(passed === results.length ? 0 : 1);
