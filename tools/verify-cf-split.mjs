#!/usr/bin/env node
/**
 * 用真浏览器验一遍「页面在 CF Pages、数据在手机」这套拆分是不是真的成立。
 *
 * 为什么必须上真浏览器：curl 只能证明「接口单独调得通」，证明不了
 * 「浏览器肯不肯发这个请求」。跨域这条路有三道闸——预检、ACAO、混合内容，
 * 任何一道不过，页面照样打开、照样一片空白，控制台里才有一行红字。
 *
 * 判据（全部满足才算过）：
 *   1. 页面标题出得来（JS 跑起来了，不是白屏）
 *   2. 所有 /api 请求都打到「数据兜底入口」或「直连入口」，**没有一个**打到页面自己
 *      （打到页面域名就是链路表里还留着页面域名，那条必 404）
 *   3. 没有任何 CORS / pageerror
 */
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';
/* 域名全部来自站点配置，换域名部署时这份验证不用改 */
import {
  SITE_PRIMARY,
  SITE_PRIMARY_HOST,
  SITE_DIRECT_HOST,
  SITE_API_HOST,
} from '../scripts/lib/site.mjs';

const DIRECT_RE = new RegExp(SITE_DIRECT_HOST.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

const CHROME = path.join(
  os.homedir(),
  'AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe'
);
const TARGET = process.env.TARGET || SITE_PRIMARY + '/';

/* FALLBACK=1 用来模拟「只有 IPv4 的网络」：
   把直连入口解析成不存在，等价于家宽 IPv6 不通（手机蜂窝网就是这种）。
   前端应该在第一条链路失败后自动 demote 到隧道。
   这是这套拆分真正要保证的场景——不模拟它，等于只测了最好走的那条路。 */
const FALLBACK = process.env.FALLBACK === '1';

const API_HOST_OK = [SITE_API_HOST, SITE_DIRECT_HOST];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    ...(FALLBACK ? ['--host-resolver-rules=MAP ' + SITE_DIRECT_HOST + ' ~NOTFOUND'] : []),
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });

const apiReqs = [];
page.on('request', (r) => {
  const u = r.url();
  if (u.includes('/api/')) apiReqs.push(r.method() + ' ' + u);
});

const problems = [];
page.on('console', (m) => {
  const t = m.text();
  /* FALLBACK 模式下 work.* 的失败是故意制造的。这类报错文本里只有错误码、
     没有域名，所以按错误码放过；其它报错照记。 */
  if (FALLBACK && /ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|net::ERR_CONNECTION/.test(t)) return;
  if (m.type() === 'error') problems.push('console: ' + t.slice(0, 200));
});
page.on('pageerror', (e) => {
  const s = String(e.message).slice(0, 200);
  if (FALLBACK && DIRECT_RE.test(s)) return;
  problems.push('pageerror: ' + s);
});
page.on('requestfailed', (r) => {
  const u = r.url();
  if (!u.includes('/api/')) return;
  const err = r.failure()?.errorText || '';
  /* ERR_ABORTED 是我们自己的超时逻辑主动掐掉的（timeoutSignal），
     掐完马上会在另一条链路上重发，不是故障。 */
  if (/ERR_ABORTED/.test(err)) return;
  if (FALLBACK && DIRECT_RE.test(u)) return;
  problems.push('reqfail: ' + u.slice(0, 120) + ' ' + err);
});

let status = 0;
try {
  const t0 = Date.now();
  const resp = await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 60000 });
  status = resp ? resp.status() : 0;

  /* SECOND=1：连着再打开一次，量「缓存命中后」的首屏。
     带哈希的 assets 缓存一年，所以第二次只剩 index.html + API，
     这才是用户日常感受到的速度；只报第一次会把它说得比实际惨。 */
  if (process.env.SECOND === '1') {
    const t1 = Date.now();
    await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(
      () => {
        const s = document.body.innerText || '';
        return s.indexOf('登录') >= 0 || s.indexOf('今天') >= 0 || s.indexOf('首页') >= 0;
      },
      { timeout: 30000, polling: 200 },
    ).catch(() => {});
    console.log('第二次打开（缓存命中）:', Date.now() - t1, 'ms');
  }

  /* 首屏就绪耗时：从开始导航到登录表单/主界面出现。
     这才是用户真实感受到的那个数——盯着「正在连接数据服务…」的每一秒
     都算在里面。只报「最终能渲染」会把这个体验问题藏起来。 */
  let tReady = -1;
  try {
    await page.waitForFunction(
      () => {
        const s = document.body.innerText || '';
        return s.indexOf('登录') >= 0 || s.indexOf('今天') >= 0 || s.indexOf('首页') >= 0;
      },
      { timeout: Number(process.env.READY_TIMEOUT || 30000), polling: 200 },
    );
    tReady = Date.now() - t0;
  } catch {
    tReady = -1;
  }

  const WAIT = Number(process.env.WAIT || 3000);
  await new Promise((r) => setTimeout(r, WAIT));

  const title = await page.title();
  const bodyLen = (await page.evaluate(() => document.body.innerText || '')).length;
  const origin = await page.evaluate(() => location.origin);

  console.log('页面:', TARGET, FALLBACK ? '（模拟仅 IPv4：work.* 解析不到）' : '');
  console.log('  http     =', status);
  console.log('  origin   =', origin);
  console.log('  title    =', JSON.stringify(title));
  console.log('  正文长度 =', bodyLen);
  console.log('  首屏就绪 =', tReady >= 0 ? tReady + ' ms' : '超时未就绪');

  console.log('\n/api 请求（%d 条）:', apiReqs.length);
  const hosts = new Set();
  for (const r of apiReqs) {
    const m = r.match(/^(GET|POST|OPTIONS|HEAD) (https?:\/\/[^/]+)/);
    if (m) hosts.add(m[2]);
    console.log('  ', r.slice(0, 130));
  }
  console.log('  命中的主机:', [...hosts].join(', ') || '(同源)');

  /* 资源时序：光看「首屏 21 秒」没用，得知道这 21 秒里谁在等谁。
     浏览器自己记了每条请求的开始时间和耗时，直接取来比在 JS 里打点准。 */
  const timeline = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((e) => e.name.indexOf('/api/') >= 0 || /\.(js|css)$/.test(e.name))
      .map((e) => ({
        n: e.name.replace(/^https:\/\//, '').replace('/api/', ' /api/'),
        s: Math.round(e.startTime),
        d: Math.round(e.duration),
      }))
      .sort((a, b) => a.s - b.s),
  );
  if (timeline.length) {
    console.log('\n时间线（相对导航开始）:');
    for (const e of timeline) {
      console.log('  +' + String(e.s).padStart(5) + 'ms  ' + String(e.d).padStart(6) + 'ms  ' + e.n.slice(0, 78));
    }
  }

  const bad = [...hosts].filter((h) => !API_HOST_OK.some((ok) => h.includes(ok)));
  const okRender = title.length > 0 && bodyLen > 30 && tReady >= 0;
  const okHosts = bad.length === 0;
  const okNoErr = problems.length === 0;
  const usedTunnel = apiReqs.some((r) => r.includes(SITE_API_HOST));
  const okFallback = !FALLBACK || usedTunnel;

  console.log('\n判定:');
  console.log('  渲染正常   :', okRender ? 'PASS' : 'FAIL');
  console.log('  链路正确   :', okHosts ? 'PASS' : 'FAIL ← ' + bad.join(', '));
  console.log('  无报错     :', okNoErr ? 'PASS' : 'FAIL');
  if (FALLBACK) {
    console.log('  降到隧道   :', okFallback ? 'PASS（bb-api 已接手）' : 'FAIL ← 一直没走 bb-api');
  }
  if (problems.length) {
    console.log('\n问题明细:');
    for (const p of problems.slice(0, 8)) console.log('  -', p);
  }

  const shot = FALLBACK ? 'shots/cf-pages-fallback.png' : 'shots/cf-pages-baobao.png';
  await page.screenshot({ path: path.join('shots', path.basename(shot)), fullPage: false });
  console.log('\n截图:', shot);

  process.exitCode = okRender && okHosts && okNoErr && okFallback ? 0 : 1;
} finally {
  await browser.close();
}
