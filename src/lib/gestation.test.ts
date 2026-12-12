import { describe, expect, it } from 'vitest';
import { fromEDD, fromLMP } from './gestation';

/**
 * 孕月口径：4 周 = 1 个孕月（40 周 = 10 个月）。
 * 与自然日历月并列给出，两者通常相差近 1 个月，测试固定该差异以防被“统一”。
 */
describe('孕月换算', () => {
  it('25 周 6 天 → 第 7 个月，日历月为 5 个整月', () => {
    const g = fromLMP('2022-06-08', '2022-12-06');
    expect(g.weeks).toBe(25);
    expect(g.dayInWeek).toBe(6);
    expect(g.days).toBe(181);
    expect(g.monthsFilled).toBe(6);
    expect(g.monthIndex).toBe(7);
    expect(g.monthLabel).toBe('第 7 个月');
    expect(g.calendarMonths).toBe(5);
  });

  it('末次月经当天 → 第 1 个月', () => {
    const g = fromLMP('2022-12-06', '2022-12-06');
    expect(g.days).toBe(0);
    expect(g.monthsFilled).toBe(0);
    expect(g.monthLabel).toBe('第 1 个月');
    expect(g.calendarMonths).toBe(0);
  });

  it('满 5 个孕月（20 周）→ 进入第 6 个月', () => {
    const g = fromLMP('2022-07-25', '2022-12-12');
    expect(g.days).toBe(140);
    expect(g.weeks).toBe(20);
    expect(g.monthsFilled).toBe(5);
    expect(g.monthLabel).toBe('第 6 个月');
  });

  it('预产期当天 40 周 → 满 10 个孕月，编号封顶为 10', () => {
    const g = fromEDD('2023-03-15', '2023-03-15');
    expect(g.days).toBe(280);
    expect(g.weeks).toBe(40);
    expect(g.monthsFilled).toBe(10);
    expect(g.monthIndex).toBe(10);
    expect(g.monthLabel).toBe('第 10 个月');
  });

  it('过期 42 周仍不超过 10 个月', () => {
    const g = fromEDD('2023-03-15', '2023-03-29');
    expect(g.weeks).toBe(42);
    expect(g.monthsFilled).toBe(10);
    expect(g.monthLabel).toBe('第 10 个月');
  });

  it('日期早于末次月经时不出现负数月龄', () => {
    const g = fromLMP('2022-12-06', '2022-11-30');
    expect(g.days).toBeLessThan(0);
    expect(g.monthsFilled).toBe(0);
    expect(g.monthLabel).toBe('第 1 个月');
    expect(g.calendarMonths).toBe(0);
  });
});
