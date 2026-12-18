import { describe, expect, it } from 'vitest';
import {
  RECENT_MAX,
  adoptLocalRecent,
  applyRecent,
  cleanRecent,
  clearRecentOf,
  emptyRecent,
  homeKeyOfModule,
  moduleIdOfPath,
  recentHomeKeys,
  recentScopeOf,
  recentUserKey,
  setRecentFirstDoc,
  visitRecent,
  type RecentDoc,
} from './recent';

describe('最近使用：路径与首页归类', function () {
  it('从路由反查入口 id（最长前缀，固定底栏主栏目与首页不记；孕期记录/知识库已可配置）', function () {
    expect(moduleIdOfPath('/')).toBe('');
    expect(moduleIdOfPath('/log')).toBe('log');
    expect(moduleIdOfPath('/timeline')).toBe('');
    expect(moduleIdOfPath('/func')).toBe('');
    expect(moduleIdOfPath('/me')).toBe('');
    expect(moduleIdOfPath('/knowledge')).toBe('knowledge');
    expect(moduleIdOfPath('/nb')).toBe('nb');
    expect(moduleIdOfPath('/nb/feed')).toBe('nb-feed');
    expect(moduleIdOfPath('/nb/feed?x=1')).toBe('nb-feed');
    expect(moduleIdOfPath('/growth/chart')).toBe('growth-chart');
    expect(moduleIdOfPath('/birth/nanny')).toBe('birth-nanny');
    expect(moduleIdOfPath('/meal/dish/m1')).toBe('meal');
    expect(moduleIdOfPath('/story/all')).toBe('story-all');
    expect(moduleIdOfPath('/story/sc-001')).toBe('story');
    expect(moduleIdOfPath('/story/picture/0087')).toBe('story-picture');
    expect(moduleIdOfPath('/tour')).toBe('tour');
    expect(moduleIdOfPath('/login')).toBe('');
    expect(moduleIdOfPath('/unknown/deep')).toBe('');
  });

  it('子页归到所属首页入口（首页排序用）', function () {
    expect(homeKeyOfModule('nb-feed')).toBe('nb');
    expect(homeKeyOfModule('nb')).toBe('nb');
    expect(homeKeyOfModule('story-all')).toBe('story');
    expect(homeKeyOfModule('story-picture')).toBe('story');
    expect(homeKeyOfModule('meal-plan')).toBe('meal');
    expect(homeKeyOfModule('birth-log')).toBe('birth');
    expect(homeKeyOfModule('birth-nanny')).toBe('birth-nanny');
    expect(homeKeyOfModule('birth-checkup')).toBe('birth-checkup');
    expect(homeKeyOfModule('growth-vac')).toBe('growth');
    expect(homeKeyOfModule('tour')).toBe('');
    expect(homeKeyOfModule('news')).toBe('');
    expect(homeKeyOfModule('nope')).toBe('');
  });

  it('最近列表换算成首页 key：去重并保持最近顺序', function () {
    expect(recentHomeKeys(['story-all', 'tour', 'nb-feed', 'story', 'growth-chart', 'nb-sleep'])).toEqual([
      'story',
      'nb',
      'growth',
    ]);
    expect(recentHomeKeys([])).toEqual([]);
  });
});

describe('最近使用：清洗与记录', function () {
  it('清洗掉未知/固定底栏/重复项并截断到上限', function () {
    const long: string[] = [];
    for (let i = 0; i < RECENT_MAX + 5; i++) long.push('nb-feed');
    expect(cleanRecent({ users: { u: { ids: ['nb', 'log', 'nope', 'nb-feed', 'nb', 3, null], first: true } } })).toEqual({
      users: { u: { ids: ['nb', 'log', 'nb-feed'], first: true } },
    });
    expect(cleanRecent({ users: { u: { ids: long } } }).users.u.ids).toEqual(['nb-feed']);
    const many: string[] = [];
    ['nb', 'nb-feed', 'nb-sleep', 'nb-diaper', 'nb-growth', 'nb-care', 'nb-check', 'nb-shift', 'nb-plan', 'nb-know', 'meal', 'meal-plan', 'meal-list', 'story', 'story-all'].forEach(function (id) {
      many.push(id);
    });
    const cleaned = cleanRecent({ users: { u: { ids: many } } });
    expect(cleaned.users.u.ids.length).toBe(RECENT_MAX);
    expect(cleaned.users.u.ids[0]).toBe('nb');
  });

  it('坏数据/空值返回空文档', function () {
    expect(cleanRecent(null)).toEqual({ users: {} });
    expect(cleanRecent('x')).toEqual({ users: {} });
    expect(cleanRecent({ users: { u: { ids: [], first: false } } })).toEqual({ users: {} });
    expect(cleanRecent({ users: { u: { ids: [], first: true } } })).toEqual({ users: { u: { ids: [], first: true } } });
  });

  it('记一次访问：置顶、去重、保留开关与其他账号；已在首位返回原引用', function () {
    let doc: RecentDoc = emptyRecent();
    doc = visitRecent(doc, 'mama', 'nb-feed');
    doc = visitRecent(doc, 'mama', 'story');
    expect(recentScopeOf(doc, 'mama').ids).toEqual(['story', 'nb-feed']);
    doc = visitRecent(doc, 'mama', 'nb-feed');
    expect(recentScopeOf(doc, 'mama').ids).toEqual(['nb-feed', 'story']);
    const same = visitRecent(doc, 'mama', 'nb-feed');
    expect(same).toBe(doc);
    const bad = visitRecent(doc, 'mama', 'nope');
    expect(bad).toBe(doc);
    const locked = visitRecent(doc, 'mama', 'home');
    expect(locked).toBe(doc);
    doc = setRecentFirstDoc(doc, 'mama', true);
    doc = visitRecent(doc, 'mama', 'meal');
    expect(recentScopeOf(doc, 'mama').first).toBe(true);
    doc = visitRecent(doc, 'baba', 'growth');
    expect(recentScopeOf(doc, 'mama').ids).toEqual(['meal', 'nb-feed', 'story']);
    expect(recentScopeOf(doc, 'baba').ids).toEqual(['growth']);
    expect(recentScopeOf(doc, 'baba').first).toBe(undefined);
  });

  it('最多记 RECENT_MAX 条，最老的被挤掉', function () {
    let doc: RecentDoc = emptyRecent();
    const ids = ['nb', 'nb-feed', 'nb-sleep', 'nb-diaper', 'nb-growth', 'nb-care', 'nb-check', 'nb-shift', 'nb-plan', 'nb-know', 'meal', 'meal-plan', 'meal-list', 'story'];
    ids.forEach(function (id) {
      doc = visitRecent(doc, 'mama', id);
    });
    const list = recentScopeOf(doc, 'mama').ids;
    expect(list.length).toBe(RECENT_MAX);
    expect(list[0]).toBe('story');
    expect(list.indexOf('nb')).toBe(-1);
  });

  it('未登录用 _local 键；登录后仅在该账号还没有记录时接过去', function () {
    expect(recentUserKey(null)).toBe('_local');
    expect(recentUserKey('mama')).toBe('mama');
    let doc: RecentDoc = emptyRecent();
    doc = visitRecent(doc, '_local', 'nb-feed');
    doc = visitRecent(doc, '_local', 'story');
    doc = setRecentFirstDoc(doc, '_local', true);
    const adopted = adoptLocalRecent(doc, 'mama');
    expect(adopted.changed).toBe(true);
    expect(adopted.doc.users._local).toBe(undefined);
    expect(adopted.doc.users.mama).toEqual({ ids: ['story', 'nb-feed'], first: true });
    expect(adoptLocalRecent(adopted.doc, 'mama').changed).toBe(false);
    const existing = visitRecent(adopted.doc, 'baba', 'meal');
    const again = adoptLocalRecent(existing, 'baba');
    expect(again.changed).toBe(false);
    expect(again.doc.users.baba.ids).toEqual(['meal']);
    expect(adoptLocalRecent(doc, '').changed).toBe(false);
  });

  it('开关与清除只动当前账号', function () {
    let doc: RecentDoc = emptyRecent();
    doc = visitRecent(doc, 'mama', 'nb-feed');
    doc = visitRecent(doc, 'baba', 'meal');
    doc = setRecentFirstDoc(doc, 'mama', true);
    expect(recentScopeOf(doc, 'mama').first).toBe(true);
    expect(setRecentFirstDoc(doc, 'mama', true)).toBe(doc);
    expect(setRecentFirstDoc(emptyRecent(), '_local', false)).toEqual(emptyRecent());
    const off = setRecentFirstDoc(doc, 'mama', false);
    expect(recentScopeOf(off, 'mama').first).toBe(undefined);
    expect(recentScopeOf(off, 'mama').ids).toEqual(['nb-feed']);
    doc = setRecentFirstDoc(doc, 'mama', true);
    const cleared = clearRecentOf(doc, 'mama');
    expect(recentScopeOf(cleared, 'mama').ids).toEqual([]);
    expect(recentScopeOf(cleared, 'mama').first).toBe(true);
    expect(recentScopeOf(cleared, 'baba').ids).toEqual(['meal']);
    const cleared2 = clearRecentOf(off, 'mama');
    expect(cleared2.users.mama).toBe(undefined);
    expect(clearRecentOf(cleared, 'mama')).toBe(cleared);
    expect(clearRecentOf(doc, 'nobody')).toBe(doc);
  });
});

describe('最近使用：排序', function () {
  const ITEMS = [
    { key: 'birth' },
    { key: 'nb' },
    { key: 'growth' },
    { key: 'meal' },
    { key: 'story' },
  ];

  it('关闭或没有记录时原样返回', function () {
    expect(applyRecent(ITEMS, ['story', 'nb'], false)).toBe(ITEMS);
    expect(applyRecent(ITEMS, [], true)).toBe(ITEMS);
    expect(applyRecent(ITEMS, ['tour'], true)).toBe(ITEMS);
  });

  it('用过的按最近顺序前置，其余保持原相对顺序', function () {
    const out = applyRecent(ITEMS, ['story', 'nb'], true);
    expect(out.map(function (x) { return x.key; })).toEqual(['story', 'nb', 'birth', 'growth', 'meal']);
    expect(ITEMS.map(function (x) { return x.key; })).toEqual(['birth', 'nb', 'growth', 'meal', 'story']);
  });

  it('支持 id 字段与重复 key 稳定排序', function () {
    const withId = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(applyRecent(withId, ['c'], true).map(function (x) { return x.id; })).toEqual(['c', 'a', 'b']);
    const dup = [{ key: 'a' }, { key: 'b' }, { key: 'a' }];
    expect(applyRecent(dup, ['a'], true).map(function (x) { return x.key; })).toEqual(['a', 'a', 'b']);
  });
});
