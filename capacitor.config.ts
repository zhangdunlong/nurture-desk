import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 手机端（Android）外壳配置。
 *
 * 网页产物（dist）原样打进 APK，由系统 WebView 从固定来源 https://localhost
 * 加载 —— 固定来源才能让 localStorage / IndexedDB 在升级后继续有效。
 *
 * 打开 CapacitorHttp 之后，前端的 fetch 由原生 HTTP 栈发出（GET 走本地代理、
 * 其余走原生请求），不经过 WebView 的跨域检查：自建服务端不必为
 * https://localhost 额外配置 WORKBENCH_ALLOW_ORIGIN，局域网 http 服务端也能连。
 * 对应地，src/data/api.ts 在手机壳里会忽略「localhost 走同源」那条规则，
 * 改用内置线路表（VITE_API_LANES）或用户在「我的 → 服务器设置」里填的地址。
 */
const config: CapacitorConfig = {
  appId: 'com.nurturedesk.app',
  appName: '暖橙育儿台',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
  },
};

export default config;
