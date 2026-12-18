#!/usr/bin/env node
/**
 * 「主题与布局随账号同步」跨设备 / 跨账号验收（自起临时服务端，跑 dist 产物）。
 *
 * 两套完全独立的浏览器数据（互不共享 IndexedDB / localStorage）：
 *   - 手机 A：注册 mama（发起人）→ 设主题（薄荷绿 + 松绿 + 自定义背景图）
 *             → 布局里隐藏「八字取名」→ 服务端按账号存下，GET 只回自己那份
 *   - 手机 A 换 baba（成员）注册 → 看到默认主题、默认布局
 *             → baba 设自己的主题（樱花粉 + 绛紫）→ 两账号并存互不覆盖
 *   - 电脑 B（全新设备）登录 mama → 主题、背景图、布局（隐藏项）全带过来
 *   - 电脑 B 换 baba → 带上 baba 自己的主题，布局仍是默认
 *   - 电脑 B 上 baba 换成天青 → 刷新后仍在；服务端同步更新
 *   - 电脑 B 切回 mama → 恢复薄荷绿/松绿/背景图
 *   - 电脑 B 上 mama 点「恢复默认」→ 服务端留带时间戳的空条目（墓碑）
 *             → 手机 A 换回 mama 同步到默认（旧的本地主题被墓碑压过），布局仍隐藏
 *   - 电脑 B 换 baba → 仍是天青 · 绛紫（没被 mama 恢复默认冲掉）
 *   - 电脑 B 本机 IndexedDB 同时记着 mama（空墓碑）与 baba（天青）
 *   - 捕获实际 POST，换登、手动同步、恢复默认都不能夹带其他账号的主题或图
 *   - 成员转为 viewer 后改主题只落本机，手动同步也只拉不推
 *   - 名称与图标（brand）继续不推云端（state 里无 brand / nd_brand）
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.THEME_SYNC_PORT || '8813';
const BASE = 'http://127.0.0.1:' + PORT + '/';
const PW = 'Theme#2026x';
const DATA = path.join(ROOT, '.tmp', 'theme-e2e-' + Date.now());
const IMG = path.join(ROOT, '.tmp', 'theme-sync-bg.png');
mkdirSync(DATA, { recursive: true });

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
const accounts = new WeakMap();
const posts = [];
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

function readStateFile() {
  const cands = [path.join(DATA, 'state.json')];
  const hh = path.join(DATA, 'hh');
  if (existsSync(hh)) {
    const dirs = readdirSync(hh);
    for (let i = 0; i < dirs.length; i++) cands.push(path.join(hh, dirs[i], 'state.json'));
  }
  for (let i = 0; i < cands.length; i++) {
    if (!existsSync(cands[i])) continue;
    try {
      return { file: cands[i], doc: JSON.parse(readFileSync(cands[i], 'utf8')) };
    } catch (e) {}
  }
  return null;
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

let browserA = null;
let browserB = null;

/* ---------------- 页面级帮助函数（都显式传 page，两个浏览器各用各的） ---------------- */

function watch(p, tag) {
  // 服务端会过滤非本人条目，所以必须在出站时检查。只记录合成账号、大小和字段摘要。
  p.on('request', function (req) {
    if (req.method() !== 'POST' || new URL(req.url()).pathname !== '/api/state') return;
    const raw = req.postData();
    if (!raw || !req.url().startsWith(BASE)) {
      errors.push(tag + ' 状态推送未能在本地捕获');
      return;
    }
    const body = JSON.parse(raw);
    const users = (body.theme && body.theme.users) || {};
    const who = accounts.get(p);
    const own = users[who] || {};
    posts.push({
      who, hasTheme: 'theme' in body, keys: Object.keys(users).join(','),
      bg: own.bg, stamp: own.updatedAt, image: (own.image || '').length,
      anyImage: raw.includes('data:image/'), bytes: Buffer.byteLength(raw),
    });
  });
  p.on('pageerror', function (e) {
    errors.push(tag + ' pageerror: ' + e.message);
  });
  p.on('console', function (m) {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0 || t.indexOf('Failed to load resource') >= 0) return;
    errors.push(tag + ' console: ' + t);
  });
}

async function setInput(p, sel, value) {
  await p.evaluate(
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

async function clickByText(p, sel, text) {
  const ok = await p.evaluate(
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

async function submitLogin(p, username) {
  accounts.set(p, username);
  await p.evaluate(function () {
    const b = document.querySelector('.login form button[type="submit"]');
    if (b) b.click();
  });
}

async function waitApp(p) {
  const limit = Date.now() + 25000;
  while (Date.now() < limit) {
    const st = await p.evaluate(function () {
      if (document.querySelector('.setup')) return 'setup';
      const app = document.querySelector('.app');
      if (app && !app.querySelector('[data-pulling]') && app.querySelector('.page')) return 'app';
      const err = document.querySelector('.login .note--danger');
      if (err) return 'err:' + String(err.innerText || '').trim();
      return '';
    });
    if (st === 'app' || st === 'setup') {
      if (st === 'setup') await passGate(p);
      await p.waitForFunction(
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

async function logout(p) {
  await p.evaluate(function () {
    window.localStorage.removeItem('nd_token');
    window.localStorage.removeItem('nd_mode');
  });
  await p.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.login', { timeout: 12000 });
  await sleep(500);
}

async function loginAs(p, username) {
  await logout(p);
  const regCode = await p.$('input[name="regCode"]');
  if (regCode) await clickByText(p, '.login__switch button', '已经有账号');
  await setInput(p, 'input[autocomplete="username"]', username);
  await setInput(p, '.login input[type="password"]', PW);
  await submitLogin(p, username);
  await waitApp(p);
}

async function visit(p, hash) {
  await p.evaluate(function (h) {
    window.location.hash = h;
  }, hash);
  await sleep(640);
}

async function openTheme(p) {
  await p.evaluate(function () {
    const b = document.querySelector('[data-theme-open]');
    if (b) {
      b.scrollIntoView({ block: 'center' });
      b.click();
    }
  });
  await p.waitForSelector('[data-theme-sheet]', { timeout: 8000 });
  await sleep(440);
}

async function openLayout(p) {
  await p.evaluate(function () {
    const b = document.querySelector('[data-layout-open]');
    if (b) {
      b.scrollIntoView({ block: 'center' });
      b.click();
    }
  });
  await p.waitForSelector('.sheet .layout-set', { timeout: 8000 });
  await sleep(400);
}

async function closeSheet(p) {
  await p.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(360);
  await p
    .waitForFunction(
      function () {
        return !document.querySelector('[data-theme-sheet]') && !document.querySelector('.layout-set');
      },
      { timeout: 4000 }
    )
    .catch(function () {});
  await sleep(200);
}

async function click(p, sel) {
  await p.evaluate(function (s) {
    const el = document.querySelector(s);
    if (el) el.click();
  }, sel);
  await sleep(280);
}

async function summary(p) {
  return p.evaluate(function () {
    const el = document.querySelector('[data-theme-summary]');
    return el ? String(el.innerText).trim() : '';
  });
}

async function waitSummary(p, expected, ms) {
  const limit = Date.now() + (ms || 7000);
  let last = '';
  while (Date.now() < limit) {
    last = await summary(p);
    if (last === expected) return last;
    await sleep(150);
  }
  return last;
}

async function look(p) {
  return p.evaluate(function () {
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

async function waitLook(p, pred, ms) {
  const limit = Date.now() + (ms || 12000);
  let last = null;
  while (Date.now() < limit) {
    last = await look(p);
    if (pred(last)) return last;
    await sleep(150);
  }
  return last;
}

async function layoutRow(p, id) {
  return p.evaluate(function (i) {
    const r = document.querySelector('.layout-row[data-layout-id="' + i + '"]');
    if (!r) return null;
    return {
      on: r.getAttribute('data-layout-on'),
      off: r.className.indexOf('layout-row--off') >= 0,
      title: r.querySelector('.layout-row__title') ? String(r.querySelector('.layout-row__title').innerText).trim() : '',
    };
  }, id);
}

async function idbThemeUsers(p) {
  return p.evaluate(function () {
    return new Promise(function (resolve) {
      const req = indexedDB.open('nurture');
      req.onsuccess = function () {
        const db = req.result;
        try {
          const g = db.transaction('kv', 'readonly').objectStore('kv').get('theme');
          g.onsuccess = function () {
            const rec = g.result;
            const v = rec && rec.value;
            resolve(v && v.users ? v.users : null);
          };
          g.onerror = function () {
            resolve(null);
          };
        } catch (e) {
          resolve(null);
        }
      };
      req.onerror = function () {
        resolve(null);
      };
    });
  });
}

async function waitThemeOnServer(token, pred, ms) {
  const limit = Date.now() + (ms || 9000);
  let last = null;
  while (Date.now() < limit) {
    const r = await api('/api/state', { token: token });
    if (r.status === 200 && r.json) {
      last = r.json;
      const users = (r.json.theme && r.json.theme.users) || {};
      if (pred(users, r.json)) return r.json;
    }
    await sleep(220);
  }
  return last;
}

async function waitUiOnServer(token, pred, ms) {
  const limit = Date.now() + (ms || 9000);
  let last = null;
  while (Date.now() < limit) {
    const r = await api('/api/state', { token: token });
    if (r.status === 200 && r.json) {
      last = r.json;
      const ui = r.json.ui || {};
      if (pred(ui, r.json)) return r.json;
    }
    await sleep(220);
  }
  return last;
}

try {
  /* 先生成一张测试背景图（渐变 + 圆点，1200 内会压成 JPG） */
  const imgPage = await (async function () {
    browserA = await puppeteer.launch({
      executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      headless: true,
      args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
    });
    return browserA.newPage();
  })();
  await imgPage.goto('about:blank');
  const dataUrl = await imgPage.evaluate(function () {
    const c = document.createElement('canvas');
    c.width = 1000;
    c.height = 700;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 1000, 700);
    grad.addColorStop(0, '#f6c9a8');
    grad.addColorStop(0.5, '#e9a178');
    grad.addColorStop(1, '#9fc5b5');
    g.fillStyle = grad;
    g.fillRect(0, 0, 1000, 700);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    for (let i = 0; i < 40; i++) {
      g.beginPath();
      g.arc((i * 97) % 1000, (i * 53) % 700, 16 + (i % 7) * 8, 0, Math.PI * 2);
      g.fill();
    }
    return c.toDataURL('image/png');
  });
  await imgPage.close();
  writeFileSync(IMG, Buffer.from(String(dataUrl).split(',')[1], 'base64'));

  /* 手机 A（390×844）与电脑 B（1280×900）各起一个独立浏览器 */
  const pageA = await browserA.newPage();
  await pageA.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(pageA, '手机A');

  browserB = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
  });
  const pageB = await browserB.newPage();
  await pageB.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  watch(pageB, '电脑B');

  /* ---------- 1. 手机 A 注册 mama（发起人） ---------- */
  await pageA.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await pageA.waitForSelector('.login', { timeout: 15000 });
  await setInput(pageA, 'input[autocomplete="username"]', 'mama');
  await setInput(pageA, 'input[placeholder^="例如 妈妈"]', '妈妈');
  await setInput(pageA, '.login input[type="password"]', PW);
  await submitLogin(pageA, 'mama');
  await waitApp(pageA);
  check('手机 A 注册发起人 mama 并进入应用', (await pageA.$('.app')) !== null);

  const lg = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: PW, device: 'node' } });
  const ownerToken = lg.json && lg.json.token;
  const hhCode = lg.json && lg.json.household && lg.json.household.code;
  const rcs = await api('/api/regcodes', { token: ownerToken });
  const rc = ((rcs.json && rcs.json.codes) || []).filter(function (c) {
    return c.remaining > 0 && (c.kind || 'family') === 'family';
  })[0];
  check('取到 mama token / 家庭码 / 注册码', Boolean(ownerToken && hhCode && rc && rc.code));

  /* ---------- 2. 手机 A 上 mama 设主题 + 隐藏一个入口 ---------- */
  await visit(pageA, '#/me');
  check('mama 初始摘要为默认', (await summary(pageA)) === '暖白 · 暖橙 · 无背景图', await summary(pageA));
  await openTheme(pageA);
  const noteText = await pageA.evaluate(function () {
    const n = document.querySelector('[data-theme-sheet]');
    return n ? String(n.innerText || '') : '';
  });
  check(
    '主题弹层说明已改为「跟着账号同步」（不再说不占云同步）',
    noteText.indexOf('跟着账号同步') >= 0 && noteText.indexOf('不占云同步') < 0,
    noteText.replace(/\s+/g, ' ').slice(-90)
  );
  await click(pageA, '[data-theme-bg="mint"]');
  await click(pageA, '[data-theme-accent="forest"]');
  const fi = await pageA.$('[data-theme-img-input]');
  await fi.uploadFile(IMG);
  await pageA.waitForSelector('html[data-theme-img="1"]', { timeout: 15000 });
  await sleep(450);
  await closeSheet(pageA);
  const mamaLook = await look(pageA);
  check(
    '手机 A 上 mama 主题生效（薄荷绿/松绿/背景图）',
    mamaLook.bg === '#eef7f1' && mamaLook.primary === '#2f6b4f' && mamaLook.img === '1' && mamaLook.imgLen > 500,
    JSON.stringify(mamaLook)
  );
  check('mama 摘要更新', (await summary(pageA)) === '薄荷绿 · 松绿 · 自定义背景图', await summary(pageA));

  await openLayout(pageA);
  await pageA.evaluate(function () {
    const t = document.querySelector('[data-layout-toggle="name"]');
    if (t) t.click();
  });
  await sleep(450);
  const aNameHidden = await layoutRow(pageA, 'name');
  check('手机 A 上 mama 把「八字取名」入口隐藏', aNameHidden && aNameHidden.on === '0' && aNameHidden.off, JSON.stringify(aNameHidden));
  await closeSheet(pageA);

  /* ---------- 3. 服务端：主题按账号存下、布局覆盖写进自己条目 ---------- */
  const stTheme = await waitThemeOnServer(ownerToken, function (users) {
    const m = users && users.mama;
    return Boolean(m && m.bg === 'mint' && m.accent === 'forest' && typeof m.image === 'string' && m.image.indexOf('data:image/') === 0 && m.by === 'mama');
  });
  const tm = ((stTheme && stTheme.theme && stTheme.theme.users) || {}).mama || {};
  check(
    '服务端按账号存下 mama 主题（预设 + 压缩背景图 + 时间戳）',
    tm.bg === 'mint' && tm.accent === 'forest' && typeof tm.image === 'string' && tm.image.indexOf('data:image/') === 0 && Boolean(tm.updatedAt),
    JSON.stringify({ bg: tm.bg, accent: tm.accent, imgLen: (tm.image || '').length, updatedAt: tm.updatedAt || '' })
  );
  check(
    '服务端记录由 mama 写入，GET 只回 mama 自己那份主题',
    tm.by === 'mama' && Boolean(stTheme && stTheme.theme) && Object.keys(stTheme.theme.users).join(',') === 'mama',
    stTheme && stTheme.theme ? Object.keys(stTheme.theme.users).join(',') : '无 theme'
  );
  check(
    '服务端 ui 仍只有家庭布局与成员覆盖（没把主题混进 ui）',
    Boolean(stTheme && stTheme.ui) && Object.keys(stTheme.ui).sort().join(',') === 'family,users',
    stTheme && stTheme.ui ? Object.keys(stTheme.ui).sort().join(',') : '无 ui'
  );
  check(
    '名称与图标仍未推云端（state 里无 brand / nd_brand）',
    JSON.stringify(stTheme || {}).indexOf('"brand"') < 0 && JSON.stringify(stTheme || {}).indexOf('nd_brand') < 0
  );

  const stUi = await waitUiOnServer(ownerToken, function (ui) {
    const u = ui.users && ui.users.mama;
    return Boolean(u && u.overrides && u.overrides.name && u.overrides.name.visible === false);
  });
  const uiMama = (stUi && stUi.ui && stUi.ui.users && stUi.ui.users.mama) || null;
  check(
    '布局隐藏写进服务端账号覆盖（ui.users.mama.overrides.name.visible=false）',
    Boolean(uiMama && uiMama.overrides && uiMama.overrides.name && uiMama.overrides.name.visible === false),
    JSON.stringify(uiMama && uiMama.overrides)
  );

  /* ---------- 4. 手机 A 换 baba（成员）注册：默认主题、默认布局 ---------- */
  await logout(pageA);
  await clickByText(pageA, '.login__switch button', '还没有账号');
  await pageA.waitForSelector('input[name="regCode"]', { timeout: 5000 });
  await setInput(pageA, 'input[autocomplete="username"]', 'baba');
  await setInput(pageA, 'input[placeholder^="例如 妈妈"]', '爸爸');
  await setInput(pageA, '.login input[type="password"]', PW);
  await setInput(pageA, 'input[name="regCode"]', rc.code);
  await setInput(pageA, 'input[name="invite"]', hhCode);
  const switchStart = posts.length;
  await submitLogin(pageA, 'baba');
  await waitApp(pageA);
  check('成员 baba 注册并进入应用', (await pageA.$('.app')) !== null);
  const lgB = await api('/api/auth/login', { method: 'POST', body: { username: 'baba', password: PW, device: 'node' } });
  const babaToken = lgB.json && lgB.json.token;
  check('取到 baba token（成员）', Boolean(babaToken));
  await visit(pageA, '#/me');
  const babaInit = await look(pageA);
  check(
    '手机 A 上 baba 看到的是默认主题（不串 mama 的）',
    babaInit.attr === 'default' && babaInit.img === null && babaInit.bg === '' && babaInit.primary === '' && (await summary(pageA)) === '暖白 · 暖橙 · 无背景图',
    JSON.stringify(babaInit) + ' / ' + (await summary(pageA))
  );
  await openLayout(pageA);
  const aNameBaba = await layoutRow(pageA, 'name');
  check('手机 A 上 baba 的布局仍是默认（显示「八字取名」）', aNameBaba && aNameBaba.on === '1' && !aNameBaba.off, JSON.stringify(aNameBaba));
  await closeSheet(pageA);

  /* ---------- 5. 手机 A 上 baba 设自己的主题：樱花粉 + 绛紫 ---------- */
  const loginPosts = posts.slice(switchStart);
  check('同设备换登后未改主题，不夹带前一账号的设置或图片',
    loginPosts.every((r) => !r.hasTheme && !r.anyImage), JSON.stringify(loginPosts));
  const editStart = posts.length;
  await openTheme(pageA);
  await click(pageA, '[data-theme-bg="rose"]');
  await click(pageA, '[data-theme-accent="plum"]');
  await closeSheet(pageA);
  check('baba 摘要为 樱花粉 · 绛紫 · 无背景图', (await waitSummary(pageA, '樱花粉 · 绛紫 · 无背景图')) === '樱花粉 · 绛紫 · 无背景图', await summary(pageA));

  const stBaba = await waitThemeOnServer(babaToken, function (users) {
    const b = users && users.baba;
    return Boolean(b && b.bg === 'rose' && b.accent === 'plum' && b.updatedAt);
  });
  const tb = ((stBaba && stBaba.theme && stBaba.theme.users) || {}).baba || {};
  check('服务端 baba 主题为 樱花粉 · 绛紫（无图）', tb.bg === 'rose' && tb.accent === 'plum' && !tb.image && Boolean(tb.updatedAt), JSON.stringify({ bg: tb.bg, accent: tb.accent, updatedAt: tb.updatedAt || '' }));

  const edits = posts.slice(editStart);
  check('成员改色的 POST 只含本人主题，整个请求无背景图',
    edits.some((r) => r.keys === 'baba' && r.bg === 'rose') && edits.every((r) => !r.anyImage),
    JSON.stringify(edits));
  const getMama = await api('/api/state', { token: ownerToken });
  const getBaba = await api('/api/state', { token: babaToken });
  const fileNow = readStateFile();
  const fileUsers = (fileNow && fileNow.doc && fileNow.doc.theme && fileNow.doc.theme.users) || {};
  check(
    'state.json 里两账号主题并存（mama 带背景图、baba 无图）',
    Boolean(fileNow && fileUsers.mama && fileUsers.baba && fileUsers.mama.bg === 'mint' && fileUsers.mama.image && fileUsers.baba.bg === 'rose'),
    fileNow ? path.basename(fileNow.file) + ' users=' + Object.keys(fileUsers).join(',') : '找不到 state.json'
  );
  check(
    '两个账号各自 GET /api/state 只见自己的主题',
    getMama.json && getMama.json.theme && Object.keys(getMama.json.theme.users).join(',') === 'mama' &&
      getBaba.json && getBaba.json.theme && Object.keys(getBaba.json.theme.users).join(',') === 'baba',
    'mama=[' + Object.keys((getMama.json && getMama.json.theme && getMama.json.theme.users) || {}).join(',') + '] baba=[' + Object.keys((getBaba.json && getBaba.json.theme && getBaba.json.theme.users) || {}).join(',') + ']'
  );
  check(
    '任何一方的 GET 里都看不到对方账号的主题数据',
    JSON.stringify(getMama.json || {}).indexOf('"baba"') < 0 && JSON.stringify(getBaba.json || {}).indexOf('data:image') < 0,
    'lenMama=' + JSON.stringify(getMama.json || {}).length + ' lenBaba=' + JSON.stringify(getBaba.json || {}).length
  );

  /* ---------- 6. 电脑 B（全新数据）登录 mama：主题、背景图、布局都带过来 ---------- */
  await pageB.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await pageB.waitForSelector('.login', { timeout: 15000 });
  await loginAs(pageB, 'mama');
  const bMamaLook = await waitLook(pageB, function (l) {
    return l.bg === '#eef7f1' && l.primary === '#2f6b4f' && l.img === '1' && l.imgLen > 500;
  }, 12000);
  check(
    '电脑 B 全新登录 mama：自动带上云端主题与背景图',
    bMamaLook.bg === '#eef7f1' && bMamaLook.primary === '#2f6b4f' && bMamaLook.img === '1' && bMamaLook.imgLen > 500,
    JSON.stringify(bMamaLook)
  );
  await visit(pageB, '#/me');
  check('电脑 B 上 mama 摘要一致', (await waitSummary(pageB, '薄荷绿 · 松绿 · 自定义背景图')) === '薄荷绿 · 松绿 · 自定义背景图', await summary(pageB));
  await openLayout(pageB);
  const bNameMama = await layoutRow(pageB, 'name');
  check('电脑 B 上 mama 的布局（隐藏「八字取名」）也同步过来了', bNameMama && bNameMama.on === '0' && bNameMama.off, JSON.stringify(bNameMama));
  await closeSheet(pageB);

  /* ---------- 7. 电脑 B 换 baba：带上 baba 自己的主题，布局仍是默认 ---------- */
  await loginAs(pageB, 'baba');
  const bBabaLook = await waitLook(pageB, function (l) {
    return l.bg === '#fdf1f4' && l.primary === '#7a3f96';
  }, 12000);
  await visit(pageB, '#/me');
  check(
    '电脑 B 换 baba：带上 baba 自己的主题（樱花粉 · 绛紫）',
    bBabaLook.bg === '#fdf1f4' && bBabaLook.primary === '#7a3f96' && bBabaLook.img === null && (await waitSummary(pageB, '樱花粉 · 绛紫 · 无背景图')) === '樱花粉 · 绛紫 · 无背景图',
    JSON.stringify(bBabaLook) + ' / ' + (await summary(pageB))
  );
  await openLayout(pageB);
  const bNameBaba = await layoutRow(pageB, 'name');
  check('电脑 B 上 baba 的布局仍是默认（显示「八字取名」）', bNameBaba && bNameBaba.on === '1' && !bNameBaba.off, JSON.stringify(bNameBaba));
  await closeSheet(pageB);

  /* ---------- 8. 电脑 B 上 baba 换成天青 → 刷新仍在 ---------- */
  await openTheme(pageB);
  await click(pageB, '[data-theme-bg="sky"]');
  await closeSheet(pageB);
  check('电脑 B 上 baba 换成天青', (await waitSummary(pageB, '天青 · 绛紫 · 无背景图')) === '天青 · 绛紫 · 无背景图', await summary(pageB));
  const stSky = await waitThemeOnServer(babaToken, function (users) {
    const b = users && users.baba;
    return Boolean(b && b.bg === 'sky' && b.accent === 'plum');
  });
  const skyB = ((stSky && stSky.theme && stSky.theme.users) || {}).baba || {};
  check('服务端 baba 主题更新为天青 · 绛紫', skyB.bg === 'sky' && skyB.accent === 'plum', JSON.stringify({ bg: skyB.bg, accent: skyB.accent }));
  await pageB.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(pageB);
  const bSkyLook = await waitLook(pageB, function (l) {
    return l.bg === '#eef4fa' && l.primary === '#7a3f96';
  }, 10000);
  await visit(pageB, '#/me');
  check(
    '电脑 B 刷新后仍是 baba 的天青 · 绛紫',
    bSkyLook.bg === '#eef4fa' && bSkyLook.primary === '#7a3f96' && (await waitSummary(pageB, '天青 · 绛紫 · 无背景图')) === '天青 · 绛紫 · 无背景图',
    JSON.stringify(bSkyLook) + ' / ' + (await summary(pageB))
  );

  /* ---------- 9. 电脑 B 切回 mama → 恢复主题与背景图 ---------- */
  await loginAs(pageB, 'mama');
  const bMamaBack = await waitLook(pageB, function (l) {
    return l.bg === '#eef7f1' && l.primary === '#2f6b4f' && l.img === '1';
  }, 12000);
  await visit(pageB, '#/me');
  check(
    '电脑 B 切回 mama：恢复薄荷绿 · 松绿 · 背景图',
    bMamaBack.bg === '#eef7f1' && bMamaBack.primary === '#2f6b4f' && bMamaBack.img === '1' && (await waitSummary(pageB, '薄荷绿 · 松绿 · 自定义背景图')) === '薄荷绿 · 松绿 · 自定义背景图',
    JSON.stringify(bMamaBack) + ' / ' + (await summary(pageB))
  );

  /* ---------- 10. 电脑 B 上 mama 点「恢复默认」→ 服务端留墓碑 → 手机 A 同步到默认 ---------- */
  await openTheme(pageB);
  await click(pageB, '[data-theme-reset]');
  const afterReset = await waitLook(pageB, function (l) {
    return l.attr === 'default' && l.img === null && l.bg === '' && l.primary === '';
  }, 8000);
  await closeSheet(pageB);
  check(
    '电脑 B 上 mama 恢复默认后回到默认外观',
    afterReset.attr === 'default' && afterReset.img === null && afterReset.bg === '' && afterReset.primary === '',
    JSON.stringify(afterReset)
  );
  check('恢复默认后摘要为默认', (await waitSummary(pageB, '暖白 · 暖橙 · 无背景图')) === '暖白 · 暖橙 · 无背景图', await summary(pageB));

  const stTomb = await waitThemeOnServer(ownerToken, function (users) {
    const m = users && users.mama;
    return Boolean(m && m.updatedAt && !m.bg && !m.accent && !m.image);
  });
  const tomb = ((stTomb && stTomb.theme && stTomb.theme.users) || {}).mama || {};
  check(
    '服务端 mama 成为带时间戳的空条目（恢复默认的墓碑）',
    Boolean(tomb.updatedAt) && !tomb.bg && !tomb.accent && !tomb.image && tomb.by === 'mama',
    JSON.stringify(tomb)
  );

  await loginAs(pageA, 'mama');
  const aMamaReset = await waitLook(pageA, function (l) {
    return l.attr === 'default' && l.img === null && l.bg === '' && l.primary === '';
  }, 12000);
  await visit(pageA, '#/me');
  check(
    '手机 A 换回 mama 同步到「已恢复默认」（旧的本地主题被墓碑压过）',
    aMamaReset.attr === 'default' && aMamaReset.img === null && (await waitSummary(pageA, '暖白 · 暖橙 · 无背景图')) === '暖白 · 暖橙 · 无背景图',
    JSON.stringify(aMamaReset) + ' / ' + (await summary(pageA))
  );
  await openLayout(pageA);
  const aNameStill = await layoutRow(pageA, 'name');
  check('恢复默认主题不影响 mama 同步下来的布局（「八字取名」仍隐藏）', aNameStill && aNameStill.on === '0' && aNameStill.off, JSON.stringify(aNameStill));
  await closeSheet(pageA);

  /* ---------- 11. 电脑 B 换 baba：仍是天青 · 绛紫（没被 mama 恢复默认冲掉） ---------- */
  await loginAs(pageB, 'baba');
  const bFinal = await waitLook(pageB, function (l) {
    return l.bg === '#eef4fa' && l.primary === '#7a3f96';
  }, 12000);
  await visit(pageB, '#/me');
  check(
    'mama 恢复默认没有冲掉 baba 的天青 · 绛紫',
    bFinal.bg === '#eef4fa' && bFinal.primary === '#7a3f96' && (await waitSummary(pageB, '天青 · 绛紫 · 无背景图')) === '天青 · 绛紫 · 无背景图',
    JSON.stringify(bFinal) + ' / ' + (await summary(pageB))
  );

  /* ---------- 12. 电脑 B 本机 IndexedDB 同时记着两份 ---------- */
  const bUsers = await idbThemeUsers(pageB);
  const bM = bUsers && bUsers.mama;
  const bB = bUsers && bUsers.baba;
  check(
    '电脑 B 本机 IndexedDB 同时记着 mama（空墓碑）与 baba（天青）',
    Boolean(bUsers && bM && bB && !bM.bg && !bM.accent && !bM.image && Boolean(bM.updatedAt) && bB.bg === 'sky' && bB.accent === 'plum'),
    JSON.stringify({ mama: bM || null, baba: bB ? { bg: bB.bg, accent: bB.accent } : null })
  );

  check('本人背景图和恢复默认墓碑都能发出',
    posts.some((r) => r.keys === 'mama' && r.image > 500 && r.image === (tm.image || '').length) &&
    posts.some((r) => r.keys === 'mama' && r.stamp === tomb.updatedAt && !r.bg && !r.anyImage));

  // mama 的墓碑比 baba 的主题新。不能因为别人的时间戳而重新上传自己的主题。
  const manualStart = posts.length;
  await click(pageB, '[data-sync-all]');
  await pageB.waitForSelector('[data-sync-all]:enabled');
  const manual = posts.slice(manualStart);
  check('手动同步确实推送状态，未改主题时省略 theme',
    manual.length > 0 && manual.every((r) => !r.hasTheme && !r.anyImage), JSON.stringify(manual));

  const role = await api('/api/household/member-role', {
    method: 'POST', token: ownerToken, body: { username: 'baba', role: 'viewer' },
  });
  const viewerStart = posts.length;
  await pageB.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(pageB);
  await pageB.waitForSelector('[data-readonly-bar]');
  await visit(pageB, '#/me');
  await openTheme(pageB);
  await click(pageB, '[data-theme-bg="mint"]');
  await closeSheet(pageB);
  await click(pageB, '[data-sync-all]');
  await pageB.waitForSelector('[data-sync-all]:enabled');
  await pageB.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(pageB);
  await pageB.waitForSelector('[data-readonly-bar]');
  const local = await idbThemeUsers(pageB);
  const cloud = await api('/api/state', { token: babaToken });
  check('viewer 改色、手动同步、刷新只落本机，服务端仍是原主题',
    role.status === 200 && local.baba.bg === 'mint' && (await look(pageB)).bg === '#eef7f1' &&
    cloud.json.theme.users.baba.bg === 'sky' && cloud.json.theme.users.baba.updatedAt === skyB.updatedAt);
  check('viewer 全程零状态推送', posts.length === viewerStart, 'POST=' + (posts.length - viewerStart));
  const unexpected = posts.filter((r) => !r.who || (r.hasTheme && r.keys !== r.who) || (r.who === 'baba' && r.anyImage));
  check('两台设备所有状态 POST 都只带当前账号的主题和图', !unexpected.length,
    'POST=' + posts.length + ' 异常=' + JSON.stringify(unexpected));
  check('全程无脚本错误', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('运行中断：' + (e && e.message ? e.message : String(e)), false);
}

try {
  if (browserA) await browserA.close();
} catch (e) {}
try {
  if (browserB) await browserB.close();
} catch (e) {}
srv.kill();

const passed = results.filter(function (r) { return r.ok; }).length;
console.log('\n--- 主题与布局随账号同步验收：' + passed + '/' + results.length + ' ---');
process.exit(passed === results.length ? 0 : 1);
