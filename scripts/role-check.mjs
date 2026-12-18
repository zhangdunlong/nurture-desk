#!/usr/bin/env node
/**
 * 只读成员（viewer）浏览器端到端验收。
 *
 * 自起临时服务端（deploy/server.py + dist 静态），用两个隔离的浏览器上下文分别登录
 * 发起人和成员，走完整条真实路径：
 *   发起人注册 → 成员用邀请码注册 → 成员可写（收藏故事）
 *   → 发起人在「双亲协作 › 家庭成员」把成员设为只读
 *   → 成员刷新后出现只读提示条 / 徽章「只读成员」
 *   → 成员点写入口（收藏故事）被挡下并弹只读说明，数据未变
 *   → 成员仍可浏览、仍可调自己的界面布局（本机生效、刷新仍在）
 *   → 发起人改回成员 → 成员恢复可写 → 无 console 错误 / 无横向溢出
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
const PORT = process.env.ROLE_PORT || '8809';
const BASE = 'http://127.0.0.1:' + PORT + '/';
const PW = 'Role#2026x';

const DATA = path.join(ROOT, '.tmp', 'role-e2e-' + Date.now());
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
      opts.token ? { Authorization: 'Bearer ' + opts.token } : {},
    ),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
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
    value,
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
    text,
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
      /* 先看建档门禁：正在拉服务端数据时 .app 也会短暂出现（Pulling 占位），
         不能把它当成「已经进入应用」，否则会停在建档页上。 */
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
        { timeout: 20000 },
      );
      await sleep(500);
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
  await sleep(600);
}

async function noOverflow(page) {
  return page.evaluate(function () {
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  });
}

try {
  /* ---------- 1. 发起人注册并建档 ---------- */
  const owner = await newPage('owner');
  await owner.goto(BASE + '#/login', { waitUntil: 'domcontentloaded' });
  await owner.waitForSelector('.login', { timeout: 15000 });
  const firstTitle = await owner.evaluate(function () {
    const t = document.querySelector('.login__title');
    return t ? String(t.innerText).trim() : '';
  });
  check('首次打开显示「创建第一个账号」', firstTitle === '创建第一个账号', firstTitle);
  await setInput(owner, 'input[autocomplete="username"]', 'mama');
  await setInput(owner, 'input[placeholder^="例如 妈妈"]', '妈妈');
  await setInput(owner, '.login input[type="password"]', PW);
  await owner.evaluate(function () {
    const b = document.querySelector('.login form button[type="submit"]');
    if (b) b.click();
  });
  await waitApp(owner);
  check('发起人注册后进入应用', (await owner.$('.app')) !== null, await owner.evaluate(function () { return location.hash + ' | ' + document.body.innerText.slice(0, 60).replace(/\s+/g, ' '); }));

  /* ---------- 2. 通过接口取注册码 + 家庭码（只取数据，注册仍走界面） ---------- */
  const lg = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: PW, device: 'node' } });
  check('发起人可登录取码', lg.status === 200 && lg.json.token, String(lg.status));
  const ownerToken = lg.json.token;
  const hhCode = lg.json.household.code;
  const rcs = await api('/api/regcodes', { token: ownerToken });
  const rc = (rcs.json.codes || []).filter(function (c) {
    return c.remaining > 0 && (c.kind || 'family') === 'family';
  })[0];
  check('发起人手里有可用注册码', Boolean(rc && rc.code), rc ? rc.code : '');

  /* ---------- 3. 成员用邀请码注册（界面） ---------- */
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
  check('成员注册后进入应用', (await member.$('.app')) !== null, await member.evaluate(function () { return location.hash + ' | ' + document.body.innerText.slice(0, 60).replace(/\s+/g, ' '); }));
  const mHasBar0 = await member.$('[data-readonly-bar]');
  check('成员初始没有只读提示条', mHasBar0 === null);

  /* ---------- 4. 成员（未降级）可以写：收藏一篇故事 ---------- */
  await gotoHash(member, '#/story');
  await member.waitForSelector('.st-card', { timeout: 8000 });
  await member.evaluate(function () {
    const cards = document.querySelectorAll('.st-card');
    if (cards[0]) cards[0].click();
  });
  await member.waitForSelector('.st-acts', { timeout: 8000 });
  await sleep(300);
  await member.evaluate(function () {
    const acts = Array.prototype.slice.call(document.querySelectorAll('.st-act'));
    const hit = acts.filter(function (b) {
      return String(b.innerText || '').indexOf('收藏') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(500);
  const favText0 = await member.evaluate(function () {
    const acts = Array.prototype.slice.call(document.querySelectorAll('.st-act'));
    const hit = acts.filter(function (b) {
      return String(b.innerText || '').indexOf('收藏') >= 0;
    })[0];
    return hit ? String(hit.innerText).trim() : '';
  });
  check('成员可收藏故事（写成功）', favText0.indexOf('已收藏') >= 0, favText0);
  const mGate0 = await member.$('[data-viewer-gate]');
  check('成员收藏时没有被挡提示', mGate0 === null);

  /* ---------- 5. 发起人把成员设为只读 ---------- */
  await gotoHash(owner, '#/coop');
  await owner.waitForSelector('[data-member-role="baba"]', { timeout: 10000 });
  const ownerSelfBtn = await owner.$('[data-member-role="mama"]');
  check('发起人自己那一行没有改权限按钮', ownerSelfBtn === null);
  const before = await owner.evaluate(function () {
    const b = document.querySelector('[data-member-role="baba"]');
    const row = b.closest('.row');
    const badge = row.querySelector('.badge');
    return {
      text: String(b.innerText).trim(),
      next: b.getAttribute('data-member-role-next'),
      row: String(row.innerText).replace(/\s+/g, ' '),
      badge: badge ? String(badge.innerText).trim() : '',
    };
  });
  check('成员行初始是「设为只读」', before.text === '设为只读' && before.next === 'viewer', JSON.stringify(before));
  check('成员行初始徽章是「成员」', before.badge === '成员', before.badge);

  await owner.evaluate(function () {
    const b = document.querySelector('[data-member-role="baba"]');
    if (b) b.click();
  });
  const toggled = await waitFor(
    owner,
    function () {
      const b = document.querySelector('[data-member-role="baba"]');
      return b && b.getAttribute('data-member-role-next') === 'member' ? String(b.innerText).trim() : '';
    },
    8000,
  );
  check('点「设为只读」后按钮变成「改回成员」', toggled === '改回成员', String(toggled));
  const ownerToast = await owner.evaluate(function () {
    const t = document.querySelector('[data-toast="1"]');
    return t ? String(t.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('发起人看到成功提示', ownerToast.indexOf('设为只读') >= 0, ownerToast);
  const ownerRow = await owner.evaluate(function () {
    const b = document.querySelector('[data-member-role="baba"]');
    return b ? String(b.closest('.row').innerText).replace(/\s+/g, ' ') : '';
  });
  check('成员行徽章变为「只读成员」', ownerRow.indexOf('只读成员') >= 0, ownerRow);
  const ownerBar = await owner.$('[data-readonly-bar]');
  check('发起人自己不会出现只读提示条', ownerBar === null);

  /* ---------- 6. 成员端刷新：只读提示条 + 徽章 + 仍可读 ---------- */
  await member.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(member);
  const bar = await waitFor(
    member,
    function () {
      const el = document.querySelector('[data-readonly-bar="1"]');
      return el ? String(el.innerText).replace(/\s+/g, ' ').trim() : '';
    },
    8000,
  );
  check('成员刷新后出现只读提示条', Boolean(bar) && bar.indexOf('只读成员') >= 0, String(bar));
  check('只读提示条写清怎么改回来', String(bar).indexOf('双亲协作') >= 0 && String(bar).indexOf('改回成员') >= 0, String(bar));

  await gotoHash(member, '#/coop');
  await member.waitForSelector('.coop__member-acts', { timeout: 8000 });
  await sleep(500);
  const mCoop = await member.evaluate(function () {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.row'));
    const self = rows.filter(function (r) {
      return String(r.innerText || '').indexOf('（我）') >= 0;
    })[0];
    return {
      self: self ? String(self.innerText).replace(/\s+/g, ' ') : '',
      roleBtns: document.querySelectorAll('[data-member-role]').length,
    };
  });
  check('成员端自己那行徽章是「只读成员」', mCoop.self.indexOf('只读成员') >= 0, mCoop.self);
  check('成员端看不到改权限按钮', mCoop.roleBtns === 0, String(mCoop.roleBtns));

  /* ---------- 7. 成员写入口被挡：收藏另一篇故事 ---------- */
  await gotoHash(member, '#/story');
  await member.waitForSelector('.st-card', { timeout: 8000 });
  await member.evaluate(function () {
    const cards = document.querySelectorAll('.st-card');
    if (cards[1]) cards[1].click();
  });
  await member.waitForSelector('.st-acts', { timeout: 8000 });
  await sleep(300);
  const favBefore = await member.evaluate(function () {
    const acts = Array.prototype.slice.call(document.querySelectorAll('.st-act'));
    const hit = acts.filter(function (b) {
      return String(b.innerText || '').indexOf('收藏') >= 0;
    })[0];
    return hit ? String(hit.innerText).trim() : '';
  });
  await member.evaluate(function () {
    const acts = Array.prototype.slice.call(document.querySelectorAll('.st-act'));
    const hit = acts.filter(function (b) {
      return String(b.innerText || '').indexOf('收藏') >= 0;
    })[0];
    if (hit) hit.click();
  });
  const gate = await waitFor(
    member,
    function () {
      const el = document.querySelector('[data-viewer-gate="1"]');
      if (!el) return null;
      return {
        text: String(el.innerText).replace(/\s+/g, ' ').trim(),
        blocked: el.getAttribute('data-blocked'),
        buttons: el.querySelectorAll('button').length,
      };
    },
    4000,
  );
  check('只读成员点写入口弹出只读说明', Boolean(gate) && gate.blocked === '收藏故事', JSON.stringify(gate));
  check(
    '只读说明文案正确且没有「去登录/本机」按钮',
    Boolean(gate) && gate.text.indexOf('只读成员') >= 0 && gate.text.indexOf('收藏故事') >= 0 && gate.buttons === 0,
    gate ? gate.text : '',
  );
  const favAfter = await member.evaluate(function () {
    const acts = Array.prototype.slice.call(document.querySelectorAll('.st-act'));
    const hit = acts.filter(function (b) {
      return String(b.innerText || '').indexOf('收藏') >= 0;
    })[0];
    return hit ? String(hit.innerText).trim() : '';
  });
  check('被挡下后收藏状态没有变', favAfter === favBefore && favBefore === '收藏', favBefore + ' → ' + favAfter);
  const stAfter = await api('/api/state', { token: ownerToken });
  const favEvents = (stAfter.json.events || []).filter(function (e) {
    return e.type === 'story_fav' && !e.deletedAt;
  });
  check('服务端只留下成员降级前那 1 条收藏', favEvents.length === 1, 'story_fav=' + favEvents.length);

  /* ---------- 7b. 只读成员从记录页快捷记录写胎动也被数据层挡下 ---------- */
  await waitFor(
    member,
    function () {
      return document.querySelector('[data-viewer-gate]') === null;
    },
    7000,
  );
  await gotoHash(member, '#/timeline');
  await member.waitForSelector('[data-tl-quick]', { timeout: 8000 });
  await sleep(400);
  await member.evaluate(function () {
    const b = document.querySelector('[data-tl-quick] [data-quick="fetal"]');
    if (b) {
      b.focus();
      b.click();
    }
  });
  await member.waitForSelector('[data-quick-panel="fetal"]', { timeout: 5000 });
  await sleep(350);
  await member.evaluate(function () {
    const plus = Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="fetal"] button')).filter(function (b) {
      return String(b.innerText || '').indexOf('记一次') >= 0;
    })[0];
    if (plus) plus.click();
  });
  await sleep(220);
  await member.evaluate(function () {
    const save = Array.prototype.slice.call(document.querySelectorAll('[data-quick-panel="fetal"] button')).filter(function (b) {
      return String(b.innerText || '').indexOf('保存本轮') >= 0;
    })[0];
    if (save) save.click();
  });
  const quickGate = await waitFor(
    member,
    function () {
      const gateEl = document.querySelector('[data-viewer-gate="1"]');
      const panel = document.querySelector('[data-quick-panel="fetal"]');
      if (!gateEl || !panel) return null;
      const alertEl = panel.querySelector('[role="alert"]');
      return {
        gateText: String(gateEl.innerText || '').replace(/\s+/g, ' ').trim(),
        blocked: gateEl.getAttribute('data-blocked'),
        gateButtons: gateEl.querySelectorAll('button').length,
        alert: alertEl ? String(alertEl.innerText || '').replace(/\s+/g, ' ').trim() : '',
        count: String((document.querySelector('[data-fetal-count]') || {}).innerText || '').trim(),
      };
    },
    4000,
  );
  check(
    '只读成员点快捷记录保存被数据层挡下（面板不关、弹出只读说明、无「去登录/本机」按钮）',
    Boolean(quickGate) && quickGate.blocked === '记录' && quickGate.gateButtons === 0 && quickGate.gateText.indexOf('只读成员') >= 0,
    quickGate ? quickGate.gateText : 'no gate',
  );
  check(
    '快捷记录面板内同时说明只读未保存，本轮计数不会被清掉',
    Boolean(quickGate) && quickGate.alert.indexOf('只读成员') >= 0 && quickGate.count === '1',
    quickGate ? quickGate.alert + ' / 计数 ' + quickGate.count : '',
  );
  const stQuick = await api('/api/state', { token: ownerToken });
  const fetalServer = (stQuick.json.events || []).filter(function (e) {
    return e.type === 'fetal_movement' && !e.deletedAt;
  });
  check('只读成员快捷记录没有写进服务端', fetalServer.length === 0, 'fetal_movement=' + fetalServer.length);
  const quickLocal = await member.evaluate(async function () {
    const db = await new Promise(function (res, rej) {
      const r = indexedDB.open('nurture', 2);
      r.onsuccess = function () {
        res(r.result);
      };
      r.onerror = function () {
        rej(r.error);
      };
    });
    const all = await new Promise(function (res, rej) {
      const q = db.transaction('events', 'readonly').objectStore('events').getAll();
      q.onsuccess = function () {
        res(q.result || []);
      };
      q.onerror = function () {
        rej(q.error);
      };
    });
    db.close();
    return all.filter(function (e) {
      return e.type === 'fetal_movement' && !e.deletedAt;
    }).length;
  });
  check('只读成员快捷记录本机库也没有多出胎动', quickLocal === 0, '本机 fetal_movement=' + quickLocal);
  await member.evaluate(function () {
    const b = document.querySelector('[data-sheet="1"] .sheet__close');
    if (b) b.click();
  });
  await sleep(400);
  check(
    '关闭面板后仍留在记录页原路由',
    (await member.evaluate(function () {
      return window.location.hash;
    })) === '#/timeline',
    await member.evaluate(function () {
      return window.location.hash;
    }),
  );

  /* ---------- 8. 成员仍可调自己的界面布局（本机生效、刷新仍在） ---------- */
  await waitFor(
    member,
    function () {
      return document.querySelector('[data-viewer-gate]') === null;
    },
    7000,
  );
  await gotoHash(member, '#/me');
  await member.waitForSelector('[data-layout-open]', { timeout: 8000 });
  await member.evaluate(function () {
    const b = document.querySelector('[data-layout-open]');
    if (b) b.click();
  });
  await member.waitForSelector('.sheet .layout-set', { timeout: 5000 });
  await sleep(400);
  const onBefore = await member.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="name"]');
    return r ? r.getAttribute('data-layout-on') : null;
  });
  await member.evaluate(function () {
    const c = document.querySelector('input[data-layout-toggle="name"]');
    if (c) c.click();
  });
  await sleep(450);
  const onAfter = await member.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="name"]');
    return r ? r.getAttribute('data-layout-on') : null;
  });
  check('只读成员可切换自己的入口显隐', onBefore === '1' && onAfter === '0', onBefore + ' → ' + onAfter);
  const gateAfterLayout = await member.$('[data-viewer-gate]');
  check('调布局不会被只读挡下', gateAfterLayout === null);
  await member.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(300);
  await member.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(member);
  await gotoHash(member, '#/me');
  await member.waitForSelector('[data-layout-open]', { timeout: 8000 });
  await member.evaluate(function () {
    const b = document.querySelector('[data-layout-open]');
    if (b) b.click();
  });
  await member.waitForSelector('.sheet .layout-set', { timeout: 5000 });
  await sleep(400);
  const onReload = await member.evaluate(function () {
    const r = document.querySelector('.layout-row[data-layout-id="name"]');
    return r ? r.getAttribute('data-layout-on') : null;
  });
  check('只读成员的布局改动刷新后仍在', onReload === '0', String(onReload));
  await member.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(300);
  check('只读成员页面无横向溢出', await noOverflow(member));

  /* ---------- 9. 发起人改回成员：成员恢复可写 ---------- */
  await owner.evaluate(function () {
    const b = document.querySelector('[data-member-role="baba"]');
    if (b) b.click();
  });
  const back = await waitFor(
    owner,
    function () {
      const b = document.querySelector('[data-member-role="baba"]');
      return b && b.getAttribute('data-member-role-next') === 'viewer' ? String(b.innerText).trim() : '';
    },
    8000,
  );
  check('发起人可把成员改回成员', back === '设为只读', String(back));

  await member.reload({ waitUntil: 'domcontentloaded' });
  await waitApp(member);
  const barGone = await member.$('[data-readonly-bar]');
  check('改回成员后只读提示条消失', barGone === null);

  await gotoHash(member, '#/story');
  await member.waitForSelector('.st-card', { timeout: 8000 });
  await member.evaluate(function () {
    const cards = document.querySelectorAll('.st-card');
    if (cards[1]) cards[1].click();
  });
  await member.waitForSelector('.st-acts', { timeout: 8000 });
  await sleep(300);
  await member.evaluate(function () {
    const acts = Array.prototype.slice.call(document.querySelectorAll('.st-act'));
    const hit = acts.filter(function (b) {
      return String(b.innerText || '').indexOf('收藏') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(700);
  const favText1 = await member.evaluate(function () {
    const acts = Array.prototype.slice.call(document.querySelectorAll('.st-act'));
    const hit = acts.filter(function (b) {
      return String(b.innerText || '').indexOf('收藏') >= 0;
    })[0];
    return hit ? String(hit.innerText).trim() : '';
  });
  check('改回成员后可以正常收藏', favText1.indexOf('已收藏') >= 0, favText1);
  const mGate1 = await member.$('[data-viewer-gate]');
  check('改回成员后不再出现只读挡下提示', mGate1 === null);
  const st2 = await api('/api/state', { token: ownerToken });
  const favEvents2 = (st2.json.events || []).filter(function (e) {
    return e.type === 'story_fav' && !e.deletedAt;
  });
  check('恢复成员后的收藏已同步到服务端', favEvents2.length === 2, 'story_fav=' + favEvents2.length);
  check('发起人页面无横向溢出', await noOverflow(owner));

  await owner.screenshot({ path: path.join(OUT, 'role-owner-coop.png') });
  await member.screenshot({ path: path.join(OUT, 'role-member-story.png') });
} catch (e) {
  check('脚本执行未中断', false, e && e.message ? e.message : String(e));
} finally {
  check('无页面脚本错误', errors.length === 0, errors.join(' ; '));
  await browser.close();
  srv.kill();
}

const passed = results.filter(function (r) {
  return r.ok;
}).length;
for (const r of results) if (!r.ok) console.log('[fail] ' + r.name + (r.detail ? ' → ' + r.detail : ''));
console.log('\n' + passed + '/' + results.length + ' 通过');
process.exit(results.length && passed === results.length ? 0 : 1);
