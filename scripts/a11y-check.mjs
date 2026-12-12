#!/usr/bin/env node
/**
 * 无障碍回归：标题层级 + 弹层键盘操作。
 *
 * 为什么要有这条脚本，而不是靠人肉点一遍：
 *
 * 2026-12-12 交互评审实测出四个问题，其中两个是「触摸用户完全看不出来」的：
 *   · 全站没有 h1/h2，读屏用户没法按标题跳，只能线性读完长页面；
 *   · 弹层打开后焦点停在 body、Esc 不关闭、Tab 会跑到弹层背后的页面上。
 * 这类问题改一行代码就能修好，也改一行代码就能退化，而且回归时肉眼完全看不出来。
 * 所以把它们钉成自动断言：每次改完 UI 跑一遍，别等读屏用户来报。
 *
 * 用法（先 npm run dev）：
 *   npm run check:a11y
 */
import puppeteer from 'puppeteer-core';
import { passGate } from './lib/gate.mjs';

const BASE = 'http://127.0.0.1:5199/';
const sleep = (n) => new Promise((r) => setTimeout(r, n));
const results = [];
const errors = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: ok });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0) return;
  errors.push('console: ' + t);
});

await page.goto(BASE, { waitUntil: 'networkidle2' });
await passGate(page);
await sleep(500);

/* ---------- 标题层级 ---------- */
const headings = await page.evaluate(function () {
  return {
    h1: Array.prototype.map.call(document.querySelectorAll('h1'), function (e) {
      return String(e.innerText || '').trim();
    }),
    h2: document.querySelectorAll('h2').length,
  };
});
check('每页有且只有一个 h1', headings.h1.length === 1, headings.h1.join(' / '));
check('h1 不是空标题', headings.h1.length === 1 && headings.h1[0].length > 0, headings.h1[0] || '');

/* ---------- 弹层：焦点进入、Esc 关闭、焦点归还 ---------- */
await page.evaluate(function () {
  window.location.hash = '#/knowledge';
});
await sleep(500);

/* 用真实键盘路径打开：Tab 到按钮 → Enter。
   不能用 evaluate 里的 .click() 代替 —— 程序化 click 不会让按钮获得焦点，
   那样「打开前焦点在 body」，后面测焦点归还就成了假失败。 */
await page.focus('button.src');
await page.keyboard.press('Enter');
await sleep(400);

const opened = await page.evaluate(function () {
  const d = document.querySelector('[role="dialog"]');
  if (!d) return { open: false };
  return {
    open: true,
    label: d.getAttribute('aria-label') || '',
    focusInside: d.contains(document.activeElement),
    active: document.activeElement.tagName.toLowerCase(),
    tabIndex: d.getAttribute('tabindex'),
  };
});
check('弹层能打开', opened.open);
check('弹层有可读的名字', !!opened.label, opened.label);
check('打开后焦点进入弹层', opened.focusInside === true, 'active=' + opened.active);

// 焦点陷阱：一直按 Tab，焦点不许跑到弹层外面
let escaped = false;
for (let i = 0; i < 12; i++) {
  await page.keyboard.press('Tab');
  const inside = await page.evaluate(function () {
    const d = document.querySelector('[role="dialog"]');
    return !d || d.contains(document.activeElement);
  });
  if (!inside) {
    escaped = true;
    break;
  }
}
check('Tab 不会跳出弹层', !escaped);

await page.keyboard.press('Escape');
await sleep(300);
const closed = await page.evaluate(function () {
  const trigger = document.querySelector('button.src');
  const active = document.activeElement;
  return {
    gone: !document.querySelector('[role="dialog"]'),
    // 关闭后焦点应回到「数据从哪来」这类触发按钮上；用类名判断，不依赖节点引用
    focusBack: !!trigger && active === trigger,
    active: active.tagName.toLowerCase() + '.' + String(active.className).slice(0, 24),
  };
});
check('Esc 关闭弹层', closed.gone);
check('关闭后焦点回到触发按钮', closed.focusBack);

/* ---------- 各页面都是单一 h1 ---------- */
const routes = ['#/name', '#/log', '#/timeline', '#/meal', '#/birth', '#/nb', '#/growth', '#/coop', '#/story'];
for (const hash of routes) {
  await page.evaluate(function (h) {
    window.location.hash = h;
  }, hash);
  await sleep(250);
  const n = await page.evaluate(function () {
    return document.querySelectorAll('h1').length;
  });
  check(hash + ' 只有一个 h1', n === 1, String(n));
}

/* ---------- 表单控件都有可访问名称 ----------
   日期输入最容易漏：它往往没有 placeholder，用 div 当标签时读屏念不出是什么。 */
const formPages = ['#/meal', '#/birth', '#/nb', '#/name'];
for (const hash of formPages) {
  await page.evaluate(function (h) {
    window.location.hash = h;
  }, hash);
  await sleep(280);
  const unnamed = await page.evaluate(function () {
    const out = [];
    document.querySelectorAll('input,select,textarea').forEach(function (el) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const labelled =
        (el.labels && el.labels.length) ||
        el.getAttribute('aria-label') ||
        el.getAttribute('aria-labelledby') ||
        el.getAttribute('placeholder') ||
        el.getAttribute('title') ||
        el.closest('label');
      if (!labelled) out.push(el.getAttribute('type') || el.tagName.toLowerCase());
    });
    return out;
  });
  check(hash + ' 表单控件都有名称', unnamed.length === 0, unnamed.join('/'));
}

/* ---------- 取名页的「备选」按钮 ----------
   每个候选名字右边都有一个文字为「备选」的按钮，读屏念出来全一样，
   光看文字分不出加的是哪个名字，所以必须靠 aria-label 带名字。 */
await page.evaluate(function () {
  window.location.hash = '#/name';
});
await sleep(320);
await page.evaluate(function () {
  const el = document.querySelector('[data-name-surname]');
  if (!el) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(el, '张');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
});
await sleep(450);
const pickLabels = await page.$$eval('.nm-pick', function (els) {
  return els.map(function (e) {
    return String(e.getAttribute('aria-label') || '');
  });
});
check('取名页有备选按钮', pickLabels.length > 0, String(pickLabels.length));
check('备选按钮都带名字（不只念「备选」）', pickLabels.every(function (l) {
  return l.indexOf('张') >= 0;
}), pickLabels.slice(0, 3).join(' | '));
check('每个备选按钮的名字都不一样', new Set(pickLabels).size === pickLabels.length, String(pickLabels.length));

/* ---------- 超长清单能一键收起 ---------- */
await page.evaluate(function () {
  window.location.hash = '#/pick';
});
await sleep(400);
const foldBtn = await page.$('.pick__fold button');
check('清单页有收起按钮', !!foldBtn);
if (foldBtn) {
  const heightBefore = await page.evaluate(function () {
    return document.documentElement.scrollHeight;
  });
  await foldBtn.click();
  await sleep(350);
  const folded = await page.evaluate(function () {
    return {
      cards: document.querySelectorAll('.pick__card--folded').length,
      // 条目必须仍在 DOM 里，否则筛选和勾选的验收会挂
      kept: document.querySelectorAll('.pick__item').length,
      height: document.documentElement.scrollHeight,
      expanded: document.querySelector('.pick__fold button').getAttribute('aria-expanded'),
    };
  });
  check('收起后条目仍在 DOM 里', folded.kept > 50, String(folded.kept));
  check('收起后页面明显变短', folded.height < heightBefore / 2, heightBefore + ' → ' + folded.height);
  check('收起状态写进 aria-expanded', folded.expanded === 'false', folded.expanded);
}

/* ---------- 开源地址 ----------
   这一项在「我的」和功能介绍页各有一处，都是**外链**。外链最容易出的三个毛病：
   忘记 rel=noreferrer（对方的服务器能看到我们从哪来）、
   链接文字写成「点这里」（读屏按链接名跳，跳过去只听到「点这里」），
   target=_blank 但没在文案里说要离开当前页。
   只有构建时注入了 VITE_REPO_URL 才渲染，所以这几条是「有就校验」。 */
for (const spec of [
  { hash: '#/me', sel: '[data-me-repo]', name: '「我的」' },
  { hash: '#/tour', sel: '[data-tour-repo] a', name: '功能介绍页' },
]) {
  await page.goto(BASE + spec.hash, { waitUntil: 'domcontentloaded' });
  await sleep(700);
  const link = await page.evaluate(function (sel) {
    const a = document.querySelector(sel);
    if (!a) return null;
    return {
      tag: a.tagName,
      href: a.getAttribute('href') || '',
      rel: a.getAttribute('rel') || '',
      target: a.getAttribute('target') || '',
      text: String(a.innerText || '').trim(),
    };
  }, spec.sel);
  if (link) {
    check(spec.name + '的开源地址是链接（不是按钮）', link.tag === 'A', link.tag);
    check(spec.name + '的开源地址指向 https', link.href.indexOf('https://') === 0, link.href);
    check(spec.name + '的外链不带 referrer', link.rel.indexOf('noreferrer') >= 0, link.rel);
    check(spec.name + '的开源链接新窗口打开', link.target === '_blank', link.target);
    check(
      spec.name + '的链接文字自己能看懂',
      link.text.length > 4 && link.text.indexOf('点击这里') < 0 && link.text.indexOf('点这里') < 0,
      link.text
    );
  } else {
    check(spec.name + '没配开源地址时不渲染入口（不指向空）', true, '未注入 VITE_REPO_URL');
  }
}

console.log('errors:', errors.length ? errors.slice(0, 10) : 'none');
await browser.close();

const bad = results.filter(function (r) {
  return !r.ok;
});
console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
if (bad.length || errors.length) process.exitCode = 1;
