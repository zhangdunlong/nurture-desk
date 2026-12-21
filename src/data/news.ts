/**
 * 母婴资讯：手机自己抓（2026-12-21 起，tools/news/collector.py 由服务端每 8 小时
 * 在进程内调一次并写 data/news.json），顺带保留 PC 推送通道（/api/news/ingest）。
 *
 * 这里刻意不做任何「改写」：标题、摘要、链接全部原样展示。
 * 摘要为空就是空 —— 不补写、不概括，读者点进原文自己判断。
 */

import { apiUrl } from './api';

export type NewsTier = 'official' | 'media' | 'vertical';

export type NewsItem = {
  id: string;
  title: string;
  url: string;
  sourceId: string;
  sourceName: string;
  sourceTier: NewsTier;
  sourceNote?: string;
  publishedAt: string;
  firstSeenAt?: string;
  summary?: string;
  category: string;
  tags?: string[];
  heat?: number;
  sourceCount?: number;
  alsoIn?: { sourceName: string; sourceTier: NewsTier; url: string; publishedAt: string }[];
};

export type NewsSourceStat = {
  id: string;
  name: string;
  tier: NewsTier;
  ok: boolean;
  count: number;
  error?: string;
};

export type NewsPayload = {
  format: string;
  generatedAt: string;
  windowDays?: number;
  items: NewsItem[];
  stats?: {
    raw?: number;
    kept?: number;
    events?: number;
    sources?: NewsSourceStat[];
  };
  /** 服务端抓取任务的状态。只有 /api/news 会带，本地缓存里没有。 */
  job?: {
    running: boolean;
    startedAt: string;
    lastError: string;
    lastAt?: string;
    lastTotal?: number;
  };
};

const CACHE_KEY = 'nd_news_cache';

/** 分类显示名。顺序即界面 chip 的顺序。 */
export const NEWS_CATS: [string, string][] = [
  ['all', '全部'],
  ['policy', '政策'],
  ['vaccine', '疫苗'],
  ['health', '疾病'],
  ['feeding', '喂养'],
  ['growth', '成长'],
  ['nutrition', '营养'],
  ['safety', '安全'],
  ['pregnancy', '孕产'],
  ['newborn', '新生儿'],
  ['other', '综合'],
];

export function catLabel(key: string): string {
  for (let i = 0; i < NEWS_CATS.length; i++) {
    if (NEWS_CATS[i][0] === key) return NEWS_CATS[i][1];
  }
  return '综合';
}

export const TIER_LABEL: Record<NewsTier, string> = {
  official: '官方',
  media: '媒体',
  vertical: '垂直',
};

const EMPTY: NewsPayload = { format: 'nurture-desk-news', generatedAt: '', items: [] };

function readCache(): NewsPayload | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as NewsPayload;
    if (!d || !Array.isArray(d.items)) return null;
    return d;
  } catch {
    return null;
  }
}

function writeCache(d: NewsPayload): void {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(d));
  } catch {
    // 配额满 / 隐私模式：只是没有离线缓存，不影响本次展示
  }
}

export interface NewsResult {
  payload: NewsPayload;
  /** 数据来自本地缓存（本次没连上服务端） */
  stale: boolean;
  error: string;
}

/**
 * 拉资讯。失败时退回上一次成功的缓存 —— 手机在电梯里、服务端重启，
 * 都不该让这一页变成空白。
 */
export async function fetchNews(token: string): Promise<NewsResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  try {
    const resp = await fetch(apiUrl('/api/news'), { method: 'GET', headers: headers, cache: 'no-store' });
    const ctype = resp.headers.get('Content-Type') || '';
    if (ctype.indexOf('json') < 0) {
      const c = readCache();
      return { payload: c || EMPTY, stale: true, error: 'no-server' };
    }
    if (resp.status === 401) {
      return { payload: readCache() || EMPTY, stale: true, error: 'unauthorized' };
    }
    if (!resp.ok) {
      const c = readCache();
      return { payload: c || EMPTY, stale: true, error: 'HTTP ' + resp.status };
    }
    const d = (await resp.json()) as NewsPayload;
    if (!d || !Array.isArray(d.items)) {
      const c = readCache();
      return { payload: c || EMPTY, stale: true, error: 'bad payload' };
    }
    writeCache(d);
    return { payload: d, stale: false, error: '' };
  } catch {
    const c = readCache();
    return { payload: c || EMPTY, stale: true, error: 'network' };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
}

/**
 * 手动触发一次抓取，等它跑完。
 *
 * 与 refreshPicture 同一套：服务端在后台线程里并发抓 12 个源（约 16 秒），
 * 接口立刻返回，所以这里每 3 秒问一次 /api/news，直到 job.running 变回 false。
 * 最多等两分钟 —— 再久就是真出问题了，别让按钮一直转。
 * 已经在抓（比如开机后的自动抓取）时服务端不会重复起，这里照样等它跑完。
 */
export async function refreshNews(
  token: string,
): Promise<{ ok: boolean; message: string; payload?: NewsPayload }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  try {
    const resp = await fetch(apiUrl('/api/news/refresh'), { method: 'POST', headers: headers, cache: 'no-store' });
    const d = (await resp.json()) as { ok?: boolean; error?: string };
    if (!resp.ok || d.ok === false) {
      return { ok: false, message: d.error || 'HTTP ' + resp.status };
    }
  } catch {
    return { ok: false, message: '网络不通' };
  }

  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    const r = await fetchNews(token);
    const job = r.payload.job;
    if (!job || !job.running) {
      if (job && job.lastError) {
        return { ok: false, message: '抓取失败（旧资讯还在）' + job.lastError, payload: r.payload };
      }
      return { ok: true, message: '抓到了，库内 ' + r.payload.items.length + ' 条', payload: r.payload };
    }
  }
  return { ok: false, message: '等了两分钟还没跑完，过一会儿再刷一次' };
}

/** 生成时间距今天数；用来提示「已经 N 天没更新了」。 */
export function daysSince(iso: string, today: string): number {
  if (!iso) return -1;
  const a = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a)) return -1;
  const ms = Date.parse(a + 'T00:00:00Z');
  const mt = Date.parse(today.slice(0, 10) + 'T00:00:00Z');
  if (isNaN(ms) || isNaN(mt)) return -1;
  return Math.round((mt - ms) / 86400000);
}
