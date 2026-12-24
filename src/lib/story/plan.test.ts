import { describe, expect, it } from 'vitest';
import { dailyPicks, readingMinutes, type Story } from './core';
import { toldOf, STORY_TOLD, type StoryEv, type Told } from './marks';
import {
  appendPicks,
  firstPicks,
  PER_ROUND,
  planTotalMinutes,
  relistenPicks,
  replaceUnstarted,
} from './plan';
import { STORIES, storyById } from './tales';
import { STORY_SERIES, nextSeriesOf } from './tales/series';

function pool(n: number, prefix = 'st'): { id: string; paras: string[] }[] {
  const out: { id: string; paras: string[] }[] = [];
  for (let i = 0; i < n; i++) out.push({ id: prefix + '-' + i, paras: ['字' + i] });
  return out;
}

function ids<T extends { id: string }>(list: T[]): string[] {
  return list.map(function (x) {
    return x.id;
  });
}

function overlap(a: string[], b: string[]): number {
  return a.filter(function (x) {
    return b.indexOf(x) >= 0;
  }).length;
}

function toldRec(map: Record<string, string[]>): Record<string, Told> {
  const evs: StoryEv[] = [];
  Object.keys(map).forEach(function (id) {
    map[id].forEach(function (day) {
      evs.push({ type: STORY_TOLD, at: day + 'T20:00', payload: { id: id } });
    });
  });
  return toldOf(evs);
}

describe('首批 firstPicks', function () {
  it('空池、空批次都返回空数组，不报错', function () {
    expect(firstPicks([], '2026-12-19', {})).toEqual([]);
    expect(appendPicks([], '2026-12-19', {}, [])).toEqual([]);
    expect(relistenPicks([], '2026-12-19', {})).toEqual([]);
    expect(firstPicks(pool(6), '2026-12-19', {}, 0)).toEqual([]);
  });

  it('无历史时就是当天的基础三篇种子，同输入同结果', function () {
    const p = pool(12);
    const a = ids(firstPicks(p, '2026-12-19', {}));
    const b = ids(firstPicks(p, '2026-12-19', {}));
    const seed = ids(dailyPicks(p, '2026-12-19', 3, 0));
    expect(a).toEqual(b);
    expect(a).toEqual(seed);
    expect(a.length).toBe(3);
  });

  it('1 篇、2 篇的池子只给现有篇目，不重复也不报错', function () {
    const one = ids(firstPicks(pool(1), '2026-12-19', {}));
    expect(one).toEqual(['st-0']);
    const two = ids(firstPicks(pool(2), '2026-12-19', {}));
    expect(two.length).toBe(2);
    expect(new Set(two).size).toBe(2);
    expect(appendPicks(pool(2), '2026-12-19', {}, two)).toEqual([]);
  });

  it('7 篇池子首批三篇、追加三篇不重、再追加只剩 1 篇、之后为空', function () {
    const p = pool(7);
    const a = ids(firstPicks(p, '2026-12-19', {}));
    const b = ids(appendPicks(p, '2026-12-19', {}, a));
    const c = ids(appendPicks(p, '2026-12-19', {}, a.concat(b)));
    const d = ids(appendPicks(p, '2026-12-19', {}, a.concat(b, c)));
    expect(a.length).toBe(3);
    expect(b.length).toBe(3);
    expect(c.length).toBe(1);
    expect(d).toEqual([]);
    const all = a.concat(b, c);
    expect(new Set(all).size).toBe(7);
  });

  it('同日讲过的从首批剔除并按记录补齐', function () {
    const p = pool(12);
    const base = ids(dailyPicks(p, '2026-12-19', 3, 0));
    const told = toldRec({ [base[0]]: ['2026-12-19'] });
    const picked = ids(firstPicks(p, '2026-12-19', told));
    expect(picked.indexOf(base[0])).toBe(-1);
    expect(picked.length).toBe(3);
    expect(new Set(picked).size).toBe(3);
  });

  /* 新一天按实际记录重新过滤：昨天实际讲过的篇目在候选充足时换掉，
     不能只把日期序号加一。 */
  it('昨天讲过不算今天：新一天首批换掉昨天实讲的篇目', function () {
    const p = pool(20);
    const base = ids(dailyPicks(p, '2026-12-20', 3, 0));
    const told = toldRec({ [base[0]]: ['2026-12-19'] });
    const picked = ids(firstPicks(p, '2026-12-20', told));
    expect(picked.indexOf(base[0])).toBe(-1);
    expect(picked.length).toBe(3);
  });
});

describe('追加 appendPicks', function () {
  it('连续追加三批不重复，覆盖 12 篇', function () {
    const p = pool(12);
    const first = ids(firstPicks(p, '2026-12-19', {}));
    const second = ids(appendPicks(p, '2026-12-19', {}, first));
    const third = ids(appendPicks(p, '2026-12-19', {}, first.concat(second)));
    const fourth = ids(appendPicks(p, '2026-12-19', {}, first.concat(second, third)));
    const all = first.concat(second, third, fourth);
    expect(second.length).toBe(3);
    expect(third.length).toBe(3);
    expect(fourth.length).toBe(3);
    expect(new Set(all).size).toBe(12);
  });

  it('追加先排除本轮已排入与同日实际讲过的 ID', function () {
    const p = pool(12);
    const first = ids(firstPicks(p, '2026-12-19', {}));
    const told = toldRec({ 'st-9': ['2026-12-19'] });
    const add = ids(appendPicks(p, '2026-12-19', told, first));
    expect(add.indexOf('st-9')).toBe(-1);
    add.forEach(function (id) {
      expect(first.indexOf(id)).toBe(-1);
    });
  });

  it('候选取舍：先避开昨天实讲，再从未讲过优先，其次最久没讲过', function () {
    const p = pool(12);
    const current = ['st-0', 'st-1', 'st-2'];
    /* st-3..st-8 昨天都讲过；st-9/st-10/st-11 从未讲过。
       候选足够（3 篇）时应避开昨天那批，选未讲过的三篇。 */
    const told = toldRec({
      'st-3': ['2026-12-18'],
      'st-4': ['2026-12-18'],
      'st-5': ['2026-12-18'],
      'st-6': ['2026-12-18'],
      'st-7': ['2026-12-18'],
      'st-8': ['2026-12-18'],
    });
    const add = ids(appendPicks(p, '2026-12-19', told, current));
    expect(add.slice().sort()).toEqual(['st-10', 'st-11', 'st-9']);
  });

  it('讲过但候选不够避开昨天时，按最久没讲过排序', function () {
    const p = pool(6);
    const current = ['st-0', 'st-1'];
    const told = toldRec({
      'st-2': ['2026-12-18'],
      'st-3': ['2026-12-15'],
      'st-4': ['2026-12-10'],
      'st-5': ['2026-12-17'],
    });
    /* 剩余 4 篇都讲过，count=4 时去掉昨天实讲只剩 3 篇不够补满，
       退回全部剩余候选按最久没讲过排序；昨天讲过的 st-2 排最后 */
    const add = ids(appendPicks(p, '2026-12-19', told, current, 4));
    expect(add).toEqual(['st-4', 'st-3', 'st-5', 'st-2']);
  });

  it('候选足够时追加避开明日基础三篇：六篇后次日首批零重合', function () {
    const p = pool(60);
    const day1 = '2026-12-19';
    const day2 = '2026-12-20';
    const first = ids(firstPicks(p, day1, {}));
    const added = ids(appendPicks(p, day1, {}, first));
    expect(overlap(first.concat(added), ids(dailyPicks(p, day2, 3, 0)))).toBe(0);
    /* 当天六篇都记为讲过，次日首批仍与当天六篇零重合 */
    const told = toldRec(
      first.concat(added).reduce(function (acc, id) {
        acc[id] = [day1];
        return acc;
      }, {} as Record<string, string[]>)
    );
    const nextDay = ids(firstPicks(p, day2, told));
    expect(overlap(first.concat(added), nextDay)).toBe(0);
  });
});

describe('换一批 replaceUnstarted', function () {
  it('只替换尚未开始的候选，不清掉已讲和正在讲的内容', function () {
    const p = pool(60);
    const first = firstPicks(p, '2026-12-19', {});
    const told = toldRec({ [first[0].id]: ['2026-12-19'] });
    const r = replaceUnstarted({
      pool: p,
      ymd: '2026-12-19',
      told: told,
      items: first,
      cur: first[1].id,
      batch: 0,
    });
    expect(r.changed).toBe(1);
    expect(r.items.length).toBe(3);
    const outIds = ids(r.items);
    expect(outIds.indexOf(first[0].id)).toBeGreaterThanOrEqual(0);
    expect(outIds.indexOf(first[1].id)).toBeGreaterThanOrEqual(0);
    expect(outIds.indexOf(first[2].id)).toBe(-1);
    expect(r.batch).toBe(1);
  });

  it('没有进度时连点 19 次遍历 60 篇不重，再点不自动回卷', function () {
    const p = pool(60);
    const seen: string[] = [];
    let items = firstPicks(p, '2026-12-19', {});
    let batch = 0;
    ids(items).forEach(function (x) {
      seen.push(x);
    });
    for (let i = 0; i < 19; i++) {
      const r = replaceUnstarted({ pool: p, ymd: '2026-12-19', told: {}, items: items, cur: '', batch: batch });
      expect(r.changed).toBe(3);
      items = r.items;
      batch = r.batch;
      ids(items).forEach(function (x) {
        seen.push(x);
      });
    }
    expect(seen.length).toBe(60);
    expect(new Set(seen).size).toBe(60);
    const end = replaceUnstarted({ pool: p, ymd: '2026-12-19', told: {}, items: items, cur: '', batch: batch });
    expect(end.changed).toBe(0);
    expect(end.exhausted).toBe(true);
    expect(ids(end.items)).toEqual(ids(items));
  });

  it('全部都已开始（都已讲或都在讲）时没有可替换的', function () {
    const p = pool(60);
    const first = firstPicks(p, '2026-12-19', {});
    const told = toldRec({
      [first[0].id]: ['2026-12-19'],
      [first[1].id]: ['2026-12-19'],
      [first[2].id]: ['2026-12-19'],
    });
    const r = replaceUnstarted({
      pool: p,
      ymd: '2026-12-19',
      told: told,
      items: first,
      cur: first[0].id,
      batch: 0,
    });
    expect(r.changed).toBe(0);
    expect(ids(r.items)).toEqual(ids(first));
  });
});

describe('主动重听 relistenPicks', function () {
  it('全部讲过也能按最久没讲过的顺序轮回来，不动当天次数', function () {
    const p = pool(6);
    const told = toldRec({
      'st-0': ['2026-12-19'],
      'st-1': ['2026-12-18'],
      'st-2': ['2026-12-17'],
      'st-3': ['2026-12-16'],
      'st-4': ['2026-12-15'],
      'st-5': ['2026-12-14'],
    });
    const again = ids(relistenPicks(p, '2026-12-19', told, 3));
    expect(again).toEqual(['st-5', 'st-4', 'st-3']);
    const again2 = ids(relistenPicks(p, '2026-12-19', told, 3));
    expect(again2).toEqual(again);
    /* 当天次数没被清掉 */
    expect(told['st-0'].n).toBe(1);
    expect(told['st-0'].days['2026-12-19']).toBe(1);
  });

  it('主动重听可以继续循环：重复两轮仍返回三篇合法篇目', function () {
    const p = pool(3);
    const told = toldRec({ 'st-0': ['2026-12-19'], 'st-1': ['2026-12-19'], 'st-2': ['2026-12-19'] });
    const a = ids(relistenPicks(p, '2026-12-19', told, 3));
    const b = ids(relistenPicks(p, '2026-12-19', told, 3));
    expect(a.length).toBe(3);
    expect(b.length).toBe(3);
    expect(new Set(a).size).toBe(3);
  });
});

describe('总时长 planTotalMinutes', function () {
  it('按合计字数 ÷ 200 统一向上取整，不累加每篇取整后的分钟数', function () {
    const s1 = { id: 'a', paras: ['字'.repeat(130)] };
    const s2 = { id: 'b', paras: ['字'.repeat(130)] };
    const s3 = { id: 'c', paras: ['字'.repeat(130)] };
    /* 每篇单独向上取整是 1+1+1=3 分钟，但合计 390 字 ÷ 200 = 1.95 → 2 分钟 */
    expect(readingMinutes(s1.paras)).toBe(1);
    expect(planTotalMinutes([s1, s2, s3])).toBe(2);
    expect(planTotalMinutes([])).toBe(0);
  });
});

describe('原创系列清单', function () {
  it('四组三篇，ID 都存在，顺序与首批 12 篇一致', function () {
    expect(STORY_SERIES.length).toBe(4);
    const allIds: string[] = [];
    STORY_SERIES.forEach(function (sr) {
      expect(sr.ids.length).toBe(3);
      sr.ids.forEach(function (id) {
        expect(storyById(id)).toBeTruthy();
        allIds.push(id);
      });
    });
    expect(new Set(allIds).size).toBe(12);
    expect(STORY_SERIES[0].ids).toEqual(['p1-night-stop', 'p1-puddle-ferry', 'p1-quiet-bell']);
    expect(STORY_SERIES[1].ids[0]).toBe('p1-flour-map');
    expect(STORY_SERIES[3].ids[2]).toBe('p1-goodnight-rehearsal');
    expect(nextSeriesOf('night-bus')?.key).toBe('up-down');
    expect(nextSeriesOf('waiting')).toBeUndefined();
  });

  it('接入后 P1 为 72 篇、Y2/Y3 各 18 篇、LONG 9 篇、B6/Y1 各 22 篇、全库 225 篇', function () {
    const count = function (stage: string) {
      return (STORIES as Story[]).filter(function (s) {
        return s.stage === stage;
      }).length;
    };
    expect(count('P1')).toBe(72);
    expect(count('Y2')).toBe(18);
    expect(count('Y3')).toBe(18);
    expect(count('LONG')).toBe(9);
    expect(count('B6')).toBe(22);
    expect(count('Y1')).toBe(22);
    expect(STORIES.length).toBe(225);
  });

  it('PER_ROUND 固定三篇，P1 可轮 24 批', function () {
    expect(PER_ROUND).toBe(3);
    expect(Math.ceil(72 / PER_ROUND)).toBe(24);
  });
});
