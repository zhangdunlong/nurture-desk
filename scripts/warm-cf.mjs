#!/usr/bin/env node
/**
 * 发布后预热 CF 边缘缓存。
 *
 * 为什么需要：assets 带内容哈希，**每发布一次就是一批新文件名**，
 * 对 CF 边缘来说等于全部失效。实测（2026-12-11）发布后第一次打开：
 *
 *   第 1 次 55808 ms   ← 边缘冷，900 KB 现从源站拉，这条链路上约 20 KB/s
 *   第 2 次  1620 ms
 *   第 3 次   632 ms
 *
 * 也就是说「刚发布完的那一下」最像「打不开」。预热就是从构建机先把这 10 个文件
 * 各取一遍，边缘存住之后再让人来访问 —— 前提是两边落在同一个边缘节点。
 *
 * 用法：
 *   node scripts/warm-cf.mjs              预热 baobao.（CF Pages）
 *   node scripts/warm-cf.mjs --check      只打印各文件状态，不做断言
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IS_PLACEHOLDER, SITE_PRIMARY_HOST } from './lib/site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/* 默认别再写死 example.com 了：那样「什么都没预热」也只会打一行 fetch failed，
   看起来像网络问题，其实是根本没指着任何一台机器。改用站点配置里的主入口。 */
const HOST = process.argv.includes('--host')
  ? process.argv[process.argv.indexOf('--host') + 1]
  : 'https://' + SITE_PRIMARY_HOST;

if (!process.argv.includes('--host') && IS_PLACEHOLDER) {
  console.error('[warm:cf] 还没配自己的域名（.env.production 里只有 example.com 占位值）。');
  console.error('           用 --host https://<你的静态站点域名> 指定，或者先配好 SITE_PRIMARY_HOST。');
  process.exit(1);
}

const html = readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8');

/* 入口和每个分包的路径都在加载器里（见 scripts/boot-loader.mjs），直接拿来用 */
const entryMatch = html.match(/var ENTRY = "([^"]+)"/);
const sizeMatch = html.match(/var SIZE = (\{[^}]*\})/);
if (!entryMatch || !sizeMatch) {
  console.error('[warm:cf] dist/index.html 里没有加载器，先跑 npm run build');
  process.exit(1);
}
const sizes = JSON.parse(sizeMatch[1]);
const urls = [entryMatch[1]].concat(Object.keys(sizes));
const uniq = urls.filter(function (u, i) {
  return urls.indexOf(u) === i;
});

function abs(u) {
  return HOST.replace(/\/$/, '') + '/' + u.replace(/^\.\//, '');
}

console.log('[warm:cf] ' + HOST + ' · ' + uniq.length + ' 个文件 · 共 ' + Math.round(
  uniq.reduce(function (s, u) { return s + (sizes[u] || 0); }, 0) / 1024
) + ' KB');

/* 并发拉一遍。CF 边缘对每个新 URL 都会回源，这里就是替第一个访客先把这笔钱付掉。
   不指定 Accept-Encoding：让边缘按自己的策略给（实测回 br），Node 的 fetch 会自动解压，
   拿到的字节数就是原始大小，能和构建产物直接对。 */
const t0 = Date.now();
const rows = await Promise.all(
  uniq.map(async function (u) {
    const t = Date.now();
    try {
      const r = await fetch(abs(u), { signal: AbortSignal.timeout(60000) });
      const buf = await r.arrayBuffer();
      /* 拿回来的其实是网页（首字节 `<`）—— 说明这台主机是个入口探测/跳转页，
         不是放静态资源的那个站点。不单独说出来的话，现场只会看到「字节数不对」，
         很容易误判成「边缘还没好，再等等」。 */
      const html = buf.byteLength > 0 && new Uint8Array(buf)[0] === 0x3c;
      return { u, ok: r.ok, code: r.status, ms: Date.now() - t, got: buf.byteLength, want: sizes[u] || 0, html };
    } catch (e) {
      return { u, ok: false, code: 0, ms: Date.now() - t, got: 0, want: sizes[u] || 0, err: String(e.message).slice(0, 40) };
    }
  })
);

let bad = 0;
for (const row of rows) {
  /* 字节数必须精确：这条链路会半路断，半截响应也算「取回来了」，
     但存进边缘的就是坏文件 —— 预热反而会把坏的一份钉住。 */
  const ok = row.ok && row.got === row.want;
  if (!ok) bad++;
  console.log(
    (ok ? '  OK   ' : '  BAD  ') + row.u.replace('./assets/', '') + '  ' + row.code + '  ' + row.got + '/' + row.want + '  ' + row.ms + 'ms' + (row.err ? '  ' + row.err : '')
  );
}
console.log('[warm:cf] 共 ' + (Date.now() - t0) + 'ms · ' + (rows.length - bad) + '/' + rows.length + ' 个完整');
if (bad) {
  if (rows.some(function (r) { return r.html; })) {
    console.log('[warm:cf] 这台主机把 .js 路径回成了 HTML —— 它多半是入口探测/跳转页，');
    console.log('           不是放静态资源的站点。用 --host 指到真正的静态站点再跑。');
  }
  /* 别指望「坏的那次不留痕迹」：边缘有可能把半截响应存下来。
     所以这里不重试，直接报错 —— 重跑一次，让新的请求盖掉它。 */
  console.log('[warm:cf] 有不完整的文件，过一会儿再跑一次这个命令');
  process.exit(1);
}
