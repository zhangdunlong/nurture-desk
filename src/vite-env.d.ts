/// <reference types="vite/client" />

// 构建时刻，由 vite.config.ts 的 define 注入。
// 用途很具体：改完代码后界面没变时，先看这一行是不是新的，
// 免得把「浏览器还开着旧页面」当成「代码没生效」去查。
declare const __BUILD_STAMP__: string;
