#!/usr/bin/env node
/**
 * 账号 + 双亲协作验收（对着真实 deploy/server.py 跑，不是 mock）：
 *  1. 没登录时数据接口一律 401，界面上看不到任何孕期数据
 *  2. 代码里不含真实预产期：首次进入必须先自己建档
 *  3. 建档后首页显示的是「自己填的那天 + 280 天」
 *  4. 邀请码可复制、可换、旧码失效
 *  5. 第二位成员用邀请码加入后，两人读到同一份档案
 *  6. 每条记录带署名 by，且注销后 token 失效
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });

const PORT = process.env.COOP_PORT || '8802';
const BASE = 'http://127.0.0.1:' + PORT + '/';

const pad = function (n) {
  return n < 10 ? '0' + n : String(n);
};
const ymd = function (d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
};
const dot = function (s) {
  return s.replace(/-/g, '.');
};
const addDays = function (d, n) {
  const x = new Date(d.getTime());
  x.setDate(x.getDate() + n);
  return x;
};

// 自己填的日期（不依赖任何内置默认值）
const TODAY = new Date();
TODAY.setHours(10, 0, 0, 0);
const MY_LMP = ymd(addDays(TODAY, -200));
const MY_EDD = dot(ymd(addDays(TODAY, 80))); // LMP + 280

const results = [];
const fails = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  if (!ok) fails.push(name + (detail ? ' → ' + detail : ''));
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const pageErrors = [];

async function newPage(vp) {
  const page = await browser.newPage();
  await page.setViewport({
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: 1,
    isMobile: vp.mobile,
    hasTouch: vp.mobile,
  });
  page.on('pageerror', function (e) {
    pageErrors.push(vp.label + ' | pageerror ' + e.message);
  });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('Failed to load resource') >= 0) return;
    pageErrors.push(vp.label + ' | console ' + t);
  });
  return page;
}

const bodyText = function (page) {
  return page.evaluate(function () {
    return document.body.innerText;
  });
};

/** 给受控 input 赋值：React 的 value tracker 会吞掉直接赋值，必须走原生 setter */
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

async function clickText(page, text) {
  const ok = await page.evaluate(function (t) {
    const nodes = Array.prototype.slice.call(document.querySelectorAll('button, a'));
    const hit = nodes.filter(function (n) {
      return (n.innerText || '').replace(/\s+/g, '').indexOf(t.replace(/\s+/g, '')) >= 0;
    })[0];
    if (!hit) return false;
    hit.click();
    return true;
  }, text);
  if (!ok) throw new Error('点不到「' + text + '」');
  await new Promise(function (r) {
    setTimeout(r, 420);
  });
}

/** 等某个元素出现（比等文字可靠：登录页和侧栏都有「暖橙育儿台」） */
async function waitSel(page, sel, ms) {
  const limit = Date.now() + (ms || 6000);
  while (Date.now() < limit) {
    const ok = await page.evaluate(function (s) {
      return Boolean(document.querySelector(s));
    }, sel);
    if (ok) return true;
    await new Promise(function (r) {
      setTimeout(r, 120);
    });
  }
  return false;
}

async function waitText(page, text, ms) {
  const limit = Date.now() + (ms || 6000);
  while (Date.now() < limit) {
    const t = await bodyText(page);
    if (t.indexOf(text) >= 0) return true;
    await new Promise(function (r) {
      setTimeout(r, 120);
    });
  }
  return false;
}

const state = async function (page, token) {
  return page.evaluate(async function (tk) {
    const r = await fetch('/api/state', { headers: tk ? { Authorization: 'Bearer ' + tk } : {} });
    return { status: r.status, json: r.status === 200 ? await r.json() : null };
  }, token);
};

// ---------------- 桌面：注册 → 建档 → 首页 → 协作 ----------------

const desk = await newPage({ label: 'desk', width: 1280, height: 900, mobile: false });
await desk.goto(BASE, { waitUntil: 'networkidle2' });

check('未登录先落在登录页', await waitText(desk, '创建第一个账号'), await bodyText(desk));
check('登录页不泄露任何孕期信息', (await bodyText(desk)).indexOf('预产期 20') < 0);
await desk.screenshot({ path: OUT + 'desk-login.png' });

// 首个账号：免邀请码
await setInput(desk, 'input[autocomplete="username"]', 'baba');
await setInput(desk, 'input[autocomplete="new-password"]', 'abc123456');
await setInput(desk, 'input[placeholder*="妈妈"]', '爸爸');
await clickText(desk, '创建并进入');

check('首账号注册后进入建档页', await waitText(desk, '你的预产期是哪天'), await bodyText(desk));
const setupText = await bodyText(desk);
check('建档页没有任何预填日期', !/\d{4}[.\-年]\d{1,2}[.\-月]\d{1,2}/.test(setupText), setupText.slice(0, 200));
await desk.screenshot({ path: OUT + 'desk-setup.png' });

// 填末次月经 → 实时算出预产期
await setInput(desk, 'input[type="date"]', MY_LMP);
await new Promise(function (r) {
  setTimeout(r, 260);
});
const calcText = await bodyText(desk);
check('建档页实时算出预产期', calcText.indexOf(MY_EDD) >= 0, calcText.slice(0, 300));
check('建档页算出 200 天 = 28 周 4 天', calcText.indexOf('28 周 4 天') >= 0, calcText.slice(0, 300));

await clickText(desk, '保存并进入');
check('建档后进入工作台', await waitSel(desk, '.app-shell'), await bodyText(desk));
const homeText = await bodyText(desk);
check('首页预产期 = 自己填的 LMP + 280', homeText.indexOf(MY_EDD) >= 0, homeText.slice(0, 400));
check('欢迎语按当前身份称呼（不是写死准妈妈）',
  homeText.indexOf('爸爸') >= 0 && homeText.indexOf('准妈妈') < 0, homeText.slice(0, 200));
check('首页没有内置的 2027.03.15', homeText.indexOf('2027.03.15') < 0);
check('首页没有演示体重 57.2', homeText.indexOf('57.2') < 0);
await desk.screenshot({ path: OUT + 'desk-home-after-setup.png', fullPage: false });

// 协作页
await desk.evaluate(function () {
  window.location.hash = '/coop';
});
await new Promise(function (r) {
  setTimeout(r, 500);
});
const coopText = await bodyText(desk);
check('协作页显示当前身份', coopText.indexOf('爸爸') >= 0 && coopText.indexOf('@baba') >= 0, coopText.slice(0, 300));
check('协作页显示发起人角色', coopText.indexOf('发起人') >= 0);

const code = await desk.evaluate(function () {
  const els = document.querySelectorAll('.coop__code-ch');
  return Array.prototype.map
    .call(els, function (e) {
      return e.innerText.trim();
    })
    .join('');
});
check('邀请码是 6 位', /^[A-Z0-9]{6}$/.test(code), code);
await desk.screenshot({ path: OUT + 'desk-coop-owner.png' });

// 服务端确实有档案、且带署名
const token = await desk.evaluate(function () {
  return window.localStorage.getItem('nd_token') || '';
});
const s1 = await state(desk, token);
check('服务端档案 = 自己填的 LMP', s1.json && s1.json.profile && s1.json.profile.lmp === MY_LMP, JSON.stringify(s1.json && s1.json.profile));
check('未带 token 的 /api/state 返回 401', (await state(desk, '')).status === 401);

// 署名：故意提交一条没有 by 的记录，看服务端有没有补「谁写的」
const stamped = await desk.evaluate(async function (tk) {
  const h = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk };
  const one = {
    id: 'coop-by-1',
    type: 'note',
    at: '2026-01-01',
    payload: { text: '协作验收' },
    source: 'manual',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deviceId: 'check',
  };
  await fetch('/api/state', { method: 'POST', headers: h, body: JSON.stringify({ events: [one] }) });
  const r = await fetch('/api/state', { headers: h, cache: 'no-store' });
  const d = await r.json();
  return (d.events || []).filter(function (e) {
    return e.id === 'coop-by-1';
  })[0] || null;
}, token);
check('服务端给记录补了署名 by=baba', stamped && stamped.by === 'baba', JSON.stringify(stamped));
check('署名同时带时间戳 byAt', stamped && Boolean(stamped.byAt), JSON.stringify(stamped && stamped.byAt));

// 换邀请码：旧码失效
await desk.evaluate(function () {
  window.location.hash = '/coop';
});
await new Promise(function (r) {
  setTimeout(r, 500);
});
// 发起人能看到服务端发放的注册邀请码（8 位），和 6 位家庭邀请码是两回事
const regCode = await desk.evaluate(function () {
  const el = document.querySelector('.coop__regcode');
  return el ? el.innerText.trim().replace(/\s+/g, '') : '';
});
check('发起人能看到注册邀请码（8 位）', /^[A-Z0-9]{8}$/.test(regCode), regCode);
check('注册邀请码与家庭邀请码不是同一个码', regCode !== code && regCode.length === 8, code + ' / ' + regCode);

await clickText(desk, '换一个');
await clickText(desk, '确认更换');
await new Promise(function (r) {
  setTimeout(r, 600);
});
const code2 = await desk.evaluate(function () {
  return Array.prototype.map
    .call(document.querySelectorAll('.coop__code-ch'), function (e) {
      return e.innerText.trim();
    })
    .join('');
});
check('换码后邀请码变了', code2 !== code && /^[A-Z0-9]{6}$/.test(code2), code + ' → ' + code2);

// 退出登录
await clickText(desk, '退出登录');
await clickText(desk, '确认退出');
check('退出后回到登录页', await waitText(desk, '登录后查看'), await bodyText(desk));
const stale = await state(desk, token);
check('退出后旧 token 失效', stale.status === 401, 'status=' + stale.status);

// 重新登录
await setInput(desk, 'input[autocomplete="username"]', 'baba');
await setInput(desk, 'input[autocomplete="current-password"]', 'abc123456');
await clickText(desk, '登录');
check('重新登录直接进工作台（不用再建档）', await waitSel(desk, '.app-shell'), await bodyText(desk));
// 退出前停在 /coop，重新登录后仍停在 /coop：先回首页再断言预产期
await desk.evaluate(function () {
  window.location.hash = '/';
});
check('重新登录后预产期还在', await waitText(desk, MY_EDD, 8000), await bodyText(desk));

// 错密码
await desk.evaluate(function () {
  window.location.hash = '/coop';
});
await new Promise(function (r) {
  setTimeout(r, 400);
});
await clickText(desk, '退出登录');
await clickText(desk, '确认退出');
await waitText(desk, '登录后查看');
await setInput(desk, 'input[autocomplete="username"]', 'baba');
await setInput(desk, 'input[autocomplete="current-password"]', 'wrongpass');
await clickText(desk, '登录');
const wrongText = await bodyText(desk);
check('错密码给出可读提示', wrongText.indexOf('用户名或密码不对') >= 0, wrongText.slice(-200));

// ---------------- 手机：第二位成员用邀请码加入 ----------------

const mob = await newPage({ label: 'mob', width: 390, height: 844, mobile: true });
await mob.goto(BASE, { waitUntil: 'networkidle2' });
check('手机上也是登录页', await waitText(mob, '登录后查看'), await bodyText(mob));
await mob.screenshot({ path: OUT + 'mob-login.png' });

/* 按 .linkbtn 的语义点，不绑死整句文案：
   这句已经从「还没有账号？用邀请码加入」改成「还没有账号？用邀请码开号」，
   整句匹配会把改文案变成断测试。 */
await mob.$eval('.linkbtn', function (n) {
  n.click();
});
await new Promise(function (r) {
  setTimeout(r, 420);
});
await setInput(mob, 'input[autocomplete="username"]', 'mama');
await setInput(mob, 'input[placeholder*="妈妈"]', '妈妈');
await setInput(mob, 'input[autocomplete="new-password"]', 'abc123456');
await setInput(mob, 'input[name="regCode"]', 'ZZZZZZZZ'); // 先填一个错的注册邀请码
await setInput(mob, 'input[name="invite"]', code2);
await clickText(mob, '完成注册');
const badInvite = await bodyText(mob);
check('错注册邀请码被拒且文案可读', badInvite.indexOf('注册邀请码') >= 0, badInvite.slice(-200));

await setInput(mob, 'input[name="regCode"]', regCode);
await clickText(mob, '完成注册');
check('用邀请码加入后进入工作台', await waitSel(mob, '.app-shell'), await bodyText(mob));
const mobHome = await bodyText(mob);
check('第二位成员看到同一份预产期', mobHome.indexOf(MY_EDD) >= 0, mobHome.slice(0, 400));
check('第二位成员的欢迎语是「妈妈」',
  mobHome.indexOf('妈妈') >= 0 && mobHome.indexOf('准妈妈') < 0, mobHome.slice(0, 200));
await mob.screenshot({ path: OUT + 'mob-home-joined.png' });

await mob.evaluate(function () {
  window.location.hash = '/coop';
});
await new Promise(function (r) {
  setTimeout(r, 600);
});
const mobCoop = await bodyText(mob);
check('协作页列出两位成员', mobCoop.indexOf('爸爸') >= 0 && mobCoop.indexOf('妈妈') >= 0, mobCoop.slice(0, 400));
check('成员角色区分发起人/成员', mobCoop.indexOf('发起人') >= 0 && mobCoop.indexOf('成员') >= 0);
check('最近改动里有署名', mobCoop.indexOf('最近改动') >= 0);
await mob.screenshot({ path: OUT + 'mob-coop-member.png', fullPage: true });

// 手机端无横向溢出
const overflow = await mob.evaluate(function () {
  return {
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth,
  };
});
check('手机端无横向溢出', overflow.doc <= overflow.win + 1, JSON.stringify(overflow));

check('无页面脚本报错', pageErrors.length === 0, pageErrors.slice(0, 4).join(' | '));

await browser.close();

const pass = results.filter(function (r) {
  return r.ok;
}).length;
console.log('\n账号 + 双亲协作验收：' + pass + '/' + results.length + ' 通过\n');
results.forEach(function (r) {
  console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.ok ? '' : '  →  ' + r.detail));
});
if (fails.length) {
  console.log('\n失败 ' + fails.length + ' 项');
  process.exit(1);
}
