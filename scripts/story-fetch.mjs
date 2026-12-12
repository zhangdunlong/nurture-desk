#!/usr/bin/env node
/**
 * 童话原文抓取（Project Gutenberg，公有领域）。
 *
 * 为什么只抓 Gutenberg，不抓中文故事站：
 *  中文幼儿故事站的文章绝大多数是当代作者或当代译者的原创，整篇搬进 App 是侵权；
 *  而 Gutenberg 上的格林、安徒生、伊索、 Jacobs 英文译本是明确公有领域的
 *  （原文作者逝世逾百年，英译亦为 19–20 世纪初版本），可以自由改写。
 *
 * 产出的是「原料」，不是成品：
 *  `.tmp/story-src/<id>.txt` 原文 + `.tmp/story-src/catalog.json`（按篇切分、带字数）。
 * 产品里的中文是我们按分龄重写压缩的，`from` 字段标注原始出处。
 *
 * 用法：node scripts/story-fetch.mjs [最少字符数，默认 1200]
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';

const OUT = new URL('../.tmp/story-src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });

const MIN_CHARS = Number(process.argv[2] || 1200);

const SOURCES = [
  { id: 'grimm', title: 'Grimm Household Tales (1912, Hunt tr.)', url: 'https://www.gutenberg.org/cache/epub/2591/pg2591.txt' },
  { id: 'andersen', title: 'Andersen Fairy Tales', url: 'https://www.gutenberg.org/cache/epub/1597/pg1597.txt' },
  { id: 'aesop', title: 'Aesop Fables (Vernon Jones tr.)', url: 'https://www.gutenberg.org/cache/epub/11339/pg11339.txt' },
  { id: 'chinese-fairy', title: 'The Chinese Fairy Book (Wilhelm)', url: 'https://www.gutenberg.org/cache/epub/29936/pg29936.txt' },
];

async function grab(src) {
  const file = OUT + src.id + '.txt';
  if (existsSync(file) && readFileSync(file, 'utf8').length > 50000) {
    console.log('  用缓存 ' + src.id + '.txt');
    return readFileSync(file, 'utf8');
  }
  const res = await fetch(src.url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(src.id + ' HTTP ' + res.status);
  const text = await res.text();
  writeFileSync(file, text, 'utf8');
  console.log('  下载 ' + src.id + '.txt  ' + Math.round(text.length / 1024) + ' KB');
  return text;
}

/** 去掉 Gutenberg 的页眉页脚，只留正文 */
function body(text) {
  const start = text.search(/\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG/i);
  const end = text.search(/\*\*\*\s*END OF (THE|THIS) PROJECT GUTENBERG/i);
  return text.slice(start >= 0 ? text.indexOf('\n', start) : 0, end > 0 ? end : text.length);
}

/**
 * 按「全大写标题行」切篇。
 * 这套文本的标题都是独立成行、全大写、缩进不超过 6 格；
 * 正文里的强调词也是大写但混在句子中间，所以必须整行匹配。
 */
function split(text) {
  const lines = text.split(/\r?\n/);
  const cuts = [];
  lines.forEach(function (ln, i) {
    const t = ln.replace(/\s+$/, '');
    if (!/^\s{0,6}[A-Z0-9][A-Z0-9 ,.'\-:;!?()]{2,70}$/.test(t)) return;
    // 目录里也有同样的行；正文的标题后面必定跟着空行
    const next = lines[i + 1] || '';
    if (next.trim() !== '') return;
    cuts.push({ i, title: t.trim() });
  });
  const out = [];
  cuts.forEach(function (c, k) {
    const stop = k + 1 < cuts.length ? cuts[k + 1].i : lines.length;
    const txt = lines.slice(c.i + 1, stop).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    out.push({ title: c.title, text: txt, chars: txt.replace(/\s/g, '').length });
  });
  return out;
}

const catalog = [];
for (const src of SOURCES) {
  try {
    console.log('抓取 ' + src.id + '…');
    const raw = body(await grab(src));
    const parts = split(raw).filter(function (p) {
      return p.chars >= MIN_CHARS && p.title.length > 3;
    });
    console.log('  ' + parts.length + ' 篇 ≥' + MIN_CHARS + ' 字符');
    parts.forEach(function (p) {
      catalog.push({ src: src.id, srcTitle: src.title, title: p.title, chars: p.chars, text: p.text });
    });
  } catch (e) {
    console.log('  跳过 ' + src.id + '：' + String(e && e.message).slice(0, 80));
  }
}

catalog.sort(function (a, b) {
  return a.chars - b.chars;
});
writeFileSync(OUT + 'catalog.json', JSON.stringify(catalog, null, 1), 'utf8');

const bySrc = {};
catalog.forEach(function (c) {
  bySrc[c.src] = (bySrc[c.src] || 0) + 1;
});
console.log('\n共 ' + catalog.length + ' 篇：' + JSON.stringify(bySrc));
console.log('目录：.tmp/story-src/catalog.json（按字数升序）');
catalog.slice(0, 12).forEach(function (c) {
  console.log('  ' + c.chars + '  ' + c.src + '  ' + c.title.slice(0, 48));
});
