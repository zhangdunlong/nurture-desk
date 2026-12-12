#!/usr/bin/env node
/**
 * 选品清单（/pick）验收。
 *
 * 这个页面不是「内容页」，而是一张要照着买的表，所以验的是能不能用：
 *   路由与入口 → 必需项计数与进度条 → 勾一件必需项（刷新后还在）→ 取消勾选回到 0
 *   → 类别筛选只剩这一类 → 三条「别买」有原因且不给勾选 → 标准清单六条都在、能打开原文
 *   → 桌面两列 → 无溢出 / 无小目标 / 无脚本错误
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { passGate } from './lib/gate.mjs';

const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const results = [];
const errors = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: ok, detail: detail || '' });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page.on('pageerror', function (e) {
  errors.push('pageerror: ' + e.message);
});
page.on('console', function (m) {
  if (m.type() === 'error') {
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
    errors.push('console: ' + t);
  }
});

async function open(route) {
  await page.goto(BASE + '#' + route, { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await page.waitForFunction(function () {
    return document.body.innerText.indexOf('正在读取本机数据') < 0;
  }, { timeout: 20000 });
  await sleep(420);
}

async function num(sel) {
  return page.evaluate(function (s) {
    const el = document.querySelector(s);
    return el ? String(el.innerText).trim() : '';
  }, sel);
}

/** 「已备 x / y 件必需」里的两个数 */
async function progress() {
  const t = await num('.pickstat__num');
  const m = t.match(/已备\s*(\d+)\s*\/\s*(\d+)/);
  return m ? { done: Number(m[1]), must: Number(m[2]), text: t } : { done: -1, must: -1, text: t };
}

async function toggleOf(name, act) {
  return page.evaluate(
    function (n, a) {
      const items = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
      const hit = items.filter(function (it) {
        const t = it.querySelector('.pick__name');
        return t && String(t.innerText).trim() === n;
      })[0];
      if (!hit) return 'no-item';
      const b = hit.querySelector('.pick__toggle');
      if (!b) return 'no-btn';
      if (a === 'click') {
        b.click();
        return 'clicked';
      }
      return String(b.innerText).trim();
    },
    name,
    act || ''
  );
}

try {
  /* ---------- 1. 路由、标题、入口 ---------- */
  await page.goto(BASE + '#/', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await sleep(420);
  const entry = await page.evaluate(function () {
    const es = Array.prototype.slice.call(document.querySelectorAll('.entry'));
    const hit = es.filter(function (e) {
      return String(e.innerText).indexOf('选品清单') >= 0;
    })[0];
    if (!hit) return false;
    hit.click();
    return true;
  });
  await sleep(520);
  check('首页「更多功能」有选品清单入口', entry);
  const hash = await page.evaluate(function () {
    return window.location.hash;
  });
  check('点入口进 /pick', hash === '#/pick', hash);
  check('页面标题是「选品清单」', (await num('.topbar__title')) === '选品清单');
  await page.screenshot({ path: OUT + 'pick-top.png', fullPage: false });

  /* ---------- 2. 进度与分类 ---------- */
  const p0 = await progress();
  check('显示必需项总数', p0.must >= 12, p0.text);
  check('初始一件没勾', p0.done === 0, p0.text);
  const bar = await page.evaluate(function () {
    const f = document.querySelector('.pickstat__fill');
    return f ? f.getBoundingClientRect().width : -1;
  });
  check('进度条初始为空', bar === 0, bar + 'px');

  const chips = await page.$$eval('.page--pick .chip', function (els) {
    return els.map(function (e) {
      return String(e.innerText).trim();
    });
  });
  check('类别芯片 8 个（全部 + 7 类）', chips.length === 8, chips.join('/'));
  check(
    '芯片换行排布（不做横滚）',
    await page.evaluate(function () {
      const c = document.querySelector('.page--pick .chips');
      return !!c && c.className.indexOf('chips--wrap') >= 0;
    })
  );
  const secs = await page.$$eval('.page--pick .sec-title', function (els) {
    return els.map(function (e) {
      return String(e.innerText).trim();
    });
  });
  ['待产住院', '喂养', '睡眠', '洗护', '出行', '衣物', '玩具早教', '安全标准清单'].forEach(function (t) {
    check('有「' + t + '」分区', secs.indexOf(t) >= 0);
  });

  /* ---------- 2b. 待产包内部的三个分段 ---------- */
  const groups = await page.$$eval('.page--pick [data-pick-group]', function (els) {
    return els.map(function (e) {
      return {
        key: String(e.getAttribute('data-pick-group')),
        label: String(e.innerText).replace(/\s+/g, ' ').trim(),
      };
    });
  });
  check('待产包拆成三段', groups.length === 3, groups.map(function (g) { return g.label; }).join(' / '));
  check(
    '顺序是 打包与手续 → 妈妈用品 → 陪护',
    groups.map(function (g) { return g.key; }).join(',') === 'pack,mom,carer',
    groups.map(function (g) { return g.key; }).join(',')
  );

  const names = await page.$$eval('.page--pick .pick__name', function (els) {
    return els.map(function (e) {
      return String(e.innerText).trim();
    });
  });
  const has = function (kw) {
    return names.some(function (n) {
      return n.indexOf(kw) >= 0;
    });
  };
  ['长筒袜', '头巾', '前开襟哺乳睡衣', '出院穿的衣服', '产妇卫生巾', '一次性马桶垫', '毛巾', '保温杯', '防溢乳垫', '乳头修护霜', '陪护人物品'].forEach(
    function (kw) {
      check('待产包里有「' + kw + '」', has(kw));
    }
  );
  /* 待产包里的「别买」不是独立的 avoid 条目，而是写在条目里面的提醒：
     查表的人看到「长筒袜」时正需要知道「别买紧口的」，所以断言它在那一条里面。 */
  const inline = await page.evaluate(function () {
    const items = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
    const hit = items.filter(function (it) {
      const t = it.querySelector('.pick__name');
      return t && String(t.innerText).indexOf('长筒袜') >= 0;
    })[0];
    if (!hit) return '';
    const a = hit.querySelector('.pick__avoid');
    return a ? String(a.innerText).replace(/\s+/g, ' ').trim() : '';
  });
  check('长筒袜条目里写了「别买紧口压力袜」', inline.indexOf('紧口') >= 0 && inline.indexOf('压力袜') >= 0, inline);

  /* ---------- 3. 「别买」三条：有原因、不给勾选 ---------- */
  const avoid = await page.$$eval('.page--pick .pick__item--avoid', function (els) {
    return els.map(function (e) {
      return {
        name: e.querySelector('.pick__name') ? String(e.querySelector('.pick__name').innerText).trim() : '',
        hasReason: !!e.querySelector('.pick__avoid'),
        hasToggle: !!e.querySelector('.pick__toggle'),
        badge: e.querySelector('.badge') ? String(e.querySelector('.badge').innerText).trim() : '',
      };
    });
  });
  check('「别买」共 3 条', avoid.length === 3, avoid.length + ' 条');
  check(
    '「别买」都写了原因',
    avoid.every(function (a) {
      return a.hasReason;
    }),
    avoid.map(function (a) {
      return a.name;
    }).join('/')
  );
  check(
    '「别买」不给勾选按钮',
    avoid.every(function (a) {
      return !a.hasToggle;
    })
  );
  check(
    '「别买」徽章文案是「别买」',
    avoid.every(function (a) {
      return a.badge === '别买';
    }),
    avoid[0] ? avoid[0].badge : '—'
  );

  /* ---------- 4. 勾一件必需项 → 刷新还在 → 取消 ---------- */
  const firstName = await page.evaluate(function () {
    const items = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
    const hit = items.filter(function (it) {
      const b = it.querySelector('.badge');
      return b && String(b.innerText).trim() === '必需';
    })[0];
    return hit ? String(hit.querySelector('.pick__name').innerText).trim() : '';
  });
  check('能定位到一条必需项', !!firstName, firstName);
  const before = await toggleOf(firstName, '');
  check('未勾状态按钮写「标记已备」', before === '标记已备', before);
  await toggleOf(firstName, 'click');
  await sleep(420);
  const p1 = await progress();
  check('勾一件后进度 +1', p1.done === p0.done + 1, p1.text);
  const after = await toggleOf(firstName, '');
  check('按钮变成「取消已备」', after === '取消已备', after);
  const flag = await page.evaluate(function (n) {
    const items = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
    const hit = items.filter(function (it) {
      return String(it.querySelector('.pick__name').innerText).trim() === n;
    })[0];
    return hit ? hit.className.indexOf('pick__item--done') >= 0 : false;
  }, firstName);
  check('该行标成已备样式', flag);
  await page.screenshot({ path: OUT + 'pick-done.png', fullPage: false });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await sleep(560);
  const p2 = await progress();
  check('刷新后勾选还在（落库）', p2.done === 1, p2.text);
  check('刷新后按钮仍是「取消已备」', (await toggleOf(firstName, '')) === '取消已备');

  await toggleOf(firstName, 'click');
  await sleep(420);
  const p3 = await progress();
  check('取消勾选后回到 0', p3.done === 0, p3.text);

  /* ---------- 5. 类别筛选 ---------- */
  await page.evaluate(function () {
    const cs = Array.prototype.slice.call(document.querySelectorAll('.page--pick .chip'));
    const hit = cs.filter(function (c) {
      return String(c.innerText).trim() === '喂养';
    })[0];
    if (hit) hit.click();
  });
  await sleep(420);
  /* 只看条目名，不看整页文字：顶部的「还差哪几件」按设计会列出别的类别的必需项，
     拿整页 innerText 去断言「不出现产褥垫」会误判（第一版就是这么挂的）。 */
  const feedNames = await page.$$eval('.page--pick .pick__name', function (els) {
    return els.map(function (e) {
      return String(e.innerText).trim();
    });
  });
  check('切到「喂养」只剩这一类', feedNames.indexOf('奶瓶') >= 0 && feedNames.indexOf('产褥垫') < 0, feedNames.slice(0, 4).join('/'));
  const feedSecs = await page.$$eval('.page--pick .sec-title', function (els) {
    return els.map(function (e) {
      return String(e.innerText).trim();
    });
  });
  check('筛选后只保留一个物品分区', feedSecs.indexOf('喂养') >= 0 && feedSecs.indexOf('睡眠') < 0, feedSecs.join('/'));
  await page.screenshot({ path: OUT + 'pick-feed.png', fullPage: false });
  await page.evaluate(function () {
    const cs = Array.prototype.slice.call(document.querySelectorAll('.page--pick .chip'));
    const hit = cs.filter(function (c) {
      return String(c.innerText).trim() === '全部';
    })[0];
    if (hit) hit.click();
  });
  await sleep(360);

  /* ---------- 6. 标准清单 ---------- */
  const stds = await page.$$eval('.page--pick .std', function (els) {
    return els.map(function (e) {
      return {
        code: e.querySelector('.std__code') ? String(e.querySelector('.std__code').innerText).trim() : '',
        state: e.querySelector('.std__state') ? String(e.querySelector('.std__state').innerText).trim() : '',
        src: !!e.querySelector('.src'),
      };
    });
  });
  check('标准清单 6 条', stds.length === 6, stds.length + ' 条');
  ['GB 31701-2015', 'GB 4806.1-2016', 'GB 10765-2021', 'GB 6675.1-2025', 'GB 27887-2024'].forEach(function (c) {
    check('清单含 ' + c, stds.some(function (s) { return s.code === c; }));
  });
  check('清单含 CCC 儿童用品一条', stds.some(function (s) { return s.code.indexOf('CCC') === 0; }));
  check(
    '每条标准都标了现行状态',
    stds.every(function (s) {
      return s.state.length > 4;
    })
  );
  check(
    '每条标准都挂得出原文',
    stds.every(function (s) {
      return s.src;
    })
  );
  await page.evaluate(function () {
    const b = document.querySelector('.page--pick .std .src');
    if (b) b.click();
  });
  await sleep(420);
  const sheet = await page.evaluate(function () {
    const s = document.querySelector('.sheet');
    return s ? String(s.innerText) : '';
  });
  check('点「标准原文」能展开来源', sheet.indexOf('数据从哪来') >= 0 && sheet.length > 40, sheet.slice(0, 24).replace(/\n/g, ' '));
  await page.screenshot({ path: OUT + 'pick-std.png', fullPage: false });
  await page.evaluate(function () {
    const b = document.querySelector('.sheet__close');
    if (b) b.click();
  });
  await sleep(320);

  /* ---------- 7. 版面（手机） ---------- */
  const m = await page.evaluate(function () {
    const vw = window.innerWidth;
    const wide = [];
    const all = document.querySelectorAll('.page--pick *');
    for (let i = 0; i < all.length; i++) {
      const r = all[i].getBoundingClientRect();
      if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) wide.push(all[i].className);
    }
    const small = [];
    const btns = document.querySelectorAll('.page--pick button');
    for (let i = 0; i < btns.length; i++) {
      const r = btns[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.height < 32) small.push((btns[i].innerText || btns[i].className).slice(0, 16) + ' ' + Math.round(r.height));
    }
    return { vw: vw, docW: document.documentElement.scrollWidth, wide: wide.slice(0, 4), small: small.slice(0, 4) };
  });
  check('手机无横向溢出', m.docW <= m.vw + 1, m.docW + ' / ' + m.vw);
  check('手机无越界元素', m.wide.length === 0, m.wide.join(' | '));
  check('按钮点击区都不小于 32', m.small.length === 0, m.small.join(' | '));

  /* ---------- 8. 桌面两列 ---------- */
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await passGate(page);
  await page.waitForSelector('.app', { timeout: 20000 });
  await sleep(520);
  const d = await page.evaluate(function () {
    const items = Array.prototype.slice.call(document.querySelectorAll('.page--pick .pick__item'));
    const a = items[0] ? items[0].getBoundingClientRect() : null;
    const b = items[1] ? items[1].getBoundingClientRect() : null;
    return {
      sameRow: a && b ? Math.abs(a.top - b.top) < 2 && b.left > a.left : false,
      docW: document.documentElement.scrollWidth,
      vw: window.innerWidth,
      items: items.length,
    };
  });
  check('桌面端两列排布', d.sameRow, d.items + ' 条');
  check('桌面无横向溢出', d.docW <= d.vw + 1, d.docW + ' / ' + d.vw);
  await page.screenshot({ path: OUT + 'pick-desktop.png', fullPage: false });

  check('无脚本错误', errors.length === 0, errors.slice(0, 2).join(' / '));
} catch (e) {
  console.log('  FAIL 运行中断：' + e.message);
  results.push({ name: '运行中断', ok: false, detail: e.message });
} finally {
  await browser.close();
}

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n选品清单  ' + (results.length - bad.length) + '/' + results.length + ' 通过');
process.exit(bad.length ? 1 : 0);
