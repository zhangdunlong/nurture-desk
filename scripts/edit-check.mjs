#!/usr/bin/env node
/**
 * 「资料可编辑」界面验收（真浏览器 + 真 server.py，自起临时实例）。
 *
 * 用户两次说「资料不能编辑」，所以这一轮不能只靠接口断言 ——
 * 必须在真实页面上点：改预产期 / 改称呼 / 改密码 / 改家名，
 * 每一条都走「点按钮 → 弹层出现 → 填值 → 保存 → 页面上的数字变了」。
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots') + path.sep;
mkdirSync(OUT, { recursive: true });

const PORT = process.env.EDIT_PORT || "8811";
const BASE = 'http://127.0.0.1:' + PORT + '/';
const DATA = path.join(ROOT, '.tmp', 'edit-check-' + Date.now());
mkdirSync(DATA, { recursive: true });

const results = [];
const fails = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  if (!ok) fails.push(name + (detail ? ' → ' + detail : ''));
  console.log((ok ? '[ok] ' : '[!!] ') + name + (ok || !detail ? '' : ' → ' + detail));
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
let srvLog = '';
srv.stdout.on('data', function (b) {
  srvLog += String(b);
});
srv.stderr.on('data', function (b) {
  srvLog += String(b);
});

async function waitHealth(ms) {
  const limit = Date.now() + (ms || 15000);
  while (Date.now() < limit) {
    try {
      const r = await fetch(BASE + 'healthz');
      if (r.ok) return true;
    } catch {
      /* 还没起来 */
    }
    await new Promise(function (r) {
      setTimeout(r, 200);
    });
  }
  return false;
}

async function api(p, opts) {
  const o = opts || {};
  const headers = { 'content-type': 'application/json' };
  if (o.token) headers.authorization = 'Bearer ' + o.token;
  const r = await fetch(BASE + p.replace(/^\//, ''), {
    method: o.method || 'GET',
    headers: headers,
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  let json = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status, json: json };
}

function ymd(d) {
  const p = function (n) {
    return (n < 10 ? '0' : '') + n;
  };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return ymd(d);
}

if (!(await waitHealth(20000))) {
  console.log('服务没起来，日志：\n' + srvLog);
  if (srv) srv.kill();
  process.exit(1);
}

// 先建一个账号（第一个注册的人是这个家的发起人）
const reg = await api('/api/auth/register', {
  method: 'POST',
  body: { username: 'mama', password: 'abc123', displayName: '妈妈', device: 'ui-test' },
});
const TOKEN = reg.json && reg.json.token;
if (!TOKEN) {
  console.log('注册失败：' + JSON.stringify(reg.json));
  srv.kill();
  process.exit(1);
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const pageErrors = [];
const page = await browser.newPage();
await page.bringToFront();
await page.setViewport({ width: 390, height: 860, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
page.on('pageerror', function (e) {
  pageErrors.push('pageerror ' + e.message);
});
page.on('console', function (m) {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (t.indexOf('Failed to load resource') >= 0) return;
  pageErrors.push('console ' + t);
});

const sleep = function (ms) {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
};
const bodyText = function () {
  return page.evaluate(function () {
    return document.body.innerText;
  });
};
async function waitFor(fn, ms, label) {
  const limit = Date.now() + (ms || 6000);
  while (Date.now() < limit) {
    if (await fn()) return true;
    await sleep(120);
  }
  throw new Error('等不到 ' + (label || '条件'));
}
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
  await sleep(120);
}
async function clickSel(sel) {
  const ok = await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  if (!ok) throw new Error('点不到 ' + sel);
  await sleep(420);
}
async function clickText(text) {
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
  await sleep(420);
}
async function waitSheet(title) {
  await waitFor(async function () {
    return await page.evaluate(function (t) {
      const sh = document.querySelector('.sheet');
      if (!sh) return false;
      return (sh.innerText || '').indexOf(t) >= 0;
    }, title);
  }, 6000, '弹层「' + title + '」');
}

try {
  // ---- 1. 登录态进来，先建档 ----
  await page.goto(BASE + '#/me', { waitUntil: 'domcontentloaded' });
  await page.evaluate(function (t) {
    window.localStorage.setItem('nd_token', t);
  }, TOKEN);
  await page.reload({ waitUntil: 'domcontentloaded' });

  await waitFor(async function () {
    return await page.evaluate(function () {
      return Boolean(document.querySelector('input[type=date]'));
    });
  }, 8000, '建档页');
  check('登录后先要求自己填预产期', (await bodyText()).indexOf('你的预产期是哪天') >= 0);

  const lmp0 = daysAgo(90);
  await setInput('input[type=date]', lmp0);
  await clickText('保存并进入');
  await waitFor(async function () {
    return (await bodyText()).indexOf('孕期档案') >= 0;
  }, 8000, '我的页');
  check('建档后进到「我的」', (await bodyText()).indexOf('孕期档案') >= 0);

  // ---- 2. 改预产期 ----
  check('「我的」有修改预产期的入口', await page.evaluate(function () {
    return Boolean(document.querySelector('[data-edit-profile]'));
  }));
  await clickSel('[data-edit-profile]');
  await waitSheet('修改预产期');
  check('点了「修改」弹出预产期弹层', await page.evaluate(function () {
    const sh = document.querySelector('.sheet');
    return Boolean(sh) && (sh.innerText || '').indexOf('修改预产期') >= 0;
  }));
  const before = await bodyText();
  const lmp1 = daysAgo(120);
  await setInput('.sheet input[type=date]', lmp1);
  const preview = await page.evaluate(function () {
    const sh = document.querySelector('.sheet');
    return sh ? sh.innerText : '';
  });
  check('弹层里实时算出另一种口径', preview.indexOf('预产期') >= 0 && preview.indexOf('今天孕周') >= 0, preview.slice(0, 80));
  await clickText('保存');
  await waitFor(async function () {
    return await page.evaluate(function () {
      return !document.querySelector('.sheet');
    });
  }, 6000, '弹层关闭');
  const afterProfile = await bodyText();
  check('保存后弹层关闭、页面日期跟着变', afterProfile !== before && afterProfile.indexOf('周') >= 0);
  // 推送是去抖的（改完不会立刻发），这里轮询等它落地，别把「还没推」当成「没改」
  let prof1 = {};
  const profLimit = Date.now() + 8000;
  while (Date.now() < profLimit) {
    const st1 = await api('/api/state', { token: TOKEN });
    // GET /api/state 直接返回文档本身（不是 {state:...} 包一层）
    prof1 = (st1.json && st1.json.profile) || {};
    if (prof1.lmp === lmp1) break;
    await sleep(250);
  }
  check('服务端档案的末次月经已更新', prof1.lmp === lmp1, String(prof1.lmp) + ' vs ' + lmp1);

  // ---- 3. 改称呼 ----
  await clickSel('[data-edit-name]');
  await waitSheet('修改称呼');
  await setInput('.sheet input.input', '妈妈(改)');
  await clickText('保存');
  await waitFor(async function () {
    return await page.evaluate(function () {
      return !document.querySelector('.sheet');
    });
  }, 6000, '弹层关闭');
  check('改完称呼页面显示新称呼', (await bodyText()).indexOf('妈妈(改)') >= 0);
  const st2 = await api('/api/auth/status', { token: TOKEN });
  check('服务端记住新称呼', st2.json && st2.json.user && st2.json.user.displayName === '妈妈(改)', JSON.stringify(st2.json && st2.json.user));

  // ---- 4. 改密码 ----
  await clickSel('[data-edit-pw]');
  await waitSheet('修改密码');
  const pwInputs = await page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('.sheet input[type=password]'), function (el) {
      return el.getAttribute('name') || el.getAttribute('placeholder') || '';
    });
  });
  check('密码弹层给出旧密码 / 新密码 / 再输一次三格', pwInputs.length >= 3, JSON.stringify(pwInputs));
  await page.evaluate(function () {
    const els = Array.prototype.slice.call(document.querySelectorAll('.sheet input[type=password]'));
    const proto = HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    const vals = ['abc123', 'newpw4321', 'newpw4321'];
    els.forEach(function (el, i) {
      setter.call(el, vals[i]);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
  await sleep(200);
  await clickText('确认修改');
  await waitSheet('密码已改');
  check('改密码后弹层切到「密码已改」', await page.evaluate(function () {
    return (document.querySelector('.sheet').innerText || '').indexOf('密码已改') >= 0;
  }));
  const oldLogin = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: 'abc123' } });
  check('旧密码失效（401）', oldLogin.status === 401, String(oldLogin.status));
  const newLogin = await api('/api/auth/login', { method: 'POST', body: { username: 'mama', password: 'newpw4321' } });
  check('新密码能登录', newLogin.status === 200 && Boolean(newLogin.json && newLogin.json.token), String(newLogin.status));
  await page.evaluate(function () {
    const sh = document.querySelector('.sheet');
    if (sh) {
      const btn = Array.prototype.slice.call(sh.querySelectorAll('button')).filter(function (b) {
        return (b.innerText || '').indexOf('知道') >= 0 || (b.innerText || '').indexOf('关闭') >= 0;
      })[0];
      if (btn) btn.click();
    }
  });
  await sleep(400);

  // ---- 5. 改家名（协作页，发起人） ----
  await page.goto(BASE + '#/coop', { waitUntil: 'domcontentloaded' });
  await waitFor(async function () {
    return (await bodyText()).indexOf('当前身份') >= 0;
  }, 8000, '协作页');
  check('协作页有「改家名」入口', (await bodyText()).indexOf('改家名') >= 0);
  await clickText('改家名');
  await waitSheet('改个家名');
  await setInput('[data-hh-name]', '小满的家');
  await clickSel('[data-hh-save]');
  await waitFor(async function () {
    return await page.evaluate(function () {
      return !document.querySelector('.sheet');
    });
  }, 6000, '弹层关闭');
  check('改完家名页面显示新家名', (await bodyText()).indexOf('小满的家') >= 0);
  const hh = await api('/api/household', { token: TOKEN });
  check('服务端记住新家名', hh.json && hh.json.household && hh.json.household.name === '小满的家', JSON.stringify(hh.json && hh.json.household && hh.json.household.name));

  // ---- 6. 静态资源压缩（手机首屏空白就是没压、传输太慢） ----
  const html = await (await fetch(BASE)).text();
  const jsPath = (html.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/) || [])[1];
  check('能从首页拿到真实 JS 名', Boolean(jsPath), jsPath || '');
  const raw = await fetch(BASE + 'assets/' + jsPath, { headers: { 'accept-encoding': 'identity' } });
  const rawLen = Number(raw.headers.get('content-length') || 0);
  const zipped = await fetch(BASE + 'assets/' + jsPath, { headers: { 'accept-encoding': 'gzip' } });
  const zLen = Number(zipped.headers.get('content-length') || 0);
  check('大 JS 对 gzip 客户端返回压缩体', zipped.headers.get('content-encoding') === 'gzip' && zLen > 0 && zLen < rawLen / 2,
    'enc=' + zipped.headers.get('content-encoding') + ' raw=' + rawLen + ' gz=' + zLen);
  // node 的 fetch 默认就带 accept-encoding，想验「不压」必须显式 identity
  const plain = await fetch(BASE + 'assets/' + jsPath, { headers: { 'accept-encoding': 'identity' } });
  check('声明 identity 时返回原样', !plain.headers.get('content-encoding') && Number(plain.headers.get('content-length')) === rawLen,
    'enc=' + plain.headers.get('content-encoding') + ' len=' + plain.headers.get('content-length'));
  const small = await fetch(BASE + 'favicon.svg', { headers: { 'accept-encoding': 'gzip' } });
  check('小文件不压（省不了多少还多一层）', !small.headers.get('content-encoding') || small.headers.get('content-encoding') !== 'gzip');

  // ---- 7. 首屏骨架（JS 还没到时不能是白屏） ----
  const skeleton = await page.evaluate(function () {
    return Boolean(document.getElementById('boot'));
  });
  check('挂载后骨架已被 React 换掉（不留残影）', !skeleton);
  const rawHtml = await (await fetch(BASE)).text();
  check('index.html 自带首屏骨架', rawHtml.indexOf('boot__mark') >= 0 && rawHtml.indexOf('正在加载页面') >= 0);

  // ---- 8. 手机宽度不横向溢出 ----
  const overflow = await page.evaluate(function () {
    return {
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    };
  });
  check('390 宽不横向溢出', overflow.scroll <= overflow.client + 1, JSON.stringify(overflow));
  await page.screenshot({ path: OUT + 'edit-coop.png', fullPage: false });

  await page.goto(BASE + '#/me', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  await page.screenshot({ path: OUT + 'edit-me.png', fullPage: true });

  check('页面没有报错', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (e) {
  check('流程走通', false, String(e && e.message ? e.message : e));
  try {
    await page.screenshot({ path: OUT + 'edit-fail.png', fullPage: true });
  } catch {
    /* 截图失败就算了 */
  }
  console.log('服务日志尾部：\n' + srvLog.slice(-1200));
}

await browser.close();
const passed = results.filter(function (r) {
  return r.ok;
}).length;
for (const r of results) if (!r.ok) console.log('[fail] ' + r.name + (r.detail ? ' → ' + r.detail : ''));
console.log('\n' + passed + '/' + results.length + ' 通过');
if (srv) srv.kill();
if (fails.length) process.exit(1);
console.log('资料编辑验收通过');
process.exit(0);
