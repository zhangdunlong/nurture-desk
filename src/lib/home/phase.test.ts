import { describe, expect, it } from 'vitest';
import {
  CHECKUP_FROM,
  CHECKUP_TO,
  PUERPERIUM_DAYS,
  checkupHint,
  checkupShort,
  homePhase,
  monthProgress,
  puerperiumEnd,
  puerperiumProgress,
} from './phase';

/**
 * 这些用例钉的是「首页到底该显示谁的时间」。
 * 之前出过一次：跳到产后日期，首页还在报孕周与产检 —— 判据散在模板里，没人负责。
 */
describe('homePhase 阶段判定', function () {
  it('没有出生记录、也没挪预览日期，就是孕期', function () {
    const ph = homePhase({ edd: '2026-03-01', today: '2026-02-10' });
    expect(ph.kind).toBe('pregnancy');
    expect(ph.bornAt).toBe('');
    expect(ph.postDay).toBe(0);
    expect(ph.demo).toBe(false);
  });

  it('没登记出生但预览已过预产期：按预产期预演产后，且标 demo', function () {
    const ph = homePhase({
      edd: '2026-02-16',
      today: '2026-02-20',
      previewDate: '2026-02-20',
    });
    expect(ph.kind).toBe('postpartum');
    expect(ph.demo).toBe(true);
    expect(ph.bornAt).toBe('2026-02-16');
    expect(ph.postDay).toBe(5);
    expect(ph.note).toContain('预演');
  });

  it('预览还没到预产期时仍然是孕期，不提前演产后', function () {
    const ph = homePhase({ edd: '2026-02-16', today: '2026-02-10', previewDate: '2026-02-10' });
    expect(ph.kind).toBe('pregnancy');
    expect(ph.demo).toBe(false);
  });

  it('有真实出生记录就不再预演，哪怕日期和预产期差很远', function () {
    const ph = homePhase({
      bornAt: '2026-02-01T23:40',
      edd: '2026-02-16',
      today: '2026-02-10',
      previewDate: '2026-02-10',
    });
    expect(ph.kind).toBe('postpartum');
    expect(ph.demo).toBe(false);
    expect(ph.postDay).toBe(10);
  });

  it('分娩当天算产后第 1 天，距 42 天还剩 41 天', function () {
    const ph = homePhase({ bornAt: '2026-12-01', today: '2026-12-01' });
    expect(ph.kind).toBe('postpartum');
    expect(ph.postDay).toBe(1);
    expect(ph.toEnd).toBe(PUERPERIUM_DAYS - 1);
    expect(ph.week).toBe(1);
    expect(ph.label).toContain('产褥期');
  });

  it('第 42 天仍是产褥期（toEnd=0），第 43 天转婴儿期', function () {
    const d42 = homePhase({ bornAt: '2026-11-01', today: '2026-12-12' });
    expect(d42.postDay).toBe(42);
    expect(d42.toEnd).toBe(0);
    expect(d42.kind).toBe('postpartum');

    const d43 = homePhase({ bornAt: '2026-11-01', today: '2026-12-13' });
    expect(d43.postDay).toBe(43);
    expect(d43.kind).toBe('infant');
  });

  it('产后第几周按 7 天进位，不出现第 0 周或第 7 周', function () {
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-11-01' }).week).toBe(1);
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-11-07' }).week).toBe(1);
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-11-08' }).week).toBe(2);
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-12-12' }).week).toBe(6);
  });

  it('42 天复查窗口是 35~49 天，不是只有第 42 天', function () {
    // 11-01 出生 → 第 35 天 = 12-05
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-12-04' }).checkup).toBe('before');
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-12-05' }).checkup).toBe('due');
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-12-12' }).checkup).toBe('due');
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-12-19' }).checkup).toBe('due');
    expect(homePhase({ bornAt: '2026-11-01', today: '2026-12-20' }).checkup).toBe('late');
  });

  it('窗口常量与实际判定一致，改常量不会让文案对不上', function () {
    const at = function (n: number) {
      const d = new Date(2026, 10, 1);
      d.setDate(d.getDate() + n - 1);
      const p = function (x: number) {
        return x < 10 ? '0' + x : String(x);
      };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    };
    expect(homePhase({ bornAt: '2026-11-01', today: at(CHECKUP_FROM - 1) }).checkup).toBe('before');
    expect(homePhase({ bornAt: '2026-11-01', today: at(CHECKUP_FROM) }).checkup).toBe('due');
    expect(homePhase({ bornAt: '2026-11-01', today: at(CHECKUP_TO) }).checkup).toBe('due');
    expect(homePhase({ bornAt: '2026-11-01', today: at(CHECKUP_TO + 1) }).checkup).toBe('late');
  });

  it('预览日期被挪回出生之前：显示孕期，不出现负的产后天数', function () {
    const ph = homePhase({
      bornAt: '2026-11-01',
      edd: '2026-11-08',
      today: '2026-10-01',
      previewDate: '2026-10-01',
    });
    expect(ph.kind).toBe('pregnancy');
    expect(ph.postDay).toBe(0);
    expect(ph).not.toHaveProperty('kind', 'postpartum');
  });

  it('孕期不残留产后字段，界面不必再做二次判断', function () {
    const ph = homePhase({ today: '2026-02-10' });
    expect(ph.checkup).toBe('');
    expect(ph.age.invalid).toBe(true);
    expect(ph.label).toBe('');
  });

  it('婴儿期的月龄与日龄都给出来', function () {
    const ph = homePhase({ bornAt: '2026-11-01', today: '2027-01-01' });
    expect(ph.kind).toBe('infant');
    expect(ph.age.months).toBe(2);
    expect(ph.age.totalDays).toBe(61);
    expect(ph.label).toContain('2 月');
    expect(ph.note).toContain('出生日 2026.11.01');
  });
});

describe('进度与提示', function () {
  it('产褥期进度按 42 天算，第 21 天正好一半', function () {
    const ph = homePhase({ bornAt: '2026-11-01', today: '2026-11-21' });
    expect(puerperiumProgress(ph)).toBeCloseTo(0.5, 5);
  });

  it('婴儿期用本月已过天数算进度，不拿总天数除以一年', function () {
    const ph = homePhase({ bornAt: '2026-11-01', today: '2026-12-16' });
    expect(ph.kind).toBe('infant');
    expect(ph.age.months).toBe(1);
    expect(monthProgress(ph)).toBeCloseTo(15 / 30, 5);
    expect(monthProgress(ph)).toBeLessThan(1);
  });

  it('孕期与产褥期不会被误算成婴儿进度', function () {
    expect(monthProgress(homePhase({ today: '2026-02-10' }))).toBe(0);
    expect(monthProgress(homePhase({ bornAt: '2026-11-01', today: '2026-11-10' }))).toBe(0);
    expect(puerperiumProgress(homePhase({ bornAt: '2026-11-01', today: '2026-12-20' }))).toBe(0);
  });

  it('复查提示分三档，过期也要劝人补上', function () {
    expect(checkupHint(homePhase({ bornAt: '2026-11-01', today: '2026-11-10' }))).toContain('还有');
    expect(checkupHint(homePhase({ bornAt: '2026-11-01', today: '2026-12-12' }))).toContain('窗口');
    expect(checkupHint(homePhase({ bornAt: '2026-11-01', today: '2026-12-25' }))).toContain('尽快补上');
    expect(checkupHint(homePhase({ today: '2026-02-10' }))).toBe('');
  });

  it('窄格子用的短提示不超过一行，且不含长句', function () {
    // 1/3 屏宽放不下「距 42 天复查还有 23 天」，会把同一排三个格子撑成不同高度
    const short = checkupShort(homePhase({ bornAt: '2026-11-01', today: '2026-11-10' }));
    expect(short).toBe('距复查 25 天');  // 产后第 10 天 → 距窗口起点 35 天还有 25 天
    expect(short.length).toBeLessThanOrEqual(8);
    expect(checkupShort(homePhase({ bornAt: '2026-11-01', today: '2026-12-12' }))).toBe('复查窗口内');
    expect(checkupShort(homePhase({ bornAt: '2026-11-01', today: '2026-12-25' }))).toBe('复查已过');
    expect(checkupShort(homePhase({ today: '2026-02-10' }))).toBe('');
  });

  it('产褥期结束日是分娩日 + 41 天', function () {
    expect(puerperiumEnd('2026-11-01')).toBe('2026-12-12');
    expect(puerperiumEnd('')).toBe('');
  });
});
