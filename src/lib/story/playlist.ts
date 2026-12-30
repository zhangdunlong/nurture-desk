/**
 * 本机故事单：有版本、可校验、按身份/家庭/宝宝/分段/本地日期隔离。
 *
 * 只存必要字段：有序故事 ID、当前篇、跳过记录、来源与批次进度。
 * 不上传、不进同步；真实讲述记录仍走 store 的 story_told 事件。
 * 存储不可用（隐私模式、配额满）时退回内存，本次会话内仍可连读。
 * 预览日期的故事单带 p: 前缀，与真实今天的 r: 分开，互不污染。
 */
import type { Story } from './core';
import type { Told } from './marks';

/** 来源：今日故事单 / 本周固定篇 / 全部 / 收藏 / 常讲 / 系列 / 裸深链 */
export type StorySource = 'today' | 'week' | 'all' | 'fav' | 'mine' | 'series' | 'bare';

export interface StoryPlan {
  v: 1;
  /** 有序故事 ID（同一轮内不重复） */
  ids: string[];
  /** 当前篇（空串 = 还没开始） */
  cur: string;
  /** 跳过、不记已讲的篇目（仍在 ids 里，可回列表捡回来） */
  skipped: string[];
  /** 来源：今日故事单 / 本周固定篇 / 全部 / 收藏 / 常讲 / 系列 / 裸深链 */
  source: StorySource;
  /** 系列 key 等必要来源标识 */
  ref: string;
  /** 换一批的批次进度 */
  batch: number;
}

export interface StoryCtx {
  id: string;
  source: StorySource;
  ref: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PLAN_KEY = 'nd_story_plan_v1';
export const CTX_KEY = 'nd_story_ctx_v1';
export const PLAN_VERSION = 1;

const SOURCES: StorySource[] = ['today', 'week', 'all', 'fav', 'mine', 'series', 'bare'];

function isSource(x: unknown): x is StorySource {
  return typeof x === 'string' && SOURCES.indexOf(x as StorySource) >= 0;
}

export interface ScopeInput {
  phase: string;
  user?: string;
  household?: string;
  baby?: string;
  stage: string;
  /** 展示日期（可能是预览日期） */
  date: string;
  /** 是否在预览日期下：与真实今天分开存 */
  preview?: boolean;
}

/** 隔离键：身份 + 家庭 + 宝宝 + 分段 + 本地日期（预览单独标记） */
export function planScopeKey(input: ScopeInput): string {
  const parts = [
    's1',
    input.phase || '',
    input.user || '',
    input.household || '',
    input.baby || '',
    input.stage || '',
    (input.preview ? 'p:' : 'r:') + (input.date || ''),
  ];
  return parts
    .map(function (x) {
      return encodeURIComponent(String(x));
    })
    .join('~');
}

export function planKeyOf(scope: string, source: StorySource, ref?: string): string {
  return scope + '~' + source + '~' + encodeURIComponent(ref || '');
}

/** 校验并清理一份故事单；版本不对、字段缺失直接丢弃 */
export function cleanPlan(raw: unknown): StoryPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== PLAN_VERSION) return null;
  if (!Array.isArray(r.ids)) return null;
  const ids: string[] = [];
  const seen: Record<string, true> = {};
  r.ids.forEach(function (x) {
    if (typeof x !== 'string') return;
    const id = x.trim();
    if (!id || seen[id]) return;
    seen[id] = true;
    ids.push(id);
  });
  if (!ids.length) return null;
  const cur = typeof r.cur === 'string' && seen[r.cur] ? r.cur : '';
  const skipped: string[] = [];
  if (Array.isArray(r.skipped)) {
    r.skipped.forEach(function (x) {
      if (typeof x === 'string' && seen[x] && skipped.indexOf(x) < 0) skipped.push(x);
    });
  }
  const source = isSource(r.source) ? r.source : 'today';
  const ref = typeof r.ref === 'string' ? r.ref : '';
  const batch = typeof r.batch === 'number' && isFinite(r.batch) && r.batch >= 0 ? Math.floor(r.batch) : 0;
  return { v: PLAN_VERSION, ids: ids, cur: cur, skipped: skipped, source: source, ref: ref, batch: batch };
}

/** 丢弃已经失效的 ID（改版删篇、手改缓存等），当前篇或跳过篇失效时一并清掉 */
export function prunePlan(plan: StoryPlan | null, validIds: string[]): StoryPlan | null {
  if (!plan) return null;
  const valid: Record<string, true> = {};
  validIds.forEach(function (id) {
    valid[id] = true;
  });
  const ids = plan.ids.filter(function (id) {
    return !!valid[id];
  });
  if (!ids.length) return null;
  return {
    v: PLAN_VERSION,
    ids: ids,
    cur: plan.cur && valid[plan.cur] ? plan.cur : '',
    skipped: plan.skipped.filter(function (id) {
      return !!valid[id];
    }),
    source: plan.source,
    ref: plan.ref,
    batch: plan.batch,
  };
}

function cleanCtx(raw: unknown): StoryCtx | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (!isSource(r.source)) return null;
  return { id: r.id, source: r.source, ref: typeof r.ref === 'string' ? r.ref : '' };
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

export interface StoryStore {
  readPlan(key: string): StoryPlan | null;
  writePlan(key: string, plan: StoryPlan): void;
  removePlan(key: string): void;
  readCtx(scope: string): StoryCtx | null;
  writeCtx(scope: string, ctx: StoryCtx): void;
}

/**
 * 建一个故事单存储。storage 传 null 或读写抛错时自动退回内存副本；
 * 每次读写都校验结构与版本，坏缓存当成没有，不阻塞进入故事页。
 */
export function makeStoryStore(getStorage: () => StorageLike | null): StoryStore {
  const memPlans: Record<string, StoryPlan> = {};
  const memCtx: Record<string, StoryCtx> = {};

  function safeRead(key: string): Record<string, unknown> | null {
    try {
      const st = getStorage();
      if (!st) return null;
      const doc = parseJson(st.getItem(key));
      if (!doc || typeof doc !== 'object') return null;
      const r = doc as Record<string, unknown>;
      if (r.v !== PLAN_VERSION) return null;
      const map = r.map;
      return map && typeof map === 'object' ? (map as Record<string, unknown>) : null;
    } catch (e) {
      return null;
    }
  }

  function safeWrite(key: string, map: Record<string, unknown>): void {
    try {
      const st = getStorage();
      if (!st) return;
      st.setItem(key, JSON.stringify({ v: PLAN_VERSION, map: map }));
    } catch (e) {
      /* 写不进去就只留内存：本会话仍能正常连读，不打断讲述 */
    }
  }

  return {
    readPlan(key: string): StoryPlan | null {
      const map = safeRead(PLAN_KEY);
      const fromDisk = map ? cleanPlan(map[key]) : null;
      if (fromDisk) return fromDisk;
      const fromMem = cleanPlan(memPlans[key]);
      return fromMem || null;
    },
    writePlan(key: string, plan: StoryPlan): void {
      const clean = cleanPlan(plan);
      if (!clean) return;
      memPlans[key] = clean;
      const map = Object.assign({}, safeRead(PLAN_KEY) || {});
      map[key] = clean;
      safeWrite(PLAN_KEY, map);
    },
    removePlan(key: string): void {
      delete memPlans[key];
      const map = Object.assign({}, safeRead(PLAN_KEY) || {});
      if (map[key]) {
        delete map[key];
        safeWrite(PLAN_KEY, map);
      }
    },
    readCtx(scope: string): StoryCtx | null {
      const map = safeRead(CTX_KEY);
      const fromDisk = map ? cleanCtx(map[scope]) : null;
      if (fromDisk) return fromDisk;
      return cleanCtx(memCtx[scope]) || null;
    },
    writeCtx(scope: string, ctx: StoryCtx): void {
      const clean = cleanCtx(ctx);
      if (!clean) return;
      memCtx[scope] = clean;
      const map = Object.assign({}, safeRead(CTX_KEY) || {});
      map[scope] = clean;
      safeWrite(CTX_KEY, map);
    },
  };
}

/** 默认存储：localStorage 不可用时自动退回内存 */
export const defaultStoryStore: StoryStore = makeStoryStore(function () {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch (e) {
    return null;
  }
});

/** 判断一份故事单里的故事是否都属于当前池子（用于展示前丢弃失效 ID） */
export function planIdsOf(stories: Story[]): string[] {
  return stories.map(function (st) {
    return st.id;
  });
}

export function makePlan(ids: string[], source: StorySource, ref?: string, batch?: number): StoryPlan {
  return {
    v: PLAN_VERSION,
    ids: ids.slice(),
    cur: '',
    skipped: [],
    source: source,
    ref: ref || '',
    batch: typeof batch === 'number' && batch >= 0 ? batch : 0,
  };
}

export type { Told };
