import { todayYMD } from './date';

/**
 * 「今天」是哪一天，是会变的。
 *
 * 起因是一张截图：故事页写着「换的第 2 批 / 本段 6 篇 / 2 批」，三篇和昨天一模一样。
 * 排查下来不是轮换算法的问题，而是 **这个页面从昨天起就一直开着**：
 * 手机上切到后台、锁屏，都不算关掉页面，回来时 React 不会重新挂载，
 * `state.today` 还是昨天那个字符串 —— 于是「今天这三篇」永远等于「昨天那三篇」，
 * 「换一批」的偏移也还停在昨天的位置。
 *
 * 原来的代码只在 `initStore()`（页面加载）时算一次，注释里甚至写了
 * 「应用可能跨零点仍开着」，但那句话只在一个条件下成立：用户真的重新加载了页面。
 *
 * 所以除了启动时算一次，还要在**回到前台**时和**每分钟**各查一次日期。
 * 抽成独立文件是为了能单测：真正容易出错的不是「怎么算今天」，而是「什么时候重算」。
 */

/** 日期真的翻页了吗。只认日期本身，不认时间 —— 同一天里跑一百次都不该重算。 */
export function dayRolled(last: string, now: string): boolean {
  return !!now && now !== last;
}

/** 返回解绑函数；没有 DOM（单测、服务端）时是空操作 */
export function watchDay(onChange: (ymd: string) => void): () => void {
  let last = todayYMD();
  function tick(): void {
    const now = todayYMD();
    if (!dayRolled(last, now)) return;
    last = now;
    onChange(now);
  }
  if (typeof document === 'undefined') return function () {};
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('focus', tick);
  // 用户可能一直盯着屏幕不切走（比如念故事），所以再加一个低频轮询
  const timer = setInterval(tick, 60 * 1000);
  return function () {
    document.removeEventListener('visibilitychange', tick);
    window.removeEventListener('focus', tick);
    clearInterval(timer);
  };
}
