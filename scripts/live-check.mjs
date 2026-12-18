/**
 * 线上冒烟（发布后必跑）：两个域名各走一遍真实用户路径。
 *
 * 用法：node scripts/live-check.mjs [baobao|work]  —— 带参数只测一个域名
 *
 * 不套用本地的 passGate —— 它的假设是「服务端不可达 → 登录页有『先在本机使用』」。
 * 线上服务端是通的，那个按钮根本不出现（出现的是「直接在本机开始用（不登录）」），
 * 于是它会在登录页上空转到超时。这里改成看一步走一步。
 *
 * 验四件事：
 *   1. 首屏能起来，并且真的走到孕期首页（游客 → 本机模式 → 建档 → 首页）
 *   2. 首页孕期卡的物品插图在线上（新东西真的到了线上，不是只有本地对）
 *   3. 功能介绍页能到
 *   4. 花费 tab 能进
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { SITE_PRIMARY_HOST, SITE_DIRECT_HOST } from './lib/site.mjs';

const OUT = 'shots/';
mkdirSync(OUT, { recursive: true });

const HOSTS = [
  { host: SITE_PRIMARY_HOST, tag: 'cf', budget: 200000 },
  { host: SITE_DIRECT_HOST, tag: 'ipv6', budget: 60000 },
];

const results = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: ok });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};
function daysAgoYMD(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = function (x) {
    return x < 10 ? '0' + x : String(x);
  };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/** 看一步走一步：游客 → 登录页选本机 → 建档 → 首页 */
async function drive(page, limitMs) {
  const t0 = Date.now();
  let last = 'loading';
  let visitedTour = false;
  while (Date.now() - t0 < limitMs) {
    const st = await page.evaluate(function () {
      if (document.querySelector('[data-babynow]')) return 'home-baby';
      if (document.querySelector('.setup')) return 'setup';
      if (document.querySelector('.login')) return 'login';
      if (document.querySelector('.page--tour')) return 'tour';
      return 'loading';
    });
    last = st;
    if (st === 'home-baby') return { state: st, visitedTour: visitedTour };

    if (st === 'login') {
      await page.evaluate(function () {
        const b = Array.prototype.slice.call(document.querySelectorAll('button')).filter(function (x) {
          return String(x.innerText || '').indexOf('本机') >= 0;
        })[0];
        if (b) b.click();
      });
      await sleep(700);
      continue;
    }

    if (st === 'tour') {
      visitedTour = true;
      await page.evaluate(function () {
        const b = document.querySelector('[data-tour-cta="local"]') || document.querySelector('[data-tour-cta="login"]');
        if (b) b.click();
      });
      await sleep(700);
      continue;
    }

    if (st === 'setup') {
      await page.evaluate(function (v) {
        const el = document.querySelector('.setup input[type="date"]');
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, daysAgoYMD(200));
      await sleep(250);
      await page.evaluate(function () {
        const b = Array.prototype.slice.call(document.querySelectorAll('button')).filter(function (x) {
          return String(x.innerText || '').indexOf('保存') >= 0;
        })[0];
        if (b) b.click();
      });
      await sleep(900);
      continue;
    }

    await sleep(250);
  }
  return { state: last, visitedTour: visitedTour, timeout: true };
}

const only = process.argv[2] || '';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

for (const h of HOSTS) {
  if (only && h.host.indexOf(only) < 0) continue;
  console.log('\n--- ' + h.host + ' ---');
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', function (e) {
    errors.push(e.message);
  });

  const t0 = Date.now();
  let got = { state: 'none' };
  try {
    await page.goto('https://' + h.host + '/', { waitUntil: 'domcontentloaded', timeout: 90000 });
    got = await drive(page, h.budget);
  } catch (e) {
    got = { state: 'error:' + e.message.slice(0, 50) };
  }
  const loadMs = Date.now() - t0;
  check(
    h.host + ' 能一路走到孕期首页',
    got.state === 'home-baby',
    got.state + ' · ' + loadMs + 'ms' + (got.visitedTour ? ' · 途经功能介绍' : '')
  );

  if (got.state === 'home-baby') {
    await sleep(600);
    /* 2026-12-18 暖橙改版：首页孕期卡收成摘要行（宝宝这一周 · 孕 N 周 ≈ 物品 · 身长 · 体重），
       物品插图与身长/体重的完整数值在点开的「宝宝这一周」面板里。
       所以这里改成：先验摘要行有真实的孕周/物品/身长/体重，再点开面板验插图与身长数值。 */
    const summary = await page.evaluate(function () {
      const b = document.querySelector('[data-babynow]');
      const all = b ? b.querySelector('[data-baby-all]') : null;
      return {
        text: all ? String(all.innerText || '').replace(/\s+/g, ' ').trim() : '',
        bar: b ? !!b.querySelector('[data-preg-progress] .track i') : false,
      };
    });
    const sm = summary.text.match(/宝宝这一周.*?≈\s*(.+?)\s*·\s*([\d.]+\s*cm)\s*·\s*(.+)$/);
    check(
      h.host + ' 首页孕期卡有进度条与摘要（物品 · 身长 · 体重）',
      summary.bar && /孕 \d+ 周/.test(summary.text) && !!sm,
      summary.text.slice(0, 60)
    );
    await page.evaluate(function () {
      const all = document.querySelector('[data-baby-all]');
      if (all) all.click();
    });
    await sleep(700);
    const home = await page.evaluate(function () {
      const sheet = document.querySelector('[data-sheet="1"]');
      const svg = sheet ? sheet.querySelector('.iart svg') : null;
      const len = sheet ? sheet.querySelector('[data-baby-len]') : null;
      return {
        art: !!svg,
        shapes: svg ? svg.children.length : 0,
        len: len ? String(len.innerText).trim() : '',
        week: sheet ? String((sheet.querySelector('.babynow__week') || {}).innerText || '').trim() : '',
      };
    });
    check(h.host + ' 物品插图在线上（有图形）', home.art && home.shapes >= 3, home.week + ' · ' + home.shapes + ' 个图形');
    check(h.host + ' 身长是真实数字', /cm$/.test(home.len), home.len);
    await page.screenshot({ path: OUT + 'live-' + h.tag + '-home.png' });
    await page.keyboard.press('Escape');
    await sleep(450);

    await page.evaluate(function () {
      window.location.hash = '#/tour';
    });
    await sleep(1000);
    const tour = await page.evaluate(function () {
      return {
        page: !!document.querySelector('.page--tour'),
        stages: document.querySelectorAll('.tour-grid > *').length,
        text: String((document.querySelector('.tour-h') || {}).innerText || '').trim().slice(0, 24),
      };
    });
    check(h.host + ' 功能介绍页能到', tour.page, tour.text);
    check(h.host + ' 功能介绍分了阶段', tour.stages >= 5, tour.stages + ' 块');

    /* 开源地址在线上必须真的显示出来 —— 这一行只有构建时注入了 VITE_REPO_URL
       才会渲染，所以它同时验证了「线上那份 .env 配对了」。
       查 href 而不是查文字：文字对、链接指错，是一种更坏的错。 */
    const repo = await page.evaluate(function () {
      const a = document.querySelector('[data-tour-repo] a');
      if (!a) return null;
      return { href: a.getAttribute('href') || '', rel: a.getAttribute('rel') || '', text: String(a.innerText).trim() };
    });
    check(
      h.host + ' 功能介绍页有开源地址且指向 GitHub',
      !!repo && /^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(repo.href),
      repo ? repo.href : '没找到'
    );
    check(
      h.host + ' 开源链接是外链且不带 referrer',
      !!repo && repo.rel.indexOf('noreferrer') >= 0,
      repo ? repo.rel : '没找到'
    );

    /* 「看几眼界面」那四张预览图必须真的解码出来了。
       只查 <img> 存在没有意义 —— 文件 404 的时候标签还在，只是裂成一行 alt 字。
       所以看 naturalWidth：它只有图片被真正取到并解码后才会大于 0。
       这类裂图曾经只在自建站点出现（CF Pages 是整目录上传，图片本来就在），
       漏查就会变成「别人看到了、我们自己没看到」的那种问题。
       图在横向滚动条里且是 lazy，得先改成 eager 并滚到末尾，否则没进视口的图
       永远不会发请求，测出来是假失败。
       另外这里**不能**写死等固定的秒数：链路上抖时单张图要十来秒，
       等 1.8 秒会把「慢」判成「裂」。改成轮询，直到全部 complete 或超时。 */
    const shots = await page.evaluate(async function () {
      const imgs = Array.prototype.slice.call(document.querySelectorAll('.tourshot img'));
      imgs.forEach(function (i) {
        i.setAttribute('loading', 'eager');
      });
      const box = document.querySelector('.tour-shots');
      if (box) box.scrollLeft = box.scrollWidth;

      const deadline = Date.now() + 30000;
      function pending() {
        return imgs.filter(function (i) {
          return !i.complete;
        }).length;
      }
      while (Date.now() < deadline && pending() > 0) {
        await new Promise(function (r) {
          setTimeout(r, 400);
        });
      }
      if (box) box.scrollLeft = 0;

      return {
        n: imgs.length,
        broken: imgs
          .filter(function (i) {
            return !i.complete || i.naturalWidth === 0;
          })
          .map(function (i) {
            return (i.getAttribute('src') || '') + '|' + (i.getAttribute('alt') || '').slice(0, 10);
          }),
      };
    });
    check(
      h.host + ' 界面预览图都显示得出来',
      shots.n >= 4 && shots.broken.length === 0,
      shots.n + ' 张' + (shots.broken.length ? ' · 裂了：' + shots.broken.join('、') : '')
    );
    await page.screenshot({ path: OUT + 'live-' + h.tag + '-tour.png' });

    /* 滚到底之后，最后一条「边界」必须整条在底栏之上。
       这一页的 padding-bottom 曾经写死 20px（没给固定底栏留位），
       表现是「滚到底也被导航压住最后一行」—— 用户会当成页面截断。 */
    const tail = await page.evaluate(function () {
      window.scrollTo(0, document.body.scrollHeight);
      const items = document.querySelectorAll('.tour-limits > *');
      const last = items[items.length - 1];
      const nav = document.querySelector('.tabbar');
      if (!last || !nav) return { ok: false, why: '找不到最后一条或底栏' };
      const a = last.getBoundingClientRect().bottom;
      const b = nav.getBoundingClientRect().top;
      return { ok: a <= b + 1, why: Math.round(a) + ' vs ' + Math.round(b), total: items.length };
    });
    check(h.host + ' 滚到底最后一条没被底栏压住', tail.ok, tail.why + ' · ' + tail.total + ' 条');

    await page.evaluate(function () {
      window.location.hash = '#/log';
    });
    await sleep(1200);
    const fee = await page.evaluate(function () {
      const btns = Array.prototype.slice.call(document.querySelectorAll('.seg__btn'));
      const hit = btns.filter(function (b) {
        return String(b.innerText || '').trim() === '花费';
      })[0];
      if (!hit) return { tab: false, segs: btns.length };
      hit.click();
      return { tab: true, segs: btns.length };
    });
    await sleep(600);
    const feeView = await page.evaluate(function () {
      return {
        has: !!document.querySelector('.bigmoney') || !!document.querySelector('.fee-sum') || !!document.querySelector('[data-fee-badge]'),
        text: String((document.querySelector('.seg__btn--on') || {}).innerText || '').trim(),
      };
    });
    check(h.host + ' 花费 tab 可进入', fee.tab && (feeView.has || feeView.text === '花费'), 'tab=' + fee.tab + ' · ' + feeView.text + ' · segs=' + fee.segs);
    await page.screenshot({ path: OUT + 'live-' + h.tag + '-fee.png' });
  }

  check(h.host + ' 无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

await browser.close();

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
if (bad.length) process.exit(1);
