/**
 * 长按蓄力确认的时间数学（纯函数，方便单测）。
 *
 * 参考 Stringers 的 hold-to-confirm-fill-button：按住时进度条匀速走满，
 * 松手就清零 —— 这里不抄它的胶水层，只留「时间 → 进度」这一步，
 * 好让按满/没按满的判定在单测里可以穷举。
 */

/** 0..1 的进度；负数/NaN 当 0，按满当 1。holdMs 配错（≤0）视为立刻完成。 */
export function holdProgress(elapsedMs: number, holdMs: number): number {
  if (!(holdMs > 0)) return 1;
  if (!(elapsedMs > 0)) return 0;
  const p = elapsedMs / holdMs;
  return p >= 1 ? 1 : p;
}

/** 按满没有。单独给一个名字，调用处读起来比 `holdProgress(...) >= 1` 清楚。 */
export function holdDone(elapsedMs: number, holdMs: number): boolean {
  return holdProgress(elapsedMs, holdMs) >= 1;
}
