/**
 * 开源仓库地址 —— 全站唯一出口。
 *
 * 真实值走构建期注入（VITE_REPO_URL，见 .env.production 与 .env.example），
 * 仓库里只留空字符串。原因和域名那条一样：地址里带着账号名，
 * 「开源出去的那份不该带任何个人标识」。
 *
 * 留空就**不显示**入口。指到一个 404，比不显示更糟 ——
 * 那会让访客以为项目已经没人维护了。
 */
export const REPO_URL: string = (import.meta.env.VITE_REPO_URL as string | undefined) || '';

/** 把仓库地址缩写成人能读的一段：github.com/owner/repo */
export function repoShort(url: string): string {
  const m = /^https?:\/\/([^/]+)\/([^/]+)\/([^/#?]+)/.exec(url);
  if (!m) return url;
  return m[1].replace(/^www\./, '') + '/' + m[2] + '/' + m[3].replace(/\.git$/, '');
}
