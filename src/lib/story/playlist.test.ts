import { describe, expect, it } from 'vitest';
import {
  cleanPlan,
  defaultStoryStore,
  makePlan,
  makeStoryStore,
  planKeyOf,
  planScopeKey,
  prunePlan,
  CTX_KEY,
  PLAN_KEY,
  type StorageLike,
  type StoryPlan,
} from './playlist';

function fakeStorage(initial?: Record<string, string>): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = Object.assign({}, initial || {});
  return {
    data: data,
    getItem: function (k) {
      return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
    },
    setItem: function (k, v) {
      data[k] = v;
    },
  };
}

function brokenStorage(): StorageLike {
  return {
    getItem: function () {
      throw new Error('storage disabled');
    },
    setItem: function () {
      throw new Error('storage full');
    },
  };
}

function samplePlan(over?: Partial<StoryPlan>): StoryPlan {
  return Object.assign(
    {
      v: 1 as const,
      ids: ['p1-night-stop', 'p1-puddle-ferry', 'p1-quiet-bell'],
      cur: '',
      skipped: [],
      source: 'today' as const,
      ref: '',
      batch: 0,
    },
    over || {}
  );
}

describe('隔离键 planScopeKey', function () {
  const base = {
    phase: 'user',
    user: 'mama',
    household: 'h1',
    baby: 'b1',
    stage: 'P1',
    date: '2026-12-19',
  };

  it('身份、家庭、宝宝、分段、日期任一不同就分开', function () {
    const k = planScopeKey(base);
    expect(planScopeKey({ ...base, user: 'baba' })).not.toBe(k);
    expect(planScopeKey({ ...base, phase: 'local' })).not.toBe(k);
    expect(planScopeKey({ ...base, household: 'h2' })).not.toBe(k);
    expect(planScopeKey({ ...base, baby: 'b2' })).not.toBe(k);
    expect(planScopeKey({ ...base, stage: 'LONG' })).not.toBe(k);
    expect(planScopeKey({ ...base, date: '2026-12-20' })).not.toBe(k);
  });

  it('预览日期与真实今天分开（即使日期字符串相同）', function () {
    expect(planScopeKey({ ...base, preview: true })).not.toBe(planScopeKey({ ...base, preview: false }));
    expect(planScopeKey({ ...base, preview: true })).not.toBe(planScopeKey(base));
  });

  it('来源与系列 ref 进入故事单键', function () {
    const scope = planScopeKey(base);
    expect(planKeyOf(scope, 'today', '')).not.toBe(planKeyOf(scope, 'all', 'all'));
    expect(planKeyOf(scope, 'series', 'night-bus')).not.toBe(planKeyOf(scope, 'series', 'up-down'));
  });
});

describe('校验缓存 cleanPlan / prunePlan', function () {
  it('版本不对、结构坏掉、没有有效 ID 都丢弃', function () {
    expect(cleanPlan(null)).toBeNull();
    expect(cleanPlan({})).toBeNull();
    expect(cleanPlan({ v: 2, ids: ['a'] })).toBeNull();
    expect(cleanPlan({ v: 1, ids: [] })).toBeNull();
    expect(cleanPlan({ v: 1, ids: ['a', 3, '', 'a'] })?.ids).toEqual(['a']);
  });

  it('清理重复、无效的当前篇与跳过记录', function () {
    const cleaned = cleanPlan({
      v: 1,
      ids: ['a', 'b'],
      cur: 'zzz',
      skipped: ['a', 'nope', 'a'],
      source: 'bogus',
      ref: 12,
      batch: -3,
    });
    expect(cleaned).toEqual({
      v: 1,
      ids: ['a', 'b'],
      cur: '',
      skipped: ['a'],
      source: 'today',
      ref: '',
      batch: 0,
    });
  });

  it('丢弃失效 ID 后重算当前篇；全失效返回 null', function () {
    const p = samplePlan({ ids: ['ok', 'gone', 'installed'], cur: 'gone', skipped: ['gone', 'ok'] });
    const pruned = prunePlan(p, ['ok', 'installed']);
    expect(pruned?.ids).toEqual(['ok', 'installed']);
    expect(pruned?.cur).toBe('');
    expect(pruned?.skipped).toEqual(['ok']);
    expect(prunePlan(p, ['nope'])).toBeNull();
  });
});

describe('本机故事单存储 makeStoryStore', function () {
  it('写入后按同一 scope 读回，别的账号/宝宝/日期读不到', function () {
    const disk = fakeStorage();
    const store = makeStoryStore(function () {
      return disk;
    });
    const k = planKeyOf(planScopeKey({ phase: 'user', user: 'mama', household: 'h1', baby: 'b1', stage: 'P1', date: '2026-12-19' }), 'today', '');
    store.writePlan(k, samplePlan({ cur: 'p1-puddle-ferry', skipped: ['p1-quiet-bell'], batch: 2 }));
    const got = store.readPlan(k);
    expect(got).toEqual(samplePlan({ cur: 'p1-puddle-ferry', skipped: ['p1-quiet-bell'], batch: 2 }));
    const other = planKeyOf(planScopeKey({ phase: 'user', user: 'baba', household: 'h1', baby: 'b1', stage: 'P1', date: '2026-12-19' }), 'today', '');
    expect(store.readPlan(other)).toBeNull();
  });

  it('坏 JSON、旧版本缓存当成没有，不抛错', function () {
    const disk = fakeStorage({
      [PLAN_KEY]: '{not json',
    });
    const store = makeStoryStore(function () {
      return disk;
    });
    expect(store.readPlan('any')).toBeNull();
    disk.data[PLAN_KEY] = JSON.stringify({ v: 0, map: { any: samplePlan() } });
    expect(store.readPlan('any')).toBeNull();
  });

  it('读出来的缓存如果 ID 已失效，由 prunePlan 丢弃', function () {
    const disk = fakeStorage();
    const store = makeStoryStore(function () {
      return disk;
    });
    store.writePlan('k', samplePlan({ ids: ['old-1', 'p1-night-stop'] }));
    const raw = store.readPlan('k');
    expect(raw?.ids.length).toBe(2);
    expect(prunePlan(raw, ['p1-night-stop'])?.ids).toEqual(['p1-night-stop']);
  });

  it('存储不可用或写满时退回内存，本次会话照样能连读', function () {
    const store = makeStoryStore(function () {
      return brokenStorage();
    });
    const plan = samplePlan({ cur: 'p1-night-stop', batch: 1 });
    store.writePlan('k', plan);
    expect(store.readPlan('k')).toEqual(plan);
    store.writeCtx('scope', { id: 'p1-night-stop', source: 'today', ref: '' });
    expect(store.readCtx('scope')).toEqual({ id: 'p1-night-stop', source: 'today', ref: '' });
  });

  it('没有任何存储时也能用内存副本', function () {
    const store = makeStoryStore(function () {
      return null;
    });
    store.writePlan('k', samplePlan());
    expect(store.readPlan('k')?.ids.length).toBe(3);
  });

  it('存储里没有某 scope 的记录时，不会串读内存里别的 scope', function () {
    const disk = fakeStorage();
    const store = makeStoryStore(function () {
      return disk;
    });
    store.writePlan('k1', samplePlan());
    expect(store.readPlan('k2')).toBeNull();
  });

  it('上下文按 scope 隔离，换账号/宝宝不读上一位', function () {
    const disk = fakeStorage();
    const store = makeStoryStore(function () {
      return disk;
    });
    store.writeCtx('scope-a', { id: 'p1-night-stop', source: 'today', ref: '' });
    expect(store.readCtx('scope-a')?.id).toBe('p1-night-stop');
    expect(store.readCtx('scope-b')).toBeNull();
    expect(disk.data[CTX_KEY]).toBeTruthy();
  });

  it('removePlan 后读不到，写 ctx 的坏条目被忽略', function () {
    const disk = fakeStorage({ [CTX_KEY]: JSON.stringify({ v: 1, map: { s: { id: '', source: 'nope' } } }) });
    const store = makeStoryStore(function () {
      return disk;
    });
    expect(store.readCtx('s')).toBeNull();
    store.writePlan('k', samplePlan());
    store.removePlan('k');
    expect(store.readPlan('k')).toBeNull();
  });

  it('默认存储实例可读写，不抛错', function () {
    const key = 'unit-test-scope';
    defaultStoryStore.writePlan(key, samplePlan({ cur: 'p1-puddle-ferry' }));
    expect(defaultStoryStore.readPlan(key)?.cur).toBe('p1-puddle-ferry');
    defaultStoryStore.removePlan(key);
    expect(defaultStoryStore.readPlan(key)).toBeNull();
  });
});

describe('makePlan', function () {
  it('初始当前篇为空，表示还没开始；批次负数归零', function () {
    const p = makePlan(['a', 'b'], 'fav', 'x', -2);
    expect(p.cur).toBe('');
    expect(p.skipped).toEqual([]);
    expect(p.batch).toBe(0);
    expect(p.v).toBe(1);
  });
});
