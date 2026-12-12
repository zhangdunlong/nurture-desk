import { describe, expect, it } from 'vitest';
import { resolveBasis } from './basis';

const EDD = { ymd: '2027-03-02', hhmm: '12:00' };
const BIRTH = { ymd: '2027-02-24', hhmm: '09:35' };

describe('取名排盘依据', function () {
  it('没有存档、没出生 → 用预产期预演', function () {
    expect(resolveBasis(null, EDD, false)).toEqual({ ymd: '2027-03-02', hhmm: '12:00', basis: 'edd' });
  });

  it('没有存档、已出生 → 用真实出生时间', function () {
    expect(resolveBasis(null, BIRTH, true)).toEqual({ ymd: '2027-02-24', hhmm: '09:35', basis: 'birth' });
  });

  it('存档损坏（不是对象 / 日期不合法）→ 回退，不拿坏值排盘', function () {
    expect(resolveBasis({ ymd: '不是日期', basis: 'manual' }, EDD, false).basis).toBe('edd');
    expect(resolveBasis(undefined, BIRTH, true).ymd).toBe(BIRTH.ymd);
  });

  it('预演期存的假设值，出生后必须丢弃，改回真实时间', function () {
    const saved = { ymd: '2027-03-02', hhmm: '12:00', basis: 'edd' };
    expect(resolveBasis(saved, BIRTH, true)).toEqual({
      ymd: '2027-02-24',
      hhmm: '09:35',
      basis: 'birth',
    });
  });

  it('出生后用户手动改过的时间保留，不被真实记录覆盖', function () {
    const saved = { ymd: '2027-02-20', hhmm: '06:10', basis: 'manual' };
    expect(resolveBasis(saved, BIRTH, true)).toEqual({
      ymd: '2027-02-20',
      hhmm: '06:10',
      basis: 'manual',
    });
  });

  it('没出生时手动填的时间也保留', function () {
    const saved = { ymd: '2027-03-01', hhmm: '23:30', basis: 'manual' };
    expect(resolveBasis(saved, EDD, false)).toEqual({
      ymd: '2027-03-01',
      hhmm: '23:30',
      basis: 'manual',
    });
  });

  it('basis 字段异常时按手动态处理，不误标成预演', function () {
    const saved = { ymd: '2027-03-02', hhmm: '12:00', basis: '乱写的' };
    expect(resolveBasis(saved, EDD, false).basis).toBe('manual');
  });

  it('时间字段缺失时补正午，绝不空着', function () {
    const saved = { ymd: '2027-03-02', basis: 'manual' };
    expect(resolveBasis(saved, EDD, false).hhmm).toBe('12:00');
  });
});
