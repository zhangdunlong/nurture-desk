import { describe, expect, it } from 'vitest';
import { CHARS, NEUTRAL } from './chars';
import {
  charsFor,
  genderTag,
  needOf,
  neutralChars,
  suggestNames,
  type Gender,
} from './naming';
import { bazi, type Wx } from './bazi';

const WX: Wx[] = ['木', '火', '土', '金', '水'];

/** 一份固定的四柱，保证结论可复现 */
const R = bazi({ ymd: '2026-09-19', hhmm: '08:30', lng: 116.4, trueSolar: false, lateZiNextDay: true });
const NEED = needOf(R);

function charsOf(list: { chars: { c: string; g?: string }[] }[]): string[] {
  return list.reduce(function (acc: string[], n) {
    n.chars.forEach(function (c) {
      acc.push(c.c);
    });
    return acc;
  }, []);
}

describe('按性别筛选用字', () => {
  it('每个五行池在两种倾向下都还剩得下至少 4 个字', function () {
    WX.forEach(function (w) {
      const all = CHARS[w];
      const boy = all.filter(function (c) {
        return c.g !== 'f';
      });
      const girl = all.filter(function (c) {
        return c.g !== 'm';
      });
      expect(boy.length, w + ' 男孩向').toBeGreaterThanOrEqual(4);
      expect(girl.length, w + ' 女孩向').toBeGreaterThanOrEqual(4);
    });
  });

  it('中性字两边都留', function () {
    const neutral = NEUTRAL.filter(function (c) {
      return !c.g;
    });
    expect(neutral.length).toBeGreaterThan(0);
  });

  it('男孩向不会出现偏女孩的字', function () {
    const bad = new Set(
      WX.reduce(function (acc: string[], w) {
        CHARS[w].forEach(function (c) {
          if (c.g === 'f') acc.push(c.c);
        });
        return acc;
      }, [] as string[])
    );
    const list = suggestNames('张', NEED, 6, 'boy');
    expect(list.length).toBeGreaterThan(0);
    charsOf(list).forEach(function (c) {
      expect(bad.has(c), '男孩向出现了 ' + c).toBe(false);
    });
  });

  it('女孩向不会出现偏男孩的字', function () {
    const bad = new Set(
      WX.reduce(function (acc: string[], w) {
        CHARS[w].forEach(function (c) {
          if (c.g === 'm') acc.push(c.c);
        });
        return acc;
      }, [] as string[])
    );
    const list = suggestNames('张', NEED, 6, 'girl');
    expect(list.length).toBeGreaterThan(0);
    charsOf(list).forEach(function (c) {
      expect(bad.has(c), '女孩向出现了 ' + c).toBe(false);
    });
  });

  it('两种倾向给出的组合不同，且各自内部不重复', function () {
    const boy = suggestNames('李', NEED, 6, 'boy').map(function (x) {
      return x.full;
    });
    const girl = suggestNames('李', NEED, 6, 'girl').map(function (x) {
      return x.full;
    });
    expect(new Set(boy).size).toBe(boy.length);
    expect(new Set(girl).size).toBe(girl.length);
    expect(boy.join()).not.toBe(girl.join());
  });

  it('不限时不等于某一侧：仍能取到偏某侧的字', function () {
    const any = charsOf(suggestNames('王', NEED, 6, 'any'));
    const onlyBoy = new Set(
      WX.reduce(function (acc: string[], w) {
        CHARS[w].forEach(function (c) {
          if (c.g === 'm') acc.push(c.c);
        });
        return acc;
      }, [] as string[])
    );
    const onlyGirl = new Set(
      WX.reduce(function (acc: string[], w) {
        CHARS[w].forEach(function (c) {
          if (c.g === 'f') acc.push(c.c);
        });
        return acc;
      }, [] as string[])
    );
    expect(any.some(function (c) {
      return onlyBoy.has(c) || onlyGirl.has(c);
    })).toBe(true);
  });

  it('不给性别时按「不限」处理（向后兼容旧调用）', function () {
    const a = suggestNames('张', NEED, 4);
    const b = suggestNames('张', NEED, 4, 'any');
    expect(a.map(function (x) {
      return x.full;
    })).toEqual(
      b.map(function (x) {
        return x.full;
      })
    );
  });

  it('三种取值都能返回满额候选', function () {
    const kinds: Gender[] = ['boy', 'girl', 'any'];
    kinds.forEach(function (g) {
      expect(suggestNames('陈', NEED, 6, g).length, g).toBe(6);
    });
  });
});

/**
 * 「取名方向」里展示的字库必须和候选区同一套口径，
 * 否则会出现「上面列着芷、下面一个偏柔的字都没有」这种自相矛盾。
 */
describe('字库展示与候选区口径一致', () => {
  it('不限时，展示的就是整池', function () {
    WX.forEach(function (w) {
      expect(charsFor(w, 'any').length, w).toBe(CHARS[w].length);
    });
    expect(neutralChars('any').length).toBe(NEUTRAL.length);
  });

  it('男孩向展示的字里没有偏女孩的字，反之亦然', function () {
    WX.forEach(function (w) {
      charsFor(w, 'boy').forEach(function (c) {
        expect(c.g, w + ' 男孩向出现 ' + c.c).not.toBe('f');
      });
      charsFor(w, 'girl').forEach(function (c) {
        expect(c.g, w + ' 女孩向出现 ' + c.c).not.toBe('m');
      });
    });
    neutralChars('boy').forEach(function (c) {
      expect(c.g).not.toBe('f');
    });
    neutralChars('girl').forEach(function (c) {
      expect(c.g).not.toBe('m');
    });
  });

  it('候选里出的字，一定能在展示区里找到', function () {
    (['boy', 'girl'] as Gender[]).forEach(function (g) {
      const shown = new Set<string>();
      NEED.wx.forEach(function (w: Wx) {
        charsFor(w, g).forEach(function (c) {
          shown.add(c.c);
        });
      });
      neutralChars(g).forEach(function (c) {
        shown.add(c.c);
      });
      charsOf(suggestNames('张', NEED, 6, g)).forEach(function (c) {
        expect(shown.has(c), g + ' 候选里的 ' + c + ' 不在展示区').toBe(true);
      });
    });
  });

  it('分组标题的倾向标签只有限时才有', function () {
    expect(genderTag('boy')).toBe('男孩向');
    expect(genderTag('girl')).toBe('女孩向');
    expect(genderTag('any')).toBe('');
  });
});
