#!/usr/bin/env node
/**
 * WebView 83（Chromium 83 / 2020-05）兼容闸门。
 * 目标机系统 WebView 为 83.0.4103.106，以下特性一律不可用；
 * 命中即退出码 1，阻止“开发机好看、真机白屏/错位”。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const SRC = join(ROOT, 'src');

const CSS_RULES = [
  { re: /:has\s*\(/g, msg: ':has() 需 Chrome 105' },
  { re: /aspect-ratio\s*:/g, msg: 'aspect-ratio 需 Chrome 88，改用 padding-top 百分比占位' },
  { re: /\b(?:d|s|l)vh\b/g, msg: 'dvh/svh/lvh 需 Chrome 108，改用 --vh' },
  { re: /color-mix\s*\(/g, msg: 'color-mix() 需 Chrome 111' },
  { re: /:focus-visible/g, msg: ':focus-visible 需 Chrome 86，改用 :focus' },
  { re: /(?:^|[;{\s])inset\s*:/g, msg: 'inset 简写需 Chrome 87，改用四向属性' },
  { re: /backdrop-filter\s*:\s*(?!none)/g, msg: 'backdrop-filter 在 WebView 83 上无硬件合成，慎用（此条为提示）', warn: true },
];

const JS_RULES = [
  { re: /\.at\(\s*-?\d/g, msg: 'Array.prototype.at 需 Chrome 92，改用 arr[arr.length - 1]' },
  { re: /\.replaceAll\s*\(/g, msg: 'String.replaceAll 需 Chrome 85' },
  { re: /structuredClone\s*\(/g, msg: 'structuredClone 需 Chrome 98' },
  { re: /\?\?=/g, msg: '逻辑赋值 ??= 需 Chrome 85' },
  { re: /Promise\.any\s*\(/g, msg: 'Promise.any 需 Chrome 85' },
  { re: /Object\.hasOwn\s*\(/g, msg: 'Object.hasOwn 需 Chrome 93' },
  { re: /\.findLast(?:Index)?\s*\(/g, msg: 'findLast 需 Chrome 97' },
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

const problems = [];
const files = walk(SRC);

for (const file of files) {
  const ext = extname(file);
  if (!['.css', '.tsx', '.ts'].includes(ext)) continue;
  const text = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);

  for (const rule of CSS_RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text))) {
      // 允许通过行尾 // compat-ok 豁免（需写明理由）
      const lineEnd = text.indexOf('\n', m.index);
      const lineText = text.slice(text.lastIndexOf('\n', m.index) + 1, lineEnd === -1 ? text.length : lineEnd);
      if (lineText.includes('compat-ok')) continue;
      problems.push({ rel, line: lineOf(text, m.index), msg: rule.msg, warn: rule.warn });
    }
  }

  if (ext === '.css') {
    // flex 容器的 gap 需 Chrome 84；grid 的 gap 自 66 起可用，不拦
    const blockRe = /\{([^{}]*)\}/g;
    let b;
    while ((b = blockRe.exec(text))) {
      const body = b[1];
      if (/display\s*:\s*(?:inline-)?flex/.test(body) && /(?:^|[;\s])gap\s*:/.test(body)) {
        problems.push({
          rel,
          line: lineOf(text, b.index),
          msg: 'flex 容器使用 gap（需 Chrome 84），改用 margin 方案',
        });
      }
    }
  }

  if (ext === '.tsx' || ext === '.ts') {
    for (const rule of JS_RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(text))) {
        problems.push({ rel, line: lineOf(text, m.index), msg: rule.msg });
      }
    }
  }
}

const errors = problems.filter((p) => !p.warn);
const warns = problems.filter((p) => p.warn);

for (const p of problems) {
  console.log(`${p.warn ? '[warn] ' : '[fail] '}${p.rel}:${p.line}  ${p.msg}`);
}

if (errors.length) {
  console.error(`\n兼容闸门未通过：${errors.length} 处硬性违规（目标 Chromium 83）。`);
  process.exit(1);
}
console.log(`\n兼容闸门通过（硬性 0 处，提示 ${warns.length} 处）。扫描 ${files.length} 个文件。`);
