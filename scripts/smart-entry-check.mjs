/**
 * 智能入口 Worker 的离线自检（不联网，直接跑源码里的 fetch）。
 *
 * 钉的是 2026-12-11 那次故障：连 CF 边缘的链路会把响应体截断在中途
 * （实测 707 / 723 / 2078 / 2100 / 2115 字节），截断后连接不收尾，浏览器一直等。
 * 实测结论有两条，这份自检就是照它们写的：
 *   ① 截断在未闭合的 <script> 里 → 解析器卡住 → 后面的东西全不执行；
 *   ② 文档没被收尾时，meta refresh 在任何位置都不触发。
 * 所以「关键脚本要尽量靠前、且尽量短」不是优化，是能不能用的前提。
 *
 * 用法：node scripts/smart-entry-check.mjs
 */
import worker from '../deploy/workers/smart-entry.js';
import { SITE_ENTRY_HOST, SITE_DIRECT_HOST, SITE_PRIMARY_HOST } from './lib/site.mjs';

const BB = 'https://' + SITE_ENTRY_HOST;
const DIRECT = 'https://' + SITE_DIRECT_HOST;
const TUNNEL = 'https://' + SITE_PRIMARY_HOST;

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

/* 把两条线路当成 Worker 的运行时变量传进去 —— 线上是 wrangler [vars]，
   这里等价模拟，保证「测的域名」和「断言期待」是同一份。 */
const ENV = { DIRECT_URL: DIRECT, TUNNEL_URL: TUNNEL };
const get = (path, init) => worker.fetch(new Request(BB + path, init), ENV);
const text = async (path, init) => (await get(path, init)).text();

console.log('智能入口自检');

// —— 正常页面 ——
const r = await get('/');
const html = await r.text();
const bytes = new TextEncoder().encode(html).byteLength;
const metaEnd = html.indexOf('>', html.indexOf('http-equiv')) + 1;
const srcEnd = html.indexOf('async></script>') + 15;
const inlineEnd = html.indexOf('</script>', srcEnd + 20) + 9;

ok('返回 200', r.status === 200, String(r.status));
ok('HTML 编码声明正确', (r.headers.get('content-type') || '').includes('charset=utf-8'));
ok('不缓存', /no-store/.test(r.headers.get('cache-control') || ''));
ok('版本号是 probe-v5', r.headers.get('x-entry-mode') === 'probe-v5');

// 第一层：meta refresh。截断时它不触发（见文件头），只覆盖「无 JS / 老浏览器」。
ok(`meta refresh 在第 ${metaEnd} 字节闭合（< 130）`, metaEnd > 0 && metaEnd < 130, String(metaEnd));
ok('meta refresh 指向隧道', html.slice(0, 130).includes(TUNNEL));

// 第二层：外链标签是原子的，截断在它之后就一定还能取到 p.js
ok('外链探测脚本存在且标签完整', /<script src="\/p\.js" async><\/script>/.test(html));
ok(`外链脚本标签在第 ${srcEnd} 字节闭合（< 200）`, srcEnd > 0 && srcEnd < 200, String(srcEnd));
ok('用 async，不让糟糕的链路卡住解析器', / async><\/script>/.test(html));

// 第三层：内联副本要短、要早。实测截断点最密集的一处约在 700 字节，
// 它必须整个落在那个位置之前，否则「/p.js 也挂了」时就没救了。
ok(
  `内联副本在第 ${inlineEnd} 字节闭合（< 650）`,
  inlineEnd > srcEnd && inlineEnd < 650,
  `实际 ${inlineEnd}`
);
ok('内联副本紧跟外链标签（不是塞在文档末尾）', inlineEnd < html.indexOf('<style'));

ok('声明了 Content-Length 且与实际一致', Number(r.headers.get('content-length')) === bytes, `${r.headers.get('content-length')} vs ${bytes}`);
ok('整页够小（< 5 KB）', bytes < 5120, `${bytes} B`);
ok('有「直连线路 / 备用线路」两个手动链接', html.includes('直连线路') && html.includes('备用线路'));

// —— 探测脚本本体 ——
const p = await get('/p.js');
const js = await p.text();
ok('/p.js 返回 200', p.status === 200, String(p.status));
ok('/p.js 的 content-type 是 JS', /javascript/.test(p.headers.get('content-type') || ''));
ok('/p.js 不缓存', /no-store/.test(p.headers.get('cache-control') || ''));
ok('/p.js 够小（< 600 B）', js.length < 600, `${js.length} B`);
ok('/p.js 里两个目标都在', js.includes(DIRECT) && js.includes(TUNNEL));
ok('/p.js 探测的是 favicon.svg', js.includes('/favicon.svg?t='));
ok('/p.js 有 2.8s 超时', js.includes('},2800)'));
ok('/p.js 跳转时接上 location.hash（深链不能丢）', js.includes('location.replace(b+P+H)'));
ok('/p.js 与内联副本互斥', js.includes('window.__entryStarted'));
ok('/p.js 不含多行注释（省字节）', !js.includes('\n'));

// —— 路径处理 ——
// 路径不再编码进 URL 传参，而是由脚本从 location 读：少一道转义，也少 100 字节。
ok('脚本从 location 取路径（不靠传参）', js.includes('location.pathname+location.search'));
const deep = await get('/baby/123?tab=feed');
const deepHtml = await deep.text();
ok('meta refresh 带着原路径', deepHtml.includes(TUNNEL + '/baby/123?tab=feed'), deepHtml.slice(0, 200));

const evil = await text('/%3C%2Fscript%3E');
ok('路径里的尖括号被编码（不能提前闭合 meta 标签）', !evil.includes('</script>"') || evil.indexOf('/%3E') > 0);

// —— 强制线路 ——
const d = await get('/?route=direct');
ok('?route=direct 直接 302 到直连', d.status === 302 && d.headers.get('location') === DIRECT + '/', d.headers.get('location'));
const t = await get('/abc?route=tunnel&x=1');
ok(
  '?route=tunnel 302 到隧道且保留其余 query、去掉 route',
  t.status === 302 && t.headers.get('location') === TUNNEL + '/abc?x=1',
  t.headers.get('location')
);

// —— 抓取器 ——
const bot = await get('/', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' } });
ok('抓取器直接 302 到隧道（不执行 JS 的不能给转圈页）', bot.status === 302 && bot.headers.get('location') === TUNNEL + '/');

const cubot = await get('/', { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 10; CUBOT X30) MicroMessenger/8.0.42' } });
ok('手机型号含 CUBOT / 微信内置浏览器不被当抓取器', cubot.status === 200, String(cubot.status));

// —— 健康检查 ——
const h = await get('/__health');
ok('/__health 返回 ok', h.status === 200 && (await h.text()) === 'ok');

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
