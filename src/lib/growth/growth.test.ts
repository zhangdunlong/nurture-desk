import { describe, expect, it } from 'vitest';
import {
  CHECKPOINTS,
  checkpointFor,
  correctedHint,
  gradeOf,
  nextCheckpoint,
  warningsFor,
  DIMS,
} from './milestones';
import { FOOD_BOTTOM_LINES, FOOD_STAGES, CHOKING_RISK, foodStageFor } from './food';
import { NIP_SCHEDULE, OVERDUE_NOTE, scheduleOf, vacStats } from './vaccine';
import { judge, PERCENTILE_NOTE, pointsOf, trendOf, type Measure } from './trend';

describe('发育标志自查', () => {
  it('八个月龄点、每点五维度齐全且不重复', () => {
    expect(CHECKPOINTS.map(function (c) {
      return c.month;
    })).toEqual([3, 6, 8, 12, 18, 24, 30, 36]);
    for (const c of CHECKPOINTS) {
      for (const d of DIMS) {
        expect(typeof c.items[d.key]).toBe('string');
        expect(c.items[d.key].length).toBeGreaterThan(2);
      }
    }
  });

  it('已到达的最近月龄点：不足 3 月龄不对表', () => {
    expect(checkpointFor(2)).toBe(null);
    expect(checkpointFor(3)!.month).toBe(3);
    expect(checkpointFor(5)!.month).toBe(3);
    expect(checkpointFor(7)!.month).toBe(6);
    expect(checkpointFor(20)!.month).toBe(18);
    expect(checkpointFor(40)!.month).toBe(36);
    expect(nextCheckpoint(7)!.month).toBe(8);
    expect(nextCheckpoint(36)).toBe(null);
  });

  it('四档判读照原文，不自己发明阈值', () => {
    expect(gradeOf(0, false).grade).toBe('ok');
    expect(gradeOf(1, false).grade).toBe('watch');
    expect(gradeOf(2, false).grade).toBe('see');
    expect(gradeOf(5, false).grade).toBe('see');
    /* 倒退优先级最高：不论几项，直接立即就医 */
    expect(gradeOf(0, true).grade).toBe('urgent');
    expect(gradeOf(3, true).grade).toBe('urgent');
  });

  it('判读文案不含诊断性词汇', () => {
    const all = [gradeOf(0, false), gradeOf(1, false), gradeOf(2, false), gradeOf(3, true)];
    for (const g of all) {
      expect(/迟缓|落后|智力|异常$/.test(g.title + g.action)).toBe(false);
    }
  });

  it('预警信号按年龄段给，不跨段', () => {
    expect(warningsFor(6).length).toBe(1);
    expect(warningsFor(6)[0].label.indexOf('0 — 1') >= 0).toBe(true);
    expect(warningsFor(20)[0].label.indexOf('1 — 3') >= 0).toBe(true);
    expect(warningsFor(36)[0].label.indexOf('1 — 3') >= 0).toBe(true);
  });

  it('早产儿提示只在早产且未满 24 月龄出现', () => {
    expect(correctedHint(6, 40)).toBe(null);
    expect(correctedHint(6, 34)!.indexOf('矫正月龄') >= 0).toBe(true);
    expect(correctedHint(30, 34)!.indexOf('不再做矫正') >= 0).toBe(true);
  });
});

describe('辅食进阶', () => {
  it('6—36 月龄被完整覆盖，无空洞无重叠', () => {
    for (let m = 6; m < 36; m++) {
      const s = foodStageFor(m);
      expect(s, m + ' 月龄没有对应阶段').not.toBe(null);
    }
    expect(foodStageFor(5)).toBe(null);
    expect(foodStageFor(36)).toBe(null);
    for (let i = 1; i < FOOD_STAGES.length; i++) {
      expect(FOOD_STAGES[i].fromMonth).toBe(FOOD_STAGES[i - 1].toMonth);
    }
  });

  it('每个阶段都写明质地、餐次、奶量、铁来源、份量', () => {
    for (const s of FOOD_STAGES) {
      expect(s.texture.length).toBeGreaterThan(10);
      expect(s.meals.length).toBeGreaterThan(5);
      expect(s.milk.length).toBeGreaterThan(5);
      expect(s.iron.length).toBeGreaterThan(10);
      expect(s.amount.length).toBeGreaterThan(5);
      expect(s.tips.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('底线写明禁盐禁糖、1 岁内禁蜂蜜、维 D 与铁', () => {
    const text = FOOD_BOTTOM_LINES.map(function (l) {
      return l.text;
    }).join(' ');
    expect(text.indexOf('不加盐')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('蜂蜜')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('维生素 D')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('回应式喂养')).toBeGreaterThanOrEqual(0);
  });

  it('防噎清单覆盖最常见的六类', () => {
    const text = CHOKING_RISK.map(function (c) {
      return c.name;
    }).join(' ');
    for (const k of ['坚果', '葡萄', '果冻', '汤圆', '爆米花', '硬糖']) {
      expect(text.indexOf(k), k).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('免疫规划排期', () => {
  const done: string[] = [];
  const rows = scheduleOf('2023-03-15', '2023-09-20', done);

  it('按月龄折算到期日，且按月龄升序', () => {
    expect(rows.length).toBe(NIP_SCHEDULE.length);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].month).toBeGreaterThanOrEqual(rows[i - 1].month);
    }
    expect(rows[0].around).toBe('2023-03-15');
    const hepb2 = rows.filter(function (r) {
      return r.key === 'hepb2';
    })[0];
    expect(hepb2.around).toBe('2023-04-15');
  });

  it('0—36 月龄都有条目，不缺整段', () => {
    const months = NIP_SCHEDULE.map(function (v) {
      return v.month;
    });
    expect(months.indexOf(0)).toBeGreaterThanOrEqual(0);
    expect(months.indexOf(36)).toBeGreaterThanOrEqual(0);
    expect(Math.max.apply(null, months)).toBeLessThanOrEqual(36);
  });

  it('到期 / 已打 统计正确', () => {
    const s = vacStats(rows);
    expect(s.total).toBe(rows.length);
    expect(s.done).toBe(0);
    /* 6 月龄那天只有月龄 ≤ 6 的条目到期，剩下的还没到 */
    const dueNow = NIP_SCHEDULE.filter(function (v) {
      return v.month <= 6;
    }).length;
    expect(s.overdue).toBe(dueNow);
    expect(s.overdue).toBeLessThan(s.total);
    const half = rows.slice(0, 5).map(function (r) {
      return r.key;
    });
    const s2 = vacStats(scheduleOf('2023-03-15', '2023-09-20', half));
    expect(s2.done).toBe(5);
    expect(s2.next!.key).toBe(rows[5].key);
  });

  it('未到月龄的不算逾期', () => {
    const early = scheduleOf('2023-03-15', '2023-04-20', []);
    const s = vacStats(early);
    expect(s.overdue).toBeLessThan(s.total);
    expect(s.next!.due).toBe(true);
  });

  it('逾期提示写明可以补种，不制造恐慌', () => {
    expect(OVERDUE_NOTE.indexOf('补种')).toBeGreaterThanOrEqual(0);
    expect(/失效|作废/.test(OVERDUE_NOTE)).toBe(true);
    expect(OVERDUE_NOTE.indexOf('不等于失效')).toBeGreaterThanOrEqual(0);
  });
});

describe('生长趋势判读', () => {
  const list: Measure[] = [
    { id: 'm1', date: '2023-03-15', weightKg: 3.3, lengthCm: 50, headCm: 34 },
    { id: 'm2', date: '2023-04-15', weightKg: 4.4, lengthCm: 54 },
    { id: 'm3', date: '2023-05-15', weightKg: 5.2, lengthCm: 57 },
  ];

  it('点位按日期升序，缺项跳过', () => {
    const pts = pointsOf(list, 'weight');
    expect(pts.length).toBe(3);
    expect(pts[0].value).toBe(3.3);
    expect(pointsOf(list, 'head').length).toBe(1);
  });

  it('最近一次与上一次的差、间隔、月均', () => {
    const t = trendOf(pointsOf(list, 'weight'), '2023-05-16');
    expect(t.latest!.value).toBe(5.2);
    expect(t.prev!.value).toBe(4.4);
    expect(t.delta).toBeCloseTo(0.8, 5);
    expect(t.gapDays).toBe(30);
    expect(t.sinceDays).toBe(1);
    /* 3.3→5.2 kg 跨 61 天，折到每月（30.44 天）约 +0.95 kg */
    expect(t.perMonth).toBeCloseTo(0.95, 1);
  });

  it('掉称给「先看两周」而不是直接让挂号', () => {
    const drop: Measure[] = [
      { id: 'a', date: '2023-05-01', weightKg: 6.2 },
      { id: 'b', date: '2023-05-20', weightKg: 5.9 },
    ];
    const j = judge('weight', trendOf(pointsOf(drop, 'weight'), '2023-05-21'));
    expect(j.level).toBe('watch');
    expect(j.detail.indexOf('2—4 周') >= 0).toBe(true);
  });

  it('一个月不长 → 要去儿保', () => {
    const flat: Measure[] = [
      { id: 'a', date: '2023-05-01', weightKg: 6.2 },
      { id: 'b', date: '2023-06-05', weightKg: 6.21 },
    ];
    expect(judge('weight', trendOf(pointsOf(flat, 'weight'), '2023-06-06')).level).toBe('see');
  });

  it('头围两个月不长 → 要去儿保', () => {
    const flat: Measure[] = [
      { id: 'a', date: '2023-05-01', headCm: 41 },
      { id: 'b', date: '2023-07-10', headCm: 41 },
    ];
    expect(judge('head', trendOf(pointsOf(flat, 'head'), '2023-07-11')).level).toBe('see');
  });

  it('只记一次不下结论', () => {
    const one: Measure[] = [{ id: 'a', date: '2023-05-01', weightKg: 6.2 }];
    const j = judge('weight', trendOf(pointsOf(one, 'weight'), '2023-05-02'));
    expect(j.level).toBe('ok');
    expect(j.title.indexOf('只有 1 次') >= 0).toBe(true);
  });

  it('间隔太久先提醒补量，不判异常', () => {
    const old: Measure[] = [
      { id: 'a', date: '2023-01-01', weightKg: 4 },
      { id: 'b', date: '2023-02-01', weightKg: 5 },
    ];
    const j = judge('weight', trendOf(pointsOf(old, 'weight'), '2023-06-01'));
    expect(j.level).toBe('watch');
    expect(j.title.indexOf('没量') >= 0).toBe(true);
  });

  it('口径说明明确写了不做百分位、不猜', () => {
    expect(PERCENTILE_NOTE.indexOf('不做百分位')).toBeGreaterThanOrEqual(0);
    expect(PERCENTILE_NOTE.indexOf('WS/T 423') >= 0).toBe(true);
  });
});
