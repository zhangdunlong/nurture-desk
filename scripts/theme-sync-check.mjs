#!/usr/bin/env node
/**
 * 「主题与背景」多账号 + 不推云端验收（自起临时服务端，跑 dist 产物）。
 *
 * 验的是跨账号与同步边界：
 *   - 发起人 mama 注册 → 设主题（薄荷绿底 + 松绿主色 + 自定义背景图）
 *   - 服务端 /api/state 里不出现任何主题字段或背景图数据（主题只存本机）
 *   - 同一台设备退出换 baba（成员）登录 → 看到的是默认主题、摘要是默认
 *   - baba 设置自己的主题（樱花粉 + 绛紫）→ 刷新后仍是 baba 的
 *   - 再换回 mama 登录 → 恢复成 mama 的底色/主色/背景图
 *   - 本机 IndexedDB 的 theme.users 同时记着 mama 与 baba 两份、互不覆盖
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.THEME_SYNC_PORT || '8813';
const BASE = 'http://127.0.0.1:' + PORT + '/';
const PW = 'Theme#2026x';
const DATA = path.join(ROOT, '.tmp', 'theme-e2e-' + Date.now());
const IMG = path.join(ROOT, '.tmp', 'theme-bg-test.png');
mkdirSync(DATA, { recursive: true });

if (!existsSync(IMG)) {
  console.log('[fail] 缺少测试图片 .tmp/theme-bg-test.png（先跑 scripts/theme-check.mjs 会生成）');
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
  await sleep(70);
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

async function openSheet() {
  await page.evaluate(function () {
    const b = document.querySelector('[data-theme-open]');
    if (b) b.scrollIntoView({ block: 'center' });
  });
  await page.evaluate(function () {
    const b = document.querySelector('[data-theme-open]');
    if (b) b.click();
  });
  await page.waitForSelector('[data-theme-sheet]', { timeout: 8000 });
  await sleep(440);
}

async function closeSheet() {
  await page.keyboard.press('Escape');
  await page.waitForFunction(function () {
    return !document.querySelector('[data-theme-sheet]');
  }, { timeout: 4000 });
  await sleep(340);
}

async function click(sel) {
  await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (el) el.click();
  }, sel);
  await sleep(260);
}

async function summary() {
  return page.evaluate(function () {
    const el = document.querySelector('[data-theme-summary]');
    return el ? String(el.innerText).trim() : '';
  });
}

async function look() {
  return page.evaluate(function () {
    const h = document.documentElement;
    return {
      attr: h.getAttribute('data-theme'),
      img: h.getAttribute('data-theme-img'),
      bg: h.style.getPropertyValue('--bg'),
      primary: h.style.getPropertyValue('--primary'),
      imgLen: h.style.getPropertyValue('--theme-img').length,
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
          const g = db.transaction('kv', 'readonly').objectStore('kv').get('theme');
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

  /* 2. mama 设主题：薄荷绿 + 松绿 + 背景图 */
  await visit('#/me');
  check('mama 初始摘要为默认', (await summary()) === '暖白 · 暖橙 · 无背景图', await summary());
  await openSheet();
  await click('[data-theme-bg="mint"]');
  await click('[data-theme-accent="forest"]');
  const fi = await page.$('[data-theme-img-input]');
  await fi.uploadFile(IMG);
  await page.waitForSelector('html[data-theme-img="1"]', { timeout: 15000 });
  await sleep(450);
  await closeSheet();
  const mamaLook = await look();
  check(
    'mama 主题生效（薄荷绿/松绿/背景图）',
    mamaLook.bg === '#eef7f1' && mamaLook.primary === '#2f6b4f' && mamaLook.img === '1' && mamaLook.imgLen > 500,
    JSON.stringify(mamaLook)
  );
  check('mama 摘要更新', (await summary()) === '薄荷绿 · 松绿 · 自定义背景图', await summary());

  /* 3. 主题不进 /api/state */
  await sleep(700);
  const st = await api('/api/state', { token: ownerToken });
  const stStr = JSON.stringify(st.json || {});
  check('服务端 /api/state 里没有主题字段', stStr.indexOf('"theme"') < 0 && stStr.indexOf('themeColor') < 0, 'len=' + stStr.length);
  check('服务端 /api/state 里没有背景图数据或主题色值', stStr.indexOf('data:image') < 0 && stStr.indexOf('#eef7f1') < 0 && stStr.indexOf('#2f6b4f') < 0 && stStr.indexOf('"mint"') < 0 && stStr.indexOf('"forest"') < 0);
  check(
    '服务端 ui 仍只有家庭成员与角色（没多出主题字段）',
    st.json && st.json.ui && Object.keys(st.json.ui).sort().join(',') === 'family,users',
    st.json && st.json.ui ? Object.keys(st.json.ui).sort().join(',') : '无 ui'
  );

  /* 4. 同一设备换 baba 注册登录：默认主题，不串 mama 的 */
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
    'baba 在这台设备上看到的是默认主题（不串 mama 的）',
    babaInit.attr === 'default' && babaInit.img === null && babaInit.bg === '' && babaInit.primary === '' && (await summary()) === '暖白 · 暖橙 · 无背景图',
    JSON.stringify(babaInit) + ' / ' + (await summary())
  );

  /* 5. baba 设自己的主题：樱花粉 + 绛紫 */
  await openSheet();
  await click('[data-theme-bg="rose"]');
  await click('[data-theme-accent="plum"]');
  await closeSheet();
  check('baba 摘要为 樱花粉 · 绛紫 · 无背景图', (await summary()) === '樱花粉 · 绛紫 · 无背景图', await summary());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitApp();
  await visit('#/me');
  const babaLook = await look();
  check(
    'baba 刷新后仍是自己的主题',
    babaLook.bg === '#fdf1f4' && babaLook.primary === '#7a3f96' && babaLook.img === null && (await summary()) === '樱花粉 · 绛紫 · 无背景图',
    JSON.stringify(babaLook) + ' / ' + (await summary())
  );

  /* 6. 换回 mama：恢复 mama 的主题 */
  await loginAs('mama');
  await visit('#/me');
  const mamaBack = await look();
  check(
    '换回 mama 恢复 mama 的底色/主色/背景图',
    mamaBack.bg === '#eef7f1' && mamaBack.primary === '#2f6b4f' && mamaBack.img === '1' && (await summary()) === '薄荷绿 · 松绿 · 自定义背景图',
    JSON.stringify(mamaBack) + ' / ' + (await summary())
  );

  /* 7. 本机 kv 同时存着两份、互不覆盖 */
  const users = await idbUsers();
  check('本机 IndexedDB theme.users 同时存 mama 与 baba', users.indexOf('mama') >= 0 && users.indexOf('baba') >= 0 && users.length === 2, users.join(','));

  /* 8. 再次确认服务端仍无主题数据 */
  const st2 = await api('/api/state', { token: ownerToken });
  const st2Str = JSON.stringify(st2.json || {});
  check('两账号都设过主题后服务端仍无主题数据', st2Str.indexOf('data:image') < 0 && st2Str.indexOf('"theme"') < 0 && st2Str.indexOf('#fdf1f4') < 0 && st2Str.indexOf('#7a3f96') < 0);

  check('全程无脚本错误', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('运行中断：' + (e && e.message ? e.message : String(e)), false);
}

await browser.close();
srv.kill();

const passed = results.filter(function (r) { return r.ok; }).length;
console.log('\n--- 主题多账号与同步边界验收：' + passed + '/' + results.length + ' ---');
process.exit(passed === results.length ? 0 : 1);
