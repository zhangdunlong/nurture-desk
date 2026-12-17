import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { applyCachedTheme } from './lib/theme/apply';
import { applyCachedBrand } from './lib/brand/apply';
import './styles/app.css';
import './styles/meal.css';
import './styles/nb.css';
import './styles/birth.css';
import './styles/preview.css';
import './styles/name.css';
import './styles/growth.css';
import './styles/account.css';
import './styles/news.css';
import './styles/story.css';
import './styles/fee.css';
import './styles/tour.css';
import './styles/babynow.css';
import './styles/theme.css';

const root = document.getElementById('root');
if (root) {
  /* 上次用过的主题（localStorage 镜像）：在 IndexedDB 异步读完之前先涂上，
     免得自定义背景色/背景图的用户每次刷新都先闪一下默认暖白。 */
  applyCachedTheme();
  /* 名称与图标（品牌）也先用上次镜像涂到标题与首屏骨架上，避免闪默认名。 */
  applyCachedBrand();
  /* 首屏加载器（scripts/boot-loader.mjs）会用 import() 载入这个入口，失败就换 URL 重来。
     浏览器不会把一个「加载失败」的模块记成成功，所以正常只会执行一次；
     但万一两次都执行到这儿，重复 createRoot 会在同一个容器上建两个根、把界面渲染两遍 ——
     宁可在这里留一个标记，第二次进来只重新 render。 */
  const w = window as unknown as { __root?: ReturnType<typeof createRoot> };
  const r = w.__root || (w.__root = createRoot(root));
  r.render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
