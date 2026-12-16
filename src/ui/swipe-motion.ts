/**
 * 侧滑操作行的运动数学（纯函数，单测覆盖）。
 *
 * 参数取自 Stringers 的 swipe-to-action-spring-row（SwiftUI
 * `.spring(response:dampingFraction:)` 的解析式阶跃响应）：
 *   - 拉开：response 0.40s、damping 0.86
 *   - 回位：response 0.36s、damping 0.80（合上要快一点、收得干脆）
 *   - 跟手到露出宽度为止；再拉是橡皮筋（超出部分 ×0.5），往回推只剩 ×0.15
 *
 * 为什么不用 CSS transition 模拟弹簧：弹簧要过冲再收回来，cubic-bezier 写不出
 * 越界反弹；而且手指停在半路又拖回去时 CSS 没法从「当前位置」接着弹。
 * 这里由 rAF 逐帧采样解析式，任何时候打断都能从当前位置续上。
 */
export type SpringParams = { response: number; damping: number };

export const SPRING_OPEN: SpringParams = { response: 0.4, damping: 0.86 };
export const SPRING_CLOSE: SpringParams = { response: 0.36, damping: 0.8 };

/** 欠阻尼弹簧在 t 秒时的阶跃响应：0 → 1，带过冲 */
export function springAt(t: number, p: SpringParams): number {
  if (!(t > 0)) return 0;
  const w0 = (2 * Math.PI) / p.response;
  const z = Math.min(Math.max(p.damping, 0.01), 0.999);
  const wd = w0 * Math.sqrt(1 - z * z);
  const env = Math.exp(-z * w0 * t);
  return 1 - env * (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t));
}

/** 松手判定用的「按当前速度再滑这么久会到哪」（毫秒） */
export const VELOCITY_LEAD_MS = 120;

/**
 * 橡皮筋：x 是「想拉开多少」。
 *   - 往回推（x<0）：只在 0.15 的比例上跟手，推不了多远
 *   - 0..open：1:1 跟手
 *   - 超出 open：超出部分只跟 0.5 —— 拉得动，但越拉越沉
 */
export function rubberAt(x: number, open: number): number {
  if (x < 0) return x * 0.15;
  if (x <= open) return x;
  return open + (x - open) * 0.5;
}

/**
 * 松手后是开着还是合上：看松手位置 + 速度投影，过半才开。
 * v 的单位是 px/ms，正数=继续拉开（手指向左）。
 *   - 慢慢拖过一半松手 → 开
 *   - 只拖了一小段但甩得快 → 也算开（速度投影补上）
 *   - 拖到一半不到、手也停了 → 合上
 */
export function releaseOpens(reveal: number, v: number, open: number): boolean {
  if (!(open > 0)) return false;
  return reveal + v * VELOCITY_LEAD_MS > open / 2;
}
