/**
 * 手机桌面图标的应用内预览：直接用 gen_icons.py 输出的 144px 预览图
 * （src/assets/app-icons/<id>.webp），与桌面图标同一份渲染结果，避免手写 SVG 走样。
 * 六张图合计约几十 KB，构建时内联进分包（vite assetsInlineLimit 已调高）。
 * 图片是图标画面本身的固定配色，不跟随应用主题。
 */
import type { AppIconDef } from '../data/app-icon';
import artDefault from '../assets/app-icons/default.webp';
import artSakura from '../assets/app-icons/sakura.webp';
import artNight from '../assets/app-icons/night.webp';
import artMatcha from '../assets/app-icons/matcha.webp';
import artBook from '../assets/app-icons/book.webp';
import artSunrise from '../assets/app-icons/sunrise.webp';

/**
 * 在渲染时再取图：六张图内联在入口分包里，若在模块顶层建映射表，
 * 循环依赖下会在入口分包初始化前读到常量（TDZ 报错，首屏白屏）。
 */
function artSrc(id: AppIconDef['id']): string {
  if (id === 'sakura') return artSakura;
  if (id === 'night') return artNight;
  if (id === 'matcha') return artMatcha;
  if (id === 'book') return artBook;
  if (id === 'sunrise') return artSunrise;
  return artDefault;
}

export function AppIconArt({ icon }: { icon: AppIconDef }) {
  return <img src={artSrc(icon.id)} alt="" aria-hidden="true" draggable={false} />;
}
