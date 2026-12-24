#!/usr/bin/env node
/**
 * 生成桌面端的内置运行配置：desktop/runtime-config.json
 *
 * 桌面外壳（Electron）在安装包里读这份文件，决定「默认连哪台服务器」和
 * 「关于/仓库入口指向哪里」。内容来自本机环境（不进仓库）：
 *
 *   VITE_API_LANES  与网页版同一张线路表，格式 基址#显示名#direct|tunnel，逗号分隔
 *   VITE_REPO_URL   开源仓库地址（也可用 ND_REPO_URL 覆盖）
 *
 * 取值优先级：进程环境变量 > .env.production > .env
 * 生成的文件含真实域名，已在 .gitignore 里；都不配就是空表 → 桌面端纯本机模式。
 *
 * 用法：
 *   node scripts/desktop-config.mjs
 *   ND_DESKTOP_CONFIG_OUT=foo.json node scripts/desktop-config.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(
  process.env.ND_DESKTOP_CONFIG_OUT || path.join(ROOT, 'desktop', 'runtime-config.json')
);

function parseEnvFile(p) {
  const out = {};
  if (!existsSync(p)) return out;
  for (const raw of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[m[1]] = v;
  }
  return out;
}

function normalizeBase(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  let u;
  try {
    u = new URL(s);
  } catch (e) {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

function parseLanes(str) {
  const out = [];
  const seen = new Set();
  for (const part of String(str || '').split(',')) {
    const seg = part.trim();
    if (!seg) continue;
    const bits = seg.split('#');
    const base = normalizeBase(bits[0]);
    if (!base || seen.has(base)) continue;
    const label = (bits[1] || '').trim() || base;
    let kind = (bits[2] || '').trim().toLowerCase();
    if (kind !== 'direct' && kind !== 'tunnel') kind = 'custom';
    seen.add(base);
    out.push({ base, label, kind });
  }
  return out;
}

function normalizeRepo(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  } catch (e) {
    return '';
  }
  return s.replace(/\/+$/, '');
}

const envProd = parseEnvFile(path.join(ROOT, '.env.production'));
const envDev = parseEnvFile(path.join(ROOT, '.env'));
const pick = (key) => {
  if (Object.prototype.hasOwnProperty.call(process.env, key)) return process.env[key];
  if (Object.prototype.hasOwnProperty.call(envProd, key)) return envProd[key];
  if (Object.prototype.hasOwnProperty.call(envDev, key)) return envDev[key];
  return '';
};

const lanes = parseLanes(pick('VITE_API_LANES'));
const repo = normalizeRepo(process.env.ND_REPO_URL || pick('VITE_REPO_URL'));

const config = { schema: 1, lanes, repo };

const dir = path.dirname(OUT);
if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
writeFileSync(OUT, JSON.stringify(config, null, 2) + '\n', 'utf8');

const names = lanes.map((l) => l.kind).join('、');
console.log('desktop-config -> ' + path.relative(ROOT, OUT).replace(/\\/g, '/'));
console.log('  内置线路：' + (lanes.length ? lanes.length + ' 条（' + names + '）' : '0 条（纯本机模式）'));
console.log('  仓库地址：' + (repo ? '已写入' : '未设置'));
