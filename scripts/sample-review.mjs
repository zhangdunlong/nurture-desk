#!/usr/bin/env node
/**
 * 样本数据人工复核
 *
 * check:privacy 能抓令牌、身份证、本机路径，但抓不到「长得完全正常的一行真实记录」：
 * 一条产检费用、一次挂号日期、一个真实医院名，正则看不出它是真是假。
 * 这个脚本不替你判断，只做两件事：
 *   1. 把样本文件里「像真实记录」的行挑出来，逐行说明为什么可疑；
 *   2. 你确认是虚构的之后，按「文件名 + 该行内容」记一笔。内容一改，
 *      哈希就变，下次会重新问——不会变成一次确认、永久放行。
 *
 * 用法：
 *   npm run check:samples                 扫 scripts/data/，列出待确认的行（有未确认则退出码 1）
 *   npm run check:samples -- --staged     扫已 git add 的数据类文件（提交前用这个）
 *   npm run check:samples -- path/a.json  扫指定文件
 *   npm run check:samples -- --interactive 逐条问「这是虚构的吗？[y/N]」
 *   npm run check:samples -- --approve    看完清单后确认当前列出的所有行
 *
 * 确认记录写在 .sample-review.json（不入库），可以删掉重新开始。
 */

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline/promises';

const ROOT = process.cwd();
const STORE = path.join(ROOT, '.sample-review.json');
const DEFAULT_DIR = path.join(ROOT, 'scripts', 'data');
const DATA_EXT = new Set(['.json', '.csv', '.tsv', '.txt', '.md', '.yaml', '.yml']);

/* 这些规则只描述「像真实记录」，不描述「一定是隐私」——命中即请人看一眼。 */
const RULES = [
  { id: 'date', label: '具体日期', re: /20\d{2}[\/\-.年]\d{1,2}[\/\-.月]\d{1,2}日?/g },
  { id: 'money', label: '精确到分的金额', re: /\d+\.\d{2}\b/g },
  { id: 'org', label: '机构名', re: /医院|妇幼|卫生院|诊所|学校|大学|学院|银行|公司|中心|大厦|小区/g },
  { id: 'person', label: '人名加称谓', re: /[\u4e00-\u9fa5]{2,3}(先生|女士|同学|医生|老师|宝宝|小朋友)/g },
  { id: 'phone', label: '手机号', re: /(?<!\d)1[3-9]\d{9}(?!\d)/g },
  { id: 'idcard', label: '身份证号', re: /(?<!\d)\d{17}[\dXx](?!\d)/g },
  { id: 'email', label: '邮箱', re: /[\w.\-]+@[\w.\-]+\.[a-zA-Z]{2,}/g },
  { id: 'address', label: '门牌地址', re: /\d+(号|楼|室|栋|单元|层)/g },
  { id: 'serial', label: '疑似设备号', re: /(?<![A-Za-z0-9])[A-Z0-9]{8,}(?![A-Za-z0-9])/g, filter: (s) => /[A-Z]/.test(s) },
  { id: 'host', label: '域名或 IP', re: /https?:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b|[a-z0-9-]+\.(com|cn|net|org)/gi },
  { id: 'abspath', label: '绝对路径', re: /[A-Za-z]:\\[^\s"']|(?<!\w)\/(Users|home|data)\//g },
];

const args = process.argv.slice(2);
const wantApprove = args.includes('--approve');
const wantInteractive = args.includes('--interactive');
const wantStaged = args.includes('--staged');
const paths = args.filter((a) => !a.startsWith('--'));

function loadStore() {
  if (!existsSync(STORE)) return { approved: {} };
  try {
    const s = JSON.parse(readFileSync(STORE, 'utf8'));
    return { approved: s.approved && typeof s.approved === 'object' ? s.approved : {} };
  } catch {
    console.error('确认记录损坏，请删除 ' + STORE + ' 后重来。');
    process.exit(2);
  }
}

function saveStore(store) {
  writeFileSync(STORE, JSON.stringify(store, null, 2) + '\n', 'utf8');
}

const keyOf = (rel, line) =>
  createHash('sha256').update(rel + '\n' + line.trim()).digest('hex');

function collectFiles() {
  if (paths.length) return paths.map((p) => path.resolve(ROOT, p));
  if (wantStaged) {
    const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return out
      .split(/\r?\n/)
      .filter(Boolean)
      .filter((f) => DATA_EXT.has(path.extname(f).toLowerCase()))
      .map((f) => path.resolve(ROOT, f));
  }
  if (!existsSync(DEFAULT_DIR)) return [];
  return readdirSync(DEFAULT_DIR)
    .filter((name) => DATA_EXT.has(path.extname(name).toLowerCase()))
    .map((name) => path.join(DEFAULT_DIR, name));
}

function labelsFor(text) {
  const labels = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text)) !== null) {
      if (rule.filter && !rule.filter(m[0])) continue;
      labels.push(rule.label);
      break;
    }
  }
  return labels;
}

/** JSON 按「一条记录」而不是「一个值」来报，免得格式化后的每个金额都占一行。 */
function jsonRecords(data) {
  const out = [];
  function visit(value, at) {
    if (Array.isArray(value)) {
      if (!value.length) return;
      if (typeof value[0] === 'object' && value[0] !== null) {
        value.forEach((row, i) => out.push({ loc: at + '[' + i + ']', text: JSON.stringify(row) }));
        return;
      }
      out.push({ loc: at, text: JSON.stringify(value) });
      return;
    }
    if (value && typeof value === 'object') {
      const hasScalar = Object.values(value).some((v) => v === null || typeof v !== 'object');
      if (hasScalar) out.push({ loc: at, text: JSON.stringify(value) });
      for (const [k, v] of Object.entries(value)) {
        if (v && typeof v === 'object') visit(v, at + '.' + k);
      }
      return;
    }
    out.push({ loc: at, text: String(value) });
  }
  visit(data, '$');
  return out;
}

function hitsIn(rel, text, approved) {
  const out = [];
  let records = null;
  if (path.extname(rel).toLowerCase() === '.json') {
    try {
      records = jsonRecords(JSON.parse(text));
    } catch {
      records = null;
    }
  }
  if (!records) {
    records = text
      .split(/\r?\n/)
      .map((line, i) => ({ loc: String(i + 1), text: line.trim() }));
  }
  for (const r of records) {
    if (!r.text) continue;
    const key = keyOf(rel, r.text);
    if (approved[key]) continue;
    const labels = labelsFor(r.text);
    if (labels.length) out.push({ rel, loc: r.loc, text: r.text, key, labels });
  }
  return out;
}

const files = collectFiles().filter((f) => existsSync(f) && statSync(f).isFile());
if (!files.length) {
  console.log('没有找到样本文件。默认扫 scripts/data/；提交前可用 --staged，或直接传文件路径。');
  process.exit(0);
}

const store = loadStore();
const pending = [];
for (const full of files) {
  const rel = path.relative(ROOT, full).replace(/\\/g, '/');
  let text;
  try {
    text = readFileSync(full, 'utf8');
  } catch {
    continue;
  }
  pending.push(...hitsIn(rel, text, store.approved));
}

console.log('样本数据人工复核 · 扫 ' + files.length + ' 个文件 · ' + pending.length + ' 行待确认\n');
if (!pending.length) {
  console.log('没有待确认的行。');
  process.exit(0);
}

let group = '';
for (const h of pending) {
  if (h.rel !== group) {
    group = h.rel;
    console.log('  ' + group);
  }
  const sample = h.text.length > 110 ? h.text.slice(0, 107) + '…' : h.text;
  console.log('    ' + h.loc.padStart(8) + '  [' + h.labels.join(' / ') + ']  ' + sample);
}

function approve(list) {
  for (const h of list) {
    store.approved[h.key] = { file: h.rel, at: new Date().toISOString(), excerpt: h.text.slice(0, 60) };
  }
  saveStore(store);
  console.log('\n已确认 ' + list.length + ' 行（记在 .sample-review.json，内容一改会重新提示）。');
}

if (wantInteractive) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const yes = [];
  for (const h of pending) {
    const answer = await rl.question('\n' + h.rel + ':' + h.loc + '  [' + h.labels.join(' / ') + ']\n  ' + h.text.slice(0, 140) + '\n这是虚构数据，可以放行？[y/N] ');
    if (/^y(es)?$/i.test(answer.trim())) yes.push(h);
  }
  rl.close();
  if (yes.length) approve(yes);
  const left = pending.length - yes.length;
  console.log('\n还剩 ' + left + ' 行未确认。');
  process.exit(left ? 1 : 0);
}

if (wantApprove) {
  approve(pending);
  process.exit(0);
}

console.log('\n逐条看上面的行：');
console.log('  · 确实是虚构的 → npm run check:samples -- --approve');
console.log('  · 想逐条确认   → npm run check:samples -- --interactive');
console.log('  · 需要改数据   → 改完重新跑，改动过的行会再次出现');
process.exit(1);
