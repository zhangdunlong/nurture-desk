#!/usr/bin/env node
/**
 * 清掉 dist/assets 里已经没有 index.html 引用的旧构建产物。
 *
 * 为什么需要：vite.config 里 `emptyOutDir: false` 是为了不误删目录里别的东西，
 * 代价是每次 build 都留一份新哈希的 js/css，攒到 78 个文件 30MB。
 * 推到手机后还会再叠一层（adb push 不删旧文件），所以构建收尾时清一次最省事。
 *
 * 安全前提：这个应用没有运行期按需加载的 chunk，index.html 引到的那几个文件
 * 就是全部（入口虽然被 scripts/boot-loader.mjs 换成了内联加载器，但加载器里
 * 带着入口和每个分包的路径，仍是纯文本引用，下面那个正则扫得到）。
 * 旧哈希文件只有「还开着的旧标签页」会去取，属于可以接受的代价
 * （手机端每次打开都是整页加载）。构建顺序上必须先跑 boot-loader 再跑这个，
 * 否则这里读到的还是上一版 index.html 里的路径，会把新产物当旧的删掉。
 */
import { readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ASSETS = path.join(DIST, 'assets');

let html = '';
try {
  html = readFileSync(path.join(DIST, 'index.html'), 'utf8');
} catch (e) {
  console.log('[prune] 没有 dist/index.html，跳过');
  process.exit(0);
}

const keep = {};
const re = /assets\/([A-Za-z0-9._-]+\.(?:js|css|svg|woff2?|png|jpg|webp|ico))/g;
let m;
while ((m = re.exec(html))) keep[m[1]] = true;

let names = [];
try {
  names = readdirSync(ASSETS);
} catch (e) {
  console.log('[prune] 没有 dist/assets，跳过');
  process.exit(0);
}

let removed = 0;
let bytes = 0;
const kept = [];
const stuck = [];
for (const name of names) {
  if (keep[name]) {
    kept.push(name);
    continue;
  }
  const p = path.join(ASSETS, name);
  try {
    const st = statSync(p);
    if (!st.isFile()) continue;
    unlinkSync(p);
    removed++;
    bytes += st.size;
  } catch (e) {
    /* Windows 上刚被 curl/浏览器读过的文件会短暂占用，删不掉。
       这不算构建失败，但必须记下来：吞掉它就会把旧产物一起传上去，
       手机上留着一份永远不会被取到的 MB 级 css。第一版就是静默吞掉的。 */
    stuck.push(name);
  }
}

/* 占用的锁一般几毫秒就放掉，隔一下再试一次，绝大多数情况第二遍就过了 */
if (stuck.length) {
  await new Promise(function (r) {
    setTimeout(r, 600);
  });
  for (const name of stuck.slice()) {
    const p = path.join(ASSETS, name);
    try {
      const st = statSync(p);
      unlinkSync(p);
      removed++;
      bytes += st.size;
      stuck.splice(stuck.indexOf(name), 1);
    } catch (e) {
      /* 还是删不掉，下面会报出来 */
    }
  }
}

console.log(
  '[prune] 保留 ' + kept.length + ' 个（' + kept.join(', ') + '），删除 ' + removed + ' 个，释放 ' + (bytes / 1024 / 1024).toFixed(1) + ' MB'
);
if (stuck.length) {
  console.log('[prune] 警告：这些旧产物删不掉（多半被占用），会被一起传上去：' + stuck.join(', '));
}
