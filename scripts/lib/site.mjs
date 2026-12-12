/**
 * 站点地址的唯一真源。
 *
 * 开源版本不含任何真实域名：这里只放 `example.com` 系的占位值。
 * 自建部署时，复制 `.env.example` 为 `.env.production` 并改成你自己的域名，
 * 或者直接设环境变量（环境变量优先级高于 .env 文件）。
 *
 * 变量与前端共用同一套（`VITE_*` 会被 Vite 注入打包产物），
 * 好处是「脚本断言」和「页面里写死的链接」永远指向同一个域名，不会各说各话。
 *
 *   SITE_PRIMARY_HOST   页面主入口（通常托管在 Cloudflare Pages 之类的静态主机）
 *   SITE_DIRECT_HOST    页面 + 数据的直连入口（家宽/自建服务器，最快那条）
 *   SITE_API_HOST       纯数据兜底入口（走隧道，什么网络都能连，但慢）
 *   SITE_ENTRY_HOST     过渡入口（先探测再跳转，对外只发这一个）
 *   SITE_ORIGIN_SUFFIX  跨域白名单父域，形如 `.example.com`
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** 极简 .env 解析：只认 `KEY=VALUE`，忽略注释与空行，不覆盖已有环境变量 */
function loadEnvFile(file) {
  const p = path.join(ROOT, file);
  if (!existsSync(p)) return;
  for (const raw of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

// .env.production 优先（构建/验收用），其次是本机 .env
loadEnvFile('.env.production');
loadEnvFile('.env');

const pick = (key, fallback) => (process.env[key] || '').trim() || fallback;

export const SITE_PRIMARY_HOST = pick('SITE_PRIMARY_HOST', 'app.example.com');
export const SITE_DIRECT_HOST = pick('SITE_DIRECT_HOST', 'direct.example.com');
export const SITE_API_HOST = pick('SITE_API_HOST', 'api.example.com');
export const SITE_ENTRY_HOST = pick('SITE_ENTRY_HOST', 'entry.example.com');
export const SITE_ORIGIN_SUFFIX = pick('SITE_ORIGIN_SUFFIX', '.example.com');

export const SITE_PRIMARY = 'https://' + SITE_PRIMARY_HOST;
export const SITE_DIRECT = 'https://' + SITE_DIRECT_HOST;
export const SITE_API = 'https://' + SITE_API_HOST;
export const SITE_ENTRY = 'https://' + SITE_ENTRY_HOST;

/** 全部合法入口主机名，供脚本做「回源是不是打到了自己家」这类断言 */
export const ALL_HOSTS = [SITE_PRIMARY_HOST, SITE_DIRECT_HOST, SITE_API_HOST, SITE_ENTRY_HOST];

/** 是不是占位值（用来提醒「你还没配自己的域名」） */
export const IS_PLACEHOLDER = ALL_HOSTS.every((h) => h.endsWith('.example.com'));

export { ROOT };
