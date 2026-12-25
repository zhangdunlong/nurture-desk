'use strict';

/**
 * 暖橙育儿台的桌面端外壳（Electron）。
 *
 * 它不重写任何业务：界面就是 `npm run build` 产出的那一份 dist，
 * 装在 app://nurture 这个固定来源里（本地存储、IndexedDB 才会持久），
 * /api/* 由主进程代理到服务器 —— 于是「注册登录、多设备同步」和网页版一模一样；
 * 连不上服务器（或用户主动选「仅本机使用」）时，网页自己的降级逻辑会接管，
 * 数据只存在这台电脑上。
 *
 * 服务器地址来源：
 *   1. 用户在「应用 → 服务器设置…」里填的（userData/config.json）
 *   2. 构建时内置的线路表（resources/runtime-config.json，见 scripts/desktop-config.mjs）
 *   3. 都没有 → 纯本机模式（不写死任何域名）
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createConfig } = require('./config.cjs');
const { createApiProxy } = require('./proxy.cjs');
const { SCHEME, HOST, registerScheme, installProtocol } = require('./protocol.cjs');

const APP_NAME = '暖橙育儿台';
const START_URL = SCHEME + '://' + HOST + '/';

registerScheme();

if (process.env.ND_DESKTOP_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.ND_DESKTOP_USER_DATA));
} else {
  app.setPath('userData', path.join(app.getPath('appData'), 'NurtureDesk'));
}

const staticDir = app.isPackaged
  ? path.join(process.resourcesPath, 'dist')
  : path.join(__dirname, '..', 'dist');
const builtinPath = app.isPackaged
  ? path.join(process.resourcesPath, 'runtime-config.json')
  : path.join(__dirname, 'runtime-config.json');

/**
 * 开源仓库地址不写死在源码里（仓库名/账号属于这个实例自己的值）：
 * 由 scripts/desktop-config.mjs 写进 runtime-config.json，或经 ND_DESKTOP_REPO 注入。
 * 都没有就隐藏入口 —— 指向一个 404 比不显示更糟。
 */
function readBuiltinMeta() {
  try {
    const j = JSON.parse(fs.readFileSync(builtinPath, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch (e) {
    return {};
  }
}
const REPO_URL = (function () {
  const raw = String(process.env.ND_DESKTOP_REPO || readBuiltinMeta().repo || '').trim();
  return /^https?:\/\//i.test(raw) ? raw : '';
})();

const cfg = createConfig({
  userDataDir: app.getPath('userData'),
  builtinPath: builtinPath,
  env: process.env,
});
const api = createApiProxy(function () {
  return cfg.lanes();
});

let mainWin = null;
let settingsWin = null;

function openExternal(url) {
  if (/^https?:\/\//i.test(String(url || ''))) {
    shell.openExternal(url).catch(function () {});
  }
}

function health() {
  return {
    ok: true,
    app: APP_NAME,
    version: app.getVersion(),
    platform: process.platform,
    packaged: app.isPackaged,
    lanes: cfg.lanes().map(function (l) {
      return { base: l.base, label: l.label, kind: l.kind };
    }),
    active: api.state.active,
    userData: app.getPath('userData'),
  };
}

function isAppUrl(url) {
  return String(url || '').startsWith(SCHEME + '://');
}

function createMainWindow() {
  const saved = cfg.readWindowState();
  mainWin = new BrowserWindow({
    width: saved.width || 1180,
    height: saved.height || 840,
    minWidth: 390,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: '#FFF8F3',
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWin.once('ready-to-show', function () {
    if (!mainWin) return;
    mainWin.show();
    if (saved.maximized) mainWin.maximize();
  });

  mainWin.on('close', function () {
    if (!mainWin) return;
    const b = mainWin.getBounds();
    cfg.saveWindowState({ width: b.width, height: b.height, maximized: mainWin.isMaximized() });
  });

  mainWin.webContents.setWindowOpenHandler(function (details) {
    if (isAppUrl(details.url)) return { action: 'allow' };
    openExternal(details.url);
    return { action: 'deny' };
  });

  mainWin.webContents.on('will-navigate', function (event, url) {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });

  mainWin.on('closed', function () {
    mainWin = null;
  });

  mainWin.loadURL(START_URL).catch(function (err) {
    dialog.showErrorBox(APP_NAME, '界面加载失败：' + (err && err.message ? err.message : String(err)));
  });
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 560,
    height: 700,
    resizable: false,
    minimizable: false,
    maximizable: false,
    parent: mainWin || undefined,
    modal: !!mainWin,
    show: false,
    title: '服务器设置',
    backgroundColor: '#FFF8F3',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  settingsWin.once('ready-to-show', function () {
    if (settingsWin) settingsWin.show();
  });
  settingsWin.on('closed', function () {
    settingsWin = null;
  });
  settingsWin.loadFile(path.join(__dirname, 'settings.html')).catch(function () {});
}

function showAbout() {
  const lines = [
    '家庭育儿记录台：孕期到新生儿的记录、喂养、睡眠、成长、费用、故事与取名。',
    '本地优先：断网也能用，数据留在这台电脑上；登录账号后与家人的设备同步。',
    '开源许可：MIT' + (REPO_URL ? '　' + REPO_URL : ''),
    'Electron ' +
      process.versions.electron +
      ' · Chromium ' +
      process.versions.chrome +
      ' · Node ' +
      process.versions.node,
  ];
  dialog
    .showMessageBox(mainWin || undefined, {
      type: 'info',
      title: '关于 ' + APP_NAME,
      message: APP_NAME + ' ' + app.getVersion(),
      detail: lines.join('\n'),
      buttons: ['好'],
      noLink: true,
    })
    .catch(function () {});
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    {
      label: isMac ? APP_NAME : '应用',
      submenu: [
        { label: '服务器设置…', accelerator: 'CmdOrCtrl+,', click: openSettings },
        {
          label: '打开数据目录',
          click: function () {
            shell.openPath(app.getPath('userData')).catch(function () {});
          },
        },
        { type: 'separator' },
        isMac ? { role: 'hide', label: '隐藏' + APP_NAME } : { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        REPO_URL
          ? {
              label: 'GitHub 仓库',
              click: function () {
                openExternal(REPO_URL);
              },
            }
          : null,
        { label: '关于', click: showAbout },
      ].filter(Boolean),
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('nd:settings:get', function () {
    return {
      appName: APP_NAME,
      version: app.getVersion(),
      server: cfg.userServer(),
      builtin: cfg.builtinLanes().map(function (l) {
        return { base: l.base, label: l.label, kind: l.kind };
      }),
      effective: cfg.lanes().map(function (l) {
        return { base: l.base, label: l.label, kind: l.kind };
      }),
      dataDir: app.getPath('userData'),
      repo: REPO_URL,
    };
  });

  ipcMain.handle('nd:settings:save', function (event, server) {
    const r = cfg.saveServer(server);
    if (r.ok && mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.reload();
    }
    return r;
  });

  ipcMain.on('nd:settings:close', function () {
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
  });

  ipcMain.on('nd:open-data-dir', function () {
    shell.openPath(app.getPath('userData')).catch(function () {});
  });

  ipcMain.on('nd:open-repo', function () {
    if (REPO_URL) openExternal(REPO_URL);
  });

  /* 应用内更新：界面查到新版本后，用系统浏览器打开发布页（只放行 http/https） */
  ipcMain.on('nd:open-external', function (event, url) {
    const s = String(url || '');
    if (/^https?:\/\//i.test(s)) openExternal(s);
  });

  /* 应用内更新（备用通道）：API 被限流 / 跨域时，由主进程代取 GitHub 网页文本。
     只放行 github.com 与 api.github.com，限 512KB；失败返回 { status: 0 }，界面自行兜底。 */
  ipcMain.handle('nd:fetch-text', async function (event, url) {
    const u = String(url || '');
    if (!/^https:\/\/(github\.com|api\.github\.com)\//i.test(u)) return { status: 0, body: '' };
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 12000) : null;
    try {
      const res = await fetch(u, {
        redirect: 'follow',
        headers: { 'User-Agent': 'NurtureDesk-AppUpdate', Accept: '*/*' },
        signal: ctrl ? ctrl.signal : undefined,
      });
      const text = await res.text();
      return { status: res.status, body: String(text || '').slice(0, 512 * 1024) };
    } catch (e) {
      return { status: 0, body: '' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', function () {
    if (mainWin && !mainWin.isDestroyed()) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.show();
      mainWin.focus();
    }
  });

  app.whenReady().then(function () {
    const indexFile = path.join(staticDir, 'index.html');
    if (!fs.existsSync(indexFile)) {
      dialog.showErrorBox(APP_NAME, '找不到界面文件：\n' + indexFile + '\n\n开发环境请先跑 npm run build；安装版请重新安装。');
      app.quit();
      return;
    }

    installProtocol({
      staticDir: staticDir,
      api: api,
      health: health,
    });

    try {
      session.defaultSession.setPermissionRequestHandler(function (wc, permission, callback) {
        callback(permission === 'clipboard-sanitized-write' || permission === 'clipboard-read');
      });
    } catch (e) {
      // 权限钩子失败不影响主流程
    }

    session.defaultSession.on('will-download', function (event, item) {
      try {
        item.setSaveDialogOptions({ title: '保存文件' });
      } catch (e) {
        // 用默认保存位置
      }
    });

    buildMenu();
    registerIpc();
    createMainWindow();

    if (process.env.ND_DESKTOP_OPEN_SETTINGS === '1') {
      mainWin.webContents.once('did-finish-load', function () {
        openSettings();
      });
    }

    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });
}

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
