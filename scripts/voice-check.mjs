#!/usr/bin/env node
/**
 * 故事朗读与声音训练回归（/story/voice）。
 *
 * 覆盖：
 *   1. 故事详情朗读条：听故事 / 系统朗读 / 四档语速、改倍速写进本机设置
 *   2. 声音训练页三档声音与前置条件提示；录音前先填服务地址的锁定
 *   3. 离线音色：上传 220Hz 元音示范 wav → 本机估音色画像（基频 / 共振峰 / 明亮度）→ 自动切「我的音色 · 本机转换」→ 详情页读到新声音
 *   4. 声音克隆：错令牌报错、对令牌连上 mock 参考服务、上传示范音频登记、
 *      成功切「我的声音 / 测试妈妈声音」、服务侧确实登记了 1 个声音
 *   5. 克隆试听（合成 wav → 播放结束）、详情页克隆朗读第一段并停止
 *   6. 移除克隆声音（服务侧同步删除）、清除离线音色、回到系统朗读
 *   7. 「我的」页入口与摘要、返回按钮、手机无横向溢出、正文 ≥ 12.5px、主按钮热区
 *   8. 模拟 Android：训练页「试听我的音色」走导出→转换→播放；详情页「我的音色」逐段导出转换播放、
 *      预取下一段、暂停/继续不重导、导出失败回落系统朗读
 *
 * 依赖：已 npm run build 并起 npm run preview（127.0.0.1:5199）；python 可执行 mock 声音服务。
 * 用法：node scripts/voice-check.mjs
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const EXPORT_WAV = TMP + 'voice-probe-export.wav';
const VDATA = TMP + 'voice-check-data';

/**
 * 合成「元音」示范音：等间隔谐波 + 2 极点共振峰包络加权 + 声门倾斜（与 timbre.test.ts 的 vowel() 同式）。
 * 纯正弦测不出共振峰 / 明亮度，换成元音才能验证画像三项都估得出来。
 */
function writeVowelWav(file, f0, formants, seconds, rate) {
  const n = Math.floor(rate * seconds);
  const gains = [1, 0.75, 0.5];
  const bw = 130;
  const K = Math.min(50, Math.floor(5200 / f0));
  const amps = [];
  for (let k = 1; k <= K; k++) {
    const f = k * f0;
    let a = 0;
    for (let j = 0; j < formants.length; j++) {
      const F = formants[j];
      a += gains[j] * ((F * F) / Math.sqrt((F * F - f * f) * (F * F - f * f) + f * bw * f * bw));
    }
    amps.push((a * (f * f) / (f * f + 8100)) / Math.pow(f / f0, 0.55));
  }
  let maxA = 0;
  for (let k = 0; k < amps.length; k++) maxA = Math.max(maxA, amps[k]);
  const w = (2 * Math.PI) / rate;
  const fade = Math.min(Math.floor(n / 2), Math.round(rate * 0.03));
  const samples = new Float64Array(n);
  let peak = 1e-9;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 1; k <= K; k++) s += (amps[k - 1] / maxA) * Math.sin(w * k * f0 * i);
    const env = Math.min(1, i / fade, (n - 1 - i) / fade);
    samples[i] = env * s;
    if (Math.abs(samples[i]) > peak) peak = Math.abs(samples[i]);
  }
  /* 峰值归一到 0.3，避免 16bit 编码削波 */
  const norm = 0.3 / peak;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(samples[i] * norm * 32767), i * 2);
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

/* 训练用示范音：f0=220，共振峰 550 / 1400 / 2500（前两峰几何均值 ≈ 877Hz） */
writeVowelWav(WAV, 220, [550, 1400, 2500], 4, 16000);
/* 模拟系统朗读导出的语音：f0=200，共振峰 420 / 1150 / 2400（与示范音不同，转换系数不全为 1） */
writeVowelWav(EXPORT_WAV, 200, [420, 1150, 2400], 1.2, 16000);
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

/**
 * 页面脚本执行前注入最小可用的 Capacitor Android 桥（模拟手机壳）：
 *   - window.androidBridge 让 @capacitor/core 判成 android 平台（isMobileShell() → true）
 *   - PluginHeaders 声明 StoryTts / VoiceRecorder 方法，registerPlugin 的方法才会走 cap.nativePromise
 *   - synthesizeToFile 回一段合法 WAV（base64）；speak 只登记调用，由测试调 __tts.finishSpeak() 发完成事件
 *   - nd_mobile_server 指向本页来源：手机壳里 api 走自建地址，模拟时不要打到真实线路表
 */
function installAndroidShell(cfg) {
  var listeners = {};
  var cbSeq = 0;
  var state = { synth: [], speak: [], stopped: 0, failSynth: false, listenerBound: 0 };
  window.__tts = state;
  try {
    window.localStorage.setItem('nd_mobile_server', window.location.origin);
  } catch (e) {
    // 忽略
  }
  function progress(id, status) {
    var list = listeners.progress || [];
    for (var i = 0; i < list.length; i++) {
      try {
        list[i]({ id: id, status: status });
      } catch (e) {
        // 忽略
      }
    }
  }
  state.finishSpeak = function () {
    var c = state.speak[state.speak.length - 1];
    if (!c) return '';
    progress(c.id, 'done');
    return c.text;
  };
  window.Capacitor = {
    PluginHeaders: [
      {
        name: 'StoryTts',
        methods: [
          { name: 'speak', rtype: 'promise' },
          { name: 'synthesizeToFile', rtype: 'promise' },
          { name: 'stop', rtype: 'promise' },
          { name: 'status', rtype: 'promise' },
          /* 真机上 add/removeListener 的 rtype 是 none（走 nativeCallback），不是 promise */
          { name: 'addListener', rtype: 'none' },
          { name: 'removeListener', rtype: 'none' },
        ],
      },
      {
        name: 'VoiceRecorder',
        methods: [
          { name: 'start', rtype: 'promise' },
          { name: 'stop', rtype: 'promise' },
          { name: 'cancel', rtype: 'promise' },
        ],
      },
    ],
    Plugins: {},
    nativeCallback: function (pluginId, methodName, options, cb) {
      options = options || {};
      if (methodName === 'addListener') {
        var ev = options.eventName || 'progress';
        listeners[ev] = listeners[ev] || [];
        listeners[ev].push(cb);
        state.listenerBound++;
        return 'cb-' + (++cbSeq);
      }
      if (methodName === 'removeListener') {
        var arr = listeners[options.eventName || 'progress'] || [];
        var at = arr.indexOf(cb);
        if (at >= 0) arr.splice(at, 1);
        return null;
      }
      return null;
    },
    nativePromise: function (pluginId, methodName, options) {
      options = options || {};
      return new Promise(function (resolve, reject) {
        if (pluginId === 'StoryTts' && methodName === 'synthesizeToFile') {
          state.synth.push({ text: String(options.text || ''), rate: options.rate, pitch: options.pitch, id: options.id });
          if (state.failSynth) {
            setTimeout(function () {
              reject('系统朗读引擎导出出错：模拟失败');
            }, 20);
            return;
          }
          setTimeout(function () {
            resolve({ audioBase64: cfg.wavB64, mime: 'audio/wav' });
          }, 20);
          return;
        }
        if (pluginId === 'StoryTts' && methodName === 'speak') {
          state.speak.push({ text: String(options.text || ''), rate: options.rate, pitch: options.pitch, id: options.id });
          resolve({ ok: true, id: options.id });
          return;
        }
        if (pluginId === 'StoryTts' && methodName === 'stop') {
          state.stopped++;
          resolve();
          return;
        }
        if (pluginId === 'StoryTts' && methodName === 'status') {
          resolve({ ready: true, lang: 'zh-CN' });
          return;
        }
        if (pluginId === 'VoiceRecorder' && methodName === 'start') {
          resolve({ started: true });
          return;
        }
        if (pluginId === 'VoiceRecorder' && methodName === 'cancel') {
          resolve();
          return;
        }
        reject('模拟桥没有实现 ' + pluginId + '.' + methodName);
      });
    },
    fromNative: function () {},
  };
  window.androidBridge = { postMessage: function () {} };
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
  check('没训练时选「我的音色」被提示拦下且不改当前声音', noOff.ok === '0' && noOff.text.indexOf('还没有录过示范稿') >= 0 && noOff.now === 'system', JSON.stringify(noOff));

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

  /* ---------- 3. 离线音色训练（上传 220Hz 元音示范 wav） ---------- */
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
        const pv = document.querySelector('[data-offline-preview]');
        const cmp = document.querySelector('[data-offline-compare]');
        return {
          f0: Number(st.getAttribute('data-offline-f0')),
          formant: Number(st.getAttribute('data-offline-formant')),
          centroid: Number(st.getAttribute('data-offline-centroid')),
          profile: String((st.querySelector('[data-offline-profile]') || {}).textContent || ''),
          preview: pv ? String(pv.innerText || '').trim() : '',
          compare: cmp ? String(cmp.innerText || '').trim() : '',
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
    '离线音色训练：220Hz 元音示范被估到 205–235Hz',
    !!offState && !offState.failed && offState.f0 >= 205 && offState.f0 <= 235,
    JSON.stringify(offState ? { f0: offState.f0, failed: offState.failed } : null)
  );
  check(
    '离线音色训练：同一段示范估出共振峰（≈550×1400 几何均值）与明亮度',
    !!offState &&
      !offState.failed &&
      offState.formant >= 620 &&
      offState.formant <= 1080 &&
      offState.centroid >= 400 &&
      offState.centroid <= 3200,
    JSON.stringify(offState ? { formant: offState.formant, centroid: offState.centroid } : null)
  );
  check(
    '训练成功后自动切「我的音色 · 本机转换」、显示音高系数与画像并写进本机设置',
    !!offState &&
      !offState.failed &&
      offState.nowMode === 'timbre' &&
      offState.nowText.indexOf('我的音色 · 本机转换') >= 0 &&
      offState.timbreOn === 'true' &&
      /音高系数 1\.\d+×/.test(offState.stateText) &&
      offState.profile.indexOf('共振峰约 ' + offState.formant + ' Hz') >= 0 &&
      offState.profile.indexOf('明亮度约 ' + offState.centroid + ' Hz') >= 0 &&
      offState.msgOk === '1' &&
      offState.msg.indexOf(String(offState.formant) + ' Hz') >= 0 &&
      offState.msg.indexOf(String(offState.centroid) + ' Hz') >= 0 &&
      offState.store &&
      offState.store.mode === 'timbre' &&
      offState.store.offline &&
      Math.abs(offState.store.offline.f0 - offState.f0) <= 1 &&
      offState.store.offline.formant === offState.formant &&
      offState.store.offline.centroid === offState.centroid &&
      offState.store.offline.pitch >= 1.1 &&
      offState.store.offline.pitch <= 1.2,
    JSON.stringify(offState ? { now: offState.nowText.slice(0, 30), msgOk: offState.msgOk, off: offState.store && offState.store.offline } : null)
  );
  check(
    '网页 / 桌面：试听标明只调音高近似，并有「听原声对比」按钮',
    !!offState && offState.preview === '试听（音高近似）' && offState.compare === '听原声对比',
    JSON.stringify(offState ? { preview: offState.preview, compare: offState.compare } : null)
  );

  /* ---------- 4. 详情页读到离线音色 ---------- */
  await go(page, '/story/p1-night-stop');
  const detailTimbre = await page.evaluate(function () {
    const bar = document.querySelector('[data-story-reader]');
    return {
      mode: bar ? bar.getAttribute('data-reader-mode') : '',
      voice: String((document.querySelector('.st-listen__vname') || {}).textContent || '').trim(),
    };
  });
  check('详情页朗读条跟着切到「我的音色 · 本机转换」', detailTimbre.mode === 'timbre' && detailTimbre.voice.indexOf('我的音色') >= 0 && detailTimbre.voice.indexOf('本机转换') >= 0, JSON.stringify(detailTimbre));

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

  /* ---------- 9. 移除克隆声音 / 清除离线音色 ---------- */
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
    '清除离线音色：画像清空、选项复位为系统朗读',
    !offCleared.hasState &&
      offCleared.msgOk === '1' &&
      offCleared.msg.indexOf('已清除离线音色') >= 0 &&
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

  /* ---------- 13. 模拟 Android：系统朗读导出 WAV → 本机音色转换 → 播放 ---------- */
  const ANDROID_WAV_B64 = readFileSync(EXPORT_WAV).toString('base64');
  const page3 = await browser.newPage();
  await page3.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  watch(page3, 'android');
  await page3.evaluateOnNewDocument(installAndroidShell, { wavB64: ANDROID_WAV_B64 });
  await page3.goto(BASE + '#/story/voice', { waitUntil: 'domcontentloaded' });
  await passGate(page3);
  await sleep(450);

  const shell0 = await page3.evaluate(function () {
    return {
      native: !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()),
      hasTts: !!window.__tts,
    };
  });
  check('模拟 Android：Capacitor 识别为原生平台并挂上 StoryTts 桥', shell0.native && shell0.hasTts, JSON.stringify(shell0));

  const upA = await uploadTo(page3, '#offline [data-rec-input]', WAV);
  check('模拟 Android：训练页选音频文件入口可用', upA);
  const offA = await waitFor(
    async function () {
      return page3.evaluate(function () {
        const st = document.querySelector('[data-offline-state]');
        const msg = document.querySelector('[data-offline-msg]');
        if (!st || !msg) return null;
        const pv = document.querySelector('[data-offline-preview]');
        const cmp = document.querySelector('[data-offline-compare]');
        return {
          f0: Number(st.getAttribute('data-offline-f0')),
          formant: Number(st.getAttribute('data-offline-formant')),
          centroid: Number(st.getAttribute('data-offline-centroid')),
          profile: String((st.querySelector('[data-offline-profile]') || {}).textContent || ''),
          preview: pv ? String(pv.innerText || '').trim() : '',
          compare: cmp ? String(cmp.innerText || '').trim() : '',
          msg: String(msg.textContent || ''),
          store: JSON.parse(localStorage.getItem('nd_voice_v1') || 'null'),
        };
      });
    },
    8000,
    100
  );
  check(
    '模拟 Android：训练页读出音色画像（基频 / 共振峰 / 明亮度）并提示导出后本机转换',
    !!offA &&
      offA.f0 >= 205 &&
      offA.f0 <= 235 &&
      offA.formant >= 620 &&
      offA.formant <= 1080 &&
      offA.centroid >= 400 &&
      offA.centroid <= 3200 &&
      offA.profile.indexOf('共振峰约 ' + offA.formant + ' Hz') >= 0 &&
      offA.profile.indexOf('明亮度约 ' + offA.centroid + ' Hz') >= 0 &&
      offA.msg.indexOf('系统朗读先导出每段语音') >= 0 &&
      offA.store &&
      offA.store.offline &&
      offA.store.offline.formant === offA.formant &&
      offA.store.offline.centroid === offA.centroid,
    JSON.stringify(offA ? { f0: offA.f0, formant: offA.formant, centroid: offA.centroid, msg: offA.msg.slice(0, 40) } : null)
  );
  check(
    '模拟 Android：试听按钮为「试听我的音色」并有「听原声对比」',
    !!offA && offA.preview === '试听我的音色' && offA.compare === '听原声对比',
    JSON.stringify(offA ? { preview: offA.preview, compare: offA.compare } : null)
  );

  /* 13.1 试听我的音色：导出示范稿 → 本机转换 → 播放到结束 */
  await clickSel(page3, '[data-offline-preview]');
  const pvCall = await waitFor(
    async function () {
      return page3.evaluate(function () {
        const t = window.__tts;
        const btn = document.querySelector('[data-offline-preview]');
        const label = btn ? String(btn.innerText || '').trim() : '';
        if (!t.synth.length) return null;
        const c = t.synth[0];
        return { label: label, pitch: c.pitch, rate: c.rate, text: String(c.text || '').slice(0, 8) };
      });
    },
    4000,
    40
  );
  check(
    '模拟 Android：试听我的音色 → 让系统朗读导出示范稿（音高固定 1×，交给转换改）',
    !!pvCall && pvCall.pitch === 1 && pvCall.rate === 1 && pvCall.text.length > 0 && pvCall.label === '停止试听',
    JSON.stringify(pvCall)
  );
  const pvDone = await waitFor(
    async function () {
      return page3.evaluate(function () {
        const btn = document.querySelector('[data-offline-preview]');
        const label = btn ? String(btn.innerText || '').trim() : '';
        if (label.indexOf('停止试听') >= 0) return null;
        const err = document.querySelector('[data-voice-preview-err]');
        return { label: label, err: err ? String(err.textContent || '') : '', synth: window.__tts.synth.length };
      });
    },
    15000,
    80
  );
  check(
    '模拟 Android：导出 → 本机转换 → 播放完毕，按钮回到「试听我的音色」且无报错',
    !!pvDone && pvDone.err === '' && pvDone.label === '试听我的音色' && pvDone.synth === 1,
    JSON.stringify(pvDone)
  );

  /* 13.1b 试听被外部打断（后台音乐抢走音频焦点 → Audio 被暂停、没有 ended）：
     按钮不能一直卡在「停止试听」，要收尾并给出提示 */
  await page3.evaluate(function () {
    const Orig = window.Audio;
    window.__audios = [];
    window.Audio = function (src) {
      const a = new Orig(src);
      window.__audios.push(a);
      return a;
    };
    window.Audio.prototype = Orig.prototype;
  });
  await clickSel(page3, '[data-offline-preview]');
  const cutInfo = await waitFor(
    async function () {
      return page3.evaluate(function () {
        const list = window.__audios || [];
        const a = list[list.length - 1];
        if (!a || a.paused) return null;
        if (a.currentTime < 0.05) return null;
        const before = a.currentTime;
        a.pause();
        return { before: before, ended: a.ended, paused: a.paused };
      });
    },
    8000,
    30
  );
  const cutDone = await waitFor(
    async function () {
      return page3.evaluate(function () {
        const btn = document.querySelector('[data-offline-preview]');
        const label = btn ? String(btn.innerText || '').trim() : '';
        if (label.indexOf('停止试听') >= 0) return null;
        const err = document.querySelector('[data-voice-preview-err]');
        return { label: label, err: err ? String(err.textContent || '') : '' };
      });
    },
    4000,
    60
  );
  check(
    '模拟 Android：试听被其他声音打断（只有 pause 没有 ended）→ 按钮复位并提示再点一次',
    !!cutInfo && !cutInfo.ended && cutInfo.paused && !!cutDone && cutDone.label === '试听我的音色' && cutDone.err.indexOf('被其他声音打断') >= 0,
    JSON.stringify({ cut: cutInfo, done: cutDone })
  );

  /* 13.2 听原声对比：系统默认音高念同一段 */
  const speakBefore = await page3.evaluate(function () {
    return window.__tts.speak.length;
  });
  await clickSel(page3, '[data-offline-compare]');
  const cmpCall = await waitFor(
    async function () {
      return page3.evaluate(function (n) {
        const t = window.__tts;
        if (t.speak.length <= n) return null;
        const c = t.speak[t.speak.length - 1];
        return { pitch: c.pitch, rate: c.rate, text: String(c.text || '').slice(0, 8) };
      }, speakBefore);
    },
    3000,
    40
  );
  check(
    '模拟 Android：听原声对比 → 用系统默认音高（1×）念同一段示范稿',
    !!cmpCall && cmpCall.pitch === 1 && cmpCall.rate === 1 && cmpCall.text.length > 0,
    JSON.stringify(cmpCall)
  );
  await page3.evaluate(function () {
    window.__tts.finishSpeak();
  });
  const cmpDone = await waitFor(
    async function () {
      return page3.evaluate(function () {
        const cmp = document.querySelector('[data-offline-compare]');
        return cmp && !cmp.disabled ? true : null;
      });
    },
    3000,
    60
  );
  check('模拟 Android：原声对比念完后按钮解锁', cmpDone === true);

  /* 13.3 详情页「我的音色 · 本机转换」：逐段导出 → 转换 → 播放 → 预取下一段 → 暂停/继续 → 停止 */
  await page3.evaluate(function () {
    window.__tts.synth.length = 0;
    window.__tts.speak.length = 0;
  });
  await go(page3, '/story/p1-night-stop');
  const detA = await page3.evaluate(function () {
    const bar = document.querySelector('[data-story-reader]');
    const ps = Array.prototype.slice.call(document.querySelectorAll('.st-read__p'));
    return {
      mode: bar ? bar.getAttribute('data-reader-mode') : '',
      voice: String((document.querySelector('.st-listen__vname') || {}).textContent || '').trim(),
      texts: ps.map(function (p) {
        return String(p.textContent || '').trim();
      }),
    };
  });
  check(
    '模拟 Android：详情页朗读条为「我的音色 · 本机转换」',
    detA.mode === 'timbre' && detA.voice.indexOf('我的音色') >= 0 && detA.voice.indexOf('本机转换') >= 0 && detA.texts.length >= 3,
    JSON.stringify({ mode: detA.mode, voice: detA.voice, n: detA.texts.length })
  );

  async function aSnap() {
    return page3.evaluate(function () {
      var bar = document.querySelector('[data-story-reader]');
      if (!bar) return null;
      var ps = Array.prototype.slice.call(document.querySelectorAll('.st-read__p'));
      var onIdx = -1;
      for (var i = 0; i < ps.length; i++) if (ps[i].className.indexOf('st-read__p--on') >= 0) onIdx = i;
      var btn = bar.querySelector('[data-reader-toggle]');
      var msg = bar.querySelector('[data-reader-msg]');
      var t = window.__tts;
      return {
        status: bar.getAttribute('data-reader-status'),
        toggle: btn ? String(btn.textContent || '').trim() : '',
        msg: msg ? String(msg.textContent || '').trim() : '',
        onIdx: onIdx,
        n: ps.length,
        synth: t.synth.length,
        synthTexts: t.synth.map(function (s) {
          return String(s.text || '').trim();
        }),
        synthPitch: t.synth.length ? t.synth[0].pitch : null,
        synthRate: t.synth.length ? t.synth[0].rate : null,
        speak: t.speak.length,
        speakPitch: t.speak.length ? t.speak[t.speak.length - 1].pitch : null,
        stopped: t.stopped,
      };
    });
  }
  function countText(list, text) {
    var n = 0;
    for (var i = 0; i < list.length; i++) if (list[i] === text) n++;
    return n;
  }

  await clickSel(page3, '[data-reader-toggle]');
  const a1 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'playing' && v.onIdx === 0 && v.synth >= 1 ? v : null;
    },
    8000,
    40
  );
  check(
    '本机音色朗读：导出第 1 段（pitch 1×）→ 本机转换 → 播放并高亮第 1 段',
    !!a1 && a1.msg === '' && a1.synthPitch === 1 && a1.synthRate === 1 && countText(a1.synthTexts, detA.texts[0]) === 1,
    JSON.stringify(a1 && { st: a1.status, on: a1.onIdx, synth: a1.synth, pitch: a1.synthPitch, rate: a1.synthRate })
  );
  if (a1) await page3.screenshot({ path: OUT + 'story-voice-android-reading.png', fullPage: false });

  const aPre = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.synth >= 2 ? v : null;
    },
    4000,
    40
  );
  check(
    '本机音色朗读：播放第 1 段时提前导出并转换下一段',
    !!aPre && countText(aPre.synthTexts, detA.texts[1]) === 1,
    JSON.stringify(aPre && { synth: aPre.synth, next: countText(aPre.synthTexts, detA.texts[1]) })
  );

  const a2 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'playing' && v.onIdx === 1 ? v : null;
    },
    8000,
    40
  );
  check(
    '本机音色朗读：第 1 段播完自动推进到第 2 段，预取的音频直接续上不重复导出',
    !!a2 && countText(a2.synthTexts, detA.texts[1]) === 1 && countText(a2.synthTexts, detA.texts[0]) === 1,
    JSON.stringify(a2 && { on: a2.onIdx, st: a2.status, synth: a2.synth, p2: countText(a2.synthTexts, detA.texts[1]) })
  );

  /* 等第 2 段真正响起来（预取第 3 段也完成）再暂停，避免卡在 play() 还没 resolve 的瞬间 */
  await sleep(320);
  await clickSel(page3, '[data-reader-toggle]');
  const a3 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'paused' ? v : null;
    },
    2000,
    40
  );
  const synthAtPause = a3 ? a3.synth : -1;
  check(
    '本机音色朗读：暂停停在第 2 段、按钮变「继续」',
    !!a3 && a3.onIdx === 1 && a3.toggle === '继续' && a3.msg === '',
    JSON.stringify(a3 && { st: a3.status, on: a3.onIdx, toggle: a3.toggle, synth: a3.synth })
  );

  await clickSel(page3, '[data-reader-toggle]');
  const a4 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'playing' && v.onIdx === 1 ? v : null;
    },
    2000,
    40
  );
  check(
    '本机音色朗读：继续后从第 2 段接着播且不重新导出',
    !!a4 && a4.synth === synthAtPause && a4.toggle === '暂停',
    JSON.stringify(a4 && { on: a4.onIdx, st: a4.status, synth: a4.synth, atPause: synthAtPause })
  );

  /* 13.3a2 外部打断：后台音乐抢走音频焦点 → Audio 被暂停（没有 ended）
     → 朗读条切到「暂停」并提示，点「继续」从原处接着播 */
  const cutRead = await page3.evaluate(function () {
    const list = window.__audios || [];
    const a = list[list.length - 1];
    if (!a || a.paused || a.ended) {
      return { ok: false, why: a ? { paused: a.paused, ended: a.ended, t: a.currentTime } : 'no-audio' };
    }
    const t = a.currentTime;
    a.pause();
    return { ok: true, t: t };
  });
  const aCut = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'paused' && v.msg ? v : null;
    },
    2000,
    40
  );
  check(
    '本机音色朗读：被其他声音打断（只有 pause 没有 ended）→ 切到「暂停」并提示，点「继续」可接着听',
    !!cutRead.ok && !!aCut && aCut.onIdx === 1 && aCut.toggle === '继续' && aCut.msg.indexOf('被其他声音打断') >= 0,
    JSON.stringify({ cut: cutRead, st: aCut && { st: aCut.status, on: aCut.onIdx, toggle: aCut.toggle, msg: aCut.msg } })
  );
  await clickSel(page3, '[data-reader-toggle]');
  const aRes = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'playing' && v.onIdx === 1 ? v : null;
    },
    2000,
    40
  );
  check(
    '本机音色朗读：被打断后点「继续」从第 2 段原处接着播（不重新导出）',
    !!aRes && aRes.synth === synthAtPause && aRes.msg === '' && aRes.toggle === '暂停',
    JSON.stringify(aRes && { on: aRes.onIdx, st: aRes.status, synth: aRes.synth, atPause: synthAtPause })
  );

  await clickSel(page3, '[data-reader-stop]');
  const a5 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'idle' ? v : null;
    },
    2000,
    40
  );
  check(
    '本机音色朗读：停止后回到未朗读、取消高亮并通知原生停止',
    !!a5 && a5.onIdx === -1 && a5.toggle === '听故事' && a5.msg === '' && !!a1 && a5.stopped > a1.stopped,
    JSON.stringify(a5 && { st: a5.status, on: a5.onIdx, toggle: a5.toggle, stopped: a5.stopped, before: a1 && a1.stopped })
  );

  /* 13.3b 语速 0.8×：导出仍固定 rate=1/pitch=1（真机实测 TTS 导出会忽略 rate），语速交给本机 DSP 伸缩 */
  await page3.evaluate(function () {
    window.__tts.synth.length = 0;
    window.__tts.speak.length = 0;
  });
  await clickSel(page3, '[data-reader-rate="0.8"]');
  await sleep(200);
  await clickSel(page3, '[data-reader-toggle]');
  const r1 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'playing' && v.onIdx === 0 && v.synth >= 1 ? v : null;
    },
    5000,
    40
  );
  const rateStore = await page3.evaluate(function () {
    var onBtn = document.querySelector('[data-reader-rate="0.8"]');
    var st = {};
    try {
      st = JSON.parse(localStorage.getItem('nd_voice_v1') || '{}');
    } catch (e) {
      st = {};
    }
    return { storeRate: st.rate, on: onBtn ? onBtn.className.indexOf('st-listen__rate--on') >= 0 : false };
  });
  check(
    '本机音色朗读：0.8× 语速下导出仍用 rate=1 / pitch=1（语速交给本机 DSP），且照常开播',
    !!r1 && r1.synthRate === 1 && r1.synthPitch === 1 && rateStore.storeRate === 0.8 && rateStore.on,
    JSON.stringify(r1 && { st: r1.status, on: r1.onIdx, rate: r1.synthRate, pitch: r1.synthPitch, storeRate: rateStore.storeRate })
  );
  await clickSel(page3, '[data-reader-stop]');
  const r2 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'idle' ? v : null;
    },
    2000,
    40
  );
  check(
    '本机音色朗读：0.8× 试听停止后回到空闲',
    !!r2 && r2.onIdx === -1 && r2.toggle === '听故事',
    JSON.stringify(r2 && { st: r2.status, on: r2.onIdx, toggle: r2.toggle })
  );
  await clickSel(page3, '[data-reader-rate="1"]');
  await sleep(150);

  /* 13.4 导出失败 → 自动回落系统朗读（按画像音高近似） */
  const offPitch = offA && offA.store && offA.store.offline ? offA.store.offline.pitch : 0;
  await page3.evaluate(function () {
    window.__tts.failSynth = true;
    window.__tts.synth.length = 0;
    window.__tts.speak.length = 0;
  });
  await clickSel(page3, '[data-reader-toggle]');
  const fb1 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'playing' && v.speak >= 1 ? v : null;
    },
    5000,
    40
  );
  check(
    '本机音色朗读：导出失败自动回落系统朗读（按画像音高近似、不中断）',
    !!fb1 &&
      fb1.onIdx === 0 &&
      fb1.toggle === '暂停' &&
      fb1.synth >= 1 &&
      fb1.synthPitch === 1 &&
      offPitch >= 1.1 &&
      Math.abs(fb1.speakPitch - offPitch) < 0.02,
    JSON.stringify(fb1 && { st: fb1.status, on: fb1.onIdx, synth: fb1.synth, speakPitch: fb1.speakPitch, offPitch: offPitch })
  );
  await page3.evaluate(function () {
    window.__tts.finishSpeak();
  });
  const fb2 = await waitFor(
    async function () {
      const v = await aSnap();
      return v && v.status === 'playing' && v.onIdx === 1 && v.speak >= 2 ? v : null;
    },
    4000,
    40
  );
  check(
    '本机音色朗读：回落系统朗读后照样逐段推进（第 1 段念完接着第 2 段）',
    !!fb2 && fb2.msg === '',
    JSON.stringify(fb2 && { st: fb2.status, on: fb2.onIdx, speak: fb2.speak })
  );
  await clickSel(page3, '[data-reader-stop]');
  await sleep(200);
  const fb3 = await aSnap();
  check('本机音色朗读：回落系统朗读也能停止干净', !!fb3 && fb3.status === 'idle' && fb3.onIdx === -1 && fb3.toggle === '听故事', JSON.stringify(fb3 && { st: fb3.status, on: fb3.onIdx, toggle: fb3.toggle }));
  await page3.close();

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
