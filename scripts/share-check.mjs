#!/usr/bin/env node
/**
 * 分享好友验收（真浏览器 + 真 server.py，自己起一个临时实例，不碰家里的数据）：
 *  1. 双亲协作页有「分享好友」，两张卡分别是「加入这个家」「送朋友一个自己的家」
 *  2. 场景一给出 8 位注册码 + 6 位家庭码，文案里两个码和网址都在
 *  3. 「换一个新名额」能拿到不同的 8 位码
 *  4. 场景二只给 8 位码，文案明确「家庭邀请码留空」，并说明数据互相看不到
 *  5. 点复制 → 应用真的把整段文字交给剪贴板，弹层里给出回执
 *  6. 手机 390 宽不横向溢出，两张卡和弹层都能正常显示
 *
 * 关于复制：headless 下 CDP 的鼠标事件在这条长流程里会整段丢失
 * （window 上挂 capture 监听，一个事件都收不到，独立最小实验却正常），
 * 所以这里不赌真实手势 —— 把 document.execCommand 换成记录版，
 * 验「点了按钮 → 交出去的文本对不对 → 弹层有没有回执」这条产品链路。
 * 真实手势下 execCommand('copy') 是否可用，由 .tmp/clip-debug5.mjs 单独验过
 * （mouse.click + 真实手势 → exec=true），与本脚本职责分开。
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
/* 断言里的域名必须和构建产物同源，否则换个域名部署这套验收就全红了 */
import { SITE_PRIMARY_HOST, SITE_DIRECT_HOST } from './lib/site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots') + path.sep;
mkdirSync(OUT, { recursive: true });

const PORT = process.env.SHARE_PORT || '8804';
const BASE = 'http://127.0.0.1:' + PORT + '/';
// 每次用全新目录：脚本跑在会拦截 rmSync 的沙箱里，不能先删后建
const DATA = path.join(ROOT, '.tmp', 'share-check-' + Date.now());
mkdirSync(DATA, { recursive: true });

const results = [];
const fails = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  if (!ok) fails.push(name + (detail ? ' → ' + detail : ''));
}

const srv = spawn(process.env.PYTHON || 'python', ['deploy/server.py'], {
  cwd: ROOT,
  env: Object.assign({}, process.env, {
    WORKBENCH_PORT: PORT,
    WORKBENCH_DATA: DATA,
    WORKBENCH_ROOT: path.join(ROOT, 'dist'),
    // 端口被占时直接退出：不然请求会进那个老进程，验收拿的是别人的结果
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
      // 还没起来
    }
    await new Promise(function (r) {
      setTimeout(r, 200);
    });
  }
  return false;
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const pageErrors = [];

async function newPage(vp) {
  const page = await browser.newPage();
  await page.bringToFront();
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

async function clickSel(page, sel) {
  const ok = await page.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el || el.disabled) return false;
    el.click();
    return true;
  }, sel);
  if (!ok) throw new Error('点不到 ' + sel);
  await new Promise(function (r) {
    setTimeout(r, 420);
  });
}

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

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}
function ymd(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

const sheetText = function (page) {
  return page.evaluate(function () {
    const el = document.querySelector('.sheet');
    return el ? el.innerText : '';
  });
};

const sheetCodes = function (page) {
  return page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('.sheet .share__v'), function (e) {
      return (e.innerText || '').trim();
    });
  });
};

/** 弹层内的提示是异步 setState 出来的，轮询等它出现，别用固定 sleep 断言 */
async function waitSheetText(page, text, ms) {
  const limit = Date.now() + (ms || 5000);
  while (Date.now() < limit) {
    const t = await sheetText(page);
    if (t.indexOf(text) >= 0) return true;
    await new Promise(function (r) {
      setTimeout(r, 120);
    });
  }
  return false;
}

/** 等弹层标题变成预期的那一个，避免把正在退场的旧弹层当成新的 */
async function waitSheetTitle(page, title, ms) {
  const limit = Date.now() + (ms || 6000);
  while (Date.now() < limit) {
    const t = await sheetText(page);
    if (t.indexOf(title) >= 0) return true;
    await new Promise(function (r) {
      setTimeout(r, 120);
    });
  }
  return false;
}

async function closeSheet(page) {
  // 弹层刚打开 350ms 内忽略蒙层点击，等一下再点
  await new Promise(function (r) {
    setTimeout(r, 420);
  });
  await page.evaluate(function () {
    const m = document.querySelector('.sheet-mask');
    if (m) m.click();
  });
  // 必须等旧弹层真从 DOM 里消失，否则下一次 waitSel 会命中正在退场的旧弹层
  const limit = Date.now() + 4000;
  while (Date.now() < limit) {
    const gone = await page.evaluate(function () {
      return !document.querySelector('.sheet');
    });
    if (gone) return true;
    await new Promise(function (r) {
      setTimeout(r, 100);
    });
  }
  return false;
}

/**
 * 点弹层里的「复制整段文字」，并把交给剪贴板的文本抓回来。
 * 换掉 document.execCommand 只影响「写进系统剪贴板」这一步，
 * 应用侧仍走真实的 tryCopy → execCommand → setShareMsg 链路。
 */
async function copyInSheet(page, sel) {
  await page.evaluate(function () {
    window.__copied = null;
    document.execCommand = function (cmd) {
      if (cmd !== 'copy') return false;
      const el = document.activeElement;
      window.__copied = el && typeof el.value === 'string' ? el.value : '';
      return true;
    };
  });
  await clickSel(page, sel || '[data-share-copy]');
  return await page.evaluate(function () {
    return window.__copied;
  });
}

let exitCode = 0;
try {
  const up = await waitHealth();
  check('临时服务端已启动', up, srvLog.slice(-300));
  if (!up) throw new Error('服务端没起来');

  const desk = await newPage({ label: 'desk', width: 1280, height: 900, mobile: false });
  await desk.goto(BASE, { waitUntil: 'networkidle2' });

  check('首访落在登录页', await waitText(desk, '创建第一个账号'), await bodyText(desk));
  await setInput(desk, 'input[autocomplete="username"]', 'mama');
  await setInput(desk, 'input[autocomplete="new-password"]', 'abc123456');
  await setInput(desk, 'input[placeholder*="妈妈"]', '妈妈');
  await clickText(desk, '创建并进入');

  check('注册后进入建档页', await waitText(desk, '你的预产期是哪天'), (await bodyText(desk)).slice(0, 200));
  await setInput(desk, 'input[type="date"]', ymd(new Date(Date.now() - 120 * 86400000)));
  await new Promise(function (r) {
    setTimeout(r, 260);
  });
  await clickText(desk, '保存并进入');
  check('进入工作台', await waitSel(desk, '.app-shell'), (await bodyText(desk)).slice(0, 200));

  await desk.evaluate(function () {
    window.location.hash = '/coop';
  });
  // 建档保存后应用可能整页重载一次，等卡片真出来再断言，别用固定 sleep
  const coopReady = await waitSel(desk, '.share__card', 12000);

  const coopText = await bodyText(desk);
  check('协作页有「分享好友」', coopReady && coopText.indexOf('分享好友') >= 0, coopText.slice(0, 300));
  check('两种场景都列出来', coopText.indexOf('邀请家人加入这个家') >= 0 && coopText.indexOf('送朋友一个自己的家') >= 0);
  check(
    '两张分享卡都在',
    (await desk.evaluate(function () {
      return document.querySelectorAll('.share__card').length;
    })) === 2
  );

  // 等「送朋友」这张卡拿到 isHost 再点（isHost 来自 /api/household）
  let hostReady = false;
  for (let i = 0; i < 40; i++) {
    hostReady = await desk.evaluate(function () {
      const cards = document.querySelectorAll('.share__card');
      return cards.length === 2 && cards[1].disabled === false;
    });
    if (hostReady) break;
    await new Promise(function (r) {
      setTimeout(r, 150);
    });
  }
  check('主人能发「新家」名额（卡片可用）', hostReady);

  await desk.screenshot({ path: OUT + 'share-coop.png' });

  // ---- 场景一：加入这个家 ----
  await clickText(desk, '邀请家人加入这个家');
  check('场景一弹层打开', await waitSheetTitle(desk, '邀请家人加入'), await sheetText(desk));
  const s1 = await sheetText(desk);
  const codes1 = await sheetCodes(desk);
  check('场景一给出 8 位注册码', /^[A-Z0-9]{8}$/.test(codes1[0] || ''), String(codes1[0]));
  check('场景一给出 6 位家庭码', /^[A-Z0-9]{6}$/.test(codes1[1] || ''), String(codes1[1]));
  check('文案里有网址', s1.indexOf(SITE_PRIMARY_HOST) >= 0, s1.slice(0, 400));
  check('文案给出家庭码（链接打不开时手填）', s1.indexOf('家庭邀请码 ' + codes1[1]) >= 0, s1.slice(0, 400));
  await desk.screenshot({ path: OUT + 'share-family.png' });

  const link1 = (s1.match(/https?:\/\/\S*\?rc=\S*/) || [''])[0];
  check('文案里的链接带注册码', link1.indexOf('rc=' + codes1[0]) >= 0, link1);
  check('文案里的链接带家庭码', link1.indexOf('hc=' + codes1[1]) >= 0, link1);

  // ---- 两条链接：域名（隧道）+ IPv6 直连（写域名，不写真实地址） ----
  const links1 = await desk.evaluate(function () {
    const pick = function (sel) {
      const el = document.querySelector(sel);
      return el ? (el.textContent || '').trim() : '';
    };
    return { domain: pick('[data-link-domain]'), direct: pick('[data-link-direct]'), preview: pick('.share__text') };
  });
  check('弹层里给出域名链接', links1.domain.indexOf(SITE_PRIMARY_HOST + '/?rc=' + codes1[0]) >= 0, links1.domain);
  check(
    '弹层里给出 IPv6 直连链接',
    links1.direct.indexOf('https://' + SITE_DIRECT_HOST + '/?rc=' + codes1[0]) === 0,
    links1.direct
  );
  check(
    '直连链接也带两个码',
    links1.direct.indexOf('rc=' + codes1[0]) >= 0 && links1.direct.indexOf('hc=' + codes1[1]) >= 0,
    links1.direct
  );
  check(
    '直连写的是域名，不是真实地址（没有方括号/IPv6 字面量）',
    links1.direct.indexOf('[') < 0 && !/[0-9a-f]{1,4}(:[0-9a-f]{1,4}){3,}/i.test(links1.direct),
    links1.direct
  );
  check(
    '说明直连更快、但只支持 IPv6 网络',
    s1.indexOf('更快') >= 0 && s1.indexOf('只支持 IPv6 网络') >= 0 && s1.indexOf('只有能上 IPv6 的网络才打得开') >= 0,
    s1.slice(0, 900)
  );
  check('界面上不出现任何 IPv6 字面量', s1.indexOf('http://[') < 0 && !/\b[0-9a-f]{1,4}(:[0-9a-f]{1,4}){3,}/i.test(s1), s1.slice(0, 900));
  check('说明这条走隧道、什么网络都能打开', s1.indexOf('走 Cloudflare') >= 0 && s1.indexOf('都能打开') >= 0, s1.slice(0, 600));
  check('说明直连也是 https 加密', s1.indexOf('https 加密') >= 0, s1.slice(0, 1200));
  check('直连不再声称不加密', s1.indexOf('不加密') < 0, s1.slice(0, 1200));
  check(
    '说明记录存在家里的手机上、换设备自动同步',
    s1.indexOf('记录都存在') >= 0 && s1.indexOf('自动同步') >= 0,
    s1.slice(0, 400)
  );
  check('整段文案里两条链接都在', (links1.preview.match(/https?:\/\//g) || []).length === 2, links1.preview);

  const copiedDomain = await copyInSheet(desk, '[data-copy-domain]');
  check('单条域名链接能独立复制', copiedDomain === links1.domain, String(copiedDomain).slice(0, 80));

  const copied1 = await copyInSheet(desk);
  check(
    '复制交出整段文字（含两个码和网址）',
    Boolean(copied1) &&
      copied1.indexOf(codes1[0]) >= 0 &&
      copied1.indexOf(codes1[1]) >= 0 &&
      copied1.indexOf(SITE_PRIMARY_HOST) >= 0,
    String(copied1).slice(0, 120)
  );
  check('复制后有回执（提示在弹层内）', await waitSheetText(desk, '整段已复制'), await sheetText(desk));

  await clickSel(desk, '[data-share-regen]');
  // 换码是异步的：先清空、请求、再填回来。轮询等它变成另一个 8 位码
  let codes1b = [];
  const regenLimit = Date.now() + 5000;
  while (Date.now() < regenLimit) {
    codes1b = await sheetCodes(desk);
    if (/^[A-Z0-9]{8}$/.test(codes1b[0] || '') && codes1b[0] !== codes1[0]) break;
    await new Promise(function (r) {
      setTimeout(r, 150);
    });
  }
  check('换名额得到不同的 8 位码', /^[A-Z0-9]{8}$/.test(codes1b[0] || '') && codes1b[0] !== codes1[0], codes1[0] + ' → ' + codes1b[0]);
  check('换名额后旧回执被清掉', (await sheetText(desk)).indexOf('整段已复制') < 0);

  check('弹层能关掉', await closeSheet(desk));
  check('关掉弹层后回到协作页', (await bodyText(desk)).indexOf('分享好友') >= 0);

  // ---- 场景二：送朋友一个自己的家 ----
  await clickText(desk, '送朋友一个自己的家');
  check('场景二弹层打开', await waitSheetTitle(desk, '送朋友一个名额'), await sheetText(desk));
  const s2 = await sheetText(desk);
  const codes2 = await sheetCodes(desk);
  check('场景二只给一个 8 位码', codes2.length === 1 && /^[A-Z0-9]{8}$/.test(codes2[0] || ''), JSON.stringify(codes2));
  check('场景二说明家庭码留空', s2.indexOf('留空') >= 0, s2.slice(0, 400));
  check('场景二说明数据互相看不到', s2.indexOf('看不到') >= 0, s2.slice(0, 400));
  check('场景二不再出现 6 位家庭码栏位', s2.indexOf('家庭邀请码 · 6 位') < 0, s2.slice(0, 400));
  await desk.screenshot({ path: OUT + 'share-new.png' });

  const link2 = (s2.match(/https?:\/\/\S*\?rc=\S*/) || [''])[0];
  check('新家链接带注册码', link2.indexOf('rc=' + codes2[0]) >= 0, link2);
  check('新家链接不带家庭码', link2.indexOf('hc=') < 0, link2);

  const copied2 = await copyInSheet(desk);
  check(
    '场景二文案只带一个码、并交代留空',
    Boolean(copied2) &&
      copied2.indexOf(codes2[0]) >= 0 &&
      copied2.indexOf('留空') >= 0 &&
      copied2.indexOf(SITE_PRIMARY_HOST) >= 0,
    String(copied2).slice(0, 120)
  );
  check('场景二复制有回执', await waitSheetText(desk, '整段已复制'), await sheetText(desk));

  await closeSheet(desk);

  // ---- 点开邀请链接，注册页应该已经填好码 ----
  const ctx = await browser.createBrowserContext();
  const guest = await ctx.newPage();
  await guest.bringToFront();
  await guest.setViewport({ width: 420, height: 860 });
  await guest.goto(BASE + '?rc=' + codes1[0] + '&hc=' + codes1[1], { waitUntil: 'networkidle2' });

  async function guestForm(page) {
    const limit = Date.now() + 10000;
    let out = null;
    while (Date.now() < limit) {
      out = await page.evaluate(function () {
        const rc = document.querySelector('input[name="regCode"]');
        const hc = document.querySelector('input[name="invite"]');
        return {
          hasForm: Boolean(rc && hc),
          rc: rc ? rc.value : null,
          hc: hc ? hc.value : null,
          search: location.search,
          hint: document.body.innerText.indexOf('邀请码已经从链接里填好了') >= 0,
        };
      });
      if (out.hasForm) break;
      await new Promise(function (r) {
        setTimeout(r, 150);
      });
    }
    return out;
  }

  const g1 = await guestForm(guest);
  check('打开链接直接进注册表单', g1 && g1.hasForm, JSON.stringify(g1));
  check('注册码自动填好', g1 && g1.rc === codes1[0], String(g1 && g1.rc));
  check('家庭码自动填好', g1 && g1.hc === codes1[1], String(g1 && g1.hc));
  check('地址栏里的码被清掉', g1 && g1.search === '', String(g1 && g1.search));
  check('提示说明码来自链接', g1 && g1.hint);
  await guest.screenshot({ path: OUT + 'share-link-register.png' });

  // 新家链接：只填注册码，家庭码留空
  const guest2 = await ctx.newPage();
  await guest2.bringToFront();
  await guest2.setViewport({ width: 420, height: 860 });
  await guest2.goto(BASE + '?rc=' + codes2[0], { waitUntil: 'networkidle2' });
  const g2 = await guestForm(guest2);
  check('新家链接只填注册码', g2 && g2.rc === codes2[0] && g2.hc === '', JSON.stringify(g2));
  await ctx.close();

  // ---- 手机上不横向溢出 ----
  const phone = await newPage({ label: 'phone', width: 390, height: 844, mobile: true });
  await phone.goto(BASE, { waitUntil: 'networkidle2' });
  check('手机复用同一登录态', await waitSel(phone, '.app-shell', 8000), (await bodyText(phone)).slice(0, 160));
  await phone.evaluate(function () {
    window.location.hash = '/coop';
  });
  check('手机协作页出来', await waitSel(phone, '.share__card', 12000));
  const noHScroll = await phone.evaluate(function () {
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  });
  check(
    '手机 390 宽无横向溢出',
    noHScroll,
    await phone.evaluate(function () {
      return document.documentElement.scrollWidth + ' / ' + window.innerWidth;
    })
  );
  await phone.screenshot({ path: OUT + 'share-phone.png' });

  await clickText(phone, '邀请家人加入这个家');
  const phoneSheet = await waitSheetTitle(phone, '邀请家人加入');
  check('手机能打开分享弹层', phoneSheet);
  const phoneOverflow = await phone.evaluate(function () {
    const el = document.querySelector('.sheet');
    return el ? el.scrollWidth <= el.clientWidth + 1 : false;
  });
  check('手机弹层内容不撑破', phoneOverflow);
  await phone.screenshot({ path: OUT + 'share-phone-sheet.png' });

  check('无脚本报错', pageErrors.length === 0, pageErrors.join(' | '));
} catch (e) {
  check('脚本跑完', false, String(e && e.message ? e.message : e));
  exitCode = 1;
}

await browser.close();
srv.kill();

const passed = results.filter(function (r) {
  return r.ok;
}).length;
for (const r of results) if (!r.ok) console.log('[fail] ' + r.name + (r.detail ? ' → ' + r.detail : ''));
console.log('\n' + passed + '/' + results.length + ' 通过');
if (fails.length) {
  console.log('服务端日志尾部：\n' + srvLog.slice(-600));
  process.exit(1);
}
console.log('分享好友验收通过');
process.exit(exitCode);
