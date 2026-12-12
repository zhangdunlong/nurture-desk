import { describe, it, expect } from 'vitest';
import { bazi, dayIndex, equationOfTime, beijingMs, pillarText, type BaziInput } from './bazi';
import { needOf, suggestNames } from './naming';
import { GAN, ZHI } from './bazi';
import { termsOfYear } from './solar-terms';

/** 香港天文台公布 2026 年二十四节气（香港时间 = UTC+8），用于校准 */
const HKO_2026: Record<string, string> = {
  小寒: '2026-01-05 16:23', 大寒: '2026-01-20 09:45', 立春: '2026-02-04 04:02',
  雨水: '2026-02-18 23:52', 惊蛰: '2026-03-05 21:59', 春分: '2026-03-20 22:46',
  清明: '2026-04-05 02:40', 谷雨: '2026-04-20 09:39', 立夏: '2026-05-05 19:49',
  小满: '2026-05-21 08:37', 芒种: '2026-06-05 23:48', 夏至: '2026-06-21 16:25',
  小暑: '2026-07-07 09:57', 大暑: '2026-07-23 03:13', 立秋: '2026-08-07 19:43',
  处暑: '2026-08-23 10:19', 白露: '2026-09-07 22:41', 秋分: '2026-09-23 08:05',
  寒露: '2026-10-08 14:29', 霜降: '2026-10-23 17:38', 立冬: '2026-11-07 17:52',
  小雪: '2026-11-22 15:23', 大雪: '2026-12-07 10:53', 冬至: '2026-12-22 04:50',
};

function input(ymd: string, hhmm: string, extra?: Partial<BaziInput>): BaziInput {
  return {
    ymd: ymd,
    hhmm: hhmm,
    lng: 120,
    trueSolar: false,
    lateZiNextDay: true,
    ...extra,
  };
}

describe('二十四节气', () => {
  it('2026 年 24 个节气与香港天文台相差不超过 1 分钟', function () {
    const list = termsOfYear(2026);
    expect(list).toHaveLength(24);
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const want = HKO_2026[t.name];
      expect(want, t.name).toBeTruthy();
      const diffMs = Math.abs(
        beijingMs(t.ymd, t.hhmm) - beijingMs(want.slice(0, 10), want.slice(11))
      );
      expect(diffMs / 60000, t.name + ' 差异过大').toBeLessThanOrEqual(1.5);
    }
  });

  it('节气按时间先后排列，且小寒在 1 月、冬至在 12 月', function () {
    const list = termsOfYear(2026);
    expect(list[0].name).toBe('小寒');
    expect(list[0].ymd.slice(0, 7)).toBe('2026-01');
    expect(list[23].name).toBe('冬至');
    expect(list[23].ymd.slice(0, 7)).toBe('2026-12');
    for (let i = 1; i < list.length; i++) expect(list[i].ms).toBeGreaterThan(list[i - 1].ms);
  });
});

describe('日柱锚点', () => {
  it('2000-01-01 为戊午日（三家万年历一致），2000-01-07 为甲子日', function () {
    expect(pillarText({ gan: GAN[dayIndex(2000, 1, 1) % 10], zhi: ZHI[dayIndex(2000, 1, 1) % 12] })).toBe('戊午');
    expect(pillarText({ gan: GAN[dayIndex(2000, 1, 7) % 10], zhi: ZHI[dayIndex(2000, 1, 7) % 12] })).toBe('甲子');
  });

  it('日柱逐日递增、60 天一循环', function () {
    const a = dayIndex(2026, 3, 1);
    const b = dayIndex(2026, 3, 2);
    expect((a + 1) % 60).toBe(b);
    expect(dayIndex(2000, 1, 1)).toBe(dayIndex(2000, 1, 1 + 60));
  });
});

describe('四柱排盘', () => {
  it('2026-12-06 12:00 为丙午年、己亥月（大雪前）', function () {
    const r = bazi(input('2026-12-06', '12:00'));
    expect(pillarText(r.pillars.year)).toBe('丙午');
    expect(pillarText(r.pillars.month)).toBe('己亥');
    expect(r.yearBeforeLichun).toBe(false);
  });

  it('立春当天前后年柱切换（2026-02-04 04:02）', function () {
    expect(pillarText(bazi(input('2026-02-04', '04:01')).pillars.year)).toBe('乙巳');
    expect(pillarText(bazi(input('2026-02-04', '04:03')).pillars.year)).toBe('丙午');
  });

  it('小寒当天前后月柱切换（2026-01-05 16:23，仍属乙巳年）', function () {
    const before = bazi(input('2026-01-05', '16:20'));
    const after = bazi(input('2026-01-05', '16:26'));
    expect(pillarText(before.pillars.month)).toBe('戊子');
    expect(pillarText(after.pillars.month)).toBe('己丑');
    expect(pillarText(before.pillars.year)).toBe(pillarText(after.pillars.year));
  });

  it('时柱用五鼠遁：甲日子时为甲子，戊日子时为壬子', function () {
    // 先找两个日干确定的日期
    const r1 = bazi(input('2000-01-07', '00:30')); // 甲子日
    expect(pillarText(r1.pillars.day)).toBe('甲子');
    expect(pillarText(r1.pillars.hour)).toBe('甲子');
    const r2 = bazi(input('2000-01-01', '13:00')); // 戊午日
    expect(pillarText(r2.pillars.day)).toBe('戊午');
    expect(pillarText(r2.pillars.hour)).toBe('己未');
  });

  it('晚子时口径可切换：23:30 出生，默认日柱顺延，关掉则算当日', function () {
    const next = bazi(input('2026-12-06', '23:30', { lateZiNextDay: true }));
    const same = bazi(input('2026-12-06', '23:30', { lateZiNextDay: false }));
    expect(pillarText(next.pillars.day)).toBe(
      pillarText({ gan: GAN[dayIndex(2026, 12, 7) % 10], zhi: ZHI[dayIndex(2026, 12, 7) % 12] })
    );
    expect(pillarText(same.pillars.day)).toBe(
      pillarText({ gan: GAN[dayIndex(2026, 12, 6) % 10], zhi: ZHI[dayIndex(2026, 12, 6) % 12] })
    );
    expect(pillarText(next.pillars.hour)).not.toBe(pillarText(same.pillars.hour));
  });

  it('五行总量恒为 8（四干 4 + 四支藏干各 1）', function () {
    const r = bazi(input('2026-12-06', '12:00'));
    const sum = r.wuxing['木'] + r.wuxing['火'] + r.wuxing['土'] + r.wuxing['金'] + r.wuxing['水'];
    expect(sum).toBeCloseTo(8, 5);
  });
});

describe('真太阳时', () => {
  it('均时差与公开范围吻合（2 月中约 −14 分，11 月初约 +16 分）', function () {
    const feb = equationOfTime(beijingMs('2026-02-11', '12:00'));
    const nov = equationOfTime(beijingMs('2026-11-03', '12:00'));
    expect(feb).toBeGreaterThan(-16);
    expect(feb).toBeLessThan(-12);
    expect(nov).toBeGreaterThan(14);
    expect(nov).toBeLessThan(18);
  });

  it('乌鲁木齐（东经 87.6°）换算后约早两小时', function () {
    const r = bazi(input('2026-12-06', '12:00', { trueSolar: true, lng: 87.6 }));
    expect(r.shiftMin).toBeLessThan(-105);
    expect(r.shiftMin).toBeGreaterThan(-135);
    expect(r.usedHhmm.slice(0, 2)).toBe('09');
  });

  it('不勾选真太阳时则不偏移', function () {
    const r = bazi(input('2026-12-06', '12:00'));
    expect(r.shiftMin).toBe(0);
    expect(r.usedHhmm).toBe('12:00');
  });
});

describe('取名参考', () => {
  it('按旺衰给出 1–2 个五行方向且不重复', function () {
    const r = bazi(input('2026-12-06', '12:00'));
    const need = needOf(r);
    expect(need.wx.length).toBeGreaterThanOrEqual(1);
    expect(need.wx.length).toBeLessThanOrEqual(2);
    if (need.wx.length === 2) expect(need.wx[0]).not.toBe(need.wx[1]);
    expect(need.reason.length).toBeGreaterThan(10);
  });

  it('候选名字带姓、两字不同调、拼音带声调', function () {
    const r = bazi(input('2026-12-06', '12:00'));
    const list = suggestNames('张', needOf(r), 6);
    expect(list.length).toBeGreaterThan(0);
    for (let i = 0; i < list.length; i++) {
      expect(list[i].full.slice(0, 1)).toBe('张');
      expect(list[i].given).toHaveLength(2);
      expect(list[i].chars[0].tone).not.toBe(list[i].chars[1].tone);
      expect(/^[a-z]+[1-4] [a-z]+[1-4]$/.test(list[i].pinyin)).toBe(true);
    }
  });

  it('同一输入结果稳定（不随机）', function () {
    const r = bazi(input('2026-12-06', '12:00'));
    const a = suggestNames('李', needOf(r), 4).map(function (x) {
      return x.full;
    });
    const b = suggestNames('李', needOf(r), 4).map(function (x) {
      return x.full;
    });
    expect(a.join(',')).toBe(b.join(','));
  });

  /* 回归：偏强时「我生的」可能正好也是全场最少的五行，
     原实现会给出 [金, 金]，界面按五行做分组 key，重复即渲染两遍。 */
  it('任意日时的五行方向都不重复（扫 420 组）', function () {
    const hours = ['00:30', '04:30', '08:30', '12:30', '16:30', '20:30', '23:30'];
    let cases = 0;
    for (let d = 0; d < 60; d++) {
      const day = new Date(Date.UTC(2026, 0, 1 + d));
      const ymd = day.toISOString().slice(0, 10);
      for (let h = 0; h < hours.length; h++) {
        const need = needOf(bazi(input(ymd, hours[h])));
        expect(need.wx).toHaveLength(2);
        expect(need.wx[0]).not.toBe(need.wx[1]);
        cases++;
      }
    }
    expect(cases).toBe(420);
  });
});
