/// <reference types="vite/client" />

// 构建时刻，由 vite.config.ts 的 define 注入。
// 用途很具体：改完代码后界面没变时，先看这一行是不是新的，
// 免得把「浏览器还开着旧页面」当成「代码没生效」去查。
declare const __BUILD_STAMP__: string;

// 应用版本号（package.json 的 version），构建时注入。
// 手机壳 / 桌面壳的「检查更新」用它和 GitHub 最新发布比对。
declare const __APP_VERSION__: string;
