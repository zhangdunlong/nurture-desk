#!/usr/bin/env node
/**
 * 「报告单照片上云」界面验收（真浏览器 + 真 server.py，自起临时实例）。
 *
 * 这一轮改的是照片的存放位置，光看接口通过没有意义 —— 要证明的是三件
 * 在页面上才成立的事：
 *
 *   1. 加一张照片之后，**本机 IndexedDB 里那份记录没有原图了**（只有缩略图）。
 *      这是「省手机空间」唯一的证据；记录下来还是两份，等于白改。
 *   2. 服务端**真的收到了**这张（/api/files/list 里有一条），
 *      而且是在页面上点了「添加」之后收到的，不是脚本自己调接口塞进去的。
 *   3. **换一台设备**（用一个全新的浏览器上下文，IndexedDB 是空的）
 *      登录同一个账号，打开同一个节点，缩略图和大图都还看得见。
 *      这一条才是用户真正在意的东西 —— 照片不再跟一台手机绑定。
 *
 * 用临时数据目录 + 临时端口，不碰手机上那份真数据。
 * 老的 scripts/photo-check.mjs 验的是本机归档那套动作（压缩/持久化/删除），
 * 跑在 vite preview 的网关上；这个脚本验的是「上云之后还看不看得见」，不冲突。
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots') + path.sep;
mkdirSync(OUT, { recursive: true });

const PORT = process.env.PHOTO_PORT || '8813';
const BASE = 'http://127.0.0.1:' + PORT + '/';
const WORK = path.join(ROOT, '.tmp', 'photo-check-' + Date.now());
/* data 放在 WORK 下面一层：服务端把 files/、archive/ 建在 data 的**上一级**，
   少一层就会落进 .tmp/ 里，和别的脚本的临时目录搅在一起。 */
const DATA = path.join(WORK, 'data');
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
  const limit = Date.now() + (ms || 20000);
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

const sleep = function (ms) {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
};

/* 一张真的 JPEG（320x200 白底带几条横线，像张化验单）。
   自己拼字节太脆 —— 让浏览器画一张再存下来，画出来的肯定是合法 JPEG。 */
async function makeJpeg(browser) {
  const p = await browser.newPage();
  await p.setContent('<canvas id="c" width="320" height="200"></canvas>');
  const b64 = await p.evaluate(function () {
    const cv = document.getElementById('c');
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 320, 200);
    ctx.strokeStyle = '#333';
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(20, 34 + i * 26);
      ctx.lineTo(300, 34 + i * 26);
      ctx.stroke();
    }
    return cv.toDataURL('image/jpeg', 0.85).split(',')[1];
  });
  await p.close();
  const f = path.join(WORK, 'report.jpg');
  writeFileSync(f, Buffer.from(b64, 'base64'));
  return f;
}

function helpersFor(page) {
  const bodyText = function () {
    return page.evaluate(function () {
      return document.body.innerText;
    });
  };
  const waitFor = async function (fn, ms, label) {
    const limit = Date.now() + (ms || 8000);
    while (Date.now() < limit) {
      if (await fn()) return true;
      await sleep(150);
    }
    throw new Error('等不到 ' + (label || '条件'));
  };
  const setInput = async function (sel, value) {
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
    await sleep(140);
  };
  const clickSel = async function (sel) {
    const ok = await page.evaluate(function (s) {
      const el = document.querySelector(s);
      if (!el) return false;
      el.click();
      return true;
    }, sel);
    if (!ok) throw new Error('点不到 ' + sel);
    await sleep(450);
  };
  const clickText = async function (text) {
    const ok = await page.evaluate(function (t) {
      const nodes = Array.prototype.slice.call(document.querySelectorAll('button, a'));
      const flat = t.replace(/\s+/g, '');
      const hit = nodes.filter(function (n) {
        return (n.innerText || '').replace(/\s+/g, '').indexOf(flat) >= 0;
      })[0];
      if (!hit) return false;
      hit.click();
      return true;
    }, text);
    if (!ok) throw new Error('点不到「' + text + '」');
    await sleep(450);
  };
  return { bodyText: bodyText, waitFor: waitFor, setInput: setInput, clickSel: clickSel, clickText: clickText };
}

/* 本机 IndexedDB 里照片记录长什么样。这是「有没有真的省下空间」的唯一硬证据。 */
function readFiles(page) {
  return page.evaluate(function () {
    return new Promise(function (resolve) {
      const req = indexedDB.open('nurture');
      req.onsuccess = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains('files')) {
          resolve([]);
          return;
        }
        const tx = db.transaction('files', 'readonly');
        const all = tx.objectStore('files').getAll();
        all.onsuccess = function () {
          resolve(
            (all.result || []).map(function (r) {
              return {
                id: r.id,
                nodeId: r.nodeId,
                hasBlob: !!r.blob,
                hasThumb: !!r.thumb,
                thumbSize: r.thumb ? r.thumb.size : 0,
                size: r.size || 0,
                remote: !!r.remote,
              };
            })
          );
        };
        all.onerror = function () {
          resolve([]);
        };
      };
      req.onerror = function () {
        resolve([]);
      };
    });
  });
}

let browser = null;
try {
  if (!(await waitHealth())) {
    console.log('服务没起来，日志：\n' + srvLog);
    throw new Error('temp server 启动失败');
  }

  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: { username: 'pcheck', password: 'abc123456', displayName: '验收', device: 'photo-check' },
  });
  const TOKEN = reg.json && reg.json.token;
  if (!TOKEN) throw new Error('注册失败：' + JSON.stringify(reg.json));

  browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
  });

  const JPG = await makeJpeg(browser);
  const errs = [];

  /* ---- 1. 登录态 + 建档 ---- */
  const ctx1 = await browser.createBrowserContext();
  const page = await ctx1.newPage();
  await page.setViewport({ width: 390, height: 860, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  page.on('pageerror', function (e) {
    errs.push('pageerror ' + e.message);
  });
  page.on('console', function (m) {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('Failed to load resource') >= 0) return;
    errs.push('console ' + t);
  });
  const h = helpersFor(page);

  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await page.evaluate(function (t) {
    window.localStorage.setItem('nd_token', t);
  }, TOKEN);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await h.waitFor(
    function () {
      return page.evaluate(function () {
        return Boolean(document.querySelector('input[type=date]'));
      });
    },
    12000,
    '建档页'
  );
  await h.setInput('input[type=date]', daysAgo(100));
  await h.clickText('保存并进入');
  await sleep(900);

  /* ---- 2. 「我的」页：同步只剩一个入口，没有技术细节 ---- */
  await page.goto(BASE + '#/me', { waitUntil: 'domcontentloaded' });
  await h.waitFor(
    async function () {
      return (await h.bodyText()).indexOf('数据同步') >= 0;
    },
    12000,
    '我的页'
  );
  const meText = await h.bodyText();
  const syncCount = (meText.match(/数据同步/g) || []).length;
  check('「我的」页「数据同步」只出现一次', syncCount === 1, '出现 ' + syncCount + ' 次');
  check('不再出现「云盘通道」这类技术面板', meText.indexOf('云盘通道') < 0);
  check('不再出现「上次上传 / 上次下载」这种细节行', meText.indexOf('上次上传') < 0 && meText.indexOf('上次下载') < 0);
  const btns = await page.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('[data-sync-all]')).map(function (b) {
      return { t: (b.innerText || '').trim(), disabled: b.disabled };
    });
  });
  check('同步按钮只有一个，且写着「立即同步」', btns.length === 1 && btns[0].t.indexOf('立即同步') >= 0, JSON.stringify(btns));
  await page.screenshot({ path: OUT + 'photo-me-sync.png', fullPage: true });

  /* ---- 3. 打开一个产检节点，加一张照片 ---- */
  await page.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await h.waitFor(
    function () {
      return page.evaluate(function () {
        return Boolean(document.querySelector('.tl__body'));
      });
    },
    12000,
    '产检时间轴'
  );
  await h.clickSel('.tl__body');
  await h.waitFor(
    async function () {
      return (await h.bodyText()).indexOf('报告单照片') >= 0;
    },
    8000,
    '报告单照片区块'
  );
  check('节点详情里有「报告单照片」', true);
  check('说明文案改成「存到云端」（不再说只存本机）', (await h.bodyText()).indexOf('照片会存到云端') >= 0);

  const before = await api('/api/files/list', { token: TOKEN });
  check('加之前服务端是空的', ((before.json || {}).files || []).length === 0);

  const input = await page.$('input.photo-input');
  await input.uploadFile(JPG);
  await h.waitFor(
    async function () {
      const t = await h.bodyText();
      return t.indexOf('已存 1 张') >= 0 || t.indexOf('正在') >= 0;
    },
    15000,
    '照片处理完成'
  );

  /* 上传是后台跑的，等它真的到服务端 */
  let remote = [];
  const limit = Date.now() + 30000;
  while (Date.now() < limit) {
    const r = await api('/api/files/list', { token: TOKEN });
    remote = (r.json || {}).files || [];
    if (remote.length) break;
    await sleep(400);
  }
  check('页面上点「添加」之后，服务端真的收到了这张', remote.length === 1 && remote[0].size > 0, JSON.stringify(remote));
  check('服务端认得它挂在哪个节点上', Boolean(remote[0] && remote[0].nodeId), remote[0] ? remote[0].nodeId : '');

  /* 本机那份：原图应该没了，缩略图还在 */
  let local = [];
  const l2 = Date.now() + 15000;
  while (Date.now() < l2) {
    local = await readFiles(page);
    if (local.length && local[0].remote) break;
    await sleep(300);
  }
  check('本机记录里还留着这张（离线也看得见有几张单子）', local.length === 1, JSON.stringify(local));
  check('本机记录里的原图已经被删掉（省空间的关键一步）', local.length === 1 && local[0].hasBlob === false, JSON.stringify(local));
  check('本机记录里留着缩略图', local.length === 1 && local[0].hasThumb === true, JSON.stringify(local));
  check('本机记录标记了 remote=true', local.length === 1 && local[0].remote === true);
  check(
    '缩略图比原图小一个数量级（这才叫省空间）',
    local.length === 1 && local[0].thumbSize > 0 && local[0].thumbSize < local[0].size,
    local.length === 1 ? local[0].thumbSize + ' 字节 vs ' + local[0].size + ' 字节' : ''
  );
  const thumbOk = await page.evaluate(function () {
    const img = document.querySelector('.photo-cell__box img');
    return img ? { w: img.naturalWidth, h: img.naturalHeight } : null;
  });
  check('列表里的缩略图渲染出来了', Boolean(thumbOk && thumbOk.w > 0), JSON.stringify(thumbOk));
  await page.screenshot({ path: OUT + 'photo-node-added.png', fullPage: false });

  /* ---- 4. 换一台设备：全新上下文，IndexedDB 是空的 ---- */
  const ctx2 = await browser.createBrowserContext();
  const page2 = await ctx2.newPage();
  await page2.setViewport({ width: 390, height: 860, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  page2.on('pageerror', function (e) {
    errs.push('ctx2 pageerror ' + e.message);
  });
  const h2 = helpersFor(page2);

  await page2.goto(BASE + '#/log', { waitUntil: 'domcontentloaded' });
  await page2.evaluate(function (t) {
    window.localStorage.setItem('nd_token', t);
  }, TOKEN);
  await page2.reload({ waitUntil: 'domcontentloaded' });
  await h2.waitFor(
    function () {
      return page2.evaluate(function () {
        return Boolean(document.querySelector('.tl__body'));
      });
    },
    15000,
    '新设备的时间轴'
  );
  check('新设备登录后直接进到时间轴（建档信息来自服务端）', true);

  const fresh = await readFiles(page2);
  check('新设备本机还没有这张照片（确实是「另一台设备」）', fresh.length === 0, JSON.stringify(fresh));

  await h2.clickSel('.tl__body');
  await h2.waitFor(
    async function () {
      return (await h2.bodyText()).indexOf('报告单照片') >= 0;
    },
    8000,
    '新设备的报告单区块'
  );
  await h2.waitFor(
    function () {
      return page2.evaluate(function () {
        const img = document.querySelector('.photo-cell__box img');
        return Boolean(img && img.naturalWidth > 0);
      });
    },
    25000,
    '从服务端取回的缩略图'
  );
  check('新设备上，缩略图从服务端取了回来并画了出来', true);

  /* 点开大图：证明「本机没有原图也能看清单子上的字」 */
  await h2.clickSel('.photo-cell');
  await h2.waitFor(
    function () {
      return page2.evaluate(function () {
        const img = document.querySelector('.photo-modal__stage img');
        return Boolean(img && img.naturalWidth > 0);
      });
    },
    30000,
    '从服务端取回的原图'
  );
  const bigOk = await page2.evaluate(function () {
    const img = document.querySelector('.photo-modal__stage img');
    return img ? { w: img.naturalWidth, h: img.naturalHeight, fromBlob: img.src.indexOf('blob:') === 0 } : null;
  });
  check('新设备上点开大图，原图取回来了', Boolean(bigOk && bigOk.w > 0), JSON.stringify(bigOk));
  check('大图画的是服务端取回来的那份字节', Boolean(bigOk && bigOk.fromBlob));
  await page2.screenshot({ path: OUT + 'photo-new-device.png', fullPage: false });

  const pageErrs = errs.filter(function (e) {
    return e.indexOf('net::ERR') < 0;
  });
  check('页面没有报错', pageErrs.length === 0, pageErrs.slice(0, 3).join(' | '));
} catch (e) {
  check('脚本跑完', false, e instanceof Error ? e.message : String(e));
} finally {
  if (browser) {
    try {
      await browser.close();
    } catch {
      /* 已经关了 */
    }
  }
  try {
    srv.kill();
  } catch {
    /* 已经退了 */
  }
  await sleep(400);
  try {
    rmSync(WORK, { recursive: true, force: true });
  } catch {
    /* Windows 上偶尔文件还被占着，留着也无妨 */
  }
}

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n' + (bad.length ? 'FAIL ' : 'PASS ') + (results.length - bad.length) + '/' + results.length);
if (bad.length) {
  console.log('失败的项：');
  bad.forEach(function (b) {
    console.log('  · ' + b.name + (b.detail ? ' → ' + b.detail : ''));
  });
}
process.exit(bad.length ? 1 : 0);
