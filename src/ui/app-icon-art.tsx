/**
 * 手机桌面图标的矢量预览：与 tools/icons/gen_icons.py 同一套设计坐标
 * （1024×1024：圆角方块渐变底 + 白色爱心 + 穿心心跳折线）。
 * 颜色是图标画面本身的固定配色，不跟随应用主题。
 */
import type { AppIconDef } from '../data/app-icon';

/* 心形轮廓：6 段三次贝塞尔，与 gen_icons.py 的 HEART_SEGS 一一对应 */
const HEART_PATH =
  'M512 800 C512 800 210 612 210 390 C210 286 296 216 388 216 C444 216 489 246 512 302 ' +
  'C535 246 580 216 636 216 C728 216 814 286 814 390 C814 612 512 800 512 800 Z';

/* 心跳折线：基线 → 小上 → 深谷 → 高峰 → 回基线 */
const ECG_POINTS = '322,516 424,516 460,458 504,588 542,444 578,516 702,516';

export function AppIconArt({ icon, uid }: { icon: AppIconDef; uid: string }) {
  const bgId = 'nd-icon-bg-' + uid;
  const lineId = 'nd-icon-ecg-' + uid;
  return (
    <svg viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="1024" y2="1024" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={icon.bg[0]} />
          <stop offset="0.52" stopColor={icon.bg[1]} />
          <stop offset="1" stopColor={icon.bg[2]} />
        </linearGradient>
        <linearGradient id={lineId} x1="322" y1="0" x2="702" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={icon.line[0]} />
          <stop offset="1" stopColor={icon.line[1]} />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="226" fill={'url(#' + bgId + ')'} />
      <path d={HEART_PATH} fill={icon.heart} />
      <polyline
        points={ECG_POINTS}
        fill="none"
        stroke={'url(#' + lineId + ')'}
        strokeWidth="40"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
