import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json';

// 目标机 WebView = Chromium 83（2020-05）。构建与 CSS 全部降到该水位，
// 避免“开发机 Chrome 158 正常、真机白屏”。
export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    // 应用版本号：给「我的 → 检查更新」和自动更新比对用（见 src/data/app-update.ts）。
    // 桌面壳用 Electron 的 app.getVersion()，与这里的 package.json version 同源；
    // Android 壳只能靠打包时注入的这份值。
    __APP_VERSION__: JSON.stringify(pkg.version),
    // 「我的」页会显示这一行。部署后先看它是不是新的，
    // 能把「浏览器还开着旧页面」和「改动没生效」分开，省一轮瞎排查。
    // 用本机时间（toISOString 是 UTC，会比北京时间少 8 小时，容易看懵）
    __BUILD_STAMP__: JSON.stringify(
      (() => {
        const d = new Date();
        const p = (n: number) => String(n).padStart(2, '0');
        return (
          d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
          ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
        );
      })()
    ),
  },
  server: { host: '127.0.0.1', port: 5199, strictPort: true },
  preview: { host: '127.0.0.1', port: 5199, strictPort: true },
  build: {
    target: 'chrome83',
    cssTarget: 'chrome83',
    outDir: 'dist',
    // 沙箱环境禁止 node 侧删除目录；关闭清空，产物用哈希文件名避免互相覆盖
    emptyOutDir: false,
    assetsInlineLimit: 4096,
    sourcemap: false,
    /* 拆包不是为了「首屏更快」，是为了**能下载完**。
       实测这条链路（国内 → CF 边缘）对 900 KB 的单个响应会随机截断：
       连取三次主包，拿到的是 0 B / 37 KB / 377 KB，一次都没完整；
       而 95 KB 的 CSS 两次都完整。所以把大包拆成小块，
       每块都短到「一次就能传完」，比压缩率更要紧。
       分组按「谁会一起用」切，避免拆出几十个请求又互相等。 */
    rollupOptions: {
      output: {
        manualChunks: function (id: string) {
          const p = id.replace(/\\/g, '/');
          if (p.indexOf('/node_modules/') >= 0) return 'vendor';
          // 故事正文：184 KB 的纯文本，只有故事页用得上
          if (p.indexOf('/src/lib/story/tales/') >= 0) return 'tales';
          /* 共享层先切出来。页面和 App 都依赖它，如果不单独成块，
             Rollup 会因为「页面 ↔ App 互相引用」把两者合并成一个大块
             （第一次试拆时就出现了 `Circular chunk: app -> meal -> app`）。 */
          if (p.indexOf('/src/data/') >= 0) return 'core';
          if (p.indexOf('/src/lib/') >= 0) return 'core';
          if (p.indexOf('/src/ui/') >= 0) return 'core';
          // App.tsx 和页面放同一块：只被 main.tsx 引用，谁都不会反过来引用它
          if (p.indexOf('/src/App.tsx') >= 0) return 'pg-main';
          // 页面按区域分组：同一区域的人会连着看，组内一次加载就够
          if (p.indexOf('/src/pages/') >= 0) {
            // '/src/pages/' 是 11 个字符。按 12 切会把文件名首字母吃掉，
            // 于是所有比较都不成立、全部落回 'app' —— 拆了等于没拆
            const name = p.slice(p.indexOf('/src/pages/') + 11).replace(/\.tsx?$/, '').split('/')[0];
            if (name === 'Story' || name === 'Picture') return 'pg-story';
            if (name === 'Knowledge' || name === 'Metrics' || name === 'RedFlags' || name === 'News' || name === 'Sources') return 'pg-know';
            if (name === 'Meal' || name === 'Birth' || name === 'Nb' || name === 'NbSleep' || name === 'NbShift' || name === 'NbCare' || name === 'ReportWeek' || name === 'BirthCheckup' || name === 'BirthNanny') return 'pg-baby';
            if (name === 'Growth' || name === 'Name' || name === 'Pick' || name === 'Coop') return 'pg-tools';
            /* 其余页面（首页、记录、时间轴、我的、登录、建档…）也必须有归属：
               留在默认的 'app' 里，会和「App 引用页面、页面又引用这些页」形成环，
               Rollup 报 `app -> pg-x -> app` 后会把两块合并，等于拆了个寂寞。 */
            return 'pg-main';
          }
          return 'app';
        },
      },
    },
  },
  esbuild: {
    target: 'chrome83',
    legalComments: 'none',
  },
});
