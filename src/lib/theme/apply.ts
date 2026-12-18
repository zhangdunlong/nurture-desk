/**
 * 把主题写到 DOM 上：
 *  - 颜色/主色 → <html> 的内联 CSS 变量（覆盖 tokens.css 的 :root；默认主题全部移除，回落到 token）
 *  - 背景图 → --theme-img / --theme-scrim / --theme-blur / --theme-scale，配合 app.css 里
 *    body::before 的固定层铺满视口
 *  - 顺带更新 <meta name="theme-color"> 和 html 的底色，并镜像一份到 localStorage：
 *    下次打开页面在 React/IndexedDB 就绪前就能把主题先涂上，不会先闪一下默认暖白。
 */
import { cleanThemeScope, resolveTheme, type ThemeScope } from './core';

const CACHE_KEY = 'nd_theme_cache';

/** 会被主题覆盖的颜色变量（恢复默认时要逐个移除，否则残留上一套） */
const COLOR_VARS = [
  '--bg',
  '--bg-glow',
  '--primary',
  '--primary-press',
  '--primary-tint',
  '--accent',
  '--accent-soft',
  '--primary-rgb',
];

/** 背景图层相关变量 */
const LAYER_VARS = ['--theme-img', '--theme-scrim', '--theme-blur', '--theme-scale'];

export function readThemeCache(): ThemeScope {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    return cleanThemeScope(JSON.parse(raw));
  } catch (e) {
    return {};
  }
}

function writeThemeCache(scopeRaw: ThemeScope): void {
  /* 同步用的时间戳/修改人不进首屏缓存，缓存只留真正影响外观的字段 */
  const scope: ThemeScope = { ...scopeRaw };
  delete scope.updatedAt;
  delete scope.by;
  try {
    if (!Object.keys(scope).length) {
      window.localStorage.removeItem(CACHE_KEY);
      return;
    }
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(scope));
  } catch (e) {
    /* 存不下（多半是背景图把 localStorage 配额撑满）：退一步只记颜色与主色，
       背景图等 IndexedDB 读完再由 App 的 effect 补上，只是晚一拍，不会丢 */
    try {
      const noImg: ThemeScope = { ...scope };
      delete noImg.image;
      delete noImg.scrim;
      delete noImg.blur;
      if (Object.keys(noImg).length) window.localStorage.setItem(CACHE_KEY, JSON.stringify(noImg));
      else window.localStorage.removeItem(CACHE_KEY);
    } catch (e2) {
      /* 隐私模式下 localStorage 完全不可写：忽略，IndexedDB 那条路仍然生效 */
    }
  }
}

/** 应用一套主题到当前文档（幂等；传默认空对象即恢复 tokens.css 的默认外观） */
export function applyTheme(scopeRaw: ThemeScope): void {
  const scope = cleanThemeScope(scopeRaw);
  const r = resolveTheme(scope);
  const root = document.documentElement;
  let i = 0;
  for (i = 0; i < COLOR_VARS.length; i++) root.style.removeProperty(COLOR_VARS[i]);
  const keys = Object.keys(r.vars);
  for (i = 0; i < keys.length; i++) root.style.setProperty(keys[i], r.vars[keys[i]]);

  for (i = 0; i < LAYER_VARS.length; i++) root.style.removeProperty(LAYER_VARS[i]);
  if (r.image) {
    root.style.setProperty('--theme-img', 'url("' + r.image + '")');
    root.style.setProperty('--theme-scrim', 'rgba(255, 255, 255, ' + (r.scrim / 100).toFixed(2) + ')');
    root.style.setProperty('--theme-blur', r.blur + 'px');
    /* 模糊会把边角糊出透明边：按模糊半径放大一点铺出视口，避免四周露底 */
    root.style.setProperty('--theme-scale', String(1 + r.blur * 0.015));
    root.setAttribute('data-theme-img', '1');
  } else {
    root.removeAttribute('data-theme-img');
  }
  root.setAttribute('data-theme', r.hasCustom ? 'custom' : 'default');

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', r.bg);

  writeThemeCache(scope);
}

/** 首屏预涂：main.tsx 在渲染前同步调用，先用上次镜像的主题顶上 */
export function applyCachedTheme(): void {
  applyTheme(readThemeCache());
}
