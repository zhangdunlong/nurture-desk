import { describe, expect, it } from 'vitest';
import { CHARS, NEUTRAL } from './chars';
import {
  charsFor,
  genderTag,
  needOf,
  neutralChars,
  suggestNames,
  suggestSingleNames,
  suggestWithFixed,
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

/**
 * 字库是整个功能的底座：重复的字、拼错的拼音、越界的声调，
 * 在界面上都只表现成「某个名字看着有点怪」，没人会去一个个核对。
 */
describe('字库本身', () => {
  it('同一个字不会横跨两个五行池', function () {
    const seen: Record<string, string> = {};
    const dups: string[] = [];
    function scan(list: { c: string }[], label: string): void {
      list.forEach(function (c) {
        if (seen[c.c]) dups.push(c.c + '（' + seen[c.c] + ' / ' + label + '）');
        seen[c.c] = label;
      });
    }
    WX.forEach(function (w) {
      scan(CHARS[w], w);
    });
    scan(NEUTRAL, '中性');
    expect(dups, '重复的字：' + dups.join('、')).toEqual([]);
  });

  it('每个字的拼音、声调、字义都填全了', function () {
    const bad: string[] = [];
    function scan(list: { c: string; py: string; tone: number; mean: string }[]): void {
      list.forEach(function (c) {
        if (!/^[a-z]+$/.test(c.py)) bad.push(c.c + ' 拼音 ' + c.py);
        if (!(c.tone >= 1 && c.tone <= 4)) bad.push(c.c + ' 声调 ' + c.tone);
        if (!c.mean) bad.push(c.c + ' 缺字义');
      });
    }
    WX.forEach(function (w) {
      scan(CHARS[w]);
    });
    scan(NEUTRAL);
    expect(bad).toEqual([]);
  });

  it('每个五行池有足够的字，两种用字倾向下都不至于挑空', function () {
    WX.forEach(function (w) {
      expect(CHARS[w].length, w + ' 池').toBeGreaterThanOrEqual(20);
      (['boy', 'girl'] as Gender[]).forEach(function (g) {
        expect(charsFor(w, g).length, w + ' / ' + g).toBeGreaterThanOrEqual(8);
      });
    });
    expect(NEUTRAL.length).toBeGreaterThanOrEqual(16);
  });
});

describe('换一批（offset 轮换）', () => {
  it('换一批给出另一组组合', function () {
    const a = suggestNames('张', NEED, 6, 'any', 0).map(function (x) {
      return x.full;
    });
    const b = suggestNames('张', NEED, 6, 'any', 1).map(function (x) {
      return x.full;
    });
    expect(a.length).toBe(6);
    expect(b.length).toBe(6);
    expect(b.join()).not.toBe(a.join());
    /* 换的是组合，不是方向：两批里的字仍然来自同一个五行池 */
    const allowed = new Set<string>();
    NEED.wx.forEach(function (w: Wx) {
      charsFor(w, 'any').forEach(function (c) {
        allowed.add(c.c);
      });
    });
    neutralChars('any').forEach(function (c) {
      allowed.add(c.c);
    });
    charsOf(suggestNames('张', NEED, 6, 'any', 1)).forEach(function (c) {
      expect(allowed.has(c), c + ' 不属于这次要补的五行').toBe(true);
    });
  });

  it('同一个位移量给同一批结果（可复现，不是随机）', function () {
    const once = suggestNames('李', NEED, 6, 'boy', 3).map(function (x) {
      return x.full;
    });
    const twice = suggestNames('李', NEED, 6, 'boy', 3).map(function (x) {
      return x.full;
    });
    expect(once).toEqual(twice);
  });

  it('位移量超过池子长度也不会重复或变少', function () {
    const list = suggestNames('王', NEED, 6, 'girl', 97);
    const fulls = list.map(function (x) {
      return x.full;
    });
    expect(fulls.length).toBe(6);
    expect(new Set(fulls).size).toBe(6);
  });
});

describe('单字名', () => {
  it('给出四个「姓 + 一字」，且首字不与姓同调', function () {
    const list = suggestSingleNames('张', NEED, 4, 'any', 0);
    expect(list.length).toBe(4);
    list.forEach(function (n) {
      expect(n.full.length).toBe(2);
      expect(n.full.charAt(0)).toBe('张');
      expect(n.given.length).toBe(1);
    });
    /* 张 是一声；先把非一声的字挑完，所以这里不该出现一声 */
    expect(list.every(function (n) {
      return n.chars[0].tone !== 1;
    })).toBe(true);
  });

  it('单字名不参与同音判断（只有一个字）', function () {
    expect(suggestSingleNames('张', NEED, 4).every(function (n) {
      return n.sameSound === false;
    })).toBe(true);
  });
});

describe('辈分字', () => {
  it('空辈分字不生成任何组合', function () {
    expect(suggestWithFixed('张', '', NEED, 4)).toEqual([]);
  });

  it('居中与居末两种排法都出，且一定带着辈分字', function () {
    const list = suggestWithFixed('张', '思', NEED, 4, 'any');
    const mid = list.filter(function (x) {
      return x.position === 'mid';
    });
    const end = list.filter(function (x) {
      return x.position === 'end';
    });
    expect(mid.length).toBe(4);
    expect(end.length).toBe(4);
    list.forEach(function (x) {
      expect(x.full.indexOf('思'), x.full).toBe(x.position === 'mid' ? 1 : 2);
      expect(x.full.indexOf('思'), x.full).toBeGreaterThanOrEqual(1);
      expect(x.other.c).not.toBe('思');
      expect(x.full.length).toBe(3);
      /* 思 不在本机字库里，声调关系要如实说「没检查」，不能假装算过 */
      expect(x.toneNote.indexOf('声调未核对')).toBeGreaterThanOrEqual(0);
    });
    mid.forEach(function (x) {
      expect(x.full).toBe('张思' + x.other.c);
    });
    end.forEach(function (x) {
      expect(x.full).toBe('张' + x.other.c + '思');
    });
  });

  it('字库认得辈分字时，避开同音字并给出声调关系', function () {
    const list = suggestWithFixed('张', '沐', NEED, 4, 'any');
    expect(list.length).toBe(8);
    list.forEach(function (x) {
      expect(x.other.py).not.toBe('mu');
      expect(x.toneNote.indexOf('声调未核对')).toBe(-1);
      expect(x.toneNote.indexOf('辈分字')).toBeGreaterThanOrEqual(0);
    });
  });

  it('辈分字本身在字库里时，不会被当成另一个位置的字再出一次', function () {
    const list = suggestWithFixed('张', '铭', NEED, 4, 'any');
    list.forEach(function (x) {
      expect(x.other.c).not.toBe('铭');
    });
  });
});

describe('候选里的同音标记', () => {
  it('标记与拼音是否相同严格一致（不漏标、不误标）', function () {
    const kinds: Gender[] = ['boy', 'girl', 'any'];
    kinds.forEach(function (g) {
      for (let off = 0; off < 6; off++) {
        suggestNames('陈', NEED, 6, g, off).forEach(function (n) {
          const same = n.chars[0].py === n.chars[1].py;
          expect(n.sameSound, n.full + ' 的同音标记').toBe(same);
        });
      }
    });
  });
});
