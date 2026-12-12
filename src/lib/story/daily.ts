/**
 * 「今晚讲这本」：按日期轮换。
 *
 * 为什么需要它：中文绘本库一共 40 本。源站（storybookscanada.ca）的中文列表
 * 就是 40 本 —— 抓取每天照跑，但抓下来还是那 40 本，不会自己变多。
 * 而列表一直是按字数排的同一屏，家长翻两次就会觉得「就这几本」，
 * 实际上库里有 40 本，只是从来没被端到眼前。
 *
 * 三条口径：
 *  1. **只由日期决定，不掺「讲没讲过」**。否则今晚讲完一本、标记一写，
 *     同一晚的推荐立刻换掉——用户会以为界面在乱跳。讲过的用角标提示，
 *     要不要换由人点「换一组」，不由算法替他决定。
 *  2. **一组三本，从库的三等分处各取一本**。长度和级别自然分散，
 *     不会出现「今晚三本都是 12 页」或者「三本都是两页的」。
 *  3. **相邻两天只错一位**，所以每本大约十三天轮到一次，
 *     不会连着两晚重复，也不会连着几晚都碰不到。
 *
 * 纯函数，不碰 localStorage 也不读时间——日期由调用方给，这样能单测。
 */

const DAY_MS = 86400000;

/** 日期 → 天序号。「2026-12-11」→ 20636 之类，只用来做轮换的起点。 */
export function dayNumber(day: string): number {
  const t = Date.parse(String(day || '').slice(0, 10) + 'T00:00:00Z');
  if (!isFinite(t)) return 0;
  return Math.floor(t / DAY_MS);
}

/**
 * 从库里按日期挑一组。
 *
 * @param list  库（顺序就是「全部绘本」里显示的顺序，调用方决定）
 * @param day   今天（YYYY-MM-DD）
 * @param skip  「换一组」点了第几次：同一天里往后挪几本，换完全天不变
 * @param want  想要几本，默认三本
 */
export function pickDaily<T>(list: T[], day: string, skip = 0, want = 3): T[] {
  const n = list.length;
  if (!n) return [];
  const k = Math.min(want, n);
  const off = (((dayNumber(day) + (skip | 0)) % n) + n) % n;
  /* 三等分的步长。40 本取 3 本 → 步长 13，正好铺开到库的首、中、尾。
     步长至少 1：库小的时候（比如 4 本取 3 本）floor 会算出 1，
     这时就是「从 off 开始连取三本」，仍然不重复。 */
  const step = Math.max(1, Math.floor(n / k));
  const out: T[] = [];
  for (let i = 0; i < k; i++) {
    const x = list[(off + i * step) % n];
    if (out.indexOf(x) < 0) out.push(x);
  }
  /* 步长取整后撞位（库小且 k 大）时按顺序补齐，补够为止 */
  for (let i = 0; out.length < k && i < n; i++) {
    const x = list[(off + i) % n];
    if (out.indexOf(x) < 0) out.push(x);
  }
  return out;
}
