#!/usr/bin/env node
/**
 * 准备离线中文语音识别模型（sherpa-onnx 流式模型）到 Android assets。
 *
 * 为什么需要它：
 *   语音记录（VoiceInputPlugin）默认走随包内置的离线识别引擎，不依赖系统语音服务、
 *   不联网，也不会有 OEM 语音服务的提示音。国内多数 ROM 不向第三方应用暴露
 *   RecognitionService，只靠系统 SpeechRecognizer 在这些手机上是不可用的。
 *
 * 模型不入库（见 android/.gitignore），构建前由 scripts/android-build.mjs 自动调用：
 *   - 已安装且与当前选择一致（.tmp/sherpa/.installed-model 记录）→ 直接跳过；
 *   - 压缩包缓存在 .tmp/sherpa/<模型名>.tar.bz2（已有旧文件名缓存则复用），校验 SHA-256；
 *   - 解压后按固定文件名放进 android/app/src/main/assets/sherpa-model/：
 *       流式 zipformer：encoder.onnx + decoder.onnx + joiner.onnx + tokens.txt
 *       流式 CTC：     model.onnx + tokens.txt
 *
 * 用法：node scripts/fetch-sherpa-model.mjs
 * 环境变量：
 *   ND_SHERPA_MODEL       模型别名：zh14m（默认，约 25MB）/ zh14m-fp32 / multi-zh（约 77MB）/ small-ctc（约 26MB）
 *   ND_SHERPA_MODEL_URL   覆盖下载地址（指向镜像；本地缓存命中时不会联网）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets');
const TARGET = path.join(ASSETS_DIR, 'sherpa-model');
const CACHE_DIR = path.join(ROOT, '.tmp', 'sherpa');
const STAMP = path.join(CACHE_DIR, '.installed-model');
const RELEASE_BASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/';

const MODELS = {
  zh14m: {
    archive: 'sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23-mobile',
    sha256: 'd394cab72b17f788b8b09ffc610f5f070e610fecf022eedca2eae9e38be4f20a',
    legacy: ['zh14m.tar.bz2'],
    files: {
      'encoder.onnx': 'encoder-epoch-99-avg-1.int8.onnx',
      'decoder.onnx': 'decoder-epoch-99-avg-1.onnx',
      'joiner.onnx': 'joiner-epoch-99-avg-1.int8.onnx',
      'tokens.txt': 'tokens.txt',
    },
  },
  'zh14m-fp32': {
    archive: 'sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23-mobile',
    sha256: 'd394cab72b17f788b8b09ffc610f5f070e610fecf022eedca2eae9e38be4f20a',
    legacy: ['zh14m.tar.bz2'],
    files: {
      'encoder.onnx': 'encoder-epoch-99-avg-1.onnx',
      'decoder.onnx': 'decoder-epoch-99-avg-1.onnx',
      'joiner.onnx': 'joiner-epoch-99-avg-1.int8.onnx',
      'tokens.txt': 'tokens.txt',
    },
  },
  'multi-zh': {
    archive: 'sherpa-onnx-streaming-zipformer-multi-zh-hans-int8-2023-12-13',
    sha256: '1a6a02447bc3e7904ff285e40446ca8f368a951f0c64ae435d389a3592faaea1',
    legacy: ['multi-zh-hans-int8.tar.bz2'],
    files: {
      'encoder.onnx': 'encoder-epoch-20-avg-1-chunk-16-left-128.int8.onnx',
      'decoder.onnx': 'decoder-epoch-20-avg-1-chunk-16-left-128.onnx',
      'joiner.onnx': 'joiner-epoch-20-avg-1-chunk-16-left-128.int8.onnx',
      'tokens.txt': 'tokens.txt',
    },
  },
  'small-ctc': {
    archive: 'sherpa-onnx-streaming-zipformer-small-ctc-zh-int8-2025-04-01',
    sha256: 'b3b309f7ce4a737195fcc6963ea19b0653a7d3401580af5ae0d3e284cbb71f0b',
    legacy: ['small-ctc-zh-int8.tar.bz2'],
    files: {
      'model.onnx': 'model.int8.onnx',
      'tokens.txt': 'tokens.txt',
    },
  },
};

function log(msg) {
  console.log('[sherpa-model] ' + msg);
}

function fail(msg) {
  console.error('[sherpa-model] ' + msg);
  process.exit(1);
}

function modelComplete(dir) {
  const tokens = path.join(dir, 'tokens.txt');
  if (!existsSync(tokens) || statSync(tokens).size < 100) return false;
  const encoder = path.join(dir, 'encoder.onnx');
  if (
    existsSync(encoder) &&
    statSync(encoder).size > 100000 &&
    existsSync(path.join(dir, 'decoder.onnx')) &&
    existsSync(path.join(dir, 'joiner.onnx'))
  ) {
    return true;
  }
  const model = path.join(dir, 'model.onnx');
  return existsSync(model) && statSync(model).size > 100000;
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function download(url, dest, redirects) {
  const n = redirects || 0;
  return new Promise(function (resolve, reject) {
    const mod = url.indexOf('https:') === 0 ? https : http;
    const req = mod.get(url, function (res) {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (n >= 5) {
          reject(new Error('重定向次数过多'));
          return;
        }
        const next = new URL(res.headers.location, url).toString();
        download(next, dest, n + 1).then(resolve, reject);
        return;
      }
      if (code !== 200) {
        res.resume();
        reject(new Error('HTTP ' + code));
        return;
      }
      const total = Number(res.headers['content-length'] || 0);
      let got = 0;
      let lastLog = 0;
      const out = createWriteStream(dest);
      res.on('data', function (chunk) {
        got += chunk.length;
        const now = Date.now();
        if (now - lastLog > 5000) {
          lastLog = now;
          const pct = total ? ' (' + Math.round((got / total) * 100) + '%)' : '';
          log('下载中 ' + (got / 1024 / 1024).toFixed(1) + ' MB' + pct);
        }
      });
      res.pipe(out);
      out.on('finish', function () {
        out.close(function () {
          resolve();
        });
      });
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(120000, function () {
      req.destroy(new Error('下载超时'));
    });
  });
}

function extractWithPython(file, outDir) {
  // Git Bash 自带的 GNU tar 会把 Windows 盘符路径（C:/…）当成远程主机，所以在 Windows 上优先用 Python；
  // 新版 Python 的 tarfile 默认会提示过滤告警，这里显式忽略。
  const pyCode =
    'import sys, tarfile, warnings\n' +
    'warnings.filterwarnings("ignore")\n' +
    'with tarfile.open(sys.argv[1], "r:bz2") as t:\n' +
    '    t.extractall(sys.argv[2])\n';
  const candidates = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  for (const cmd of candidates) {
    const p = spawnSync(cmd, ['-c', pyCode, file, outDir], { stdio: 'inherit' });
    if (!p.error && p.status === 0) return true;
  }
  return false;
}

function extractWithTar(file, outDir) {
  const args = process.platform === 'win32' ? ['-xjf', file, '-C', outDir] : ['-xjf', file, '-C', outDir];
  const r = spawnSync('tar', args, { stdio: process.platform === 'win32' ? 'ignore' : 'inherit', cwd: outDir });
  return !r.error && r.status === 0;
}

function extractTarBz2(file, outDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  if (process.platform === 'win32') {
    return extractWithPython(file, outDir) || extractWithTar(file, outDir);
  }
  return extractWithTar(file, outDir) || extractWithPython(file, outDir);
}

async function ensureArchive(spec) {
  mkdirSync(CACHE_DIR, { recursive: true });
  const archive = path.join(CACHE_DIR, spec.archive + '.tar.bz2');
  if (!existsSync(archive)) {
    for (const name of spec.legacy || []) {
      const legacy = path.join(CACHE_DIR, name);
      if (existsSync(legacy)) {
        renameSync(legacy, archive);
        log('复用旧缓存：' + path.relative(ROOT, archive));
        break;
      }
    }
  }
  if (existsSync(archive)) {
    const got = sha256File(archive);
    if (got === spec.sha256) {
      log('复用缓存压缩包：' + path.relative(ROOT, archive));
      return archive;
    }
    log('缓存校验不匹配，重新下载（实际 ' + got.slice(0, 12) + '…）');
    rmSync(archive, { force: true });
  }
  const url = process.env.ND_SHERPA_MODEL_URL || RELEASE_BASE + spec.archive + '.tar.bz2';
  log('下载 ' + url);
  const part = archive + '.part';
  rmSync(part, { force: true });
  await download(url, part);
  const got = sha256File(part);
  if (got !== spec.sha256) {
    rmSync(part, { force: true });
    fail('模型校验失败：期望 ' + spec.sha256 + '，实际 ' + got);
  }
  renameSync(part, archive);
  log('下载完成，校验通过');
  return archive;
}

async function main() {
  const key = process.env.ND_SHERPA_MODEL || 'zh14m';
  const spec = MODELS[key];
  if (!spec) fail('未知模型 ND_SHERPA_MODEL=' + key + '，可选：' + Object.keys(MODELS).join(' / '));
  const installed = existsSync(STAMP) ? readFileSync(STAMP, 'utf8').trim() : '';
  if (installed === key && modelComplete(TARGET)) {
    log('模型已就绪（' + key + '）：' + path.relative(ROOT, TARGET));
    return;
  }

  const archive = await ensureArchive(spec);
  const work = path.join(CACHE_DIR, '_extract');
  log('解压 ' + spec.archive + ' …');
  if (!extractTarBz2(archive, work)) fail('解压失败：' + archive);
  const entries = readdirSync(work).filter(function (n) {
    return existsSync(path.join(work, n));
  });
  let srcDir = work;
  if (entries.length === 1 && statSync(path.join(work, entries[0])).isDirectory()) {
    srcDir = path.join(work, entries[0]);
  } else {
    // tar 里可能带 ./ 前缀但解压后仍是模型文件平铺
    const probe = path.join(work, spec.files['tokens.txt']);
    if (!existsSync(probe)) {
      const dirs = entries.filter(function (n) {
        return statSync(path.join(work, n)).isDirectory();
      });
      if (dirs.length === 1) srcDir = path.join(work, dirs[0]);
    }
  }
  for (const dst of Object.keys(spec.files)) {
    const src = path.join(srcDir, spec.files[dst]);
    if (!existsSync(src)) fail('模型包缺少文件：' + spec.files[dst]);
  }

  rmSync(TARGET, { recursive: true, force: true });
  mkdirSync(TARGET, { recursive: true });
  let total = 0;
  for (const dst of Object.keys(spec.files)) {
    const src = path.join(srcDir, spec.files[dst]);
    copyFileSync(src, path.join(TARGET, dst));
    total += statSync(src).size;
  }
  rmSync(work, { recursive: true, force: true });
  if (!modelComplete(TARGET)) fail('模型目录不完整：' + TARGET);
  writeFileSync(STAMP, key + '\n', 'utf8');
  log('模型就绪（' + key + '）：' + path.relative(ROOT, TARGET) + '（' + (total / 1024 / 1024).toFixed(1) + ' MB）');
}

main().catch(function (e) {
  fail(e && e.message ? e.message : String(e));
});
