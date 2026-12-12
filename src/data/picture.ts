/**
 * 有声绘本：抓来的中文绘本，按页翻，每页带一段普通话朗读。
 *
 * 与 lib/story/tales 那批手写故事的分别：
 *   · 那批是「睡前故事」，一次念完，正文是我们自己写的，风格统一；
 *   · 这批是「绘本」，一页一句、配音频，正文与插画来自 African Storybook，
 *     CC BY-NC 4.0，**必须署名**，所以每条都带 author / illustrator /
 *     translator / reader，界面上要显示，不能只显示标题。
 *
 * 数据由服务端的 /api/stories 提供（抓取跑在手机自己的 chroot 里，
 * 见 tools/story/fetch.py），前端只读。断网时退回上一次的本地缓存 ——
 * 睡前熄灯那一刻正好没信号，是这一页最不能白屏的时候。
 */

import { apiUrl } from './api';
export type PicturePage = { n: number; text: string; audio: string };

export type PictureCredits = {
  author?: string;
  illustrator?: string;
  translator?: string;
  reader?: string;
};

export type PictureStory = {
  id: string;
  sid: string;
  title: string;
  /** 1–5，源站的阅读级别，越小越短 */
  level: number;
  pages: PicturePage[];
  chars: number;
  credits: PictureCredits;
  url: string;
  /**
   * 出处。sc = Storybooks Canada 原版（每页有真人朗读）；
   * asb = 我们译自 African Storybook 的（没有录音，家长念）。
   * 缺省当 sc，兼容旧缓存。
   */
  src?: 'sc' | 'asb';
};

export type PictureSource = {
  name: string;
  url: string;
  lang: string;
  langName: string;
  license: string;
  licenseUrl: string;
  note: string;
};

export type PicturePayload = {
  format: string;
  schemaVersion: number;
  generatedAt: string;
  source: PictureSource;
  /** 这库其实有两个出处：原版 40 本 + 译文若干本。老的缓存里没有这个字段。 */
  sources?: { name: string; url: string; license: string; note: string }[];
  stories: PictureStory[];
  stats?: { total?: number; failed?: number; chars?: number; audio?: number; translated?: number };
  /** 服务端抓取任务的状态。只有 /api/stories 会带，本地缓存里没有。 */
  job?: { running: boolean; startedAt: string; lastError: string };
};

/** 这一本有没有录音。译文绘本一律没有，界面据此说「家长念」。 */
export function hasAudio(s: PictureStory): boolean {
  return s.pages.some(function (p) {
    return !!p.audio;
  });
}

const CACHE_KEY = 'nd_picture_cache';

const EMPTY: PicturePayload = {
  format: 'nurture-desk-stories',
  schemaVersion: 1,
  generatedAt: '',
  source: {
    name: 'Storybooks Canada',
    url: 'https://storybookscanada.ca/stories/zh/',
    lang: 'zh',
    langName: '中文（普通话）',
    license: 'CC BY-NC 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-nc/4.0/',
    note: '',
  },
  stories: [],
};

/**
 * 级别标签。不写「Level 1」——家长不认这个分级，写清「一页一句」更直接。
 * 源站的 1–5 级和我们自己的年龄段不是一回事，所以不硬套「0–6 个月」，
 * 只说篇幅，让家长自己按孩子的耐心挑。
 */
export const PICTURE_LEVELS: [number, string][] = [
  [1, '一页一句'],
  [2, '几句话'],
  [3, '完整故事'],
  [4, '长故事'],
  [5, '长篇'],
];

export function levelLabel(level: number): string {
  for (let i = 0; i < PICTURE_LEVELS.length; i++) {
    if (PICTURE_LEVELS[i][0] === level) return PICTURE_LEVELS[i][1];
  }
  return '绘本';
}

/** 署名行。源站要求署名，缺一项就不显示那一项，不写「佚名」占位。 */
export function creditLine(c: PictureCredits): string {
  const out: string[] = [];
  if (c.author) out.push('文 ' + c.author);
  if (c.illustrator) out.push('图 ' + c.illustrator);
  if (c.translator) out.push('译 ' + c.translator);
  if (c.reader) out.push('读 ' + c.reader);
  return out.join(' · ');
}

function readCache(): PicturePayload | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as PicturePayload;
    if (!d || !Array.isArray(d.stories)) return null;
    return d;
  } catch {
    return null;
  }
}

function writeCache(d: PicturePayload): void {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(d));
  } catch {
    // 配额满 / 隐私模式：只是没有离线缓存，不影响本次展示
  }
}

/**
 * 同步读缓存，不联网。
 * 给「常讲」页用：那里要在一屏里同时列出两类收藏，不能为了一个区块再发一次请求。
 * 没缓存过就返回 null，调用方自己当空处理。
 */
export function pictureCache(): PicturePayload | null {
  return readCache();
}

export interface PictureResult {
  payload: PicturePayload;
  /** 数据来自本地缓存（本次没连上服务端） */
  stale: boolean;
  error: string;
}

/**
 * 拉绘本库。与 news.ts 同一套退路：连不上就用缓存，
 * 缓存也没有就给空库，界面自己说明「还没同步过」。
 */
export async function fetchPicture(token: string): Promise<PictureResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  try {
    const resp = await fetch(apiUrl('/api/stories'), { method: 'GET', headers: headers, cache: 'no-store' });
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
    const d = (await resp.json()) as PicturePayload;
    if (!d || !Array.isArray(d.stories)) {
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
 * 服务端是后台线程跑的（一次串行取四十来个页面，约一分钟），接口立刻返回，
 * 所以这里要轮询：每 3 秒问一次 /api/stories，直到 job.running 变回 false。
 * 最多等两分钟 —— 再久就是真出问题了，别让按钮一直转。
 */
export async function refreshPicture(
  token: string,
): Promise<{ ok: boolean; message: string; payload?: PicturePayload }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  try {
    const resp = await fetch(apiUrl('/api/stories/refresh'), { method: 'POST', headers: headers, cache: 'no-store' });
    const d = (await resp.json()) as { ok?: boolean; error?: string };
    if (!resp.ok || d.ok === false) {
      return { ok: false, message: d.error || 'HTTP ' + resp.status };
    }
  } catch {
    return { ok: false, message: '网络不通' };
  }

  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    const r = await fetchPicture(token);
    const job = r.payload.job;
    if (!job || !job.running) {
      if (job && job.lastError) return { ok: false, message: job.lastError, payload: r.payload };
      return { ok: true, message: '抓到 ' + r.payload.stories.length + ' 本', payload: r.payload };
    }
  }
  return { ok: false, message: '等了两分钟还没跑完，过一会儿再刷一次' };
}
