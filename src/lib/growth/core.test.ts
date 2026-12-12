import { describe, expect, it } from 'vitest';
import { correctedMonths, monthAgeOf, nextStageDate, pickStage, STAGE_SPANS } from './core';

describe('月龄与阶段定位', () => {
  it('按自然月累计，不用 30 天凑', () => {
    /* 1 月 31 日出生，2 月只有 28 天：满 1 月落在 2 月 28 日，不是 3 月 2 日 */
    expect(monthAgeOf('2023-01-31T08:00', '2023-02-27').months).toBe(0);
    expect(monthAgeOf('2023-01-31T08:00', '2023-02-28').months).toBe(1);
    expect(monthAgeOf('2023-01-31T08:00', '2023-03-31').months).toBe(2);
  });

  it('月龄带余天数', () => {
    const a = monthAgeOf('2023-03-15T10:00', '2023-07-20');
    expect(a.months).toBe(4);
    expect(a.days).toBe(5);
    expect(a.totalDays).toBe(127);
    expect(a.invalid).toBe(false);
  });

  it('未出生 / 缺日期视为无效，不外推', () => {
    expect(monthAgeOf('', '2023-03-15').invalid).toBe(true);
    expect(monthAgeOf('2023-03-15', '2023-03-14').invalid).toBe(true);
  });

  it('42 天以内归新生儿，不抢新生儿模块的活', () => {
    expect(pickStage('2023-03-15', '2023-04-25').kind).toBe('newborn');
    expect(pickStage('2023-03-15', '2023-04-27').kind).toBe('stage');
  });

  it('四个阶段的边界都在 6 / 12 / 24 / 36 月龄切开', () => {
    const birth = '2023-03-15';
    const at = function (m: number): string {
      const d = new Date(Date.UTC(2023, 2 + m, 15, 12));
      return d.toISOString().slice(0, 10);
    };
    expect((pickStage(birth, at(2)) as { stage: string }).stage).toBe('S5');
    expect((pickStage(birth, at(5)) as { stage: string }).stage).toBe('S5');
    expect((pickStage(birth, at(6)) as { stage: string }).stage).toBe('S6');
    expect((pickStage(birth, at(11)) as { stage: string }).stage).toBe('S6');
    expect((pickStage(birth, at(12)) as { stage: string }).stage).toBe('S7');
    expect((pickStage(birth, at(23)) as { stage: string }).stage).toBe('S7');
    expect((pickStage(birth, at(24)) as { stage: string }).stage).toBe('S8');
    expect((pickStage(birth, at(35)) as { stage: string }).stage).toBe('S8');
    expect(pickStage(birth, at(36)).kind).toBe('over');
  });

  it('阶段区间无空洞、无重叠', () => {
    for (let i = 1; i < STAGE_SPANS.length; i++) {
      expect(STAGE_SPANS[i].fromMonth).toBe(STAGE_SPANS[i - 1].toMonth);
    }
    expect(STAGE_SPANS[0].fromMonth).toBe(0);
    expect(STAGE_SPANS[STAGE_SPANS.length - 1].toMonth).toBe(36);
  });

  it('矫正月龄只对早产儿生效，且 24 月龄后不再矫正', () => {
    expect(correctedMonths(6, 40)).toBe(6);
    expect(correctedMonths(6, 37)).toBe(6);
    /* 34 周早产：40-34=6 周 → 6/4.345≈1.4 月 */
    expect(correctedMonths(6, 34)).toBe(4.6);
    expect(correctedMonths(26, 34)).toBe(26);
  });

  it('下一阶段日期取自出生日 + 阶段上界', () => {
    expect(nextStageDate('2023-03-15', 'S5')).toBe('2023-09-15');
    expect(nextStageDate('2023-03-15', 'S8')).toBe(null);
  });
});
