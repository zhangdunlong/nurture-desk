/**
 * 上传智能入口 Worker（smart-entry.js）。
 *
 * 为什么不用 wrangler：wrangler 的 OAuth 会过期，过期后要人工浏览器登录，
 * 一断就没法热修一个 2 KB 的过渡页。直接打 CF API 只需要一个 API Token。
 *
 * 用法：
 *   CF_API_TOKEN=xxx CF_ACCOUNT_ID=xxx node deploy/workers/deploy.mjs
 *   CF_API_TOKEN=xxx CF_ACCOUNT_ID=xxx node deploy/workers/deploy.mjs --dry   # 只打印上传体积
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, 'smart-entry.js');

// 账号 ID 与入口域名都从环境变量来：仓库里不写死任何账号标识
const ACCOUNT = process.env.CF_ACCOUNT_ID || '';
const ENTRY_HOST = process.env.SITE_ENTRY_HOST || 'entry.example.com';
const SCRIPT = 'smart-entry';
const API = 'https://api.cloudflare.com/client/v4';

const token = process.env.CF_API_TOKEN || '';
const dry = process.argv.includes('--dry');

if (!token) {
  console.error('缺少 CF_API_TOKEN。用法：CF_API_TOKEN=xxx CF_ACCOUNT_ID=xxx node deploy/workers/deploy.mjs');
  process.exit(2);
}
if (!ACCOUNT && !dry) {
  console.error('缺少 CF_ACCOUNT_ID（Cloudflare 控制台右下角那一串十六进制）。');
  process.exit(2);
}

const source = readFileSync(SRC, 'utf8');
console.log(`源码 ${SRC}：${source.length} 字节`);

if (dry) process.exit(0);

// 模块上传：metadata 说明入口是 worker.js，其余照旧（兼容日期跟线上一致，
// 改了 compat date 等于改运行时行为，不该夹在「修个页面」里一起动）。
const metadata = {
  main_module: 'worker.js',
  compatibility_date: '2026-12-01',
};

const form = new FormData();
form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
form.append('worker.js', new Blob([source], { type: 'application/javascript+module' }), 'worker.js');

const res = await fetch(`${API}/accounts/${ACCOUNT}/workers/scripts/${SCRIPT}`, {
  method: 'PUT',
  headers: { authorization: `Bearer ${token}` },
  body: form,
});

const text = await res.text();
let json = null;
try {
  json = JSON.parse(text);
} catch {
  /* 非 JSON 原样打出来 */
}

if (!res.ok || (json && json.success === false)) {
  console.error(`上传失败 HTTP ${res.status}`);
  console.error(json ? JSON.stringify(json.errors || json, null, 2) : text);
  process.exit(1);
}

console.log(`上传成功 HTTP ${res.status}`);
if (json?.result?.modified_on) console.log('modified_on =', json.result.modified_on);

// 立刻验一下：约 5 秒内边缘生效，轮询到健康检查通为止（最多 40 秒）。
const health = 'https://' + ENTRY_HOST + '/__health';
for (let i = 0; i < 8; i++) {
  try {
    const r = await fetch(health, { cache: 'no-store' });
    const body = (await r.text()).trim();
    if (r.ok && body === 'ok') {
      console.log(`边缘已生效（第 ${i + 1} 次探测 /__health = ok）`);
      process.exit(0);
    }
    console.log(`  /__health 返回 ${r.status} ${JSON.stringify(body.slice(0, 40))}`);
  } catch (e) {
    console.log(`  /__health 请求失败：${e.message}（跨境到 CF 边缘本来就抖，继续等）`);
  }
  await new Promise((r) => setTimeout(r, 5000));
}

console.error('上传成功，但 40 秒内没探到 /__health 正常 —— 去线上手动核一下。');
process.exit(1);
