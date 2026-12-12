import { describe, expect, it } from 'vitest';
import {
  OGTT_CUTS,
  bmiOf,
  gainBandOf,
  gainReport,
  glucoseLine,
  gluFlag,
  ogttVerdict,
  plausible,
  rangeOf,
  toNum,
  vitalsOf,
  type EvLike,
  type GlucoseRec,
} from './vitals';

function ev(id: string, at: string, payload: Record<string, unknown>): EvLike {
  return { id: id, at: at, payload: payload };
}

function glu(fasting: number | null, h1: number | null, h2: number | null): GlucoseRec {
  return { id: 'g', at: '2026-12-01', fasting: fasting, h1: h1, h2: h2 };
}

describe('体征录入', function () {
  it('空串 / 非数字 / 负数都不当数值', function () {
    expect(toNum('')).toBe(null);
    expect(toNum('   ')).toBe(null);
    expect(toNum('abc')).toBe(null);
    expect(toNum('-4.2')).toBe(null);
    expect(toNum('5.')).toBe(null);
  });

  it('小数与全角逗号都能吃进来', function () {
    expect(toNum(' 5.3 ')).toBe(5.3);
    expect(toNum('5，3')).toBe(5.3);
    expect(toNum('7')).toBe(7);
  });

  it('超出常见区间只提示，不改写数值', function () {
    expect(plausible('weight', 62)).toBe(true);
    expect(plausible('weight', 8)).toBe(false);
    expect(plausible('glucose', 4.8)).toBe(true);
    expect(plausible('glucose', null)).toBe(false);
  });
});

describe('体征取数', function () {
  /* 老记录只有 value 一个数（空腹），新记录带 f1h / f2h。
     两种都要能读出来，否则补了 OGTT 反倒把历史图打空。 */
  it('只有空腹的老记录也要读出来', function () {
    const v = vitalsOf([ev('a', '2026-12-01', { kind: 'glucose', value: 4.7 })]);
    expect(v.glucose).toHaveLength(1);
    expect(v.glucose[0].fasting).toBe(4.7);
    expect(v.glucose[0].h1).toBe(null);
    expect(v.glucose[0].h2).toBe(null);
  });

  it('只填 1 小时也能存，空腹留空不算 0', function () {
    const v = vitalsOf([ev('a', '2026-12-01', { kind: 'glucose', f1h: 9.2 })]);
    expect(v.glucose[0].fasting).toBe(null);
    expect(v.glucose[0].h1).toBe(9.2);
  });

  it('kind 认不出来或数值缺失的记录不进任何一张图', function () {
    const v = vitalsOf([
      ev('a', '2026-12-01', { kind: 'bp', sys: 118 }),
      ev('b', '2026-12-01', { kind: 'glucose' }),
      ev('c', '2026-12-01', { kind: 'nope', value: 1 }),
    ]);
    expect(v.weight).toEqual([]);
    expect(v.bp).toEqual([]);
    expect(v.glucose).toEqual([]);
  });

  it('按时间升序，图表第一条在左', function () {
    const v = vitalsOf([
      ev('b', '2026-12-05', { kind: 'weight', value: 63.4 }),
      ev('a', '2026-11-20', { kind: 'weight', value: 61.8 }),
    ]);
    expect(v.weight.map(function (r) {
      return r.value;
    })).toEqual([61.8, 63.4]);
  });
});

describe('OGTT 判读', function () {
  it('切点本身就算达到', function () {
    expect(gluFlag('fasting', OGTT_CUTS.fasting)).toBe('high');
    expect(gluFlag('h1', OGTT_CUTS.h1)).toBe('high');
    expect(gluFlag('h2', 8.4)).toBe('ok');
    expect(gluFlag('h2', null)).toBe('na');
  });

  it('只写「几项到切点」，不写疾病名', function () {
    const good = ogttVerdict(glu(4.5, 8.8, 7.1));
    expect(good.level).toBe('ok');
    expect(good.text.indexOf('糖') < 0).toBe(true);
    const bad = ogttVerdict(glu(5.2, 8.8, 7.1));
    expect(bad.level).toBe('high');
    expect(bad.high).toBe(1);
    expect(bad.text).toBe('1 项达到切点');
  });

  it('只填一项时按已填项算总数', function () {
    const one = ogttVerdict(glu(null, null, 9.0));
    expect(one.total).toBe(1);
    expect(one.text).toBe('1 项达到切点');
    expect(ogttVerdict(glu(null, null, null)).level).toBe('na');
  });

  it('明细文字只带已填的时点', function () {
    expect(glucoseLine(glu(4.6, null, 7.2))).toBe('空腹 4.6 · 2h 7.2 mmol/L');
  });
});

describe('图表取值域', function () {  it('默认区间够用时不动', function () {
    const r = rangeOf([61, 63], { min: 55, max: 66 }, [57.5, 64]);
    expect(r.min).toBeLessThan(55);
    expect(r.max).toBeGreaterThan(66);
    expect(r.band).toEqual([57.5, 64]);
  });

  /* 这条是修「记了但图上没有」的关键：把 72 kg 记上去，
     旧固定区间 55–66 会把它画到画布外，用户以为没存上。 */
  it('数据超出默认区间时撑开', function () {
    const r = rangeOf([72], { min: 55, max: 66 }, [57.5, 64]);
    expect(r.max).toBeGreaterThan(72);
    expect(r.min).toBeLessThan(55);
  });

  it('参考带整个落在画布外就不画，免得贴边一条怪色块', function () {
    const r = rangeOf([5], { min: 6, max: 10 }, [3, 4]);
    expect(r.band).toBeUndefined();
  });

  it('没有数据时用默认区间', function () {
    const r = rangeOf([], { min: 3.5, max: 6.5 }, [3.9, 5.0]);
    expect(r.min).toBeLessThan(3.5);
    expect(r.max).toBeGreaterThan(6.5);
    expect(r.band).toEqual([3.9, 5.0]);
  });
});

describe('增重判读', function () {
  it('BMI 保留一位，身高体重不合理时不给数', function () {
    expect(bmiOf(55, 165)).toBe(20.2);
    expect(bmiOf(0, 165)).toBe(null);
    expect(bmiOf(55, 0)).toBe(null);
  });

  it('四档区间与指标表一致', function () {
    expect(gainBandOf(17).lo).toBe(12.5);
    expect(gainBandOf(20.2).hi).toBe(16.0);
    expect(gainBandOf(27).lo).toBe(7.0);
    expect(gainBandOf(31).hi).toBe(9.0);
  });

  /* 前三个月本来只涨 0.5–2 kg，拿全孕期区间去比，每次称重都会显示「偏低」 */
  it('孕早期不拿全孕期区间做判断', function () {
    const r = gainReport(55, 165, 55.6, 9);
    expect(r && r.level).toBe('na');
    expect(r && r.tip.indexOf('12 周') >= 0).toBe(true);
  });

  it('区间内只报增重，不吓人', function () {
    const r = gainReport(55, 165, 63.4, 28);
    expect(r && r.gain).toBe(8.4);
    expect(r && r.level).toBe('in');
    expect(r && r.tip).toBe('');
    expect(r && r.short).toBe('已增 8.4 kg · 全孕期推荐 11.5–16.0 kg');
  });

  it('超过上限要明确说出来', function () {
    const r = gainReport(55, 165, 72, 28);
    expect(r && r.level).toBe('over');
    expect(r && r.tip.indexOf('上限') >= 0).toBe(true);
  });

  it('足月仍低于下限才提示', function () {
    expect(gainReport(55, 165, 56, 38)!.level).toBe('under');
    expect(gainReport(55, 165, 56, 30)!.level).toBe('in');
  });
});

