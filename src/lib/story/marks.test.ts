import { describe, expect, it } from 'vitest';
import { favIds, toldOf, toldToday, dayCount, tallyOn, STORY_FAV, STORY_TOLD, type StoryEv } from './marks';

function told(id: string, at: string, extra?: Partial<StoryEv>): StoryEv {
  return { type: STORY_TOLD, at: at, payload: { id: id }, ...extra };
}

function fav(id: string, at: string, extra?: Partial<StoryEv>): StoryEv {
  return { type: STORY_FAV, at: at, payload: { id: id }, ...extra };
}

describe('讲过了', () => {
  it('同一篇讲两遍算两次，last 取最近一天', function () {
    const m = toldOf([told('p0-star', '2026-12-08'), told('p0-star', '2026-12-09', { deletedAt: '' })]);
    expect(m['p0-star'].n).toBe(2);
    expect(m['p0-star'].last).toBe('2026-12-09');
  });

  /* 备份导入与双亲同步会把事件顺序打乱，最后一次讲的可能是数组里靠前那条：
     last 必须取最大值，不能取「最后一条」。 */
  it('事件乱序时 last 仍取最大的那天', function () {
    const m = toldOf([told('y3-shadow', '2026-12-09'), told('y3-shadow', '2026-11-30')]);
    expect(m['y3-shadow'].n).toBe(2);
    expect(m['y3-shadow'].last).toBe('2026-12-09');
  });

  it('忽略已删除、别的类型、没有 id 的事件', function () {
    const m = toldOf([
      told('a', '2026-12-09', { deletedAt: '2026-12-09T10:00:00.000Z' }),
      fav('a', '2026-12-09'),
      { type: STORY_TOLD, at: '2026-12-09', payload: {} },
      { type: STORY_TOLD, at: '2026-12-09' },
    ]);
    expect(Object.keys(m).length).toBe(0);
  });

  it('按事件日期统计：同一篇当天讲两遍记 2 次，跨天各算各的', function () {
    const m = toldOf([
      told('a', '2026-12-19'),
      told('a', '2026-12-19T20:10'),
      told('a', '2026-12-18'),
    ]);
    expect(m['a'].n).toBe(3);
    expect(m['a'].last).toBe('2026-12-19');
    expect(m['a'].days['2026-12-19']).toBe(2);
    expect(m['a'].days['2026-12-18']).toBe(1);
    expect(dayCount(m, 'a', '2026-12-19')).toBe(2);
    expect(dayCount(m, 'a', '2026-12-17')).toBe(0);
  });

  it('同一篇当天讲两遍汇总为「1 篇 · 2 次」', function () {
    const m = toldOf([told('a', '2026-12-19'), told('a', '2026-12-19')]);
    const t = tallyOn(m, '2026-12-19');
    expect(t.stories).toBe(1);
    expect(t.times).toBe(2);
    const m2 = toldOf([
      told('a', '2026-12-19'),
      told('a', '2026-12-19'),
      told('b', '2026-12-19'),
      told('c', '2026-12-18'),
    ]);
    expect(tallyOn(m2, '2026-12-19')).toEqual({ stories: 2, times: 3 });
  });

  /* 异常记录（日期坏了、空 id、软删）不能让当天次数虚高 */
  it('异常日期与软删记录不计入当天', function () {
    const m = toldOf([
      told('a', '不是日期'),
      told('a', ''),
      told('a', '2026-12-19', { deletedAt: '2026-12-19T08:00:00.000Z' }),
      told('  ', '2026-12-19'),
      told('a', '2026-12-19'),
    ]);
    expect(m['a'].n).toBe(1);
    expect(m['a'].days['2026-12-19']).toBe(1);
    expect(tallyOn(m, '2026-12-19')).toEqual({ stories: 1, times: 1 });
  });

  it('不同篇各算各的', function () {
    const m = toldOf([told('a', '2026-12-09'), told('b', '2026-12-08'), told('b', '2026-12-09')]);
    expect(m['a'].n).toBe(1);
    expect(m['b'].n).toBe(2);
  });

  it('今天讲过才算是今天讲过：昨天讲过不算今天', function () {
    const m = toldOf([told('a', '2026-12-08')]);
    expect(toldToday(m, 'a', '2026-12-09')).toBe(false);
    expect(toldToday(toldOf([told('a', '2026-12-09')]), 'a', '2026-12-09')).toBe(true);
    expect(toldToday(m, '没讲过', '2026-12-09')).toBe(false);
  });

  /* 旧口径用「last === today」：今天讲完、昨天也讲过的篇目只要今天讲过就 true；
     但若今天讲的是另一篇，历史最晚日期仍可能是今天，不能反推这一篇今天讲过。 */
  it('不能拿别的篇目的最近日期反推这一篇今天讲过', function () {
    const m = toldOf([told('a', '2026-12-18'), told('b', '2026-12-19')]);
    expect(toldToday(m, 'a', '2026-12-19')).toBe(false);
    expect(toldToday(m, 'b', '2026-12-19')).toBe(true);
  });
});

describe('收藏', () => {
  it('取消收藏后被软删的那条不算', function () {
    const ids = favIds([fav('a', '2026-12-09', { deletedAt: '2026-12-09T12:00:00.000Z' })]);
    expect(ids).toEqual([]);
  });

  /* 两台设备各收藏了一次，同步合并后同一 id 会有两条事件：
     列表里不能出现两次，顺序取最早那次的 — 用户记住的是「我早就收藏了」。 */
  it('重复收藏只留一个，顺序按最早那次', function () {
    const ids = favIds([fav('b', '2026-12-09'), fav('a', '2026-12-01'), fav('a', '2026-12-05')]);
    expect(ids).toEqual(['a', 'b']);
  });

  it('收藏与讲述互不影响', function () {
    const evs = [fav('a', '2026-12-09'), told('b', '2026-12-09')];
    expect(favIds(evs)).toEqual(['a']);
    expect(Object.keys(toldOf(evs))).toEqual(['b']);
  });
});
