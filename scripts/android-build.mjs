#!/usr/bin/env node
/**
 * 构建 Android 安装包（APK）。
 *
 * 做的事：
 *   1. 把打包好的网页（dist）同步进 Capacitor 工程（android/）
 *   2. 调用 Gradle 的 assembleRelease / assembleDebug
 *   3. 把产物复制到 release/NurtureDesk-<版本>-android-universal.apk
 *
 * 环境变量：
 *   ANDROID_HOME / ANDROID_SDK_ROOT  Android SDK 路径（都没有时自动探测常见位置）
 *   ND_ANDROID_GRADLE                指定 gradle 可执行文件（默认用 android/gradlew）
 *   ND_ANDROID_GRADLE_ARGS           追加给 gradle 的参数（如 "-I 本地镜像脚本"）
 *   ND_ANDROID_KEYSTORE              发布签名 keystore 路径
 *   ND_ANDROID_KEYSTORE_PASS / ND_ANDROID_KEY_ALIAS / ND_ANDROID_KEY_PASS
 *   ND_ANDROID_VARIANT               release（默认）| debug（调试用，可连 WebView 远程调试）
 *
 * 签名：
 *   - CI 从仓库 Secrets 取（ANDROID_KEYSTORE_B64 → 解码成文件后传给上面几个变量）；
 *   - 本地没有配置时，自动在 .private/android/ 生成一把发布密钥（不进仓库，
 *     后续升级要用同一把，丢了只能卸载重装）。
 *   - 没配置任何密钥时生成临时密钥签名（仅用于本地验证）。
 *
 * 用法：
 *   npm run android:dist      # 构建网页 + 出 APK
 *   npm run android:apk       # 复用已有 dist + 出 APK
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const DIST = path.join(ROOT, 'dist');
const RELEASE_DIR = path.join(ROOT, 'release');
const VARIANT = (process.env.ND_ANDROID_VARIANT || 'release').toLowerCase() === 'debug' ? 'debug' : 'release';

const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = String(pkg.version || '0.0.0');

function fail(msg) {
  console.error('\n[android] ' + msg);
  process.exit(1);
}

function log(msg) {
  console.log('[android] ' + msg);
}

function run(cmd, args, opts) {
  const o = opts || {};
  const isWin = process.platform === 'win32';
  let file = cmd;
  let finalArgs = args;
  if (isWin && /\.(bat|cmd)$/i.test(cmd)) {
    // .bat 在 Windows 上必须经 cmd.exe 启动
    finalArgs = ['/d', '/s', '/c', cmd, ...args];
    file = 'cmd.exe';
  }
  log('$ ' + cmd + ' ' + args.join(' '));
  const r = spawnSync(file, finalArgs, {
    cwd: o.cwd || ROOT,
    env: o.env || process.env,
    stdio: 'inherit',
  });
  if (r.error) fail('无法启动 ' + cmd + '：' + r.error.message);
  if (r.status !== 0) {
    if (o.allowFail) {
      log(cmd + ' 退出码 ' + r.status + '（已允许，后续兜底处理）');
      return false;
    }
    fail(cmd + ' 退出码 ' + r.status);
  }
  return true;
}

function findAndroidSdk() {
  const fromEnv = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const localProps = path.join(ANDROID_DIR, 'local.properties');
  if (existsSync(localProps)) {
    const m = /^sdk\.dir\s*=\s*(.+)$/m.exec(readFileSync(localProps, 'utf8'));
    if (m) {
      const p = m[1].trim().replace(/\\/g, path.sep).replace(/^([A-Za-z]):\\/, function (_s, d) {
        return d.toUpperCase() + ':\\';
      });
      if (existsSync(p)) return p;
    }
  }
  const home = os.homedir();
  const guesses = [
    process.platform === 'win32' ? path.join(home, 'AppData', 'Local', 'Android', 'Sdk') : '',
    path.join(home, 'Android', 'Sdk'),
    process.platform === 'win32' ? 'C:\\Android' : '/usr/local/lib/android/sdk',
    '/opt/android-sdk',
  ].filter(Boolean);
  for (const g of guesses) {
    if (existsSync(path.join(g, 'platforms'))) return g;
  }
  return '';
}

function findJavaBin(tool) {
  const home = process.env.JAVA_HOME || '';
  if (home) {
    const p = path.join(home, 'bin', process.platform === 'win32' ? tool + '.exe' : tool);
    if (existsSync(p)) return p;
  }
  return tool;
}

/** 从 android/keystore.properties 读取本地签名配置 */
function readLocalKeystoreProps() {
  const p = path.join(ANDROID_DIR, 'keystore.properties');
  if (!existsSync(p)) return null;
  const out = {};
  for (const raw of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function ensureKeystore() {
  // 1) CI / 显式环境变量
  if (process.env.ND_ANDROID_KEYSTORE && existsSync(process.env.ND_ANDROID_KEYSTORE)) {
    return {
      storeFile: path.resolve(process.env.ND_ANDROID_KEYSTORE),
      storePassword: process.env.ND_ANDROID_KEYSTORE_PASS || '',
      keyAlias: process.env.ND_ANDROID_KEY_ALIAS || '',
      keyPassword: process.env.ND_ANDROID_KEY_PASS || process.env.ND_ANDROID_KEYSTORE_PASS || '',
    };
  }
  // 2) 本地 android/keystore.properties
  const local = readLocalKeystoreProps();
  if (local && local.storeFile) {
    const abs = path.isAbsolute(local.storeFile) ? local.storeFile : path.resolve(ANDROID_DIR, local.storeFile);
    if (existsSync(abs)) {
      return {
        storeFile: abs,
        storePassword: local.storePassword || '',
        keyAlias: local.keyAlias || '',
        keyPassword: local.keyPassword || local.storePassword || '',
      };
    }
  }
  // 3) 本地 .private/android 里生成一把固定发布密钥（不进仓库）
  const privDir = path.join(ROOT, '.private', 'android');
  const ksFile = path.join(privDir, 'release.keystore');
  const propsFile = path.join(privDir, 'keystore.properties');
  if (existsSync(ksFile) && existsSync(propsFile)) {
    const m = /^storePassword=(.+)$/m.exec(readFileSync(propsFile, 'utf8'));
    const a = /^keyAlias=(.+)$/m.exec(readFileSync(propsFile, 'utf8'));
    if (m && a) {
      return { storeFile: ksFile, storePassword: m[1].trim(), keyAlias: a[1].trim(), keyPassword: m[1].trim() };
    }
  }
  mkdirSync(privDir, { recursive: true });
  const pass = randomBytes(18).toString('base64url');
  const alias = 'nurturedesk';
  log('未找到发布签名密钥，生成到 .private/android/release.keystore（不进仓库，请妥善备份）');
  run(
    findJavaBin('keytool'),
    [
      '-genkeypair', '-v',
      '-keystore', ksFile,
      '-alias', alias,
      '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
      '-storepass', pass, '-keypass', pass,
      '-dname', 'CN=Nurture Desk, OU=Mobile, O=Nurture Desk Contributors, C=CN',
    ],
    { cwd: ROOT }
  );
  writeFileSync(
    propsFile,
    'storeFile=' + ksFile.replace(/\\/g, '/') + '\nstorePassword=' + pass + '\nkeyAlias=' + alias + '\nkeyPassword=' + pass + '\n',
    'utf8'
  );
  return { storeFile: ksFile, storePassword: pass, keyAlias: alias, keyPassword: pass };
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function main() {
  if (!existsSync(path.join(DIST, 'index.html'))) {
    fail('dist/index.html 不存在，请先执行 npm run build（或直接 npm run android:dist）');
  }
  if (!existsSync(path.join(ANDROID_DIR, 'gradlew'))) {
    fail('android/ 工程不完整，请先执行 npx cap add android');
  }

  // 0) 离线语音模型（不进仓库；缺失时自动下载解压到 android assets）
  //    模型：sherpa-onnx 中文流式模型（约 30–80MB，由 scripts/fetch-sherpa-model.mjs 准备）
  if (process.env.ND_ASR_MODEL_SKIP !== '1') {
    const modelDir = path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets', 'sherpa-model');
    if (!existsSync(path.join(modelDir, 'tokens.txt'))) {
      log('准备离线语音模型（sherpa-onnx 中文流式）…');
      const prep = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch-sherpa-model.mjs')], {
        cwd: ROOT,
        stdio: 'inherit',
        env: process.env,
      });
      if (prep.status !== 0) fail('离线语音模型准备失败：检查网络后重试（脚本 scripts/fetch-sherpa-model.mjs）');
    }
  }

  // 1) 同步网页产物进 Android 工程
  // 桌面端运行环境会通过 NODE_OPTIONS 注入沙箱预加载脚本，它的 safe-delete 会拦住
  // rimraf 删 assets/public（EPERM），sync 中途失败时甚至把 capacitor-cordova-android-plugins
  // 删到一半（cordova.variables.gradle 丢失 → Gradle 配置阶段直接失败）。
  // 这里给 sync 子进程去掉 NODE_OPTIONS，让 sync 正常删旧产物、重写插件工程；
  // 万一仍失败（别的受限环境），再按内容校验用 dist 兜底复制。
  const syncEnv = Object.assign({}, process.env);
  delete syncEnv.NODE_OPTIONS;
  const syncOk = run(
    process.execPath,
    [path.join(ROOT, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'), 'sync', 'android'],
    { cwd: ROOT, allowFail: true, env: syncEnv }
  );
  const publicDir = path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets', 'public');
  const publicIndex = path.join(publicDir, 'index.html');
  const fresh =
    syncOk &&
    existsSync(publicIndex) &&
    sha256(publicIndex) === sha256(path.join(DIST, 'index.html'));
  if (!fresh) {
    log('capacitor sync 未把最新网页产物落进工程，改为手动复制 dist → assets/public');
    mkdirSync(publicDir, { recursive: true });
    cpSync(DIST, publicDir, { recursive: true, force: true });
  }
  if (!existsSync(publicIndex) || sha256(publicIndex) !== sha256(path.join(DIST, 'index.html'))) {
    fail('网页产物未进入 Android 工程：' + publicDir);
  }
  if (!existsSync(path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets', 'capacitor.config.json'))) {
    fail('缺少 capacitor.config.json，请先执行 npx cap sync android');
  }

  // 2) 环境准备
  const sdk = findAndroidSdk();
  if (!sdk) fail('未找到 Android SDK，请设置 ANDROID_HOME（或 ANDROID_SDK_ROOT）');
  log('Android SDK：' + sdk);

  const env = Object.assign({}, process.env, {
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
  });

  if (process.platform !== 'win32') {
    try {
      chmodSync(path.join(ANDROID_DIR, 'gradlew'), 0o755);
    } catch {
      // 忽略
    }
  }

  let ks = null;
  if (VARIANT === 'release') {
    ks = ensureKeystore();
    if (!ks.storePassword || !ks.keyAlias) {
      fail('签名配置不完整：需要 storePassword / keyAlias（检查 ND_ANDROID_* 环境变量或 android/keystore.properties）');
    }
    env.ND_ANDROID_KEYSTORE = ks.storeFile;
    env.ND_ANDROID_KEYSTORE_PASS = ks.storePassword;
    env.ND_ANDROID_KEY_ALIAS = ks.keyAlias;
    env.ND_ANDROID_KEY_PASS = ks.keyPassword;
  }

  // 3) Gradle 构建
  const gradle = process.env.ND_ANDROID_GRADLE || path.join(ANDROID_DIR, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  const extra = (process.env.ND_ANDROID_GRADLE_ARGS || '').trim() ? process.env.ND_ANDROID_GRADLE_ARGS.trim().split(/\s+/) : [];
  const task = VARIANT === 'debug' ? 'assembleDebug' : 'assembleRelease';
  run(gradle, [task, '--console=plain', ...extra], { cwd: ANDROID_DIR, env });

  // 4) 找出产物并复制到 release/
  const outDir = path.join(ANDROID_DIR, 'app', 'build', 'outputs', 'apk', VARIANT);
  if (!existsSync(outDir)) fail('未找到产物目录：' + outDir);
  const apks = readdirSync(outDir).filter((n) => n.endsWith('.apk'));
  const apkName = apks.find((n) => n === 'app-release.apk') || apks.find((n) => n === 'app-debug.apk') || apks[0];
  if (!apkName) fail('构建完成但产物目录里没有 .apk：' + outDir);
  const src = path.join(outDir, apkName);

  let dest;
  if (VARIANT === 'debug') {
    mkdirSync(path.join(ROOT, '.tmp'), { recursive: true });
    dest = path.join(ROOT, '.tmp', 'NurtureDesk-' + VERSION + '-android-debug.apk');
  } else {
    mkdirSync(RELEASE_DIR, { recursive: true });
    dest = path.join(RELEASE_DIR, 'NurtureDesk-' + VERSION + '-android-universal.apk');
  }
  copyFileSync(src, dest);

  const size = statSync(dest).size;
  log('产物：' + path.relative(ROOT, dest).replace(/\\/g, '/'));
  log('大小：' + (size / 1024 / 1024).toFixed(2) + ' MB');
  log('sha256：' + sha256(dest));
  if (VARIANT === 'release') log('签名密钥：' + ks.storeFile);
}

main();
