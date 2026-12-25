#!/usr/bin/env node
/**
 * 开源发布前的隐私自查：把「不该出现在仓库里的东西」扫成一张清单。
 *
 * 为什么需要它：个人信息不是一次清完就完事的 —— 之后每加一个调试脚本、
 * 每抄一段线上日志，都可能把真实域名、本机路径、令牌重新带回来。
 * 靠肉眼过一遍 150 个文件不现实，靠这条命令可以随时复查。
 *
 * 两类规则：
 *   1. **通用规则**（写在本文件里）：凭据形态、本机绝对路径、身份证/手机号、
 *      公网 IPv6、私钥块。这些不依赖具体项目，谁都能用。
 *   2. **本机黑名单**（`.privacy-denylist`，已在 .gitignore 里）：
 *      你自己的真实域名、设备序列号、家庭住址关键词等。
 *      放在仓库外/不入库的文件里，脚本本身就不会反过来泄露它们。
 *      格式：一行一个，`#` 开头是注释，按普通子串匹配（不区分大小写）。
 *
 * 用法：
 *   node scripts/check-privacy.mjs            # 扫「将要发布的范围」
 *   node scripts/check-privacy.mjs --all      # 连临时目录、截图、数据一起扫
 *   node scripts/check-privacy.mjs --strict   # 有命中就退出码 1（CI 用）
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/site.mjs';

const ARGS = new Set(process.argv.slice(2));
const SCAN_ALL = ARGS.has('--all');
const STRICT = ARGS.has('--strict');

/* ------------------------------------------------------------------ *
 *  扫描范围
 * ------------------------------------------------------------------ */

/** 永远不进仓库的目录（发布范围外），--all 时才看 */
const OUT_OF_SCOPE = new Set([
  'node_modules', 'dist', '.git', '.workbuddy', '.tmp', '.tmp-reg',
  'shots', 'promo', '__pycache__', '.venv', 'venv', 'out',
  /* 清理时集中挪出去的真实数据与私有日志；已在 .gitignore 里，不发布 */
  '.private',
  /* 桌面端打包输出（安装包二进制，体积大且不进仓库） */
  'release',
]);

/** 这些相对路径整棵子树都不扫：构建中间产物与复制进 Android 工程的网页产物（含真实域名，均已在 .gitignore 里） */
const OUT_OF_SCOPE_PATHS = new Set([
  'android/build',
  'android/.gradle',
  'android/app/build',
  'android/app/src/main/assets/public',
  'android/capacitor-cordova-android-plugins', // cap sync 生成的插件工程（含构建日志里的本机路径）
]);

/** 这些文件已在 .gitignore 里，本来就不会发布，不必报（报出来只是噪音） */
const SKIP_FILES = new Set([
  '.env', '.env.production', '.env.local', '.env.development',
  '.privacy-denylist',
  /* 桌面端构建时由 scripts/desktop-config.mjs 生成，含真实域名，已在 .gitignore 里 */
  'runtime-config.json',
]);

/** 只检查文本类文件，二进制跳过 */
const TEXT_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.txt',
  '.py', '.sh', '.ps1', '.cmd', '.bat', '.html', '.css', '.svg', '.yml',
  '.yaml', '.toml', '.ini', '.cfg', '.conf', '.snippet', '.example', '',
]);

/** 这些文件名本身就是「数据」，出现即说明该被清理 */
const FORBIDDEN_FILES = [
  'deploy/data/users.json',
  'deploy/data/sessions.json',
  'deploy/data/news_token.txt',
  'tools/news/config.json',
];

/* ------------------------------------------------------------------ *
 *  规则
 * ------------------------------------------------------------------ */

const GENERIC_RULES = [
  {
    id: 'credential-jwt',
    label: 'JWT / 长随机令牌',
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  },
  {
    id: 'credential-assigned',
    label: '疑似赋值的密钥',
    // token=xxxx / api_key: "xxxx" / secret: 'xxxx'，值至少 16 位
    re: /\b(?:api[_-]?key|api[_-]?token|access[_-]?token|secret[_-]?key|client[_-]?secret|tunnel[_-]?token)\b\s*[:=]\s*["']?([A-Za-z0-9_\-.]{16,})["']?/gi,
  },
  {
    id: 'path-absolute',
    label: '本机绝对路径',
    re: /(?:[A-Za-z]:[\\/]Users[\\/][A-Za-z0-9._-]+|\/home\/[a-z][a-z0-9_-]{1,30}\/|\/Users\/[a-z][a-z0-9_-]{1,30}\/)/g,
  },
  {
    id: 'pii-idcard',
    label: '身份证号',
    re: /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g,
  },
  {
    id: 'pii-phone',
    label: '手机号',
    re: /(?<!\d)1[3-9]\d{9}(?!\d)/g,
  },
  {
    id: 'net-ipv6-public',
    label: '公网 IPv6 地址',
    // 排除回环、链路本地、文档用段
    re: /(?<![:0-9a-f])(?!(?:0{0,4}:){0,5}:?1\b)(?!(?:fe80|FE80|2001:0?db8|2001:DB8))([0-9a-f]{1,4}(?::[0-9a-f]{0,4}){5,7})(?![0-9a-f:])/g,
    filter: (m) => {
      const low = m.toLowerCase();
      if (low === '::1' || low === '::') return false;
      if (low.startsWith('fe80') || low.startsWith('2001:db8')) return false;
      // 必须至少 3 段非零才像真实地址
      const segs = low.split(':').filter((s) => s && s !== '0');
      return segs.length >= 3;
    },
  },
  {
    id: 'credential-cf-id',
    label: '云账号 ID（Zone/Account）',
    // Cloudflare 的 zone id / account id 都是 32 位十六进制，写死就等于公开账号标识
    re: /\b(?:account|zone|zid|account_?id|zone_?id)\b\s*[:=]\s*['"]([0-9a-f]{32})['"]/gi,
  },
  {
    id: 'credential-private-key',
    label: '私钥内容',
    re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  },
];

/* ------------------------------------------------------------------ *
 *  本机黑名单
 * ------------------------------------------------------------------ */

function loadDenylist() {
  const p = path.join(ROOT, '.privacy-denylist');
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => ({ id: 'denylist', label: '本机黑名单命中', needle: l.toLowerCase() }));
}

const DENY = loadDenylist();

/* ------------------------------------------------------------------ *
 *  遍历
 * ------------------------------------------------------------------ */

function walk(dir, acc = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');
    if (e.isDirectory()) {
      if (!SCAN_ALL && (OUT_OF_SCOPE.has(e.name) || OUT_OF_SCOPE_PATHS.has(rel))) continue;
      if (e.name === 'node_modules' || e.name === '.git') continue;
      walk(full, acc);
      continue;
    }
    if (!e.isFile()) continue;
    // 黑名单文件自己必然「命中自己」，扫它没有意义
    if (e.name === '.privacy-denylist' || SKIP_FILES.has(e.name)) continue;
    const ext = path.extname(e.name).toLowerCase();
    if (!TEXT_EXT.has(ext)) continue;
    let size = 0;
    try {
      size = statSync(full).size;
    } catch {
      continue;
    }
    if (size > 4 * 1024 * 1024) continue; // 超大文件跳过（多半是数据）
    acc.push({ full, rel });
  }
  return acc;
}

const files = walk(ROOT);

/* ------------------------------------------------------------------ *
 *  检查
 * ------------------------------------------------------------------ */

const hits = [];
const push = (file, line, rule, sample) => {
  hits.push({ file, line, rule, sample: sample.length > 110 ? sample.slice(0, 107) + '…' : sample });
};

for (const { full, rel } of files) {
  // 文件名本身就是问题
  if (FORBIDDEN_FILES.includes(rel)) {
    push(rel, 0, 'forbidden-file', '这个文件是运行数据/凭据，不应出现在仓库里');
  }

  let text;
  try {
    text = readFileSync(full, 'utf8');
  } catch {
    continue;
  }
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 行内注释里的示例值也常带路径，仍要查；但明显的示例标记放行
    const isPlaceholderLine = /example\.com|示例|placeholder|<your|YOUR_|\*\*\*|xxx|TODO/i.test(line);

    for (const rule of GENERIC_RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(line)) !== null) {
        const val = m[0];
        if (rule.filter && !rule.filter(val)) continue;
        // 通用规则命中但整行明显是占位示例 → 放行
        if (isPlaceholderLine && rule.id !== 'credential-private-key') continue;
        push(rel, i + 1, rule.id, val);
        if (rule.re.lastIndex === m.index) rule.re.lastIndex++;
      }
    }

    const low = line.toLowerCase();
    for (const d of DENY) {
      if (low.includes(d.needle)) {
        // README 顶部「在线体验」那几行是故意公开的实例地址，域名当然会命中黑名单。
        // 只放行「引用块 + https 链接」这一类行，且只有关键词确实出现在链接主机名里才算：
        // 设备号、令牌、本机路径等仍照常报警，通用规则也一概不放行。
        const hosts = [...line.matchAll(/https:\/\/([^\s/<>]+)/g)].map((m) =>
          m[1].replace(/:\d+$/, '').toLowerCase()
        );
        const inPublicDemoHost =
          rel === 'README.md' && /^>\s/.test(line) && hosts.some((h) => h.includes(d.needle));
        if (inPublicDemoHost) continue;
        push(rel, i + 1, 'denylist', '含「' + d.needle + '」：' + line.trim());
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 *  输出
 * ------------------------------------------------------------------ */

const byRule = new Map();
for (const h of hits) {
  if (!byRule.has(h.rule)) byRule.set(h.rule, []);
  byRule.get(h.rule).push(h);
}

const RULE_CN = {
  'credential-jwt': '凭据 · JWT/长令牌',
  'credential-assigned': '凭据 · 赋值的密钥',
  'credential-private-key': '凭据 · 私钥',
  'path-absolute': '路径 · 本机绝对路径',
  'pii-idcard': '个人信息 · 身份证号',
  'pii-phone': '个人信息 · 手机号',
  'net-ipv6-public': '网络 · 公网 IPv6',
  'denylist': '本机黑名单',
  'forbidden-file': '文件 · 运行数据/凭据',
};

console.log('\n隐私自查 · 扫描 ' + files.length + ' 个文本文件' + (SCAN_ALL ? '（含临时目录）' : '（发布范围）'));
console.log('本机黑名单：' + (DENY.length ? DENY.length + ' 条' : '未配置（.privacy-denylist 不存在）') + '\n');

if (!hits.length) {
  console.log('  ✓ 未发现敏感信息\n');
  process.exit(0);
}

for (const [rule, list] of [...byRule.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log('  ✗ ' + (RULE_CN[rule] || rule) + '  —— ' + list.length + ' 处');
  const shown = list.slice(0, Number(process.env.PRIVACY_LIMIT || 12));
  for (const h of shown) {
    console.log('      ' + h.file + (h.line ? ':' + h.line : '') + '  ' + h.sample);
  }
  if (list.length > shown.length) console.log('      … 另有 ' + (list.length - shown.length) + ' 处');
  console.log('');
}

console.log('合计 ' + hits.length + ' 处命中，涉及 ' + new Set(hits.map((h) => h.file)).size + ' 个文件\n');

/* 按文件汇总 —— 清理时按这份清单走，一个文件一次改完 */
const byFile = new Map();
for (const h of hits) byFile.set(h.file, (byFile.get(h.file) || 0) + 1);
console.log('按文件汇总：');
for (const [f, n] of [...byFile.entries()].sort((a, b) => b[1] - a[1])) {
  console.log('  ' + String(n).padStart(4) + '  ' + f);
}
console.log('');

console.log('处理建议：');
console.log('  · 真实域名/设备号 → 改成 .env 里的变量，或写入 .privacy-denylist 后逐项替换');
console.log('  · 运行数据与令牌 → 直接删掉，并用 .gitignore 兜住');
console.log('  · 本机路径 → 改成相对路径（path.resolve(ROOT, …)）');
console.log('');

process.exit(STRICT ? 1 : 0);
