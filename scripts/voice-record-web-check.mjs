#!/usr/bin/env node
/**
 * 「语音记一条」在浏览器里的降级提示回归（不涉及 Android 壳）。
 *
 * 覆盖：
 *   1. 浏览器没有 SpeechRecognition：面板直接说明「请用 Android 应用」，不显示麦克风按钮；
 *   2. 浏览器有 SpeechRecognition 但识别失败（not-allowed / network）：直接提示「请用 Android 应用」，
 *      不再误导成「没有麦克风权限」；
 *   3. 面板底部文案为浏览器口径；无横向溢出、无脚本错误。
 *
 * 依赖：已 npm run build 并起 npm run preview（127.0.0.1:5199）。
 * 用法：node scripts/voice-record-web-check.mjs
 */
import puppeteer from 'puppeteer-core';
import { passGate } from './lib/gate.mjs';

const BASE = 'http://127.0.0.1:5199/';

const sleep = function (n) {
  return new Promise(function (r) {
    setTimeout(r, n);
  });
};

async function waitFor(fn, ms, step) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    let v = null;
    try {
      v = await fn();
    } catch (e) {
      v = null;
    }
    if (v) return v;
    await sleep(step || 80);
  }
  return null;
}

const results = [];
const errors = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
}
function watch(p, tag) {
  p.on('pageerror', function (e) {
    errors.push(tag + ' | pageerror: ' + e.message);
  });
  p.on('console', function (m) {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('/api/') >= 0 || t.indexOf('net::ERR') >= 0 || t.indexOf('Failed to load resource') >= 0) return;
    errors.push(tag + ' | console: ' + t);
  });
}

async function openPanel(page) {
  await page.evaluate(function () {
    const el = document.querySelector('[data-voice-entry]');
    if (el) el.click();
  });
  return waitFor(
    async function () {
      return page.evaluate(function () {
        return !!document.querySelector('[data-voice-panel]');
      });
    },
    5000,
    80
  );
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars'],
});

try {
  /* ---------- 1. 浏览器没有 SpeechRecognition ---------- */
  const p1 = await browser.newPage();
  await p1.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(p1, 'no-api');
  await p1.evaluateOnNewDocument(function () {
    try {
      delete window.SpeechRecognition;
      delete window.webkitSpeechRecognition;
    } catch (e) {
      window.SpeechRecognition = undefined;
      window.webkitSpeechRecognition = undefined;
    }
    window.SpeechRecognition = undefined;
    window.webkitSpeechRecognition = undefined;
  });
  await p1.goto(BASE + '#/', { waitUntil: 'domcontentloaded' });
  await passGate(p1);
  await sleep(400);
  const opened1 = await openPanel(p1);
  check('无识别 API：能打开语音记一条面板', !!opened1);
  const s1 = await waitFor(
    async function () {
      return p1.evaluate(function () {
        const n = document.querySelector('[data-voice-noengine]');
        if (!n) return null;
        return {
          text: String(n.textContent || '').trim(),
          hasMic: !!document.querySelector('[data-voice-mic]'),
          footer: String((document.querySelector('[data-voice-panel] .small.muted:last-child') || {}).textContent || '').trim(),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
    },
    4000,
    80
  );
  check(
    '无识别 API：直接显示「请用 Android 应用」，不显示麦克风按钮',
    !!s1 && s1.text.indexOf('请用 Android 应用') >= 0 && s1.text.indexOf('没有可用的语音识别') >= 0 && s1.hasMic === false,
    JSON.stringify(s1 && { text: s1.text, hasMic: s1.hasMic })
  );
  check('无识别 API：面板无横向溢出', !!s1 && s1.overflow <= 1, String(s1 && s1.overflow));
  await p1.close();

  /* ---------- 2. 浏览器有 SpeechRecognition 但识别失败 ---------- */
  for (const errCode of ['not-allowed', 'network']) {
    const p2 = await browser.newPage();
    await p2.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    watch(p2, 'fail-' + errCode);
    await p2.evaluateOnNewDocument(function (code) {
      function FakeRec() {
        this.lang = '';
        this.interimResults = false;
        this.continuous = false;
        this.maxAlternatives = 1;
        this.onresult = null;
        this.onerror = null;
        this.onend = null;
        this.start = function () {
          const self = this;
          setTimeout(function () {
            if (self.onerror) self.onerror({ error: code });
            if (self.onend) self.onend();
          }, 30);
        };
        this.stop = function () {};
        this.abort = function () {};
      }
      window.SpeechRecognition = FakeRec;
      window.webkitSpeechRecognition = FakeRec;
    }, errCode);
    await p2.goto(BASE + '#/', { waitUntil: 'domcontentloaded' });
    await passGate(p2);
    await sleep(400);
    const opened2 = await openPanel(p2);
    check(errCode + '：能打开语音记一条面板', !!opened2);
    const before = await waitFor(
      async function () {
        return p2.evaluate(function () {
          return document.querySelector('[data-voice-mic]') ? true : null;
        });
      },
      4000,
      80
    );
    check(errCode + '：浏览器有识别 API 时显示麦克风按钮', before === true);
    await p2.evaluate(function () {
      const el = document.querySelector('[data-voice-mic]');
      if (el) el.click();
    });
    const s2 = await waitFor(
      async function () {
        return p2.evaluate(function () {
          const e = document.querySelector('[data-voice-err]');
          if (!e) return null;
          return {
            text: String(e.textContent || '').trim(),
            footer: String((document.querySelector('[data-voice-panel] .small.muted:last-child') || {}).textContent || '').trim(),
            perm: !!document.querySelector('[data-voice-perm]'),
          };
        });
      },
      5000,
      80
    );
    check(
      errCode + '：识别失败后直接说明「请用 Android 应用」，不误导为权限问题',
      !!s2 && s2.text.indexOf('请用 Android 应用') >= 0 && s2.text.indexOf('没有麦克风权限') < 0 && s2.perm === false,
      JSON.stringify(s2)
    );
    check(errCode + '：底部说明为浏览器口径', !!s2 && s2.footer.indexOf('浏览器') >= 0, String(s2 && s2.footer).slice(0, 40));
    await p2.close();
  }

  check('无脚本错误', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('脚本执行完成', false, String((e && e.stack) || e).slice(0, 300));
} finally {
  const bad = results.filter(function (r) {
    return !r.ok;
  });
  console.log('\n' + (results.length - bad.length) + '/' + results.length + ' 通过');
  await browser.close();
  process.exit(bad.length ? 1 : 0);
}
