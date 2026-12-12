import { describe, expect, it } from 'vitest';
import { dayNumber, pickDaily } from './daily';

/** 40 本，和线上库里一模一样（按字数排好序的那种顺序，这里只要有序即可） */
const LIB = Array.from({ length: 40 }, function (_v, i) {
  return { id: 'sc-' + i, title: '第 ' + i + ' 本', level: (i % 5) + 1 };
});

function ids(list: { id: string }[]): string[] {
  return list.map(function (x) {
    return x.id;
  });
}

describe('按日期轮换「今晚讲这本」', () => {
  it('同一天、同一组，反复算出来一模一样', function () {
    const a = ids(pickDaily(LIB, '2026-12-11'));
    const b = ids(pickDaily(LIB, '2026-12-11'));
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
  });

  it('今天和明天的不是同一组（不会连着两晚推同样的）', function () {
    const today = ids(pickDaily(LIB, '2026-12-11'));
    const tomorrow = ids(pickDaily(LIB, '2026-12-12'));
    const same = today.filter(function (x) {
      return tomorrow.indexOf(x) >= 0;
    });
    expect(same).toEqual([]);
  });

  it('一组三本各不相同（步长取整后也不会撞位）', function () {
    const got = ids(pickDaily(LIB, '2026-12-11'));
    expect(new Set(got).size).toBe(3);
  });

  it('连看 40 天，40 本每本都轮到过（不会有一本永远藏着）', function () {
    const seen: Record<string, boolean> = {};
    const start = dayNumber('2026-12-11');
    for (let d = 0; d < 40; d++) {
      const day = new Date(start * 86400000 + d * 86400000).toISOString().slice(0, 10);
      ids(pickDaily(LIB, day)).forEach(function (id) {
        seen[id] = true;
      });
    }
    expect(Object.keys(seen)).toHaveLength(40);
  });

  it('「换一组」点一次就换一批，点第二次接着往下走', function () {
    const base = ids(pickDaily(LIB, '2026-12-11', 0));
    const one = ids(pickDaily(LIB, '2026-12-11', 1));
    const two = ids(pickDaily(LIB, '2026-12-11', 2));
    expect(one).not.toEqual(base);
    expect(two).not.toEqual(one);
    /* 同一天里怎么换都不会回到第一组 —— 否则点两次就绕回去了 */
    expect(two).not.toEqual(base);
  });

  it('日期往后一天，和当天点一次「换一组」是同一种挪动', function () {
    /* 这两件事在算术上本来就该相等：轮换的起点都是「天序号 + 换组次数」。
       写成断言是为了钉住这个口径 —— 以后有人把其中一边改成哈希打乱，
       两边就会分家，这里立刻红。 */
    expect(ids(pickDaily(LIB, '2026-12-12', 0))).toEqual(ids(pickDaily(LIB, '2026-12-11', 1)));
  });

  it('库比要的少：有几本给几本，不重复', function () {
    const two = [{ id: 'a' }, { id: 'b' }];
    expect(ids(pickDaily(two, '2026-12-11'))).toEqual(['a', 'b']);
    const four = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    const got = ids(pickDaily(four, '2026-12-11'));
    expect(got).toHaveLength(3);
    expect(new Set(got).size).toBe(3);
  });

  it('空库不炸', function () {
    expect(pickDaily([], '2026-12-11')).toEqual([]);
  });

  it('日期写坏了也不会崩（退回天序号 0）', function () {
    expect(ids(pickDaily(LIB, ''))).toHaveLength(3);
    expect(ids(pickDaily(LIB, '不是日期'))).toEqual(ids(pickDaily(LIB, '')));
    expect(dayNumber('2026-12-11')).toBeGreaterThan(20000);
  });
});
