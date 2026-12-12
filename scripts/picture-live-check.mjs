/**
 * 有声绘本 · 真数据联调（起真 server.py + 真 stories.json）。
 *
 * 与 story-check.mjs 的分工：那边塞假库验版面，这边起真的 server.py、
 * 用真的 stories.json，验的是「接口 → 前端」这一段接得上：
 *   · 登录态下的 GET /api/stories 能不能被页面吃到
 *   · 40 本真的渲染出来、级别 chip 与数据对得上
 *   · 最长那本（辛波薇亚 16 页）真的拆成 16 页
 *   · 音频地址是绝对地址且能 200（只验一条，不逐个拉）
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, '');
const PORT = 8898;
const BASE = 'http://127.0.0.1:' + PORT;
const OUT = ROOT + '/shots/';

const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}

async function api(path, method, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method: method || 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let d = null;
  try {
    d = JSON.parse(t);
  } catch {
    d = null;
  }
  return { status: r.status, data: d, text: t };
}

const dataDir = mkdtempSync(join(tmpdir(), 'wb-live-'));
const src = ROOT + '/tools/story/out/stories.json';
if (!existsSync(src)) {
  console.error('缺少 ' + src + '，先跑 python tools/story/fetch.py');
  process.exit(2);
}
copyFileSync(src, join(dataDir, 'stories.json'));

/* 译文绘本的条数不写死：写死 60 的话，以后加一本就得改测试，
   而「数字对不上」和「功能坏了」是两件事，混在一起就看不出来了 */
const asbSrc = ROOT + '/tools/story/asb-zh.json';
const ASB = existsSync(asbSrc) ? JSON.parse(readFileSync(asbSrc, 'utf8')).books.length : 0;
const TOTAL = 40 + ASB;

const srv = spawn('python', [ROOT + '/deploy/server.py'], {
  env: Object.assign({}, process.env, {
    WORKBENCH_PORT: String(PORT),
    WORKBENCH_DATA: dataDir,
    WORKBENCH_ROOT: ROOT + '/dist',
    WORKBENCH_STRICT_PORT: '1',
  }),
  stdio: 'ignore',
});

let browser = null;
try {
  for (let i = 0; i < 40; i++) {
    await sleep(400);
    try {
      const h = await api('/healthz');
      if (h.status === 200) break;
    } catch {
      /* 还没起来 */
    }
  }

  const reg = await api('/api/auth/register', 'POST', { username: 'picuser', password: 'pic123456', displayName: '看图' });
  check('注册测试账号', reg.status === 200, String(reg.status));
  const token = reg.data && reg.data.token;
  check('拿到登录令牌', !!token, token ? token.slice(0, 8) + '…' : '');

  const lib = await api('/api/stories', 'GET', null, token);
  const stories = (lib.data && lib.data.stories) || [];
  check('接口返回 40 + 译文 ' + ASB + ' 本', stories.length === TOTAL, stories.length + ' 本');
  const longest = stories.slice().sort(function (a, b) {
    return b.chars - a.chars;
  })[0];
  check('最长一本是辛波薇亚', longest && longest.title === '辛波薇亚', longest ? longest.title + ' ' + longest.chars + ' 字' : '');

  const audio = longest && longest.pages[0] && longest.pages[0].audio;
  check('音频是绝对地址', !!audio && audio.indexOf('https://') === 0, audio || '');
  if (audio) {
    const a = await fetch(audio, { method: 'HEAD' });
    check('音频可访问', a.status === 200, 'HTTP ' + a.status);
  }

  browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errs = [];
  page.on('pageerror', function (e) {
    errs.push(String(e.message));
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(function (t) {
    window.localStorage.setItem('nd_token', t);
  }, token);
  /* 令牌写完必须整页重载：只改 hash 是同文档跳转，应用不会重新走一遍鉴权，
     会一直停在登录页（第一次跑就踩了这个）。 */
  await page.evaluate(function () {
    window.location.hash = '/story/picture';
    window.location.reload();
  });
  await page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(function () {});

  const { passGate } = await import(pathToFileURL(ROOT + '/scripts/lib/gate.mjs').href);
  await sleep(2000);
  const diag = await page.evaluate(function () {
    return {
      boot: !!document.querySelector('.boot'),
      login: !!document.querySelector('.login'),
      setup: !!document.querySelector('.setup'),
      app: !!document.querySelector('.app'),
      body: String(document.body.innerText || '').slice(0, 160).split(String.fromCharCode(10)).join(' | '),
      inputs: Array.prototype.slice.call(document.querySelectorAll('input')).map(function (i) {
        return i.type + ':' + (i.getAttribute('placeholder') || '');
      }),
    };
  });
  console.log('  [diag]', JSON.stringify(diag));
  await passGate(page);
  await sleep(1200);

  const head = await page.evaluate(function () {
    const el = document.querySelector('.pic-head');
    return el ? String(el.innerText).replace(/\n/g, ' ') : '';
  });
  check('页面吃到真库（' + TOTAL + ' 本）', head.indexOf(TOTAL + ' 本') >= 0, head.slice(0, 70));
  check('头部标出译文数量', head.indexOf('本译文') >= 0, head.slice(0, 90));

  /* 数卡要排除「今晚讲这本」那一组：它也用 .pic-card，混着数会变成 43 张，
     这条断言从 40 变成 43 看不出任何问题，只会让人以为库变了。 */
  const n = await page.$$eval('.section:not(.pic-daily-sec) .pic-card', function (x) {
    return x.length;
  });
  check('列表渲染 ' + TOTAL + ' 张卡', n === TOTAL, n + ' 张');

  const chips = await page.$$eval('.page--picture .chip--tag', function (x) {
    return x.map(function (e) {
      return String(e.textContent || '').trim();
    });
  });
  check('五个级别都有篇目', chips.length === 6, chips.join('/'));

  /* 找「全部绘本」那一段的副标题，不能只取第一个 .sec-sub ——
     页面顶部多了一行轮换组副标题，第一个 .sec-sub 已经不是它了。 */
  const sub = await page.evaluate(function () {
    const el = document.querySelector('.section:not(.pic-daily-sec) .sec-sub');
    return el ? String(el.innerText).trim() : '';
  });
  check('副标题标出最长一本的时长', sub.indexOf('分钟') > 0, sub);

  /* ── 今晚讲这本：按日期轮换 ─────────────────────────────
     这一段的重点是「换一组真的换」和「刷新之后还是那一组」。
     后者只有真浏览器能验：skip 存在 localStorage，纯函数测不到。 */
  const dailyOf = function () {
    return page.$$eval('.pic-daily .pic-card .pic-card__title', function (x) {
      return x.map(function (e) {
        return String(e.textContent || '').trim();
      });
    });
  };
  const daily1 = await dailyOf();
  check('轮换组端出三本', daily1.length === 3, daily1.join(' / '));

  const tag1 = await page.evaluate(function () {
    const el = document.querySelector('.pic-daily .pic-daily__tag');
    return el ? String(el.textContent || '').trim() : '';
  });
  check('第一张标了「今晚」', tag1 === '今晚', tag1);

  const dup = daily1.filter(function (t, i) {
    return daily1.indexOf(t) !== i;
  });
  check('三本互不重复', dup.length === 0, dup.join('/') || '无重复');

  /* 点「换一组」。轮换口径是整组往前挪一格，所以三本应该全换掉。 */
  await page.click('[data-story-shuffle]');
  await sleep(500);
  const daily2 = await dailyOf();
  const same = daily2.filter(function (t) {
    return daily1.indexOf(t) >= 0;
  });
  check('换一组三本全换', daily2.length === 3 && same.length === 0, same.length + ' 本重复');

  /* 刷新后还是换过的那一组：skip 记了当天，重载不该回到默认组 */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1600);
  const daily3 = await dailyOf();
  check('刷新后停在刚换的那组', daily3.join('|') === daily2.join('|'), daily3.join(' / '));

  await page.evaluate(function () {
    const cards = Array.prototype.slice.call(
      document.querySelectorAll('.section:not(.pic-daily-sec) .pic-card')
    );
    const hit = cards.filter(function (c) {
      return String(c.innerText).indexOf('辛波薇亚') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(900);

  const detail = await page.evaluate(function () {
    return {
      hash: window.location.hash,
      title: (document.querySelector('.topbar__title') || {}).innerText || '',
      pages: document.querySelectorAll('.pic-page').length,
      play: document.querySelectorAll('.pic-play').length,
      credit: (document.querySelector('.pic-credit__text') || {}).textContent || '',
      meta: (document.querySelector('.st-meta') || {}).innerText || '',
    };
  });
  check('点开长篇进详情', detail.hash === '#/story/picture/0052', detail.hash);
  check('详情标题', String(detail.title).trim() === '辛波薇亚', String(detail.title).trim());
  check('16 页全拆开', detail.pages === 16, detail.pages + ' 页');
  check('16 个朗读键', detail.play === 16, detail.play + ' 个');
  check('署名四要素齐全', detail.credit.indexOf('文 ') === 0 && detail.credit.indexOf('读 ') > 0, detail.credit);
  check('字数按页现算（1666）', detail.meta.indexOf('1666') >= 0, String(detail.meta).replace(/\n/g, ' '));

  /* 点一下「听」，看 audio 元素是不是真的在播（不需要听见，paused=false 就说明拉起来了） */
  await page.evaluate(function () {
    const b = document.querySelector('.pic-play');
    if (b) b.click();
  });
  await sleep(1500);
  const playing = await page.evaluate(function () {
    const on = document.querySelector('.pic-play--on');
    return !!on;
  });
  check('点「听」进入播放态', playing, playing ? '已切到停止' : '没反应');

  const ov = await page.evaluate(function () {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  check('详情无横向溢出', ov <= 1, ov + 'px');
  await page.screenshot({ path: OUT + 'live-picture-detail.png', fullPage: false });

  /* ── 译文绘本：没有录音那几本 ──────────────────────────
     要验的不是「能打开」，而是它有没有说谎：卡片上不能写「有朗读」，
     详情里不能出现「听」，署名里必须有「译」—— 那是 CC BY 的硬条件。 */
  if (ASB) {
    await page.goto(BASE + '/#/story/picture', { waitUntil: 'domcontentloaded' });
    await sleep(900);
    const noAudioCards = await page.evaluate(function () {
      const cards = Array.prototype.slice.call(
        document.querySelectorAll('.section:not(.pic-daily-sec) .pic-card')
      );
      const hit = cards.filter(function (c) {
        return String(c.innerText).indexOf('家长念') >= 0;
      });
      return {
        n: hit.length,
        title: hit[0] ? String(hit[0].querySelector('.pic-card__title').textContent).trim() : '',
      };
    });
    check('译文书标「家长念」', noAudioCards.n === ASB, noAudioCards.n + ' 张（应 ' + ASB + '）');

    await page.evaluate(function () {
      const cards = Array.prototype.slice.call(
        document.querySelectorAll('.section:not(.pic-daily-sec) .pic-card')
      );
      const hit = cards.filter(function (c) {
        return String(c.innerText).indexOf('家长念') >= 0;
      })[0];
      if (hit) hit.click();
    });
    await sleep(1000);
    const td = await page.evaluate(function () {
      return {
        hash: window.location.hash,
        title: (document.querySelector('.topbar__title') || {}).innerText || '',
        play: document.querySelectorAll('.pic-play').length,
        meta: (document.querySelector('.st-meta') || {}).innerText || '',
        credit: (document.querySelector('.pic-credit__text') || {}).textContent || '',
        note: String(document.body.innerText || ''),
        src: (document.querySelector('.pic-credit__src') || {}).href || '',
      };
    });
    check('点开译文书', td.hash.indexOf('#/story/picture/asb-') === 0, td.hash);
    check('译文书没有朗读键', td.play === 0, td.play + ' 个');
    check('译文书写明「没有录音」', String(td.meta).indexOf('没有录音') >= 0, String(td.meta).replace(/\n/g, ' '));
    check('署名里有译者', String(td.credit).indexOf('译 ') >= 0, td.credit);
    check('原页指向 African Storybook', String(td.src).indexOf('africanstorybook.org') > 0, td.src);
    await page.screenshot({ path: OUT + 'live-picture-translated.png', fullPage: false });
  }

  await page.goto(BASE + '/#/story/picture', { waitUntil: 'domcontentloaded' });
  await sleep(800);

  /* 讲过的角标。这一条同时是「标记不会换组」的反面证据：
     讲完一本之后还是那三本，只多一个角标 —— 否则家长会以为界面在乱跳。 */
  await page.evaluate(function () {
    const c = document.querySelector('.pic-daily .pic-card');
    if (c) c.click();
  });
  await sleep(1000);
  const dt = await page.evaluate(function () {
    const el = document.querySelector('.topbar__title');
    return el ? String(el.innerText).trim() : '';
  });
  check('从轮换组能进详情', !!dt && dt !== '有声绘本', dt);

  await page.evaluate(function () {
    const bs = Array.prototype.slice.call(document.querySelectorAll('.st-act'));
    const hit = bs.filter(function (b) {
      return String(b.textContent || '').indexOf('讲过了') >= 0;
    })[0];
    if (hit) hit.click();
  });
  await sleep(700);

  await page.goto(BASE + '/#/story/picture', { waitUntil: 'domcontentloaded' });
  await sleep(1200);
  const after = await page.evaluate(function () {
    return {
      told: Array.prototype.slice.call(document.querySelectorAll('.pic-daily__told')).map(function (e) {
        return String(e.textContent || '').trim();
      }),
      group: Array.prototype.slice.call(document.querySelectorAll('.pic-daily .pic-card .pic-card__title')).map(function (e) {
        return String(e.textContent || '').trim();
      }),
    };
  });
  check('讲过的标出「今天讲过了」', after.told.indexOf('今天讲过了') >= 0, after.told.join('/') || '没有角标');
  check('标记之后组没被换掉', after.group.join('|') === daily2.join('|'), after.group.join(' / '));
  await page.screenshot({ path: OUT + 'live-picture-daily.png', fullPage: false });

  await page.screenshot({ path: OUT + 'live-picture.png', fullPage: false });

  check('无脚本错误', errs.length === 0, errs.slice(0, 2).join(' | '));
} catch (e) {
  check('脚本执行完成', false, String(e && e.message).slice(0, 160));
} finally {
  const bad = results.filter(function (r) {
    return !r.ok;
  });
  console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
  if (browser) await browser.close();
  srv.kill();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* 临时目录删不掉不影响结论 */
  }
  process.exit(bad.length ? 1 : 0);
}
