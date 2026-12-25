'use strict';

/**
 * 预加载脚本：只暴露「服务器设置」窗口需要的那几个口子，
 * 页面本身拿不到 Node / IPC 的任意通道。
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nurtureDesktop', {
  isDesktop: true,
  platform: process.platform,
  getSettings: function () {
    return ipcRenderer.invoke('nd:settings:get');
  },
  saveSettings: function (server) {
    return ipcRenderer.invoke('nd:settings:save', server);
  },
  closeSettings: function () {
    ipcRenderer.send('nd:settings:close');
  },
  openDataDir: function () {
    ipcRenderer.send('nd:open-data-dir');
  },
  openRepo: function () {
    ipcRenderer.send('nd:open-repo');
  },
  /* 应用内更新（桌面壳）：把发布页地址交给系统浏览器打开 */
  openExternal: function (url) {
    ipcRenderer.send('nd:open-external', String(url || ''));
  },
  /* 应用内更新（桌面壳）：检查更新接口被限流时，由主进程代取 GitHub 网页文本 */
  fetchText: function (url) {
    return ipcRenderer.invoke('nd:fetch-text', String(url || ''));
  },
});
