#!/usr/bin/env node
/**
 * 底部导航自定义验收（自起临时服务端，跑 dist 产物）。
 *
 * 覆盖：
 *  - 默认四格：首页 · 记录 · 功能 · 我的（底栏文案 / 路由 / 指示块宽度与落点）
 *  - 功能中心 /func：45 项分组、搜索、空态、跳转、最近使用
 *  - 「界面与入口 → 底部导航」：预览条、14 个候选（主栏目 + 阶段工具）、选满 5 格禁选、
 *    最少 2 格禁删、功能/我的互为唯一时禁删、上下移与长按拖动、恢复默认四格
 *  - 改完后底栏即时生效（5 格宽度、路由高亮、指示块居中）、刷新仍在
 *  - 账号同步：写进 ui.users.<name>.nav；家庭默认 ui.family.nav（成员没设个人时继承）
 *  - 换设备登录：两个账号各自带出自己的底栏
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.NAV_CUSTOM_PORT || '8814';
const BASE = 'http://127.0.0.1:' + PORT + '/';
const PW = 'Nav#2026x';
const DATA = path.join(ROOT, '.tmp', 'nav-e2e-' + Date.now());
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

let browserA = null;
let browserB = null;

function watch(p, tag) {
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
  await sleep(80);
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
  await sleep(340);
}

async function submitLogin(p) {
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
  await submitLogin(p);
  await waitApp(p);
}

async function registerAs(p, username, displayName, extra) {
  await p.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.login', { timeout: 15000 });
  const regCode = await p.$('input[name="regCode"]');
  if (!regCode) {
    const sw = await p.$('.login__switch button');
    if (sw) {
      await clickByText(p, '.login__switch button', '还没有账号');
      await p.waitForSelector('input[name="regCode"]', { timeout: 5000 });
    }
  }
  await setInput(p, 'input[autocomplete="username"]', username);
  await setInput(p, 'input[placeholder^="例如 妈妈"]', displayName);
  await setInput(p, '.login input[type="password"]', PW);
  if (extra && extra.regCode) await setInput(p, 'input[name="regCode"]', extra.regCode);
  if (extra && extra.invite) await setInput(p, 'input[name="invite"]', extra.invite);
  await submitLogin(p);
  await waitApp(p);
}

async function visit(p, hash) {
  await p.evaluate(function (h) {
    window.location.hash = h;
  }, hash);
  await sleep(600);
}

async function closeSheet(p) {
  await p.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(380);
}

async function openLayout(p) {
  await visit(p, '#/me');
  await p.waitForSelector('[data-layout-open]', { timeout: 8000 });
  await p.evaluate(function () {
    const b = document.querySelector('[data-layout-open]');
    if (b) {
      b.scrollIntoView({ block: 'center' });
      b.click();
    }
  });
  await p.waitForSelector('.sheet .layout-set', { timeout: 8000 });
  await sleep(420);
  await p.evaluate(function () {
    const b = document.querySelector('[data-nav-block]');
    const body = document.querySelector('.sheet__body');
    if (b && body) body.scrollTop = 0;
  });
  await sleep(160);
}

async function tabs(p) {
  return p.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.tabbar .tab')).map(function (n) {
      return {
        id: n.getAttribute('data-tab-id'),
        text: String(n.innerText || '').replace(/\s+/g, ''),
        on: n.className.indexOf('tab--on') >= 0,
        cur: n.getAttribute('aria-current') || '',
      };
    });
  });
}

async function tabTexts(p) {
  return p.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.tabbar .tab')).map(function (n) {
      return String(n.innerText || '').replace(/\s+/g, '');
    });
  });
}

async function indState(p) {
  return p.evaluate(function () {
    const el = document.querySelector('.tabbar__ind');
    const inner = document.querySelector('.tabbar__inner');
    return {
      exists: Boolean(el),
      w: el ? el.getBoundingClientRect().width : 0,
      innerW: inner ? inner.getBoundingClientRect().width : 0,
      off: el ? el.className.indexOf('tabbar__ind--off') >= 0 : true,
    };
  });
}

async function tabAlign(p) {
  return p.evaluate(function () {
    const ind = document.querySelector('.tabbar__ind');
    const on = document.querySelector('.tabbar .tab--on');
    const r = ind ? ind.getBoundingClientRect() : null;
    const c = on ? on.getBoundingClientRect() : null;
    return {
      hash: window.location.hash,
      onText: on ? String(on.innerText || '').replace(/\s+/g, '') : '',
      onId: on ? on.getAttribute('data-tab-id') : '',
      aligned: Boolean(r && c && Math.abs(r.left + r.width / 2 - (c.left + c.width / 2)) <= 2.5),
      indW: r ? r.width : 0,
      tabW: c ? c.width : 0,
    };
  });
}

async function clickTab(p, text) {
  const ok = await p.evaluate(function (t) {
    const hit = Array.prototype.slice.call(document.querySelectorAll('.tabbar .tab')).filter(function (n) {
      return String(n.innerText || '').replace(/\s+/g, '').indexOf(t) >= 0;
    })[0];
    if (!hit) return false;
    hit.click();
    return true;
  }, text);
  if (!ok) throw new Error('底栏没有「' + text + '」');
  await sleep(520);
}

async function toastText(p) {
  return p.evaluate(function () {
    const t = document.querySelector('.toast');
    return t ? String(t.innerText).replace(/\s+/g, ' ').trim() : '';
  });
}

async function clearToast(p) {
  for (let i = 0; i < 90; i++) {
    const has = await p.evaluate(function () {
      return !!document.querySelector('.toast');
    });
    if (!has) return;
    await sleep(100);
  }
}

async function navState(p) {
  return p.evaluate(function () {
    const prev = document.querySelector('[data-nav-preview]');
    const count = document.querySelector('[data-nav-count]');
    const reset = document.querySelector('[data-nav-reset]');
    const tip = document.querySelector('[data-nav-tip]');
    const toggles = Array.prototype.slice.call(document.querySelectorAll('[data-nav-toggle]')).map(function (b) {
      return {
        id: b.getAttribute('data-nav-toggle'),
        on: b.getAttribute('aria-pressed') === 'true',
        disabled: !!b.disabled,
      };
    });
    const slots = Array.prototype.slice.call(document.querySelectorAll('[data-nav-slot]')).map(function (r) {
      const rem = r.querySelector('[data-nav-remove]');
      return {
        id: r.getAttribute('data-nav-slot'),
        removeDisabled: rem ? !!rem.disabled : null,
      };
    });
    return {
      previewAttr: prev ? prev.getAttribute('data-nav-preview') : '',
      custom: prev ? prev.getAttribute('data-nav-custom') : '',
      preview: Array.prototype.slice.call(document.querySelectorAll('[data-nav-preview-id]')).map(function (n) {
        return n.getAttribute('data-nav-preview-id');
      }),
      count: count ? String(count.innerText).replace(/\s+/g, ' ').trim() : '',
      resetDisabled: reset ? !!reset.disabled : null,
      resetScope: reset ? reset.getAttribute('data-nav-reset') : '',
      tipKind: tip ? tip.getAttribute('data-nav-tip') : '',
      tip: tip ? String(tip.innerText).replace(/\s+/g, ' ').trim() : '',
      toggles: toggles,
      slots: slots,
    };
  });
}

async function clickNavToggle(p, id) {
  await p.evaluate(function (i) {
    const b = document.querySelector('[data-nav-toggle="' + i + '"]');
    if (b) b.click();
  }, id);
  await sleep(380);
}

async function clickNavRemove(p, id) {
  await p.evaluate(function (i) {
    const b = document.querySelector('[data-nav-remove="' + i + '"]');
    if (b) b.click();
  }, id);
  await sleep(380);
}

async function clickNavMove(p, id, dir) {
  await p.evaluate(
    function (i, d) {
      const b = document.querySelector('[data-nav-move="' + d + '"][data-nav-id="' + i + '"]');
      if (b) b.click();
    },
    id,
    dir
  );
  await sleep(380);
}

async function rectOf(p, sel) {
  return p.evaluate(function (s) {
    const e = document.querySelector(s);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom, left: r.left, width: r.width, height: r.height };
  }, sel);
}

async function scrollIntoCenter(p, sel) {
  await p.evaluate(function (s) {
    const e = document.querySelector(s);
    const b = document.querySelector('.sheet__body');
    if (!e || !b) return;
    const er = e.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    b.scrollTop += er.top - br.top - Math.max(20, (br.height - er.height) / 2);
  }, sel);
  await sleep(200);
}

async function dragNav(p, id, targetId, place) {
  const gripSel = '[data-nav-slot="' + id + '"] .nav-slot__grip';
  const targetSel = '[data-nav-slot="' + targetId + '"]';
  await scrollIntoCenter(p, targetSel);
  const from = await rectOf(p, gripSel);
  const target = await rectOf(p, targetSel);
  if (!from || !target) throw new Error('拖动目标不存在：' + id + ' → ' + targetId);
  const toY = place === 'before' ? target.top + 4 : target.bottom - 4;
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await sleep(460);
  await p.mouse.move(from.x, toY, { steps: 10 });
  await sleep(160);
  const mid = await p.evaluate(function () {
    const set = document.querySelector('.layout-set');
    return {
      kind: set ? set.getAttribute('data-drag-kind') : '',
      id: set ? set.getAttribute('data-drag-id') : '',
      drop: set ? set.getAttribute('data-drag-drop') : '',
      ghosts: document.querySelectorAll('.drag-ghost').length,
      dragging: document.querySelectorAll('.nav-slot--dragging').length,
      before: Array.prototype.slice.call(document.querySelectorAll('.nav-slot--drop-before')).map(function (e) {
        return e.getAttribute('data-nav-slot');
      }),
    };
  });
  await p.mouse.up();
  await sleep(480);
  return mid;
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
  browserA = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
  });
  const pageA = await browserA.newPage();
  await pageA.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(pageA, '手机A');

  browserB = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
  });
  const pageB = await browserB.newPage();
  await pageB.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(pageB, '手机B');

  /* ---------- 1. 手机 A 注册 mama（发起人） ---------- */
  await registerAs(pageA, 'mama', '妈妈');
  check('手机 A 注册发起人 mama 并进入应用', (await pageA.$('.app')) !== null);
  const lg = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: PW, device: 'node' } });
  const ownerToken = lg.json && lg.json.token;
  const hhCode = lg.json && lg.json.household && lg.json.household.code;
  const rcs = await api('/api/regcodes', { token: ownerToken });
  const rc = ((rcs.json && rcs.json.codes) || []).filter(function (c) {
    return c.remaining > 0 && (c.kind || 'family') === 'family';
  })[0];
  check('取到 mama token / 家庭码 / 注册码', Boolean(ownerToken && hhCode && rc && rc.code));

  /* ---------- 2. 默认底栏四格 + 路由 + 指示块 ---------- */
  await visit(pageA, '#/');
  const defTabs = await tabTexts(pageA);
  check('默认底栏四格：首页 / 记录 / 功能 / 我的', defTabs.join('|') === '首页|记录|功能|我的', defTabs.join('|'));
  const ind0 = await indState(pageA);
  check(
    '默认指示块宽一格（innerW / 4）',
    ind0.exists && !ind0.off && Math.abs(ind0.w - ind0.innerW / 4) <= 1.5,
    ind0.w.toFixed(1) + ' vs ' + (ind0.innerW / 4).toFixed(1)
  );
  await clickTab(pageA, '记录');
  const a1 = await tabAlign(pageA);
  check(
    '点「记录」进时间轴：路由 /timeline、当前格高亮、指示块居中',
    a1.hash === '#/timeline' && a1.onId === 'timeline' && a1.aligned && Boolean(await pageA.$('.page--timeline')),
    JSON.stringify(a1)
  );
  await clickTab(pageA, '功能');
  const a2 = await tabAlign(pageA);
  check(
    '点「功能」进功能中心：路由 /func、当前格高亮、指示块居中',
    a2.hash === '#/func' && a2.onId === 'func' && a2.aligned && Boolean(await pageA.$('.page--func')),
    JSON.stringify(a2)
  );

  /* ---------- 3. 功能中心：45 项 / 搜索 / 空态 / 跳转 / 最近使用 ---------- */
  const fc0 = await pageA.evaluate(function () {
    const root = document.querySelector('[data-func-center]');
    const count = document.querySelector('[data-func-count]');
    const title = document.querySelector('.topbar__title');
    return {
      has: Boolean(root),
      title: title ? String(title.innerText).trim() : '',
      count: count ? String(count.innerText).replace(/\s+/g, ' ').trim() : '',
      items: root ? root.querySelectorAll('.layout-all__item').length : 0,
      groups: root ? root.querySelectorAll('[data-all-group]').length : 0,
    };
  });
  check(
    '功能中心：标题 + 共 45 项 + 45 个入口（含工作台 4 项）',
    fc0.has && fc0.title === '功能中心' && fc0.count === '共 45 项' && fc0.items === 45 && fc0.groups === 11,
    JSON.stringify(fc0)
  );
  await setInput(pageA, '[data-func-search]', '喂养');
  await sleep(320);
  const fc1 = await pageA.evaluate(function () {
    const root = document.querySelector('[data-func-center]');
    const count = document.querySelector('[data-func-count]');
    return {
      count: count ? String(count.innerText).replace(/\s+/g, ' ').trim() : '',
      countKind: count ? count.getAttribute('data-func-count') : '',
      ids: root ? Array.prototype.slice.call(root.querySelectorAll('.layout-all__item')).map(function (b) { return b.getAttribute('data-all-id'); }).filter(Boolean) : [],
      quick: root ? Array.prototype.slice.call(root.querySelectorAll('.layout-all__item--quick')).map(function (b) { return b.getAttribute('data-func-quick'); }) : [],
      recent: root ? root.querySelectorAll('[data-recent-group]').length : 0,
    };
  });
  check(
    '功能中心搜索「喂养」：模块匹配 2 项（nb / nb-feed）+ 直接记录「喂养」快捷面板，搜索态不显示最近使用',
    fc1.count === '匹配 2 项' && fc1.countKind === 'match' && fc1.ids.join(',') === 'nb,nb-feed' && fc1.quick.join(',') === 'feed' && fc1.recent === 0,
    JSON.stringify(fc1)
  );
  await setInput(pageA, '[data-func-search]', 'zzz不存在');
  await sleep(320);
  const fc2 = await pageA.evaluate(function () {
    const e = document.querySelector('[data-func-empty]');
    const count = document.querySelector('[data-func-count]');
    return {
      empty: e ? String(e.innerText).replace(/\s+/g, ' ').trim() : '',
      count: count ? String(count.innerText).replace(/\s+/g, ' ').trim() : '',
    };
  });
  check('功能中心搜不到时给空态', fc2.count === '匹配 0 项' && fc2.empty.indexOf('没有找到') >= 0, JSON.stringify(fc2));
  await pageA.evaluate(function () {
    const b = document.querySelector('[data-func-search-clear]');
    if (b) b.click();
  });
  await sleep(320);
  await setInput(pageA, '[data-func-search]', '喂养');
  await sleep(320);
  await pageA.evaluate(function () {
    const b = document.querySelector('[data-all-id="nb-feed"]');
    if (b) b.click();
  });
  await sleep(700);
  const fcJump = await pageA.evaluate(function () {
    return { hash: window.location.hash, has: !!document.querySelector('.page') };
  });
  check('功能中心搜索点「喂养」直达 /nb/feed', fcJump.hash === '#/nb/feed' && fcJump.has, JSON.stringify(fcJump));
  await clickTab(pageA, '功能');
  const fc3 = await pageA.evaluate(function () {
    const ids = Array.prototype.slice.call(document.querySelectorAll('.layout-all [data-recent-id]')).map(function (b) {
      return b.getAttribute('data-recent-id');
    });
    return { recent: document.querySelectorAll('[data-recent-group]').length, ids: ids };
  });
  check('回到功能中心：顶部「最近使用」排在最前的是刚看过的喂养', fc3.recent === 1 && fc3.ids[0] === 'nb-feed', JSON.stringify(fc3));
  await pageA.evaluate(function () {
    const b = document.querySelector('[data-func-to-me]');
    if (b) b.click();
  });
  await sleep(620);
  check('功能中心说明里的入口能跳去「我的」', (await pageA.evaluate(function () { return window.location.hash; })) === '#/me');

  /* ---------- 4. 底部导航配置：默认态 / 候选 14 个 ---------- */
  await openLayout(pageA);
  const n0 = await navState(pageA);
  check(
    '配置页默认预览四格：home / timeline / func / me，计数「已选 4 / 5 格 · 默认四格」',
    n0.previewAttr === 'home,timeline,func,me' &&
      n0.custom === '0' &&
      n0.count === '已选 4 / 5 格 · 默认四格' &&
      n0.resetDisabled === true &&
      n0.slots.length === 4,
    JSON.stringify({ p: n0.previewAttr, c: n0.count, r: n0.resetDisabled })
  );
  const n0Main = n0.toggles.filter(function (t) { return ['home', 'timeline', 'func', 'knowledge', 'me'].indexOf(t.id) >= 0; });
  const n0Stage = n0.toggles.filter(function (t) { return ['home', 'timeline', 'func', 'knowledge', 'me'].indexOf(t.id) < 0; });
  check(
    '候选 14 个：主栏目 5 + 阶段工具 9',
    n0.toggles.length === 14 && n0Main.length === 5 && n0Stage.length === 9,
    n0.toggles.length + ' = ' + n0Main.length + '+' + n0Stage.length
  );
  check(
    '已选的 4 个亮起，未选的都是可点状态',
    n0Main.filter(function (t) { return t.on; }).map(function (t) { return t.id; }).join(',') === 'home,timeline,func,me' &&
      n0.toggles.every(function (t) { return !t.disabled; }),
    JSON.stringify(n0.toggles.map(function (t) { return t.id + (t.on ? '*' : '') + (t.disabled ? '!' : ''); }))
  );

  /* ---------- 5. 添加阶段工具到第 5 格 / 选满限制 ---------- */
  await clickNavToggle(pageA, 'nb');
  const toastAdd = await toastText(pageA);
  const n1 = await navState(pageA);
  check(
    '勾选「新生儿」加到第 5 格：预览变 5 格、已自定义、提示有落位反馈',
    n1.previewAttr === 'home,timeline,func,me,nb' &&
      n1.count === '已选 5 / 5 格 · 已自定义' &&
      n1.resetDisabled === false &&
      toastAdd.indexOf('已把「新生儿」加到第 5 格') >= 0,
    n1.count + ' / ' + toastAdd
  );
  check(
    '选满 5 格：其余未选候选被禁用，提示切到「已选满」',
    n1.tipKind === 'max' &&
      n1.tip.indexOf('已经选满 5 格') >= 0 &&
      n1.toggles.filter(function (t) { return !t.on; }).every(function (t) { return t.disabled; }),
    n1.tip
  );
  await clearToast(pageA);
  await clickNavRemove(pageA, 'nb');
  const toastRm = await toastText(pageA);
  const n2 = await navState(pageA);
  check(
    '移除「新生儿」回到四格并有提示',
    n2.previewAttr === 'home,timeline,func,me' && toastRm.indexOf('已从底栏移除「新生儿」') >= 0,
    n2.previewAttr + ' / ' + toastRm
  );

  /* ---------- 6. 上下移 + 长按拖动换格 ---------- */
  await clearToast(pageA);
  await clickNavMove(pageA, 'home', 'down');
  const mv1 = await navState(pageA);
  const mvToast1 = await toastText(pageA);
  check(
    '↓ 把首页移到第 2 格：顺序变成 记录 / 首页 / 功能 / 我的',
    mv1.previewAttr === 'timeline,home,func,me' && mvToast1.indexOf('已把「首页」移到第 2 格') >= 0,
    mv1.previewAttr + ' / ' + mvToast1
  );
  await clearToast(pageA);
  await clickNavMove(pageA, 'home', 'up');
  const mv2 = await navState(pageA);
  check('↑ 把首页移回第 1 格', mv2.previewAttr === 'home,timeline,func,me', mv2.previewAttr);
  await clearToast(pageA);
  const drag1 = await dragNav(pageA, 'me', 'func', 'before');
  const mv3 = await navState(pageA);
  const mvToast2 = await toastText(pageA);
  check(
    '长按 ⋮⋮ 把「我的」拖到「功能」之前：拖动浮层出现、松手落到第 3 格',
    drag1.kind === 'nav' && drag1.id === 'me' && drag1.ghosts === 1 && drag1.dragging === 1 && drag1.before.join(',') === 'func',
    JSON.stringify(drag1)
  );
  check(
    '拖动后槽位顺序 home / timeline / me / func，提示报第 3 格',
    mv3.previewAttr === 'home,timeline,me,func' && mvToast2.indexOf('已把「我的」移到第 3 格') >= 0,
    mv3.previewAttr + ' / ' + mvToast2
  );

  /* ---------- 7. 最少 2 格 + 功能/我的互为唯一时禁删 ---------- */
  await clearToast(pageA);
  await clickNavRemove(pageA, 'me');
  const mv4 = await navState(pageA);
  check(
    '移除「我的」后剩 3 格：[首页, 记录, 功能]（功能还在所以允许）',
    mv4.previewAttr === 'home,timeline,func' && mv4.count.indexOf('已选 3 / 5 格') >= 0,
    mv4.previewAttr + ' / ' + mv4.count
  );
  const meToggleBefore = mv4.toggles.filter(function (t) { return t.id === 'me'; })[0];
  await clearToast(pageA);
  await clickNavRemove(pageA, 'timeline');
  const mv5 = await navState(pageA);
  check(
    '再移除「记录」剩 2 格：所有移除按钮禁用（最少 2 格），提示切到「至少保留 2 格」',
    mv5.previewAttr === 'home,func' &&
      mv5.toggles.length === 14 &&
      mv5.slots.every(function (s) { return s.removeDisabled === true; }) &&
      mv5.tipKind === 'min',
    mv5.previewAttr + ' / ' + mv5.tipKind
  );
  check(
    '2 格时仍可添加候选（「记录」候选可点，未被选满逻辑禁用）',
    mv5.toggles.filter(function (t) { return t.id === 'timeline'; })[0].disabled === false && meToggleBefore.on === false,
    JSON.stringify(mv5.toggles.filter(function (t) { return t.id === 'timeline' || t.id === 'me'; }))
  );
  await clearToast(pageA);
  await clickNavToggle(pageA, 'timeline');
  const mv6 = await navState(pageA);
  check(
    '[首页, 功能, 记录] 三格且「我的」不在时：「功能」作为唯一设置入口的移除按钮禁用',
    mv6.previewAttr === 'home,func,timeline' &&
      mv6.slots.filter(function (s) { return s.id === 'func'; })[0].removeDisabled === true &&
      mv6.slots.filter(function (s) { return s.id === 'home'; })[0].removeDisabled === false,
    JSON.stringify(mv6.slots)
  );
  await clickNavToggle(pageA, 'me');
  const mv6b = await navState(pageA);
  await clearToast(pageA);
  await clickNavRemove(pageA, 'func');
  const mv7 = await navState(pageA);
  check(
    '加回「我的」后能移除「功能」（剩 [首页, 记录, 我的]），此时「我的」成为唯一设置入口被禁用',
    mv6b.previewAttr === 'home,func,timeline,me' &&
      mv7.previewAttr === 'home,timeline,me' &&
      mv7.slots.filter(function (s) { return s.id === 'me'; })[0].removeDisabled === true &&
      mv7.slots.filter(function (s) { return s.id === 'home'; })[0].removeDisabled === false,
    mv6b.previewAttr + ' → ' + mv7.previewAttr + ' / ' + JSON.stringify(mv7.slots)
  );
  const funcToggle = mv7.toggles.filter(function (t) { return t.id === 'func'; })[0];
  check('「功能」候选可以再加回来', funcToggle.on === false && funcToggle.disabled === false, JSON.stringify(funcToggle));

  /* ---------- 8. 恢复默认四格与显隐互不影响 ---------- */
  await clearToast(pageA);
  await pageA.evaluate(function () {
    const b = document.querySelector('[data-nav-reset]');
    if (b) b.click();
  });
  await sleep(420);
  const rstToast = await toastText(pageA);
  const nR = await navState(pageA);
  check(
    '点「恢复默认四格」：预览与计数回到默认、按钮禁用',
    nR.previewAttr === 'home,timeline,func,me' && nR.count === '已选 4 / 5 格 · 默认四格' && nR.resetDisabled === true && rstToast.indexOf('恢复默认四格') >= 0,
    nR.count + ' / ' + rstToast
  );
  await clearToast(pageA);
  await pageA.evaluate(function () {
    const c = document.querySelector('[data-layout-toggle="name"]');
    if (c) c.click();
  });
  await sleep(360);
  await clickNavToggle(pageA, 'log');
  const nL = await navState(pageA);
  check(
    '添加「孕期记录」后底栏 5 格；隐藏「八字取名」的计数仍在另一处（互不干扰）',
    nL.previewAttr === 'home,timeline,func,me,log' && nL.count === '已选 5 / 5 格 · 已自定义' && (await pageA.evaluate(function () {
      const c = document.querySelector('[data-layout-count]');
      return c ? String(c.innerText).replace(/\s+/g, ' ').trim() : '';
    })) === '已隐藏 1 项',
    nL.previewAttr + ' / ' + nL.count
  );
  await pageA.evaluate(function () {
    const c = document.querySelector('[data-layout-toggle="name"]');
    if (c) c.click();
  });
  await sleep(340);

  /* ---------- 9. 自选 5 格：底栏即时生效、宽度等分、路由高亮、刷新保留 ---------- */
  await clearToast(pageA);
  await clickNavRemove(pageA, 'timeline');
  await clickNavToggle(pageA, 'nb');
  const n5 = await navState(pageA);
  check('自选 5 格：home / func / me / log / nb', n5.previewAttr === 'home,func,me,log,nb', n5.previewAttr);
  await closeSheet(pageA);
  await visit(pageA, '#/');
  const cTabs = await tabTexts(pageA);
  check('关闭配置后底栏立即变成 5 格：首页 / 功能 / 我的 / 孕期记录 / 新生儿', cTabs.join('|') === '首页|功能|我的|孕期记录|新生儿', cTabs.join('|'));
  const ind5 = await indState(pageA);
  check(
    '5 格时指示块宽一格（innerW / 5）',
    ind5.exists && !ind5.off && Math.abs(ind5.w - ind5.innerW / 5) <= 1.5,
    ind5.w.toFixed(1) + ' vs ' + (ind5.innerW / 5).toFixed(1)
  );
  await clickTab(pageA, '孕期记录');
  const aLog = await tabAlign(pageA);
  check(
    '点自选的「孕期记录」：路由 /log、高亮与指示块对齐',
    aLog.hash === '#/log' && aLog.onId === 'log' && aLog.aligned && Boolean(await pageA.$('.page--log')),
    JSON.stringify(aLog)
  );
  await clickTab(pageA, '新生儿');
  const aNb = await tabAlign(pageA);
  check(
    '点自选的「新生儿」：路由 /nb、高亮与指示块对齐',
    aNb.hash === '#/nb' && aNb.onId === 'nb' && aNb.aligned,
    JSON.stringify(aNb)
  );
  await pageA.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(pageA);
  const rlTabs = await tabTexts(pageA);
  check('刷新后自选 5 格仍在', rlTabs.join('|') === '首页|功能|我的|孕期记录|新生儿', rlTabs.join('|'));

  /* ---------- 10. 账号同步：写进 ui.users.mama.nav ---------- */
  const stNav = await waitUiOnServer(ownerToken, function (ui) {
    const m = ui.users && ui.users.mama;
    return Boolean(m && Array.isArray(m.nav) && m.nav.join(',') === 'home,func,me,log,nb');
  });
  check(
    '服务端按账号存下 mama 的底栏槽位（ui.users.mama.nav）',
    Boolean(stNav && stNav.ui && stNav.ui.users && stNav.ui.users.mama && stNav.ui.users.mama.nav.join(',') === 'home,func,me,log,nb'),
    JSON.stringify(stNav && stNav.ui && stNav.ui.users && stNav.ui.users.mama && stNav.ui.users.mama.nav)
  );

  /* ---------- 11. 家庭默认底栏（发起人）→ 成员未设个人时继承 ---------- */
  await openLayout(pageA);
  await pageA.evaluate(function () {
    const b = document.querySelector('[data-layout-scope="family"]');
    if (b) b.click();
  });
  await sleep(360);
  const fam0 = await navState(pageA);
  check(
    '切到「整个家庭」范围：家庭底栏还没设过，预览回默认四格、计数「默认四格」',
    fam0.previewAttr === 'home,timeline,func,me' && fam0.custom === '0' && fam0.resetScope === 'family' && fam0.resetDisabled === true,
    JSON.stringify({ p: fam0.previewAttr, c: fam0.custom, s: fam0.resetScope })
  );
  await clearToast(pageA);
  await clickNavToggle(pageA, 'story');
  const fam1 = await navState(pageA);
  const famToast = await toastText(pageA);
  check(
    '家庭范围加「睡前故事」到第 5 格：提示写「家庭」语义的落位',
    fam1.previewAttr === 'home,timeline,func,me,story' && fam1.count === '已选 5 / 5 格 · 已自定义' && famToast.indexOf('加到第 5 格') >= 0,
    fam1.previewAttr + ' / ' + famToast
  );
  const stFam = await waitUiOnServer(ownerToken, function (ui) {
    const f = ui.family;
    return Boolean(f && Array.isArray(f.nav) && f.nav.join(',') === 'home,timeline,func,me,story');
  });
  check(
    '服务端存下家庭底栏（ui.family.nav）',
    Boolean(stFam && stFam.ui && stFam.ui.family && stFam.ui.family.nav.join(',') === 'home,timeline,func,me,story'),
    JSON.stringify(stFam && stFam.ui && stFam.ui.family && stFam.ui.family.nav)
  );
  await pageA.evaluate(function () {
    const b = document.querySelector('[data-layout-scope="user"]');
    if (b) b.click();
  });
  await sleep(360);
  const backUser = await navState(pageA);
  check(
    '切回「只改我自己」：mama 仍是自己的 5 格（个人优先于家庭）',
    backUser.previewAttr === 'home,func,me,log,nb' && backUser.resetScope === 'user',
    backUser.previewAttr
  );

  /* ---------- 12. 手机 A 换 baba（成员）：默认继承家庭底栏 → 改自己的 ---------- */
  await closeSheet(pageA);
  await logout(pageA);
  await clickByText(pageA, '.login__switch button', '还没有账号');
  await pageA.waitForSelector('input[name="regCode"]', { timeout: 5000 });
  await setInput(pageA, 'input[autocomplete="username"]', 'baba');
  await setInput(pageA, 'input[placeholder^="例如 妈妈"]', '爸爸');
  await setInput(pageA, '.login input[type="password"]', PW);
  await setInput(pageA, 'input[name="regCode"]', rc.code);
  await setInput(pageA, 'input[name="invite"]', hhCode);
  await submitLogin(pageA);
  await waitApp(pageA);
  check('成员 baba 注册并进入应用', (await pageA.$('.app')) !== null);
  const lgBaba = await api('/api/auth/login', { method: 'POST', body: { username: 'baba', password: PW, device: 'node' } });
  const babaToken = lgBaba.json && lgBaba.json.token;
  check('取到 baba token（成员）', Boolean(babaToken));
  await visit(pageA, '#/');
  const babaInherit = await tabTexts(pageA);
  check(
    'baba 没设个人底栏：继承家庭五格（含睡前故事）',
    babaInherit.join('|') === '首页|记录|功能|我的|睡前故事',
    babaInherit.join('|')
  );
  await openLayout(pageA);
  const b0 = await navState(pageA);
  check(
    'baba 配置页：预览家庭五格，但个人未自定义（恢复按钮禁用、无家庭范围开关）',
    b0.previewAttr === 'home,timeline,func,me,story' &&
      b0.custom === '0' &&
      b0.resetDisabled === true &&
      (await pageA.evaluate(function () {
        return !document.querySelector('[data-layout-scope="family"]');
      })) === true,
    JSON.stringify({ p: b0.previewAttr, c: b0.custom, r: b0.resetDisabled })
  );
  await clearToast(pageA);
  await clickNavRemove(pageA, 'story');
  const b1 = await navState(pageA);
  const b1Toast = await toastText(pageA);
  check(
    'baba 移除「睡前故事」：个人底栏落到 4 格并标已自定义',
    b1.previewAttr === 'home,timeline,func,me' && b1.count === '已选 4 / 5 格 · 已自定义' && b1Toast.indexOf('已从底栏移除「睡前故事」') >= 0,
    b1.previewAttr + ' / ' + b1.count
  );
  await clearToast(pageA);
  await clickNavRemove(pageA, 'timeline');
  await clickNavToggle(pageA, 'log');
  const b2 = await navState(pageA);
  check('baba 自选 baba 自己的 4 格：home / func / me / log', b2.previewAttr === 'home,func,me,log', b2.previewAttr);
  await closeSheet(pageA);
  const babaTabs = await tabTexts(pageA);
  check('baba 底栏即时生效：首页 / 功能 / 我的 / 孕期记录', babaTabs.join('|') === '首页|功能|我的|孕期记录', babaTabs.join('|'));
  const stBaba = await waitUiOnServer(babaToken, function (ui) {
    const u = ui.users && ui.users.baba;
    return Boolean(u && Array.isArray(u.nav) && u.nav.join(',') === 'home,func,me,log');
  });
  check(
    '服务端存下 baba 个人底栏，且没冲掉 mama 与家庭底栏',
    Boolean(
      stBaba &&
        stBaba.ui &&
        stBaba.ui.users &&
        stBaba.ui.users.baba &&
        stBaba.ui.users.baba.nav.join(',') === 'home,func,me,log' &&
        stBaba.ui.users.mama &&
        stBaba.ui.users.mama.nav.join(',') === 'home,func,me,log,nb' &&
        stBaba.ui.family &&
        stBaba.ui.family.nav.join(',') === 'home,timeline,func,me,story'
    ),
    JSON.stringify({
      b: stBaba && stBaba.ui && stBaba.ui.users && stBaba.ui.users.baba && stBaba.ui.users.baba.nav,
      m: stBaba && stBaba.ui && stBaba.ui.users && stBaba.ui.users.mama && stBaba.ui.users.mama.nav,
      f: stBaba && stBaba.ui && stBaba.ui.family && stBaba.ui.family.nav,
    })
  );

  /* ---------- 13. 新设备（手机 B）换账号登录：各自带出自己的底栏 ---------- */
  await pageB.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await pageB.waitForSelector('.login', { timeout: 15000 });
  await sleep(400);
  await loginAs(pageB, 'baba');
  await visit(pageB, '#/');
  const bTabsB = await tabTexts(pageB);
  check('新设备登录 baba：带出 baba 自己的四格', bTabsB.join('|') === '首页|功能|我的|孕期记录', bTabsB.join('|'));
  await loginAs(pageB, 'mama');
  await visit(pageB, '#/');
  const mTabsB = await tabTexts(pageB);
  check('新设备换 mama：带出 mama 自己的五格', mTabsB.join('|') === '首页|功能|我的|孕期记录|新生儿', mTabsB.join('|'));
  const indB = await indState(pageB);
  check(
    '新设备上 mama 的 5 格指示块宽度正确',
    indB.exists && !indB.off && Math.abs(indB.w - indB.innerW / 5) <= 1.5,
    indB.w.toFixed(1) + ' vs ' + (indB.innerW / 5).toFixed(1)
  );
  await visit(pageB, '#/me');
  await openLayout(pageB);
  const nB = await navState(pageB);
  check(
    '新设备上 mama 的配置页预览与槽位一致（5 格、已自定义）',
    nB.previewAttr === 'home,func,me,log,nb' && nB.count === '已选 5 / 5 格 · 已自定义' && nB.slots.length === 5,
    nB.previewAttr + ' / ' + nB.count
  );

  /* ---------- 14. 只读成员改底栏：只落本机，不推服务端 ---------- */
  await pageA.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(320);
  const chRole = await api('/api/household/member-role', {
    method: 'POST',
    token: ownerToken,
    body: { username: 'baba', role: 'viewer' },
  });
  check('发起人把 baba 设为只读成员', chRole.status === 200 && chRole.json && chRole.json.ok === true, JSON.stringify(chRole.json));
  await loginAs(pageA, 'baba');
  await visit(pageA, '#/');
  const v0 = await tabTexts(pageA);
  check('只读 baba 登录后仍是自己的四格', v0.join('|') === '首页|功能|我的|孕期记录', v0.join('|'));
  await openLayout(pageA);
  await clearToast(pageA);
  await clickNavRemove(pageA, 'log');
  const v1 = await navState(pageA);
  check(
    '只读成员也能调自己的底栏（[首页, 功能, 我的] 三格）',
    v1.previewAttr === 'home,func,me' && v1.count === '已选 3 / 5 格 · 已自定义',
    v1.previewAttr + ' / ' + v1.count
  );
  await closeSheet(pageA);
  const vTabs = await tabTexts(pageA);
  check('只读成员的底栏立即生效', vTabs.join('|') === '首页|功能|我的', vTabs.join('|'));
  await pageA.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(pageA);
  const vReload = await tabTexts(pageA);
  check('只读成员的底栏改动刷新后仍在（落本机）', vReload.join('|') === '首页|功能|我的', vReload.join('|'));
  await sleep(1500);
  const stV = await api('/api/state', { token: ownerToken });
  const vServer = (stV.json && stV.json.ui && stV.json.ui.users && stV.json.ui.users.baba && stV.json.ui.users.baba.nav) || [];
  check(
    '只读成员的底栏改动没有推到服务端（仍是原来的 4 格）',
    vServer.join(',') === 'home,func,me,log',
    JSON.stringify(vServer)
  );

  /* 收尾：无脚本错误 */
  check('无脚本错误', errors.length === 0, errors.slice(0, 3).join(' / '));
} catch (e) {
  console.log('  FAIL 运行中断：' + e.message);
  results.push({ name: '运行中断', ok: false, detail: e.message });
} finally {
  if (browserA) await browserA.close();
  if (browserB) await browserB.close();
  if (srv) srv.kill();
}

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n底部导航自定义  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
