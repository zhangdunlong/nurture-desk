/**
 * hash 路由里的查询串解析。
 *
 * 为什么不用 URLSearchParams：本项目路由是 `#/metrics?node=nt` 这种哈希内路径，
 * 页面拿到的只是 `?node=nt` 这一段。URLSearchParams 在 Chrome 83 可用，但为了
 * 与 compat-lint 的白名单保持一致（任何新 Web API 都要单独评估），这里用十行手写实现。
 * 只支持本项目实际用到的形态：k=v&k=v，值为空串时视为未提供。
 */
export function param(qs: string, key: string): string {
  const raw = qs.charAt(0) === '?' ? qs.slice(1) : qs;
  if (!raw) return '';
  const parts = raw.split('&');
  for (let i = 0; i < parts.length; i++) {
    const eq = parts[i].indexOf('=');
    const k = eq < 0 ? parts[i] : parts[i].slice(0, eq);
    if (k !== key) continue;
    const v = eq < 0 ? '' : parts[i].slice(eq + 1);
    try {
      return decodeURIComponent(v);
    } catch (e) {
      return v;
    }
  }
  return '';
}
