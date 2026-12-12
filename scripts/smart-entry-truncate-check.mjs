/**
 * 智能入口「被截断也能跳」的真浏览器验证。
 *
 * 背景：2026-12-11 线上 bb. 的响应体在传输中途被截断（实测 707 / 728 / 2115 字节各一次），
 * 截断后连接不收尾，浏览器一直在等后续字节，而跳转脚本当时在 1.9 KB 处 ——
 * 结果就是转圈永不跳。这个脚本把那种场景搬进本地：
 *
 *   起一个本地服务，只吐前 N 个字节，然后**故意不 end()**，
 *   Chrome 就处在「半份文档 + 连接吊着」的状态，和线上一样，
 *   再看它有没有照样跳过去。
 *
 * 顺带验：探测成功 / 失败、没 JS 时 meta refresh 兜底、#深链带不带。
 *
 * 用法：node scripts/smart-entry-truncate-check.mjs
 */
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import worker from '../deploy/workers/smart-entry.js';
import { SITE_ENTRY, SITE_DIRECT, SITE_PRIMARY } from './lib/site.mjs';

const PORT = 8899;
const BASE = 'http://127.0.0.1:' + PORT;
const DIRECT = SITE_DIRECT;
const TUNNEL = SITE_PRIMARY;
const ENTRY = SITE_ENTRY;
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const sleep = (n) => new Promise((r) => setTimeout(r, n));
let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${extra ? ' — ' + extra : ''}`);
  }
}

// 拿 worker 自己生成的那份 HTML / JS，不另写一份，
// 避免「测的东西」和「线上跑的东西」不是同一个。
const ENV = { DIRECT_URL: DIRECT, TUNNEL_URL: TUNNEL };
const FULL = await (await worker.fetch(new Request(ENTRY + '/'), ENV)).text();
const PJS = await (await worker.fetch(new Request(ENTRY + '/p.js'), ENV)).text();
const FULL_BYTES = new TextEncoder().encode(FULL).byteLength;
const SRC_END = FULL.indexOf('</script>') + 9; // 外链标签的收尾位置，容错的分界线

let PJS_FAIL = false; // 模拟「/p.js 这次没取到」（这条链路对单次请求也会失败）
let CUT = 0; // 只吐前 N 字节然后吊住连接；0 = 整页

const server = createServer((req, res) => {
  const u = new URL(req.url, BASE);

  if (u.pathname === '/p.js') {
    // 探测脚本单独一个请求，跟线上一致
    if (PJS_FAIL) {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('nope');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(PJS);
    return;
  }

  // 截断长度走变量而不是 query：脚本现在从 location.pathname+search 取跳转路径，
  // 用 ?n=707 传会把测试自己的参数带进跳转结果里，验的就不是产品行为了。
  const body = Buffer.from(FULL, 'utf8');
  const slice = CUT > 0 ? body.subarray(0, Math.min(CUT, body.length)) : body;
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    // 不写 content-length → chunked，跟线上一致
    'x-test-bytes': String(slice.length),
  });
  res.write(slice);
  if (CUT === 0) res.end();
  // CUT > 0 时故意不 end()：连接吊着，浏览器会一直等后面的字节
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--disable-gpu', '--no-sandbox'],
});

/**
 * 跑一次。n>0 = 只给前 n 字节；probe=true 模拟「能直连 work.」（探测图 200）。
 * pjsFail=true 模拟 /p.js 这次取不到。
 */
async function run({ n = 0, probe, pjsFail = false, hash = '', js = true, wait = 6500 }) {
  PJS_FAIL = pjsFail;
  CUT = n;
  const page = await browser.newPage();
  await page.setJavaScriptEnabled(js);
  const landed = { url: null, at: 0 };
  const t0 = Date.now();

  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const url = r.url();
    if (url.startsWith(DIRECT) && url.includes('/favicon.svg')) {
      if (probe) {
        r.respond({
          status: 200,
          contentType: 'image/svg+xml',
          headers: { 'access-control-allow-origin': '*' },
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>',
        });
      } else {
        r.abort('failed');
      }
      return;
    }
    if (url.startsWith(DIRECT) || url.startsWith(TUNNEL)) {
      if (!landed.url) landed.url = url;
      landed.at = Date.now() - t0;
      // 不真去访问线上，回一个空页就够判断「跳到哪了」
      r.respond({ status: 200, contentType: 'text/html', body: '<title>landed</title>' });
      return;
    }
    r.continue();
  });

  await page
    .goto(BASE + '/' + hash, { waitUntil: 'domcontentloaded', timeout: 15000 })
    .catch(() => {});
  const until = Date.now() + wait;
  while (!landed.url && Date.now() < until) await sleep(120);
  const finalUrl = landed.url ? await page.url() : null;
  await page.close();
  return { ...landed, finalUrl };
}

console.log(
  `智能入口 · 截断容错验证（整页 ${FULL_BYTES} 字节，meta refresh 闭合于第 ${FULL.indexOf('>', FULL.indexOf('http-equiv')) + 1} 字节，外链脚本标签闭合于第 ${SRC_END} 字节）`
);

// ① 整页 + 能直连 → work.
const full = await run({ probe: true });
ok('整页 + 能直连 → 跳 work.', String(full.finalUrl).startsWith(DIRECT), String(full.finalUrl));
ok(`直连跳转够快（${full.at} ms）`, full.at > 0 && full.at < 2500, full.at + ' ms');

// ② 整页 + 连不上 → 回落 baobao.
const noProbe = await run({ probe: false });
ok('整页 + 连不上 → 回落 baobao.', String(noProbe.finalUrl).startsWith(TUNNEL), String(noProbe.finalUrl));

// ③ 只给 707 字节（线上实测到的最小截断点）→ 仍然要跳得出去
const cut = await run({ n: 707, probe: false });
ok('只收到 707 字节 → 仍然跳转（不再卡死在转圈）', String(cut.finalUrl).startsWith(TUNNEL), String(cut.finalUrl));

// ④ 更狠：只给 200 字节（外链脚本标签刚好收尾，正文全无）
const cut2 = await run({ n: 200, probe: false });
ok('只收到 200 字节（正文都没到）→ 外链脚本照样跑、照样跳', String(cut2.finalUrl).startsWith(TUNNEL), String(cut2.finalUrl));

// ⑤ 只给 120 字节（meta refresh 还没闭合）—— 这是唯一无解的一段，只报告不判失败
const cut3 = await run({ n: 120, probe: false, wait: 3000 });
console.log(
  `  NOTE  只收到 120 字节（连 meta refresh 都没收全）→ ${cut3.finalUrl ? '竟然跳了 ' + cut3.finalUrl : '无法跳转，属已知窗口（前 111 字节）'}`
);

// ⑥ 完全没 JS → 只能靠 meta refresh
const nojs = await run({ probe: true, js: false, wait: 9500 });
ok('关掉 JS → 靠 meta refresh 去 baobao.', String(nojs.finalUrl).startsWith(TUNNEL), String(nojs.finalUrl));

// ⑦ 深链：井号不会发给服务端，只能页面自己接上
const deep = await run({ probe: true, hash: '#/story/picture/0052' });
ok(
  '整页 + 深链 → #/story/picture/0052 原样带到 work.',
  String(deep.finalUrl) === DIRECT + '/#/story/picture/0052',
  String(deep.finalUrl)
);

// ⑧ 截断 + 深链：两条都要成立
const deepCut = await run({ n: 707, probe: true, hash: '#/baby/9' });
ok('只收到 707 字节 + 深链 → 仍然带 #/baby/9 跳 work.', String(deepCut.finalUrl) === DIRECT + '/#/baby/9', String(deepCut.finalUrl));

// ⑨ /p.js 取不到（实测 5 次里有 2 次连不上）→ 整页到手就靠内联副本，不能干等 7 秒
const noPjs = await run({ probe: true, pjsFail: true, wait: 6500 });
ok('外链脚本 503 + 能直连 → 内联副本补位，照样跳 work.', String(noPjs.finalUrl).startsWith(DIRECT), String(noPjs.finalUrl));
ok(`内联副本补位也够快（${noPjs.at} ms，远小于 7 秒 meta refresh）`, noPjs.at > 0 && noPjs.at < 4000, noPjs.at + ' ms');

// ⑩ 最坏组合里能救回来的那种：页面截断、/p.js 也取不到，但内联副本已经收全。
//    内联副本闭合在 600 字节以内，所以 707 字节的截断它整段都在 —— 这就是把内联
//    往前挪、压到 400 字节的全部理由。
const worst = await run({ n: 707, probe: false, pjsFail: true, wait: 6500 });
ok('截断 707 字节 + /p.js 503 → 内联副本接手，仍然跳 baobao.', String(worst.finalUrl).startsWith(TUNNEL), String(worst.finalUrl));

// ⑪ 唯一的死窗口：截断落在内联副本体内（前 ~565 字节）+ /p.js 也取不到。
//    meta refresh 在这种状态下不触发（见 worker 源码注释），只能报告不能修。
const dead = await run({ n: 300, probe: false, pjsFail: true, wait: 3000 });
console.log(
  `  NOTE  截断 300 字节 + /p.js 503 → ${dead.finalUrl ? '竟然跳了 ' + dead.finalUrl : '无法跳转，属已知窗口（前 ~565 字节内截断且外链也失败）'}`
);

await browser.close();
server.close();
server.closeAllConnections?.();

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
