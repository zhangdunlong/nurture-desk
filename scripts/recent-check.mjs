#!/usr/bin/env node
/**
 * 「最近使用（个人）」浏览器端到端验收。
 *
 * 自起临时服务端（deploy/server.py + dist 静态），两个账号在同一个家庭里：
 *   - 发起人 mama 打开几个入口 → 配置页出现「排序方式 · 最近使用优先」（默认关）
 *   - 打开开关：首页「更多功能」/ 桌面侧栏按最近使用前置，没用过的保持原顺序；
 *     关闭可恢复；刷新后仍生效；配置页 ↑↓ 在开启时禁用
 *   - 「全部功能」顶部出现「最近使用」区，顺序与最近使用一致，点一下能直达
 *   - 最近使用只存本机、不进 /api/state 的 ui（不污染家庭布局）
 *   - 同一家庭的成员 baba：自己的记录从 0 开始，开启开关只影响自己的首页
 *   - 同一台设备换账号登录：各人看到的都是自己的记录与开关（没在这台设备用过的账号为空），不串
 *   - 恢复默认会关掉「最近使用优先」但保留记录；「清除记录」清空记录并持久化
 *   - 无 console 错误 / 无横向溢出
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots');
mkdirSync(OUT, { recursive: true });
const PORT = process.env.RECENT_PORT || '8812';
const BASE = 'http://127.0.0.1:' + PORT + '/';
const PW = 'Recent#2026x';

const DATA = path.join(ROOT, '.tmp', 'recent-e2e-' + Date.now());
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
  } catch {
    json = null;
  }
  return { status: res.status, json: json };
}

// 等服务端起来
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
    } catch {
      // 还没起来
    }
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

async function newPage(label) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', function (e) {
    errors.push(label + ' | pageerror ' + e.message);
  });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0 || t.indexOf('Failed to load resource') >= 0) return;
    errors.push(label + ' | console ' + t);
  });
  return page;
}

async function setInput(page, sel, value) {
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
}

async function clickByText(page, sel, text) {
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
  await sleep(380);
}

async function waitFor(page, fn, ms, arg) {
  const limit = Date.now() + (ms || 8000);
  while (Date.now() < limit) {
    const v = await page.evaluate(fn, arg);
    if (v) return v;
    await sleep(160);
  }
  return null;
}

async function waitApp(page) {
  const limit = Date.now() + 20000;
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

async function gotoHash(page, hash) {
  await page.evaluate(function (h) {
    window.location.hash = h;
  }, hash);
  await sleep(620);
}

async function visit(page, hash) {
  await gotoHash(page, hash);
  await page.waitForFunction(
    function () {
      return Boolean(document.querySelector('.app .page'));
    },
    { timeout: 12000 }
  );
  await sleep(360);
}

async function homeEntries(page) {
  return page.$$eval('.entry[data-entry]', function (els) {
    return els.map(function (e) {
      return String(e.getAttribute('data-entry'));
    });
  });
}

async function sideGroup(page, title) {
  return page.evaluate(function (t) {
    const groups = Array.prototype.slice.call(document.querySelectorAll('.sidebar__group'));
    const g = groups.filter(function (x) {
      return String(x.innerText || '').indexOf(t) >= 0;
    })[0];
    if (!g) return [];
    const nav = g.nextElementSibling;
    if (!nav || nav.className.indexOf('sidebar__nav') < 0) return [];
    return Array.prototype.slice.call(nav.querySelectorAll('.sidebar__item')).map(function (b) {
      return String(b.innerText || '').replace(/\s+/g, '').trim();
    });
  }, title);
}

async function openSheet(page) {
  await gotoHash(page, '#/me');
  await page.waitForSelector('[data-layout-open]', { timeout: 8000 });
  await page.evaluate(function () {
    const b = document.querySelector('[data-layout-open]');
    if (b) b.click();
  });
  await page.waitForSelector('.sheet .layout-set', { timeout: 5000 });
  await sleep(380);
}

async function closeSheet(page) {
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(380);
}

async function sheetRec(page) {
  return page.evaluate(function () {
    const root = document.querySelector('.layout-set');
    const box = root ? root.querySelector('[data-recent-first]') : null;
    const meta = root ? root.querySelector('[data-recent-count]') : null;
    const clearBtn = root ? root.querySelector('[data-recent-clear]') : null;
    const arrows = root ? root.querySelectorAll('.layout-row__btn') : [];
    let disabled = 0;
    Array.prototype.forEach.call(arrows, function (b) {
      if (b.disabled) disabled += 1;
    });
    return {
      hasBlock: Boolean(root && root.querySelector('[data-recent-block]')),
      checked: box ? box.checked : null,
      count: meta ? Number(meta.getAttribute('data-recent-count')) : -1,
      metaText: meta ? String(meta.innerText).replace(/\s+/g, ' ').trim() : '',
      clear: Boolean(clearBtn),
      arrows: arrows.length,
      arrowsDisabled: disabled,
    };
  });
}

async function recIdsOfAllSheet(page) {
  return page.$$eval('.layout-all [data-recent-id]', function (els) {
    return els.map(function (e) {
      return String(e.getAttribute('data-recent-id'));
    });
  });
}

async function openAllSheet(page) {
  await page.evaluate(function () {
    const b = document.querySelector('[data-all-entries]');
    if (b) b.click();
  });
  await page.waitForSelector('.layout-all[data-all-entries-sheet]', { timeout: 5000 });
  await sleep(360);
}

async function closeAllSheet(page) {
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(360);
}

async function reload(page) {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(page);
}

async function logoutToLogin(page) {
  await page.evaluate(function () {
    window.localStorage.removeItem('nd_token');
    window.localStorage.removeItem('nd_mode');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(700);
}

async function loginAs(page, username) {
  await page.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.login', { timeout: 12000 });
  await sleep(300);
  // 如果当前是注册面板，先切回登录
  const regCode = await page.$('input[name="regCode"]');
  if (regCode) {
    await clickByText(page, '.login__switch button', '已经有账号');
  }
  await setInput(page, 'input[autocomplete="username"]', username);
  await setInput(page, '.login input[type="password"]', PW);
  await page.evaluate(function () {
    const b = document.querySelector('.login form button[type="submit"]');
    if (b) b.click();
  });
  await waitApp(page);
}

try {
  /* ---------- 1. 发起人注册 ---------- */
  const owner = await newPage('owner');
  await owner.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await owner.waitForSelector('.login', { timeout: 15000 });
  await setInput(owner, 'input[autocomplete="username"]', 'mama');
  await setInput(owner, 'input[placeholder^="例如 妈妈"]', '妈妈');
  await setInput(owner, '.login input[type="password"]', PW);
  await owner.evaluate(function () {
    const b = document.querySelector('.login form button[type="submit"]');
    if (b) b.click();
  });
  await waitApp(owner);
  check('发起人注册后进入应用', (await owner.$('.app')) !== null);

  /* 取发起人 token / 家庭邀请码 / 注册码（给成员注册用） */
  const lg = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: PW, device: 'node' } });
  const ownerToken = lg.json && lg.json.token;
  const hhCode = lg.json && lg.json.household && lg.json.household.code;
  const rcs = await api('/api/regcodes', { token: ownerToken });
  const rc = ((rcs.json && rcs.json.codes) || []).filter(function (c) {
    return c.remaining > 0 && (c.kind || 'family') === 'family';
  })[0];
  check('发起人可取到注册码与家庭码', Boolean(ownerToken && hhCode && rc && rc.code));

  /* ---------- 2. 默认状态：首页按阶段序，最近使用为空、开关关闭 ---------- */
  await visit(owner, '#/');
  const homeBefore = await homeEntries(owner);
  check('默认首页 10 个入口', homeBefore.length === 10, homeBefore.join(','));
  await openSheet(owner);
  const rec0 = await sheetRec(owner);
  check('配置页有「排序方式」区块', rec0.hasBlock);
  check('最近使用优先默认关闭', rec0.checked === false);
  check('默认还没有使用记录', rec0.count === 0 && rec0.clear === false, JSON.stringify(rec0));
  check('默认箭头可手动调顺序', rec0.arrows > 0 && rec0.arrowsDisabled < rec0.arrows, rec0.arrowsDisabled + '/' + rec0.arrows);
  await closeSheet(owner);

  /* ---------- 3. 发起人依次打开几个入口 → 记录按最近顺序 ---------- */
  await visit(owner, '#/nb/feed');
  await visit(owner, '#/story');
  await visit(owner, '#/story/all');
  await visit(owner, '#/nb/diaper');
  await visit(owner, '#/meal/plan');
  await openSheet(owner);
  const rec1 = await sheetRec(owner);
  check('记录到 5 个最近使用入口', rec1.count === 5, String(rec1.count));
  check('最近使用摘要按最近顺序取前 3 个并写「等」', rec1.metaText.indexOf('全期计划') >= 0 && rec1.metaText.indexOf('尿与便') >= 0 && rec1.metaText.indexOf('等') >= 0, rec1.metaText);
  check('有记录后出现「清除记录」按钮', rec1.clear);

  /* ---------- 4. 开启最近使用优先：配置页箭头禁用、首页按最近使用前置 ---------- */
  await owner.evaluate(function () {
    const el = document.querySelector('[data-recent-first]');
    if (el) el.click();
  });
  await sleep(520);
  const rec2 = await sheetRec(owner);
  check('开启后开关为选中', rec2.checked === true);
  const toastOn = await owner.evaluate(function () {
    const t = document.querySelector('[data-toast="1"]');
    return t ? String(t.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('开启时提示「已开启最近使用优先」', toastOn.indexOf('最近使用优先') >= 0, toastOn);
  check('开启时配置页手动箭头全部禁用', rec2.arrowsDisabled === rec2.arrows && rec2.arrows > 0, rec2.arrowsDisabled + '/' + rec2.arrows);
  await closeSheet(owner);
  await visit(owner, '#/');
  const homeOn = await homeEntries(owner);
  const rest = homeBefore.filter(function (k) {
    return ['meal', 'nb', 'story'].indexOf(k) < 0;
  });
  check(
    '首页前 3 个入口按最近使用排（月子餐 / 新生儿 / 故事），其余保持原顺序',
    homeOn.join(',') === ['meal', 'nb', 'story'].concat(rest).join(','),
    homeOn.join(',')
  );

  /* ---------- 5. 「全部功能」顶部有「最近使用」区，点一下直达 ---------- */
  await openSheet(owner);
  await owner.evaluate(function () {
    const el = document.querySelector('[data-layout-toggle="name"]');
    if (el) el.click();
  });
  await sleep(480);
  await closeSheet(owner);
  await visit(owner, '#/');
  const hasAllBtn = await owner.$('[data-all-entries]');
  check('隐藏一个首页入口后出现「全部功能」按钮', hasAllBtn !== null);
  await openAllSheet(owner);
  const recIds = await recIdsOfAllSheet(owner);
  const hasGroup = await owner.$('.layout-all [data-recent-group]');
  const allItemCount = await owner.evaluate(function () {
    return document.querySelectorAll('.layout-all .layout-all__item').length;
  });
  check('「全部功能」顶部有「最近使用」区', hasGroup !== null && recIds.length === 5, recIds.join(','));
  check(
    '最近使用顺序为 全期计划 / 尿与便 / 全部故事 / 故事 / 喂养',
    recIds.join(',') === 'meal-plan,nb-diaper,story-all,story,nb-feed',
    recIds.join(',')
  );
  check('原有 45 个入口仍完整列出（最近使用不混入计数）', allItemCount === 45, String(allItemCount));
  await owner.evaluate(function () {
    const b = document.querySelector('.layout-all [data-recent-id="nb-feed"]');
    if (b) b.click();
  });
  await sleep(760);
  const jumped = await owner.evaluate(function () {
    return window.location.hash;
  });
  check('点「最近使用」里的喂养直达 /nb/feed', jumped === '#/nb/feed', jumped);

  /* 点过之后 nb-feed 变成最近第一 → 首页前 3 个变成 新生儿/月子餐/故事 */
  await visit(owner, '#/');
  const homeOn2 = await homeEntries(owner);
  check(
    '刚点过的入口排到最前（新生儿 / 月子餐 / 故事）',
    homeOn2.slice(0, 3).join(',') === 'nb,meal,story',
    homeOn2.slice(0, 3).join(',')
  );

  /* ---------- 6. 桌面侧栏：常用工具里最近用过的排在最前（2026-12-18 暖橙改版） ----------
     旧断言验证「侧栏新生儿 / 月子 / 故事分组内最近用过的排最前」。
     改版后桌面侧栏只保留 工作台 + 常用工具（按阶段 3 项） + 就医红线，不再列新生儿/月子/故事组；
     「最近使用优先」在侧栏的落点改为常用工具这 3 项，完整 45 项的最近使用前置仍在
     「全部功能」弹层与「功能中心」顶部（上面第 5 节已验）。这里验证常用工具的排序：
     当前是孕周默认档案，常用工具原顺序为 孕期记录 / 选品清单 / 今天，最近看过「故事」后
     「今天」应前置，另外两项保持原相对顺序。 */
  await owner.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
  await sleep(420);
  const sideTools = await sideGroup(owner, '常用工具');
  check('桌面侧栏常用工具：最近看过的「今天」前置', sideTools.slice(0, 1).join(',') === '今天', sideTools.join(','));
  check(
    '桌面侧栏常用工具其余两项保持原顺序（孕期记录 → 选品清单）',
    sideTools.slice(1).join(',') === '孕期记录,选品清单',
    sideTools.join(',')
  );
  const sideShape = await owner.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.sidebar__group')).map(function (g) {
      return String(g.innerText || '').trim();
    });
  });
  check('桌面侧栏保持改版后的短结构（工作台 / 常用工具 + 就医红线）', sideShape.join('/') === '工作台/常用工具' && (await owner.$('.sidebar__item--red')) !== null, sideShape.join('/'));
  const deskOverflow = await owner.evaluate(function () {
    return { docW: document.documentElement.scrollWidth, vw: window.innerWidth };
  });
  check('桌面无横向溢出', deskOverflow.docW <= deskOverflow.vw + 1, deskOverflow.docW + '/' + deskOverflow.vw);
  await owner.screenshot({ path: path.join(OUT, 'recent-desktop-sidebar.png'), fullPage: false });
  await owner.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(360);
  await owner.screenshot({ path: path.join(OUT, 'recent-home-on.png'), fullPage: true });

  /* ---------- 7. 刷新后开关与顺序仍在 ---------- */
  await visit(owner, '#/');
  await reload(owner);
  await visit(owner, '#/');
  const homeAfterReload = await homeEntries(owner);
  check(
    '刷新后首页仍按最近使用前置',
    homeAfterReload.slice(0, 3).join(',') === 'nb,meal,story',
    homeAfterReload.slice(0, 3).join(',')
  );
  await openSheet(owner);
  const recReload = await sheetRec(owner);
  check('刷新后开关仍选中、记录仍在（5 条）', recReload.checked === true && recReload.count === 5, JSON.stringify({ checked: recReload.checked, count: recReload.count }));
  await closeSheet(owner);

  /* ---------- 8. 最近使用不写进家庭布局（服务端 ui 里没有） ---------- */
  const st = await api('/api/state', { token: ownerToken });
  const uiStr = JSON.stringify((st.json && st.json.ui) || {});
  check('服务端 ui 不含最近使用记录或开关', uiStr.indexOf('recent') < 0 && uiStr.indexOf('first') < 0 && uiStr.indexOf('meal-plan') < 0, uiStr.slice(0, 120));

  /* ---------- 9. 成员 baba 注册：自己的最近使用从 0 开始、首页不受发起人影响 ---------- */
  const member = await newPage('member');
  await member.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await member.waitForSelector('.login', { timeout: 15000 });
  await clickByText(member, '.login__switch button', '还没有账号');
  await member.waitForSelector('input[name="regCode"]', { timeout: 5000 });
  await setInput(member, 'input[autocomplete="username"]', 'baba');
  await setInput(member, 'input[placeholder^="例如 妈妈"]', '爸爸');
  await setInput(member, '.login input[type="password"]', PW);
  await setInput(member, 'input[name="regCode"]', rc.code);
  await setInput(member, 'input[name="invite"]', hhCode);
  await member.evaluate(function () {
    const b = document.querySelector('.login form button[type="submit"]');
    if (b) b.click();
  });
  await waitApp(member);
  check('成员注册后进入应用', (await member.$('.app')) !== null);
  await visit(member, '#/');
  const mHome0 = await homeEntries(member);
  // 成员自己的默认序（与发起人默认序一致），不受发起人「最近使用优先」影响
  check(
    '成员的首页仍是默认顺序（不受发起人的最近使用影响）',
    mHome0.join(',') === homeBefore.join(','),
    mHome0.join(',')
  );
  await openSheet(member);
  const mRec0 = await sheetRec(member);
  check('成员的最近使用从 0 开始、开关关闭', mRec0.count === 0 && mRec0.checked === false && mRec0.clear === false, JSON.stringify({ count: mRec0.count, checked: mRec0.checked }));
  await closeSheet(member);

  /* 成员只打开 /meal/plan，并开启自己的最近使用优先 */
  await visit(member, '#/meal/plan');
  await openSheet(member);
  const mRec1 = await sheetRec(member);
  check('成员只记下自己打开的 1 个入口（全期计划）', mRec1.count === 1 && mRec1.metaText.indexOf('全期计划') >= 0, mRec1.metaText);
  await member.evaluate(function () {
    const el = document.querySelector('[data-recent-first]');
    if (el) el.click();
  });
  await sleep(520);
  await closeSheet(member);
  await visit(member, '#/');
  const mHome1 = await homeEntries(member);
  const mRest = homeBefore.filter(function (k) {
    return k !== 'meal';
  });
  check(
    '成员开启后首页按自己的最近使用排（月子餐置顶，其余默认）',
    mHome1.join(',') === ['meal'].concat(mRest).join(','),
    mHome1.join(',')
  );

  /* 发起人这边不受成员影响 */
  await visit(owner, '#/');
  const oHomeAfterMember = await homeEntries(owner);
  check(
    '发起人首页仍是自己的最近使用顺序（不受成员影响）',
    oHomeAfterMember.slice(0, 3).join(',') === 'nb,meal,story',
    oHomeAfterMember.slice(0, 3).join(',')
  );

  /* ---------- 10. 同一台设备换账号：最近使用与开关各归各 ---------- */
  await logoutToLogin(member);
  await loginAs(member, 'mama');
  await visit(member, '#/');
  const mamaHome = await homeEntries(member);
  // mama 之前为了测试「全部功能」把「八字取名」隐藏了（这是 mama 自己的个人布局，随账号同步），所以少这一项
  const homeWithoutName = homeBefore.filter(function (k) {
    return k !== 'name';
  });
  check(
    '同一设备换登 mama：没在这台设备用过就没有记录，首页不按最近使用排、不串 baba 的（仅少了之前隐藏的八字取名）',
    mamaHome.join(',') === homeWithoutName.join(','),
    mamaHome.join(',')
  );
  await openSheet(member);
  const mamaRec = await sheetRec(member);
  check(
    '同一设备换登 mama：最近使用为 0、开关关闭，看不到 baba 的记录',
    mamaRec.count === 0 && mamaRec.checked === false && mamaRec.metaText.indexOf('全期计划') < 0 && mamaRec.metaText.indexOf('喂养') < 0,
    JSON.stringify({ count: mamaRec.count, checked: mamaRec.checked, meta: mamaRec.metaText })
  );
  await closeSheet(member);

  await logoutToLogin(member);
  await loginAs(member, 'baba');
  await visit(member, '#/');
  const babaHome = await homeEntries(member);
  check(
    '同一设备换登 baba：首页回到 baba 自己的顺序（月子餐置顶）',
    babaHome.join(',') === ['meal'].concat(mRest).join(','),
    babaHome.join(',')
  );
  await openSheet(member);
  const babaRec = await sheetRec(member);
  check('同一设备换登 baba：只有 baba 自己的 1 条记录，不串 mama 的', babaRec.count === 1 && babaRec.checked === true && babaRec.metaText.indexOf('全期计划') >= 0 && babaRec.metaText.indexOf('喂养') < 0, JSON.stringify({ count: babaRec.count, meta: babaRec.metaText }));
  await closeSheet(member);

  /* ---------- 11. 恢复默认：关掉开关但保留记录；首页回到默认 ---------- */
  await openSheet(owner);
  await owner.evaluate(function () {
    const b = document.querySelector('[data-layout-reset="user"]');
    if (b) b.click();
  });
  await sleep(560);
  const recReset = await sheetRec(owner);
  check('恢复默认后开关关闭、记录仍保留（5 条）', recReset.checked === false && recReset.count === 5, JSON.stringify({ checked: recReset.checked, count: recReset.count }));
  await closeSheet(owner);
  await visit(owner, '#/');
  const homeReset = await homeEntries(owner);
  check('恢复默认后首页回到默认顺序（入口全部回来）', homeReset.join(',') === homeBefore.join(','), homeReset.join(','));
  await owner.screenshot({ path: path.join(OUT, 'recent-home-off.png'), fullPage: true });

  /* ---------- 12. 清除记录：清零、持久化，全部功能顶部不再出现最近使用 ---------- */
  await openSheet(owner);
  await owner.evaluate(function () {
    const b = document.querySelector('[data-recent-clear]');
    if (b) b.click();
  });
  await sleep(520);
  const recCleared = await sheetRec(owner);
  check('清除后记录为 0、按钮消失', recCleared.count === 0 && recCleared.clear === false, JSON.stringify({ count: recCleared.count, clear: recCleared.clear }));
  const clearToast = await owner.evaluate(function () {
    const t = document.querySelector('[data-toast="1"]');
    return t ? String(t.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('清除时提示「已清除最近使用记录」', clearToast.indexOf('清除最近使用记录') >= 0, clearToast);
  /* 隐藏一个入口让「全部功能」出现，确认没有最近使用区 */
  await owner.evaluate(function () {
    const el = document.querySelector('[data-layout-toggle="name"]');
    if (el) el.click();
  });
  await sleep(460);
  await closeSheet(owner);
  await visit(owner, '#/');
  await openAllSheet(owner);
  const recGroupAfterClear = await owner.$('.layout-all [data-recent-group]');
  const recCountAfterClear = await owner.evaluate(function () {
    return document.querySelectorAll('.layout-all [data-recent-id]').length;
  });
  check('清除后「全部功能」不再有「最近使用」区', recGroupAfterClear === null && recCountAfterClear === 0, String(recCountAfterClear));
  await closeAllSheet(owner);
  /* 收尾：把隐藏的 name 恢复（恢复默认） */
  await openSheet(owner);
  await owner.evaluate(function () {
    const b = document.querySelector('[data-layout-reset="user"]');
    if (b) b.click();
  });
  await sleep(460);
  await closeSheet(owner);

  /* 刷新后仍然是 0 条、开关关闭 */
  await reload(owner);
  await openSheet(owner);
  const recAfterReload = await sheetRec(owner);
  check('刷新后记录仍为 0、开关关闭', recAfterReload.count === 0 && recAfterReload.checked === false, JSON.stringify({ count: recAfterReload.count, checked: recAfterReload.checked }));
  await closeSheet(owner);

  /* 再打开一个入口后又能重新记：刷新也在 */
  await visit(owner, '#/nb/feed');
  await reload(owner);
  await openSheet(owner);
  const recAgain = await sheetRec(owner);
  check('清除后再次使用能重新记录，刷新仍在（喂养）', recAgain.count === 1 && recAgain.metaText.indexOf('喂养') >= 0, recAgain.metaText);
  await closeSheet(owner);

  /* 窄屏无溢出 */
  await visit(owner, '#/');
  const overflow = await owner.evaluate(function () {
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  });
  check('移动端无横向溢出', overflow);

  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' / '));
} catch (e) {
  console.log('  FAIL 运行中断：' + e.message);
  results.push({ name: '运行中断', ok: false, detail: e.message });
} finally {
  await browser.close();
  srv.kill();
}

const pass = results.filter(function (r) {
  return r.ok;
}).length;
console.log('\n' + pass + '/' + results.length + ' 通过');
if (pass !== results.length) process.exit(1);
