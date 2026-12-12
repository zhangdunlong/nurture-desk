import { describe, expect, it } from 'vitest';
import {
  BABY_WEEKS,
  BABY_WEEK_MAX,
  BABY_WEEK_MIN,
  LEN_SWITCH_WEEK,
  babyAround,
  babyAt,
  fmtJin,
  fmtLen,
  fmtWeight,
  lenLabel,
  scalePair,
} from './babydev';
import { ART } from '../ui/itemart';

describe('孕周数据表', function () {
  it('4–40 周每周都有，一个不缺', function () {
    expect(BABY_WEEKS.length).toBe(BABY_WEEK_MAX - BABY_WEEK_MIN + 1);
    for (let w = BABY_WEEK_MIN; w <= BABY_WEEK_MAX; w++) {
      const hit = BABY_WEEKS.filter(function (b) {
        return b.week === w;
      });
      expect(hit.length).toBe(1);
    }
  });

  it('每一条的文案都不空、类比物品有长度', function () {
    BABY_WEEKS.forEach(function (b) {
      expect(b.item.length, 'w' + b.week + ' item').toBeGreaterThan(0);
      expect(b.change.length, 'w' + b.week + ' change').toBeGreaterThan(10);
      expect(b.tip.length, 'w' + b.week + ' tip').toBeGreaterThan(8);
      expect(b.objCm, 'w' + b.week + ' objCm').toBeGreaterThan(0);
    });
  });

  it('身长与体重都不回退（按周递增）', function () {
    for (let i = 1; i < BABY_WEEKS.length; i++) {
      expect(BABY_WEEKS[i].lenCm, 'w' + BABY_WEEKS[i].week + ' 身长').toBeGreaterThanOrEqual(BABY_WEEKS[i - 1].lenCm);
      expect(BABY_WEEKS[i].weightG, 'w' + BABY_WEEKS[i].week + ' 体重').toBeGreaterThanOrEqual(BABY_WEEKS[i - 1].weightG);
    }
  });

  it('第 20 周之后身长明显大于第 19 周（换了量法）', function () {
    const a = babyAt(19).data;
    const b = babyAt(21).data;
    expect(b.lenCm - a.lenCm).toBeGreaterThan(8);
  });
});

describe('取周数据', function () {
  it('正常孕周原样返回', function () {
    expect(babyAt(21).data.week).toBe(21);
    expect(babyAt(21).overdue).toBe(false);
    expect(babyAt(21).before).toBe(false);
  });

  it('小数孕周按四舍五入落到整周', function () {
    expect(babyAt(21.4).data.week).toBe(21);
    expect(babyAt(21.6).data.week).toBe(22);
  });

  it('小于 4 周标记 before，大于 40 周标记 overdue', function () {
    expect(babyAt(1).data.week).toBe(BABY_WEEK_MIN);
    expect(babyAt(1).before).toBe(true);
    expect(babyAt(43).data.week).toBe(BABY_WEEK_MAX);
    expect(babyAt(43).overdue).toBe(true);
  });

  it('非法输入不炸，落到第 4 周', function () {
    expect(babyAt(NaN).data.week).toBe(BABY_WEEK_MIN);
    expect(babyAt(-3).data.week).toBe(BABY_WEEK_MIN);
  });

  it('前后两周取得到，两端返回 null', function () {
    expect(babyAround(21).prev!.week).toBe(20);
    expect(babyAround(21).next!.week).toBe(22);
    expect(babyAround(BABY_WEEK_MIN).prev).toBe(null);
    expect(babyAround(BABY_WEEK_MAX).next).toBe(null);
  });
});

describe('量法与格式化', function () {
  it('20 周及以前是头臀长，21 周起才是头到脚', function () {
    /* 这条断言盯的是「标签与数值同口径」：表里 20 周是 16.4cm（头臀长）、
       21 周是 26.7cm（头到脚），所以 20 周的标签绝不能是「头到脚」。 */
    expect(lenLabel(LEN_SWITCH_WEEK - 1)).toBe('头臀长');
    expect(lenLabel(LEN_SWITCH_WEEK)).toBe('头臀长');
    expect(lenLabel(LEN_SWITCH_WEEK + 1)).toBe('头到脚');
    const at20 = BABY_WEEKS.filter(function (b) {
      return b.week === 20;
    })[0];
    const at21 = BABY_WEEKS.filter(function (b) {
      return b.week === 21;
    })[0];
    /* 换尺子那两格：20 周的数值必须比 21 周小一大截，否则「换量法」的解释就站不住 */
    expect(at21.lenCm - at20.lenCm).toBeGreaterThan(8);
  });

  it('身长：小于 10cm 留一位小数，整数不留 .0', function () {
    expect(fmtLen(0.1)).toBe('0.1 cm');
    expect(fmtLen(1.6)).toBe('1.6 cm');
    expect(fmtLen(8.7)).toBe('8.7 cm');
    expect(fmtLen(7)).toBe('7 cm');
    expect(fmtLen(26.7)).toBe('27 cm');
    expect(fmtLen(0)).toBe('—');
  });

  it('体重：克与公斤分开，公斤对齐到 0.1kg', function () {
    expect(fmtWeight(0.4)).toBe('不到 1 g');
    expect(fmtWeight(360)).toBe('360 g');
    expect(fmtWeight(999)).toBe('999 g');
    expect(fmtWeight(1000)).toBe('1.0 kg');
    expect(fmtWeight(3460)).toBe('3.5 kg');
    expect(fmtWeight(0)).toBe('—');
  });

  it('市斤换算给参照，不到一斤说清楚', function () {
    expect(fmtJin(360)).toBe('不到 1 斤');
    expect(fmtJin(1000)).toBe('约 2.0 斤');
    expect(fmtJin(0)).toBe('');
  });
});

describe('比例条', function () {
  it('较大的一侧占满 100%', function () {
    const p = scalePair(26.7, 26);
    expect(p.baby).toBe(100);
    expect(p.obj).toBeGreaterThan(90);
    expect(p.obj).toBeLessThan(100);
  });

  it('物品比宝宝长时，物品占满', function () {
    const p = scalePair(1.6, 2);
    expect(p.obj).toBe(100);
    expect(p.baby).toBe(80);
  });

  it('极小值也有 4% 宽度，不会缩成看不见', function () {
    const p = scalePair(0.1, 51);
    expect(p.baby).toBe(4);
  });
});

/* 插图这一层最容易出的错是「key 打错一个字母」：组件照常渲染、卡片照常出现，
   只是那个物品没有图 —— 页面上不报错，也不会有人发现，直到用户滚到那一周。
   所以把「每条数据都有图」变成断言。 */
describe('物品插图', function () {
  it('每条数据都有 art，且 key 在插图表里存在', function () {
    for (const b of BABY_WEEKS) {
      expect(b.art, b.week + ' 周').toBeTruthy();
      expect(typeof ART[b.art], b.week + ' 周 · ' + b.art).toBe('function');
    }
  });

  it('同一物品共用一个 key，不同物品不共用（西瓜大小两档是例外）', function () {
    /* 「一个小西瓜 / 一个大西瓜」共用一张图是对的：同一件东西的两个尺码，
       大小由比例条表达，画两张只会让人以为品种不同。除此之外任何共用都说明 key 写串了。 */
    const SHARED_OK: Record<string, string[]> = {
      watermelon: ['一个小西瓜', '一个大西瓜'],
    };
    const byItem = new Map<string, string>();
    const byArt = new Map<string, string>();
    for (const b of BABY_WEEKS) {
      const seenArt = byItem.get(b.item);
      if (seenArt) {
        expect(b.art, b.item).toBe(seenArt);
      } else {
        byItem.set(b.item, b.art);
      }
      const owner = byArt.get(b.art);
      if (owner && owner !== b.item) {
        const allow = SHARED_OK[b.art] || [];
        if (allow.indexOf(owner) < 0 || allow.indexOf(b.item) < 0) {
          throw new Error(b.item + ' 和 ' + owner + ' 共用了插图 ' + b.art);
        }
      }
      byArt.set(b.art, b.item);
    }
  });

  it('插图表里没有多余的 key', function () {
    const used = new Set(
      BABY_WEEKS.map(function (b) {
        return b.art;
      })
    );
    for (const k of Object.keys(ART)) expect(used.has(k), '孤儿插图 ' + k).toBe(true);
  });
});
