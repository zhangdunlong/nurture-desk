#!/usr/bin/env node
/**
 * 故事朗读与声音训练回归（/story/voice）。
 *
 * 覆盖：
 *   1. 故事详情朗读条：听故事 / 系统朗读 / 四档语速、改倍速写进本机设置
 *   2. 声音训练页三档声音与前置条件提示；录音前先填服务地址的锁定
 *   3. 离线声线：上传 220Hz 合成 wav → 本机估基频 → 自动切「我的声线」→ 详情页读到新声音
 *   4. 声音克隆：错令牌报错、对令牌连上 mock 参考服务、上传示范音频登记、
 *      成功切「我的声音 / 测试妈妈声音」、服务侧确实登记了 1 个声音
 *   5. 克隆试听（合成 wav → 播放结束）、详情页克隆朗读第一段并停止
 *   6. 移除克隆声音（服务侧同步删除）、清除离线声线、回到系统朗读
 *   7. 「我的」页入口与摘要、返回按钮、手机无横向溢出、正文 ≥ 12.5px、主按钮热区
 *
 * 依赖：已 npm run build 并起 npm run preview（127.0.0.1:5199）；python 可执行 mock 声音服务。
 * 用法：node scripts/voice-check.mjs
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passGate } from './lib/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots') + path.sep;
const TMP = path.join(ROOT, '.tmp') + path.sep;
mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });
const BASE = 'http://127.0.0.1:5199/';
const VPORT = 18031;
const VTOKEN = 'voice-check-token';
const WAV = TMP + 'voice-probe-220hz.wav';
const VDATA = TMP + 'voice-check-data';

function writeSineWav(file, freq, seconds, rate) {
  const n = Math.floor(rate * seconds);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 0.35 * 32767);
    data.writeInt16LE(v, i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([h, data]));
}

writeSineWav(WAV, 220, 4, 16000);
rmSync(VDATA, { recursive: true, force: true });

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

function startVoiceServer() {
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const child = spawn(
    py,
    [
      path.join(ROOT, 'tools', 'voice', 'voice_server.py'),
      '--host', '127.0.0.1',
      '--port', String(VPORT),
      '--token', VTOKEN,
      '--data-dir', VDATA,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let log = '';
  child.stdout.on('data', function (d) { log += String(d); });
  child.stderr.on('data', function (d) { log += String(d); });
  return { child: child, log: function () { return log; } };
}

async function serverHealth() {
  const r = await fetch('http://127.0.0.1:' + VPORT + '/health', { signal: AbortSignal.timeout(800) });
  if (!r.ok) return null;
  return r.json();
}

async function serverVoices() {
  const r = await fetch('http://127.0.0.1:' + VPORT + '/voices', {
    headers: { Authorization: 'Bearer ' + VTOKEN },
    signal: AbortSignal.timeout(2000),
  });
  const d = await r.json();
  return (d && d.voices) || [];
}

const vs = startVoiceServer();
const cleanup = function () {
  try {
    vs.child.kill();
  } catch (e) {
    // ignore
  }
  try {
    rmSync(VDATA, { recursive: true, force: true });
  } catch (e) {
    // ignore
  }
};
process.on('exit', cleanup);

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

async function hashOf(p) {
  return p.evaluate(function () {
    const h = window.location.hash || '';
    return h.charAt(0) === '#' ? h.slice(1) : h;
  });
}

async function go(p, hash) {
  await p.evaluate(function (h) {
    window.location.hash = h;
  }, hash);
  await sleep(480);
}

async function clickSel(p, sel) {
  const ok = await p.evaluate(function (s) {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await sleep(160);
  return ok;
}

async function setInput(p, sel, value) {
  await p.evaluate(
    function (s, v) {
      const el = document.querySelector(s);
      if (!el) throw new Error('找不到输入框 ' + s);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    sel,
    value
  );
  await sleep(120);
}

async function uploadTo(p, sel, file) {
  const input = await p.$(sel);
  if (!input) return false;
  await input.uploadFile(file);
  return true;
}

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required'],
});

try {
  /* 先等 mock 声音服务就绪 */
  const health = await waitFor(serverHealth, 8000, 150);
  check('mock 声音服务启动并健康', !!health && health.ok === true && health.engine === 'mock', JSON.stringify(health || vs.log().slice(0, 200)));

  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(page, 'mobile');
  await page.goto(BASE + '#/story', { waitUntil: 'domcontentloaded' });
  await passGate(page);
  await sleep(400);

  /* ---------- 1. 故事详情朗读条 ---------- */
  await go(page, '/story/p1-night-stop');
  const readBar = await page.evaluate(function () {
    const bar = document.querySelector('[data-story-reader]');
    if (!bar) return null;
    const txt = function (el) {
      return el ? String(el.textContent || '').trim() : '';
    };
    const rates = Array.prototype.slice.call(bar.querySelectorAll('[data-reader-rate]')).map(txt);
    return {
      status: bar.getAttribute('data-reader-status'),
      mode: bar.getAttribute('data-reader-mode'),
      toggle: txt(bar.querySelector('[data-reader-toggle]')),
      voice: txt(bar.querySelector('.st-listen__vname')),
      rates: rates,
      onRate: txt(bar.querySelector('.st-listen__rate--on')),
      stop: !!bar.querySelector('[data-reader-stop]'),
      hl: document.querySelectorAll('.st-read__p--on').length,
      pars: document.querySelectorAll('.st-read__p').length,
    };
  });
  check(
    '详情页有朗读条：听故事 / 系统朗读 / 四档语速',
    !!readBar &&
      readBar.status === 'idle' &&
      readBar.mode === 'system' &&
      readBar.toggle === '听故事' &&
      readBar.voice === '系统朗读' &&
      readBar.rates.join(',') === '0.8×,1×,1.2×,1.5×' &&
      readBar.onRate === '1×' &&
      !readBar.stop &&
      readBar.hl === 0 &&
      readBar.pars >= 3,
    JSON.stringify(readBar)
  );

  await clickSel(page, '[data-reader-rate="0.8"]');
  const rate08 = await page.evaluate(function () {
    const on = document.querySelector('.st-listen__rate--on');
    const store = JSON.parse(localStorage.getItem('nd_voice_v1') || 'null');
    return { on: on ? String(on.textContent || '').trim() : '', rate: store ? store.rate : null };
  });
  check('点 0.8× 语速：高亮切过去并写进本机设置', rate08.on === '0.8×' && rate08.rate === 0.8, JSON.stringify(rate08));
  await clickSel(page, '[data-reader-rate="1"]');

  await clickSel(page, '.st-listen__voice');
  await sleep(350);
  check('点朗读条上的声音名字进入声音训练页', (await hashOf(page)) === '/story/voice', await hashOf(page));

  /* ---------- 2. 声音训练页初始状态 ---------- */
  await sleep(350);
  const init = await page.evaluate(function () {
    const q = function (s) {
      return document.querySelector(s);
    };
    const now = q('[data-voice-now]');
    const picks = Array.prototype.slice.call(document.querySelectorAll('[data-voice-mode-pick]'));
    const scripts = Array.prototype.slice.call(document.querySelectorAll('.st-voice-script'));
    const cloneFile = q('[data-clone-enroll] [data-rec-file]');
    const cloneHint = q('[data-clone-enroll] [data-rec-hint]');
    return {
      hasPage: !!q('[data-story-voice]'),
      nowMode: now ? now.getAttribute('data-voice-mode') : '',
      nowText: now ? String(now.innerText || '') : '',
      picks: picks.map(function (x) {
        return x.getAttribute('data-voice-mode-pick') + ':' + x.getAttribute('aria-pressed');
      }),
      scripts: scripts.length,
      scriptText: scripts.length ? String(scripts[0].innerText || '') : '',
      cloneFileDisabled: cloneFile ? cloneFile.disabled : null,
      cloneHint: cloneHint ? String(cloneHint.textContent || '') : '',
      privacy: String((q('[data-voice-privacy]') || {}).innerText || ''),
    };
  });
  check(
    '声音训练页：三种声音、当前为系统朗读、两处示范稿',
    init.hasPage &&
      init.nowMode === 'system' &&
      init.nowText.indexOf('现在用：系统朗读') >= 0 &&
      init.picks.join(',') === 'system:true,timbre:false,clone:false' &&
      init.scripts === 2 &&
      init.scriptText.indexOf('天上有颗小星星') >= 0,
    JSON.stringify({ now: init.nowText.slice(0, 24), picks: init.picks, scripts: init.scripts })
  );
  check('没填服务地址时克隆录音入口被锁并说明原因', init.cloneFileDisabled === true && init.cloneHint.indexOf('先在上面填好声音服务地址') >= 0, init.cloneHint);
  check('页面说明声音不随家庭账号同步', init.privacy.indexOf('不随家庭账号同步') >= 0 && init.privacy.indexOf('只有你主动使用「声音克隆」时') >= 0, init.privacy.slice(0, 40));

  await clickSel(page, '[data-voice-mode-pick="timbre"]');
  await sleep(160);
  const noOff = await page.evaluate(function () {
    const m = document.querySelector('[data-offline-msg]');
    return {
      ok: m ? m.getAttribute('data-offline-ok') : '',
      text: m ? String(m.textContent || '') : '',
      now: (document.querySelector('[data-voice-now]') || {}).getAttribute('data-voice-mode'),
    };
  });
  check('没训练时选「我的声线」被提示拦下且不改当前声音', noOff.ok === '0' && noOff.text.indexOf('还没有录过示范稿') >= 0 && noOff.now === 'system', JSON.stringify(noOff));

  await clickSel(page, '[data-voice-mode-pick="clone"]');
  await sleep(160);
  const noClone = await page.evaluate(function () {
    const m = document.querySelector('[data-clone-msg]');
    return {
      ok: m ? m.getAttribute('data-clone-ok') : '',
      text: m ? String(m.textContent || '') : '',
      now: (document.querySelector('[data-voice-now]') || {}).getAttribute('data-voice-mode'),
    };
  });
  check('没登记时选「声音克隆」被提示拦下且不改当前声音', noClone.ok === '0' && noClone.text.indexOf('还没有登记克隆声音') >= 0 && noClone.now === 'system', JSON.stringify(noClone));

  /* ---------- 3. 离线声线训练（上传 220Hz wav） ---------- */
  const upOff = await uploadTo(page, '#offline [data-rec-input]', WAV);
  check('离线训练：选音频文件入口可用', upOff);
  const offState = await waitFor(
    async function () {
      return page.evaluate(function () {
        const st = document.querySelector('[data-offline-state]');
        const msg = document.querySelector('[data-offline-msg]');
        if (!st) return null;
        const err = document.querySelector('#offline [data-rec-err]');
        if (!msg && err) return { failed: String(err.textContent || '') };
        // 画像先写进设置（状态块先出现），成功提示随后一起渲染：等提示出来再取整套快照
        if (!msg) return null;
        return {
          f0: Number(st.getAttribute('data-offline-f0')),
          stateText: String(st.innerText || ''),
          nowMode: (document.querySelector('[data-voice-now]') || {}).getAttribute('data-voice-mode'),
          nowText: String((document.querySelector('[data-voice-now]') || {}).innerText || ''),
          timbreOn: (document.querySelector('[data-voice-mode-pick="timbre"]') || {}).getAttribute('aria-pressed'),
          msgOk: msg ? msg.getAttribute('data-offline-ok') : '',
          msg: msg ? String(msg.textContent || '') : '',
          store: JSON.parse(localStorage.getItem('nd_voice_v1') || 'null'),
        };
      });
    },
    8000,
    100
  );
  check(
    '离线声线训练：220Hz 示范音频被估到 205–235Hz',
    !!offState && !offState.failed && offState.f0 >= 205 && offState.f0 <= 235,
    JSON.stringify(offState ? { f0: offState.f0, failed: offState.failed } : null)
  );
  check(
    '训练成功后自动切「我的声线」、显示音高系数并写进本机设置',
    !!offState &&
      !offState.failed &&
      offState.nowMode === 'timbre' &&
      offState.timbreOn === 'true' &&
      /音高系数 1\.\d+×/.test(offState.stateText) &&
      offState.msgOk === '1' &&
      offState.store &&
      offState.store.mode === 'timbre' &&
      offState.store.offline &&
      Math.abs(offState.store.offline.f0 - offState.f0) <= 1 &&
      offState.store.offline.pitch >= 1.1 &&
      offState.store.offline.pitch <= 1.2,
    JSON.stringify(offState ? { now: offState.nowText.slice(0, 30), msgOk: offState.msgOk, off: offState.store && offState.store.offline } : null)
  );

  /* ---------- 4. 详情页读到离线声线 ---------- */
  await go(page, '/story/p1-night-stop');
  const detailTimbre = await page.evaluate(function () {
    const bar = document.querySelector('[data-story-reader]');
    return {
      mode: bar ? bar.getAttribute('data-reader-mode') : '',
      voice: String((document.querySelector('.st-listen__vname') || {}).textContent || '').trim(),
    };
  });
  check('详情页朗读条跟着切到「我的声线 · 离线模仿」', detailTimbre.mode === 'timbre' && detailTimbre.voice.indexOf('我的声线') >= 0, JSON.stringify(detailTimbre));

  await go(page, '/story/voice');

  /* ---------- 5. 连接声音服务：错令牌 → 对令牌 ---------- */
  await setInput(page, '[data-voice-svc-url]', 'http://127.0.0.1:' + VPORT);
  await setInput(page, '[data-voice-svc-token]', 'wrong-token');
  await clickSel(page, '[data-voice-conn]');
  const badToken = await waitFor(
    async function () {
      return page.evaluate(function () {
        const m = document.querySelector('[data-clone-msg]');
        if (!m || m.getAttribute('data-clone-ok') !== '0') return null;
        return String(m.textContent || '');
      });
    },
    4000,
    100
  );
  check('错令牌连接：显示服务返回的令牌错误', !!badToken && badToken.indexOf('令牌') >= 0, String(badToken || '').slice(0, 80));

  await setInput(page, '[data-voice-svc-token]', VTOKEN);
  await clickSel(page, '[data-voice-conn]');
  const goodConn = await waitFor(
    async function () {
      return page.evaluate(function () {
        const m = document.querySelector('[data-clone-msg]');
        if (!m || m.getAttribute('data-clone-ok') !== '1') return null;
        return {
          text: String(m.textContent || ''),
          saved: String((document.querySelector('[data-voice-svc-saved]') || {}).textContent || ''),
          store: JSON.parse(localStorage.getItem('nd_voice_v1') || 'null'),
        };
      });
    },
    4000,
    100
  );
  check(
    '对令牌连接 mock 服务成功并保存地址与令牌',
    !!goodConn &&
      goodConn.text.indexOf('连接成功') >= 0 &&
      goodConn.text.indexOf('mock') >= 0 &&
      goodConn.saved.indexOf('127.0.0.1:' + VPORT) >= 0 &&
      goodConn.store &&
      goodConn.store.service &&
      goodConn.store.service.url === 'http://127.0.0.1:' + VPORT &&
      goodConn.store.service.token === VTOKEN,
    JSON.stringify(goodConn ? { text: goodConn.text.slice(0, 40), saved: goodConn.saved } : null)
  );

  const enabled = await page.evaluate(function () {
    const el = document.querySelector('[data-clone-enroll] [data-rec-file]');
    return el ? !el.disabled : null;
  });
  check('填好服务地址后克隆录音入口解锁', enabled === true);

  /* ---------- 6. 上传示范音频登记克隆声音 ---------- */
  await setInput(page, '[data-voice-clone-name]', '测试妈妈声音');
  const upClone = await uploadTo(page, '[data-clone-enroll] [data-rec-input]', WAV);
  check('克隆登记：选音频文件入口可用', upClone);
  const cloneState = await waitFor(
    async function () {
      return page.evaluate(function () {
        const st = document.querySelector('[data-clone-state]');
        if (!st) return null;
        const m = document.querySelector('[data-clone-msg]');
        return {
          text: String(st.innerText || ''),
          id: st.getAttribute('data-clone-id'),
          nowMode: (document.querySelector('[data-voice-now]') || {}).getAttribute('data-voice-mode'),
          nowText: String((document.querySelector('[data-voice-now]') || {}).innerText || ''),
          cloneOn: (document.querySelector('[data-voice-mode-pick="clone"]') || {}).getAttribute('aria-pressed'),
          msgOk: m ? m.getAttribute('data-clone-ok') : '',
          msg: m ? String(m.textContent || '') : '',
          store: JSON.parse(localStorage.getItem('nd_voice_v1') || 'null'),
        };
      });
    },
    8000,
    150
  );
  check(
    '克隆声音登记成功：显示名称与编号并切到「我的声音」',
    !!cloneState &&
      cloneState.id &&
      cloneState.text.indexOf('测试妈妈声音') >= 0 &&
      cloneState.text.indexOf('声音克隆') >= 0 &&
      cloneState.nowMode === 'clone' &&
      cloneState.nowText.indexOf('我的声音 · 测试妈妈声音') >= 0 &&
      cloneState.cloneOn === 'true' &&
      cloneState.msgOk === '1' &&
      cloneState.msg.indexOf('登记成功') >= 0 &&
      cloneState.store &&
      cloneState.store.mode === 'clone' &&
      cloneState.store.clone &&
      cloneState.store.clone.voiceId === cloneState.id,
    JSON.stringify(cloneState ? { id: cloneState.id, now: cloneState.nowText.slice(0, 30), msg: cloneState.msg.slice(0, 36) } : null)
  );
  const voices1 = await serverVoices();
  check('mock 服务侧确实登记了 1 个同名声音', voices1.length === 1 && voices1[0].name === '测试妈妈声音' && !!cloneState && voices1[0].id === cloneState.id, JSON.stringify(voices1));

  /* 声音页截图（离线画像 + 克隆声音并存） */
  await page.evaluate(function () {
    window.scrollTo(0, 0);
  });
  await page.screenshot({ path: OUT + 'story-voice.png', fullPage: true });

  /* ---------- 7. 克隆试听：合成 wav 并播完 ---------- */
  let sawStopping = false;
  await clickSel(page, '[data-clone-preview]');
  const previewDone = await waitFor(
    async function () {
      return page.evaluate(function () {
        const btn = document.querySelector('[data-clone-preview]');
        const err = document.querySelector('[data-voice-preview-err]');
        const label = btn ? String(btn.innerText || '').trim() : '';
        if (label.indexOf('停止试听') >= 0) return null;
        return { label: label, err: err ? String(err.textContent || '') : '' };
      });
    },
    8000,
    60
  );
  if (!previewDone) {
    sawStopping = await page.evaluate(function () {
      const btn = document.querySelector('[data-clone-preview]');
      return btn ? String(btn.innerText || '').indexOf('停止试听') >= 0 : false;
    });
  }
  check(
    '克隆试听：请求合成并播放到结束（无报错、按钮回到「试听克隆声音」）',
    !!previewDone && previewDone.err === '' && previewDone.label.indexOf('试听克隆声音') >= 0,
    JSON.stringify(previewDone || { stillBusy: sawStopping })
  );

  /* ---------- 8. 详情页克隆朗读第一段并停止 ---------- */
  await go(page, '/story/p1-night-stop');
  const detailClone = await page.evaluate(function () {
    const bar = document.querySelector('[data-story-reader]');
    return {
      mode: bar ? bar.getAttribute('data-reader-mode') : '',
      voice: String((document.querySelector('.st-listen__vname') || {}).textContent || '').trim(),
    };
  });
  check('详情页朗读条切到克隆声音并显示声音名', detailClone.mode === 'clone' && detailClone.voice.indexOf('测试妈妈声音') >= 0, JSON.stringify(detailClone));

  await clickSel(page, '[data-reader-toggle]');
  const playing = await waitFor(
    async function () {
      return page.evaluate(function () {
        const bar = document.querySelector('[data-story-reader]');
        if (!bar || bar.getAttribute('data-reader-status') !== 'playing') return null;
        const on = Array.prototype.slice.call(document.querySelectorAll('.st-read__p')).indexOf(document.querySelector('.st-read__p--on'));
        return { on: on, msg: String((bar.querySelector('[data-reader-msg]') || {}).textContent || '').trim() };
      });
    },
    8000,
    80
  );
  check('克隆朗读：合成第一段并高亮第 1 段', !!playing && playing.on === 0 && playing.msg === '', JSON.stringify(playing));
  if (playing) await page.screenshot({ path: OUT + 'story-voice-reading.png', fullPage: false });
  await clickSel(page, '[data-reader-stop]');
  await sleep(260);
  const stopped = await page.evaluate(function () {
    const bar = document.querySelector('[data-story-reader]');
    const btn = bar ? bar.querySelector('[data-reader-toggle]') : null;
    return {
      status: bar ? bar.getAttribute('data-reader-status') : '',
      hl: document.querySelectorAll('.st-read__p--on').length,
      stopBtn: !!(bar && bar.querySelector('[data-reader-stop]')),
      toggle: btn ? String(btn.textContent || '').trim() : '',
    };
  });
  check('点「停止」立刻回到未朗读且取消高亮', stopped.status === 'idle' && stopped.hl === 0 && !stopped.stopBtn && stopped.toggle === '听故事', JSON.stringify(stopped));

  /* ---------- 9. 移除克隆声音 / 清除离线声线 ---------- */
  await go(page, '/story/voice');
  await clickSel(page, '[data-clone-clear]');
  const cleared = await waitFor(
    async function () {
      return page.evaluate(function () {
        if (document.querySelector('[data-clone-state]')) return null;
        const m = document.querySelector('[data-clone-msg]');
        return {
          ok: m ? m.getAttribute('data-clone-ok') : '',
          text: m ? String(m.textContent || '') : '',
          nowMode: (document.querySelector('[data-voice-now]') || {}).getAttribute('data-voice-mode'),
          store: JSON.parse(localStorage.getItem('nd_voice_v1') || 'null'),
        };
      });
    },
    6000,
    120
  );
  check(
    '移除克隆声音：本机清掉并回到系统朗读',
    !!cleared &&
      cleared.ok === '1' &&
      cleared.text.indexOf('已移除克隆声音') >= 0 &&
      cleared.nowMode === 'system' &&
      cleared.store &&
      cleared.store.clone === null &&
      cleared.store.mode === 'system' &&
      cleared.store.offline !== null,
    JSON.stringify(cleared ? { text: cleared.text.slice(0, 46), now: cleared.nowMode } : null)
  );
  const voices0 = await serverVoices();
  check('mock 服务侧的声音随移除被删掉', voices0.length === 0, JSON.stringify(voices0));

  await clickSel(page, '[data-offline-clear]');
  await sleep(220);
  const offCleared = await page.evaluate(function () {
    const m = document.querySelector('[data-offline-msg]');
    const store = JSON.parse(localStorage.getItem('nd_voice_v1') || 'null');
    const picks = Array.prototype.slice.call(document.querySelectorAll('[data-voice-mode-pick]')).map(function (x) {
      return x.getAttribute('data-voice-mode-pick') + ':' + x.getAttribute('aria-pressed');
    });
    return {
      hasState: !!document.querySelector('[data-offline-state]'),
      msgOk: m ? m.getAttribute('data-offline-ok') : '',
      msg: m ? String(m.textContent || '') : '',
      nowMode: (document.querySelector('[data-voice-now]') || {}).getAttribute('data-voice-mode'),
      picks: picks.join(','),
      store: store,
    };
  });
  check(
    '清除离线声线：画像清空、选项复位为系统朗读',
    !offCleared.hasState &&
      offCleared.msgOk === '1' &&
      offCleared.msg.indexOf('已清除离线声线') >= 0 &&
      offCleared.nowMode === 'system' &&
      offCleared.picks === 'system:true,timbre:false,clone:false' &&
      offCleared.store &&
      offCleared.store.offline === null,
    JSON.stringify({ msg: offCleared.msg, picks: offCleared.picks })
  );

  /* ---------- 10. 版式：无横向溢出、正文字号、热区 ---------- */
  await page.evaluate(function () {
    window.scrollTo(0, 0);
  });
  await sleep(200);
  const layout = await page.evaluate(function () {
    const root = document.querySelector('[data-story-voice]');
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const tiny = [];
    if (root) {
      const all = Array.prototype.slice.call(root.querySelectorAll('*'));
      all.forEach(function (el) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        const hasText = Array.prototype.some.call(el.childNodes, function (n) {
          return n.nodeType === 3 && String(n.textContent || '').trim().length > 0;
        });
        if (!hasText) return;
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 12.5) tiny.push({ cls: String(el.className || el.tagName), fs: fs, t: String(el.textContent || '').trim().slice(0, 12) });
      });
    }
    const taps = ['[data-voice-mode-pick]', '[data-rec-file]', '[data-voice-conn]', '[data-voice-back]'].map(function (sel) {
      const el = document.querySelector(sel);
      const r = el ? el.getBoundingClientRect() : null;
      return { sel: sel, h: r ? Math.round(r.height) : 0, w: r ? Math.round(r.width) : 0 };
    });
    return { overflow: overflow, tiny: tiny, taps: taps };
  });
  check('声音训练页无横向溢出', layout.overflow <= 1, layout.overflow + 'px');
  check('声音训练页正文没有 <12.5px 的字', layout.tiny.length === 0, JSON.stringify(layout.tiny.slice(0, 4)));
  check('声音训练页主按钮热区 ≥ 40px', layout.taps.every(function (t) { return t.h >= 40; }), JSON.stringify(layout.taps));

  /* ---------- 11. 「我的」入口与返回 ---------- */
  await go(page, '/me');
  await sleep(250);
  const meEntry = await page.evaluate(function () {
    const btn = document.querySelector('[data-voice-open]');
    const sum = document.querySelector('[data-voice-summary]');
    return {
      has: !!btn,
      title: btn ? String((btn.querySelector('.row__title') || {}).textContent || '').trim() : '',
      sum: sum ? String(sum.textContent || '').trim() : '',
    };
  });
  check('「我的」有朗读声音入口且摘要为 系统朗读 · 1 倍速', meEntry.has && meEntry.title === '朗读声音' && meEntry.sum === '系统朗读 · 1 倍速', JSON.stringify(meEntry));
  await clickSel(page, '[data-voice-open]');
  await sleep(380);
  check('「我的」点入口进入声音训练页', (await hashOf(page)) === '/story/voice', await hashOf(page));

  await clickSel(page, '[data-voice-back]');
  await sleep(380);
  check('声音训练页返回按钮回到故事页', (await hashOf(page)) === '/story', await hashOf(page));

  /* ---------- 12. 系统朗读逐段推进（模拟 Web Speech，逐句手动结束） ---------- */
  /* 真机/浏览器上 Web Speech 的 onend 不可控，这里换一个可手动结束的假 speechSynthesis，
     验证「念完一段 → 自动推进下一段 → 高亮跟着走 → 暂停/继续从当前段接上 → 念完显示读完了」 */
  const page2 = await browser.newPage();
  await page2.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(page2, 'sys');
  await page2.evaluateOnNewDocument(function () {
    function FakeUtterance(text) {
      this.text = String(text);
      this.lang = '';
      this.rate = 1;
      this.pitch = 1;
      this.voice = null;
      this.onend = null;
      this.onerror = null;
    }
    window.SpeechSynthesisUtterance = FakeUtterance;
    var fake = {
      speak: function (u) {
        window.__said = (window.__said || 0) + 1;
        window.__pending = u;
      },
      cancel: function () {
        window.__pending = null;
      },
      getVoices: function () {
        return [];
      },
    };
    try {
      Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    } catch (e) {
      window.speechSynthesis = fake;
    }
    window.__finish = function () {
      var u = window.__pending;
      window.__pending = null;
      if (u && typeof u.onend === 'function') u.onend(new Event('end'));
      return !!u;
    };
  });
  await page2.goto(BASE + '#/story/p1-night-stop', { waitUntil: 'domcontentloaded' });
  await passGate(page2);
  await sleep(400);

  async function sysSnap() {
    return page2.evaluate(function () {
      var bar = document.querySelector('[data-story-reader]');
      if (!bar) return null;
      var ps = Array.prototype.slice.call(document.querySelectorAll('.st-read__p'));
      var onIdx = ps.findIndex(function (p) {
        return p.className.indexOf('st-read__p--on') >= 0;
      });
      var msg = bar.querySelector('[data-reader-msg]');
      var btn = bar.querySelector('[data-reader-toggle]');
      return {
        status: bar.getAttribute('data-reader-status'),
        mode: bar.getAttribute('data-reader-mode'),
        toggle: btn ? String(btn.textContent || '').trim() : '',
        msg: msg ? String(msg.textContent || '').trim() : '',
        onIdx: onIdx,
        n: ps.length,
        text: window.__pending && window.__pending.text ? String(window.__pending.text) : '',
        writing: onIdx >= 0 ? String(ps[onIdx].textContent || '').trim() : '',
      };
    });
  }

  const s0 = await waitFor(
    async function () {
      const v = await sysSnap();
      return v && v.status === 'idle' && v.mode === 'system' ? v : null;
    },
    6000,
    100
  );
  check('系统朗读：详情页就绪（听故事 / 系统朗读）', !!s0 && s0.toggle === '听故事', JSON.stringify(s0 && { status: s0.status, toggle: s0.toggle, n: s0.n }));

  await clickSel(page2, '[data-reader-toggle]');
  const s1 = await waitFor(
    async function () {
      const v = await sysSnap();
      return v && v.status === 'playing' && v.onIdx === 0 && v.text ? v : null;
    },
    4000,
    80
  );
  check('系统朗读：第一段开念并高亮第 1 段', !!s1 && s1.text.length > 0 && s1.writing === s1.text, JSON.stringify(s1 && { st: s1.status, on: s1.onIdx, text: s1.text.slice(0, 12) }));

  await page2.evaluate(function () {
    window.__finish();
  });
  const s2 = await waitFor(
    async function () {
      const v = await sysSnap();
      return v && v.onIdx === 1 && v.text ? v : null;
    },
    3000,
    80
  );
  check(
    '系统朗读：第一段念完自动推进到第二段且高亮跟着走',
    !!s2 && s2.status === 'playing' && !!s1 && s2.text !== s1.text && s2.writing === s2.text,
    JSON.stringify(s2 && { on: s2.onIdx, text: s2.text.slice(0, 12), hl: s2.writing.slice(0, 12) })
  );
  await page2.evaluate(function () {
    window.__finish();
  });
  const s3 = await waitFor(
    async function () {
      const v = await sysSnap();
      return v && v.onIdx === 2 && v.text ? v : null;
    },
    3000,
    80
  );
  check('系统朗读：继续推进到第三段', !!s3 && s3.status === 'playing', JSON.stringify(s3 && { on: s3.onIdx, text: s3.text.slice(0, 12) }));

  await clickSel(page2, '[data-reader-toggle]');
  const s4 = await waitFor(
    async function () {
      const v = await sysSnap();
      return v && v.status === 'paused' ? v : null;
    },
    2000,
    80
  );
  check(
    '系统朗读：暂停停在第 3 段，按钮变「继续」',
    !!s4 && s4.onIdx === 2 && s4.toggle === '继续' && s4.msg === '',
    JSON.stringify(s4 && { st: s4.status, on: s4.onIdx, toggle: s4.toggle })
  );

  await clickSel(page2, '[data-reader-toggle]');
  const s5 = await waitFor(
    async function () {
      const v = await sysSnap();
      return v && v.status === 'playing' && v.text ? v : null;
    },
    3000,
    80
  );
  check(
    '系统朗读：继续后从暂停的那一段（第 3 段）接着念',
    !!s5 && s5.onIdx === 2 && !!s3 && s5.text === s3.text,
    JSON.stringify(s5 && { on: s5.onIdx, text: s5.text.slice(0, 12) })
  );

  let finOk = false;
  for (let k = 0; k < 80; k++) {
    const v = await sysSnap();
    if (!v) break;
    if (v.status === 'idle' && v.msg === '读完了') {
      finOk = true;
      break;
    }
    if (v.status !== 'playing') break;
    const did = await page2.evaluate(function () {
      return window.__finish();
    });
    await sleep(did ? 60 : 90);
  }
  const s6 = await sysSnap();
  check(
    '系统朗读：整篇念完显示「读完了」、按钮变「再听一遍」、高亮清除',
    finOk && !!s6 && s6.status === 'idle' && s6.msg === '读完了' && s6.toggle === '再听一遍' && s6.onIdx === -1,
    JSON.stringify(s6 && { st: s6.status, msg: s6.msg, toggle: s6.toggle, on: s6.onIdx, fin: finOk })
  );

  await clickSel(page2, '[data-reader-toggle]');
  const s7 = await waitFor(
    async function () {
      const v = await sysSnap();
      return v && v.status === 'playing' && v.onIdx === 0 && v.text ? v : null;
    },
    3000,
    80
  );
  check('系统朗读：点「再听一遍」从第 1 段重新开始', !!s7, JSON.stringify(s7 && { on: s7.onIdx, text: s7.text.slice(0, 12) }));
  await clickSel(page2, '[data-reader-stop]');
  const s8 = await waitFor(
    async function () {
      const v = await sysSnap();
      return v && v.status === 'idle' ? v : null;
    },
    2000,
    80
  );
  check('系统朗读：停止后回到未朗读且无高亮', !!s8 && s8.onIdx === -1 && s8.toggle === '听故事' && !s8.msg, JSON.stringify(s8 && { st: s8.status, on: s8.onIdx, toggle: s8.toggle }));
  await page2.close();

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
