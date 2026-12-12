import { describe, expect, it } from 'vitest';
import {
  ageOf,
  dayAge,
  diaperStats,
  evalRedFlags,
  feedStats,
  jaundiceStage,
  weightTrend,
  type JaundiceSite,
} from './core';

const BORN = '2023-03-15T08:00';
const NOW = new Date('2023-03-15T10:00:00');

describe('场景 S1：出生 2 小时首次哺乳', () => {
  it('日龄 0 天、时龄 2 小时', () => {
    const a = ageOf(BORN, NOW);
    expect(a.days).toBe(0);
    expect(a.hours).toBe(2);
    expect(dayAge(BORN, '2023-03-15')).toBe(0);
  });

  it('尚未进入黄疸观察窗，不触发红线', () => {
    expect(jaundiceStage(0)).toBe('too-early');
    // 红线里的「48 小时无胎便」按真实当前时间算时龄，所以这里的出生时刻要相对 now 取，
    // 不能写死某一天——否则测试会随日历推移自己失效。
    const bornJustNow = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const flags = evalRedFlags({
      ageDays: 0,
      wet: 0,
      firstStoolAt: '',
      bornAt: bornJustNow,
      weightLossPct: 0,
      symptoms: [],
    });
    // 生后 2 小时未排胎便不构成 48 小时红线
    expect(flags.level).toBeLessThanOrEqual(1);
    expect(
      flags.hits.some(function (h) {
        return h.id === 'nrf-poop';
      })
    ).toBe(false);
  });

  it('首次哺乳可记录，左/右分钟数正确累加', () => {
    const stats = feedStats([{ at: '2023-03-15T09:30', leftMin: 8, rightMin: 5 }], '2023-03-15');
    expect(stats.count).toBe(1);
    expect(stats.leftMin).toBe(8);
    expect(stats.rightMin).toBe(5);
    expect(stats.totalMin).toBe(13);
  });

  it('湿尿布为 0 时在第三天前不判为摄入不足', () => {
    const ds = diaperStats([], '2023-03-15');
    expect(ds.wet).toBe(0);
    const flags = evalRedFlags({ ageDays: 2, wet: 0, firstStoolAt: '2023-03-15T12:00', bornAt: BORN, weightLossPct: 3, symptoms: [] });
    expect(
      flags.hits.some(function (h) {
        return h.id === 'nrf-wet';
      })
    ).toBe(false);
  });
});

describe('场景 S2：第 3 天体重下降 8%', () => {
  const birth = 3200;
  const now = 2944;

  it('归入 7%–10% 之间，两个口径都在', () => {
    const t = weightTrend([{ at: '2023-03-15', grams: 3200 }, { at: '2023-03-18', grams: now }], birth);
    expect(t).not.toBeNull();
    expect(t!.lossPct).toBe(8);
    expect(t!.band).toBe('above7');
    expect(t!.recovered).toBe(false);
  });

  it('只给一条 watch 级提示，不升级为最高级', () => {
    const flags = evalRedFlags({
      ageDays: 3,
      wet: 5,
      firstStoolAt: '2023-03-15T12:00',
      bornAt: BORN,
      weightLossPct: 8,
      symptoms: [],
    });
    expect(flags.level).toBe(1);
    expect(flags.hits.length).toBe(1);
    expect(flags.hits[0].id).toBe('nrf-weight7');
  });

  it('超过 10% 才升为当日就诊级', () => {
    const t = weightTrend([{ at: '2023-03-18', grams: 2870 }], birth);
    expect(t!.band).toBe('above10');
    expect(t!.lossPct).toBe(10.3);
    const flags = evalRedFlags({ ageDays: 3, wet: 5, firstStoolAt: 'x', bornAt: BORN, weightLossPct: 10.3, symptoms: [] });
    expect(flags.level).toBe(2);
  });

  it('恢复到出生体重即判定已恢复', () => {
    const t = weightTrend([{ at: '2023-03-15', grams: 3200 }, { at: '2023-03-28', grams: 3260 }], birth);
    expect(t!.recovered).toBe(true);
    expect(t!.band).toBe('gain');
    expect(t!.lossPct).toBeLessThan(0);
  });
});

describe('场景 S3：第 5 天黄疸加深', () => {
  it('第 5 天处于高峰', () => {
    expect(jaundiceStage(5)).toBe('peak');
  });

  it('到四肢仍不是最高级，到手足心才是', () => {
    const base = { ageDays: 5, wet: 6, firstStoolAt: '2023-03-15T12:00', bornAt: BORN, weightLossPct: 4, symptoms: [] };
    const a = evalRedFlags({ ...base, jaundiceSite: 'limbs' as JaundiceSite, jaundiceAt: '2023-03-20T09:00' });
    expect(a.level).toBe(0);

    const b = evalRedFlags({ ...base, jaundiceSite: 'palms_soles' as JaundiceSite, jaundiceAt: '2023-03-20T09:00' });
    expect(b.level).toBe(3);
    expect(
      b.hits.some(function (h) {
        return h.id === 'nrf-jaundice-severe';
      })
    ).toBe(true);
  });

  it('24 小时内出现黄疸直接最高级', () => {
    const flags = evalRedFlags({
      ageDays: 5,
      wet: 6,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 4,
      jaundiceSite: 'face',
      jaundiceAt: '2023-03-15T18:00',
      symptoms: [],
    });
    expect(flags.level).toBe(3);
  });

  it('伴嗜睡拒奶时叠加最高级信号', () => {
    const flags = evalRedFlags({
      ageDays: 5,
      wet: 2,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 4,
      jaundiceSite: 'abdomen',
      symptoms: ['ns-sleepy', 'ns-refuse'],
    });
    expect(flags.level).toBe(3);
    expect(flags.hits.length).toBeGreaterThanOrEqual(3);
  });

  it('足月儿黄疸超过 2 周转当日就诊', () => {
    const flags = evalRedFlags({
      ageDays: 17,
      wet: 7,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 0,
      jaundiceSite: 'face',
      jaundiceAt: '2023-03-30T09:00',
    });
    expect(flags.level).toBe(2);
  });
});

describe('胎便与尿量红线', () => {
  it('48 小时无胎便触发立即就医', () => {
    const old = new Date(Date.now() - 50 * 3600 * 1000).toISOString();
    const flags = evalRedFlags({ ageDays: 2, wet: 4, firstStoolAt: '', bornAt: old, weightLossPct: 4, symptoms: [] });
    expect(
      flags.hits.some(function (h) {
        return h.id === 'nrf-poop';
      })
    ).toBe(true);
  });

  it('第 4 天起湿尿布少于 3 片触发最高级', () => {
    const flags = evalRedFlags({
      ageDays: 5,
      wet: 2,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 4,
      symptoms: [],
    });
    expect(flags.level).toBe(3);
  });
});
