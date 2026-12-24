'use strict';

/**
 * 桌面端（Electron）的运行配置。
 *
 * 配置分两层：
 *  1. 构建时内置的线路表（runtime-config.json，随安装包一起发出去）：
 *     来自构建机的 VITE_API_LANES（或 scripts/desktop-config.mjs 生成的空表）。
 *  2. 用户在「服务器设置…」里填的自建服务端地址（userData/config.json）：
 *     填了就用它，覆盖内置线路；留空回到第 1 层。
 *
 * 两层都为空 = 纯本机模式：界面照常打开，数据只落在本机 IndexedDB，
 * 这和网页在离线时的降级路径完全一致。这里不偷偷写死任何域名。
 */

const fs = require('node:fs');
const path = require('node:path');

/** 把用户/配置里的地址规整成基址；不合法返回空串 */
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

function sanitizeLane(x) {
  if (!x || typeof x !== 'object') return null;
  const base = normalizeBase(x.base);
  if (!base) return null;
  const kind = x.kind === 'direct' || x.kind === 'tunnel' ? x.kind : 'custom';
  return { base: base, label: String(x.label || base), kind: kind };
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return null;
  }
}

function createConfig(opts) {
  const userDataDir = opts.userDataDir;
  const builtinPath = opts.builtinPath;
  const env = opts.env || process.env;
  const userFile = path.join(userDataDir, 'config.json');
  const stateFile = path.join(userDataDir, 'window-state.json');

  function loadUser() {
    const j = readJson(userFile);
    return j && typeof j === 'object' ? j : {};
  }

  /** 用户设置的自定义服务器（环境变量优先，只给自动化测试/命令行用） */
  function userServer() {
    if (Object.prototype.hasOwnProperty.call(env, 'ND_DESKTOP_SERVER')) {
      return String(env.ND_DESKTOP_SERVER || '');
    }
    return String(loadUser().server || '');
  }

  function builtinLanes() {
    if (env.ND_DESKTOP_NO_BUILTIN === '1') return [];
    const j = readJson(builtinPath);
    const arr = j && Array.isArray(j.lanes) ? j.lanes : [];
    const out = [];
    const seen = {};
    for (let i = 0; i < arr.length; i++) {
      const l = sanitizeLane(arr[i]);
      if (!l || seen[l.base]) continue;
      seen[l.base] = 1;
      out.push(l);
    }
    return out;
  }

  /** 当前生效的线路表：自定义服务器优先，其次内置线路，空 = 纯本机模式 */
  function lanes() {
    const s = normalizeBase(userServer());
    if (s) return [{ base: s, label: '自定义服务器', kind: 'custom' }];
    return builtinLanes();
  }

  function saveServer(raw) {
    const text = String(raw == null ? '' : raw).trim();
    const s = normalizeBase(text);
    if (text && !s) return { ok: false, error: '地址需要以 http:// 或 https:// 开头', server: '' };
    const cur = loadUser();
    cur.server = s;
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      const tmp = userFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(cur, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, userFile);
    } catch (e) {
      return { ok: false, error: '保存失败：' + e.message, server: '' };
    }
    return { ok: true, error: '', server: s };
  }

  function readWindowState() {
    const j = readJson(stateFile);
    if (!j || typeof j !== 'object') return {};
    const out = {};
    if (Number.isFinite(j.width)) out.width = Math.min(4000, Math.max(420, Math.round(j.width)));
    if (Number.isFinite(j.height)) out.height = Math.min(3000, Math.max(600, Math.round(j.height)));
    if (j.maximized === true) out.maximized = true;
    return out;
  }

  function saveWindowState(state) {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      const tmp = stateFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(state) + '\n', 'utf8');
      fs.renameSync(tmp, stateFile);
    } catch (e) {
      // 窗口状态丢了不影响使用
    }
  }

  return {
    lanes,
    builtinLanes,
    saveServer,
    userServer,
    readWindowState,
    saveWindowState,
    userFile,
    stateFile,
    userDataDir,
  };
}

module.exports = { createConfig, normalizeBase };
