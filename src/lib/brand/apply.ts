/**
 * 把名称与图标写到 DOM 上：
 *  - 浏览器标签标题（document.title）
 *  - 首屏骨架里的品牌块（.boot__mark / .boot__title），React 挂载前就换成自定义
 *  - 同步一份到 localStorage：下次打开在 IndexedDB 读完前先按上次的涂上，不闪默认名。
 *
 * 正文里的品牌（侧栏、登录页、介绍页、分享文案）由 React 组件读 store 渲染，不走这里。
 */
import { brandDocumentTitle, cleanBrandScope, resolveBrand, type BrandScope } from './core';

const CACHE_KEY = 'nd_brand_cache';

export function readBrandCache(): BrandScope {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    return cleanBrandScope(JSON.parse(raw));
  } catch (e) {
    return {};
  }
}

function writeBrandCache(scope: BrandScope): void {
  try {
    if (!Object.keys(scope).length) {
      window.localStorage.removeItem(CACHE_KEY);
      return;
    }
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(scope));
  } catch (e) {
    /* 隐私模式下 localStorage 不可写：忽略，IndexedDB 那条路仍然生效 */
  }
}

/** 只改浏览器标题（登录页/介绍页也受用） */
export function applyBrandTitle(scopeRaw: BrandScope): void {
  const title = brandDocumentTitle(scopeRaw);
  if (document.title !== title) document.title = title;
}

/** 把首屏骨架里的品牌块换成当前名称/图标（只在骨架还在 DOM 里时有效） */
export function paintBootBrand(scopeRaw: BrandScope): void {
  const r = resolveBrand(scopeRaw);
  const mark = document.querySelector('.boot__mark') as HTMLElement | null;
  const name = document.querySelector('.boot__title') as HTMLElement | null;
  if (name) name.textContent = r.name;
  if (mark) {
    if (r.image) {
      mark.textContent = '';
      mark.classList.add('boot__mark--img');
      mark.style.backgroundImage = 'url("' + r.image + '")';
      mark.style.backgroundSize = 'cover';
      mark.style.backgroundPosition = 'center center';
    } else {
      mark.classList.remove('boot__mark--img');
      mark.style.backgroundImage = '';
      mark.textContent = '育';
    }
  }
}

/** 应用一套品牌设置到当前文档（幂等；传默认空对象即恢复默认名称与「育」字块） */
export function applyBrand(scopeRaw: BrandScope): void {
  const scope = cleanBrandScope(scopeRaw);
  applyBrandTitle(scope);
  paintBootBrand(scope);
  writeBrandCache(scope);
}

/** 首屏预涂：main.tsx 在渲染前同步调用，先用上次镜像的名称/图标顶上 */
export function applyCachedBrand(): void {
  applyBrand(readBrandCache());
}
