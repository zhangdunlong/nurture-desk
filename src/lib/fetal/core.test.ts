import { describe, expect, it } from 'vitest';
import {
  FETAL_MERGE_GAP_MS,
  buildFetalBackfill,
  buildFetalPayload,
  emptyFetalDraft,
  fetalDayReport,
  fetalDayReports,
  fetalElapsedSec,
  fetalEventTag,
  fetalPeriodFromHour,
  fetalSessionAtMs,
  fetalSummary,
  fetalWindowReached,
  fetalWindowRemainSec,
  formatFetalClock,
  formatFetalDuration,
  formatFetalRemain,
  normalizeFetalDraft,
  setFetalPeriod,
  setFetalWindow,
  startFetalDraft,
  tapFetalDraft,
  untapFetalDraft,
  type FetalDraft,
} from './core';

/**
 * 胎动计数口径：不设绝对阈值，只做计数、计时、连续动作估算与「和自己平日比」的汇总。
 * 这些用例钉住：有效胎动合并、计时/窗口、草稿恢复、payload 兼容、补记校验、7 天趋势基线。
 */
describe('胎动 · 计数与有效胎动合并', function () {
  const t0 = new Date('2026-12-18T19:30:00').getTime();

  it('第一次点击自动开始计时，原始次数与有效次数都从 0 → 1', function () {
    const d = tapFetalDraft({ ...emptyFetalDraft(t0), period: 'evening' }, t0);
    expect(d.count).toBe(1);
    expect(d.effective).toBe(1);
    expect(d.startAt).toBe(t0);
    expect(d.lastAt).toBe(t0);
    expect(d.period).toBe('evening');
  });

  it('5 分钟内连续点击算同一串连续动作：原始次数累加，有效次数不涨', function () {
    let d = emptyFetalDraft(t0);
    d = tapFetalDraft(d, t0);
    d = tapFetalDraft(d, t0 + 2000);
    d = tapFetalDraft(d, t0 + 5 * 60 * 1000);
    expect(d.count).toBe(3);
    expect(d.effective).toBe(1);
    expect(d.startAt).toBe(t0);
  });

  it('间隔超过 5 分钟才算新的有效胎动', function () {
    let d = emptyFetalDraft(t0);
    d = tapFetalDraft(d, t0);
    d = tapFetalDraft(d, t0 + FETAL_MERGE_GAP_MS + 1);
    expect(d.count).toBe(2);
    expect(d.effective).toBe(2);
    d = tapFetalDraft(d, t0 + FETAL_MERGE_GAP_MS + 5000);
    expect(d.count).toBe(3);
    expect(d.effective).toBe(2);
  });

  it('时钟回拨时按新的连续动作处理，不出现负数或异常', function () {
    let d = emptyFetalDraft(t0);
    d = tapFetalDraft(d, t0);
    d = tapFetalDraft(d, t0 - 10000);
    expect(d.count).toBe(2);
    expect(d.effective).toBe(2);
    expect(d.startAt).toBe(t0);
  });

  it('减一次：有效次数不超过剩余次数；减到 0 时本轮计时归零', function () {
    let d = emptyFetalDraft(t0);
    d = tapFetalDraft(d, t0);
    d = tapFetalDraft(d, t0 + 1000);
    d = untapFetalDraft(d);
    expect(d.count).toBe(1);
    expect(d.effective).toBe(1);
    d = untapFetalDraft(d);
    expect(d.count).toBe(0);
    expect(d.effective).toBe(0);
    expect(d.startAt).toBeNull();
    expect(d.lastAt).toBeNull();
    expect(untapFetalDraft(d).count).toBe(0);
  });

  it('次数上限 9999，不再增加', function () {
    const full: FetalDraft = { ...emptyFetalDraft(t0), count: 9999, effective: 500 };
    const d = tapFetalDraft(full, t0 + 10 * 60 * 1000);
    expect(d.count).toBe(9999);
    expect(d.effective).toBe(500);
  });

  it('可选时段与计时窗口', function () {
    let d = emptyFetalDraft(t0);
    d = setFetalPeriod(d, 'morning');
    d = setFetalWindow(d, 60);
    expect(d.period).toBe('morning');
    expect(d.windowMin).toBe(60);
    expect(setFetalPeriod(d, 'morning')).toBe(d);
    expect(setFetalWindow(d, 60)).toBe(d);
  });

  it('按小时给时段默认值：5–10 早、11–16 中、其余晚', function () {
    expect(fetalPeriodFromHour(5)).toBe('morning');
    expect(fetalPeriodFromHour(10)).toBe('morning');
    expect(fetalPeriodFromHour(11)).toBe('noon');
    expect(fetalPeriodFromHour(16)).toBe('noon');
    expect(fetalPeriodFromHour(17)).toBe('evening');
    expect(fetalPeriodFromHour(4)).toBe('evening');
    expect(fetalPeriodFromHour(23)).toBe('evening');
  });
});

describe('胎动 · 计时与窗口', function () {
  const start = new Date('2026-12-18T20:00:00').getTime();

  it('计时秒数按真实开始时刻算，未开始或回拨不出现负数', function () {
    expect(fetalElapsedSec({ startAt: start }, start + 65000)).toBe(65);
    expect(fetalElapsedSec({ startAt: null }, start + 65000)).toBe(0);
    expect(fetalElapsedSec({ startAt: start }, start - 5000)).toBe(0);
  });

  it('不限时没有窗口剩余；选了窗口按分钟倒计并在到点后标 reached', function () {
    expect(fetalWindowRemainSec({ startAt: start, windowMin: 0 as const }, start + 1000)).toBeNull();
    expect(fetalWindowReached({ startAt: start, windowMin: 0 as const }, start + 999999)).toBe(false);

    const half = { startAt: start, windowMin: 30 as const };
    expect(fetalWindowRemainSec(half, start + 600000)).toBe(1200);
    expect(fetalWindowRemainSec(half, start + 1000)).toBe(1799);
    expect(fetalWindowReached(half, start + 1799000)).toBe(false);
    expect(fetalWindowReached(half, start + 1800000)).toBe(true);
    expect(fetalWindowRemainSec(half, start + 2000000)).toBe(0);
    expect(fetalWindowReached({ startAt: start, windowMin: 60 as const }, start + 3600000)).toBe(true);
  });

  it('计时显示与时长文案', function () {
    expect(formatFetalClock(0)).toBe('00:00');
    expect(formatFetalClock(65)).toBe('01:05');
    expect(formatFetalClock(3600)).toBe('01:00:00');
    expect(formatFetalClock(-3)).toBe('00:00');
    expect(formatFetalDuration(0)).toBe('0 秒');
    expect(formatFetalDuration(45)).toBe('45 秒');
    expect(formatFetalDuration(600)).toBe('10 分');
    expect(formatFetalDuration(750)).toBe('12 分 30 秒');
    expect(formatFetalRemain(3600)).toBe('60:00');
    expect(formatFetalRemain(65)).toBe('01:05');
    expect(formatFetalRemain(0)).toBe('00:00');
    expect(formatFetalRemain(-5)).toBe('00:00');
  });

  it('保存时刻取第一次点击；异常未来时间回落到保存时刻', function () {
    const now = start + 60000;
    expect(fetalSessionAtMs({ startAt: start }, now)).toBe(start);
    expect(fetalSessionAtMs({ startAt: now + 5000 }, now)).toBe(now);
    expect(fetalSessionAtMs({ startAt: null }, now)).toBe(now);
  });
});

describe('胎动 · 保存载荷与草稿恢复', function () {
  const t0 = new Date('2026-12-18T19:30:00').getTime();

  it('payload 保留 count，附加有效次数、时长、时段与窗口', function () {
    let d: FetalDraft = { ...emptyFetalDraft(t0), period: 'evening', windowMin: 30 };
    d = tapFetalDraft(d, t0);
    d = tapFetalDraft(d, t0 + 30000);
    const p = buildFetalPayload(d, t0 + 120000);
    expect(p.count).toBe(2);
    expect(p.effective).toBe(1);
    expect(p.durationSec).toBe(120);
    expect(p.period).toBe('evening');
    expect(p.windowMin).toBe(30);
  });

  it('默认按 1 小时窗口数一轮：没手动选也写 windowMin=60；选「不限时」才不写；刚开始就保存不写 0 秒时长', function () {
    const d = tapFetalDraft({ ...emptyFetalDraft(t0), period: 'noon' }, t0);
    const p = buildFetalPayload(d, t0);
    expect(p.count).toBe(1);
    expect(p.effective).toBe(1);
    expect(p.durationSec).toBeUndefined();
    expect(p.windowMin).toBe(60);
    expect(p.period).toBe('noon');
    const free = tapFetalDraft(setFetalWindow({ ...emptyFetalDraft(t0), period: 'noon' }, 0), t0);
    expect(buildFetalPayload(free, t0).windowMin).toBeUndefined();
  });

  it('点大圆「开始」先记下开始时刻（0 次也可开始），重复点开始不重置', function () {
    const d0 = emptyFetalDraft(t0);
    expect(d0.windowMin).toBe(60);
    expect(d0.startAt).toBeNull();
    const started = startFetalDraft(d0, t0);
    expect(started.startAt).toBe(t0);
    expect(started.count).toBe(0);
    expect(started.period).toBe('evening');
    expect(startFetalDraft(started, t0 + 5000)).toBe(started);
    const tapped = tapFetalDraft(started, t0 + 60000);
    expect(tapped.startAt).toBe(t0);
    expect(tapped.count).toBe(1);
    expect(tapped.effective).toBe(1);
    expect(buildFetalPayload(tapped, t0 + 120000).durationSec).toBe(120);
  });

  it('本机草稿恢复：空、坏数据或 0 次不恢复；已点开始 0 次的草稿可续接；缺字段回落默认值', function () {
    expect(normalizeFetalDraft(null)).toBeNull();
    expect(normalizeFetalDraft('x')).toBeNull();
    expect(normalizeFetalDraft({ count: 0 })).toBeNull();
    expect(normalizeFetalDraft({ count: 0, startAt: null })).toBeNull();
    expect(normalizeFetalDraft({ count: -3 })).toBeNull();
    const started = normalizeFetalDraft({ count: 0, startAt: t0, period: 'noon', windowMin: 60 });
    expect(started).toEqual({ count: 0, effective: 0, startAt: t0, lastAt: null, period: 'noon', windowMin: 60 });
    expect(tapFetalDraft(started as FetalDraft, t0 + 30000).startAt).toBe(t0);
    const restored = normalizeFetalDraft({
      count: '3',
      effective: 1,
      startAt: t0,
      lastAt: t0 + 1000,
      period: 'morning',
      windowMin: 60,
    });
    expect(restored).toEqual({
      count: 3,
      effective: 1,
      startAt: t0,
      lastAt: t0 + 1000,
      period: 'morning',
      windowMin: 60,
    });
    const fallback = normalizeFetalDraft({ count: 2, effective: 99, startAt: 'bad', period: 'x', windowMin: 15 });
    expect(fallback).not.toBeNull();
    if (!fallback) return;
    expect(fallback.count).toBe(2);
    expect(fallback.effective).toBe(2);
    expect(fallback.startAt).toBeNull();
    expect(fallback.lastAt).toBeNull();
    expect(fallback.windowMin).toBe(60);
    expect(['morning', 'noon', 'evening'].indexOf(fallback.period)).toBeGreaterThanOrEqual(0);
  });
});

describe('胎动 · 按轮次与按天汇总（12 小时胎动数 / 预测胎动估算）', function () {
  it('每日按轮汇总：有效次数 / 实际点击 / 时段最佳，12 小时估算与预测仅作参考', function () {
    const events = [
      { id: 'a', at: '2026-12-18T08:20', payload: { count: 10, effective: 6, period: 'morning', durationSec: 3200 } },
      { id: 'b', at: '2026-12-18T12:05', payload: { count: 4, effective: 4, period: 'noon' } },
      { id: 'c', at: '2026-12-18T20:40', payload: { count: 8, effective: 5, period: 'evening' } },
      { id: 'd', at: '2026-12-18T21:10', payload: { count: 7, effective: 7, period: 'evening', backfill: true } },
      { id: 'e', at: '2026-12-17T09:00', payload: { count: 9 } }, // 老数据只有 count
      { id: 'f', at: '2026-12-18T10:00', payload: { count: 5, effective: 5 }, deletedAt: '2026-12-18T10:01' },
      { id: 'g', at: '2026-12-18T11:00', payload: { count: 0 } },
    ];
    const day = fetalDayReport(events, '2026-12-18');
    expect(day.rows.length).toBe(4);
    expect(day.rows[0].id).toBe('d');
    expect(day.rows[0].hm).toBe('21:10');
    expect(day.rows[0].backfill).toBe(true);
    expect(day.rounds).toBe(4);
    expect(day.totalEffective).toBe(6 + 4 + 5 + 7);
    expect(day.totalClicks).toBe(10 + 4 + 8 + 7);
    expect(day.periodBest).toEqual({ morning: 6, noon: 4, evening: 7 });
    // (早 6 + 中 4 + 晚 7) × 4 = 68
    expect(day.estimated12h).toBe(68);
    // 今日有效次数和 22 ÷ 4 轮 × 12 = 66
    expect(day.predicted12h).toBe(66);
    const old = fetalDayReport(events, '2026-12-17');
    expect(old.rows.length).toBe(1);
    expect(old.rows[0].effective).toBe(9);
    expect(old.rows[0].clicks).toBe(9);
    expect(old.periodBest).toEqual({ morning: 9, noon: 0, evening: 0 });
    expect(old.estimated12h).toBe(36);
    expect(old.rows[0].durationSec).toBeNull();
  });

  it('一天只数一轮也按轮次估算 12 小时数；空日期不列出；日期最新在前', function () {
    const events = [
      { id: '1', at: '2026-12-16T09:30', payload: { count: 5, effective: 3, period: 'morning' } },
      { id: '2', at: '2026-12-18T15:10', payload: { count: 2, effective: 2, period: 'noon' } },
      { at: '2026-12-17T08:00', payload: { count: 0 } },
      { at: '2026-12-19T08:00', payload: { count: 4 }, deletedAt: '2026-12-19T08:01' },
    ];
    const reports = fetalDayReports(events);
    expect(reports.map(function (r) { return r.date; })).toEqual(['2026-12-18', '2026-12-16']);
    const d18 = reports[0];
    expect(d18.periodBest).toEqual({ morning: 0, noon: 2, evening: 0 });
    expect(d18.estimated12h).toBe(8);
    expect(d18.predicted12h).toBe(24);
    expect(fetalDayReport([], '2026-12-18')).toMatchObject({ rows: [], rounds: 0, estimated12h: 0, predicted12h: 0 });
    expect(fetalDayReports([])).toEqual([]);
  });
});

describe('胎动 · 补记校验', function () {
  it('合法补记生成定点时刻、次数与时段，payload 带 backfill 标记', function () {
    const r = buildFetalBackfill({ date: '2026-12-17', time: '08:30', count: '4' as unknown as number, today: '2026-12-18' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.at).toBe('2026-12-17T08:30');
    expect(r.count).toBe(4);
    expect(r.period).toBe('morning');
    expect(r.payload).toEqual({ count: 4, period: 'morning', backfill: true });
    const eve = buildFetalBackfill({ date: '2026-12-18', time: '23:59', count: 12, today: '2026-12-18' });
    expect(eve.ok && eve.period).toBe('evening');
  });

  it('拒绝未来日期、不存在的日期、非法时间与越界次数', function () {
    expect(buildFetalBackfill({ date: '2026-12-19', time: '08:00', count: 1, today: '2026-12-18' })).toEqual({
      ok: false,
      err: '补记日期不能晚于今天',
    });
    expect(buildFetalBackfill({ date: '2026-02-31', time: '08:00', count: 1, today: '2026-12-18' }).ok).toBe(false);
    expect(buildFetalBackfill({ date: '2026-12-17', time: '24:00', count: 1, today: '2026-12-18' }).ok).toBe(false);
    expect(buildFetalBackfill({ date: '', time: '08:00', count: 1, today: '2026-12-18' }).ok).toBe(false);
    const zero = buildFetalBackfill({ date: '2026-12-17', time: '08:00', count: 0, today: '2026-12-18' });
    expect(zero).toEqual({ ok: false, err: '请填 1–999 之间的次数' });
    expect(buildFetalBackfill({ date: '2026-12-17', time: '08:00', count: 1000, today: '2026-12-18' }).ok).toBe(false);
    expect(buildFetalBackfill({ date: '2026-12-17', time: '08:00', count: NaN, today: '2026-12-18' }).ok).toBe(false);
  });
});

describe('胎动 · 近 7 天趋势与自身基线', function () {
  const today = '2026-12-18';
  const events = [
    { at: '2026-12-18T09:00', payload: { count: 10, effective: 6, period: 'morning' } },
    { at: '2026-12-18T15:00', payload: { count: 5, effective: 5, period: 'noon' } },
    { at: '2026-12-18T20:00', payload: { count: 3 } }, // 老数据只有 count
    { at: '2026-12-17T19:00', payload: { count: 20, effective: 12, period: 'evening' } },
    { at: '2026-12-16T08:00', payload: { count: 30, period: 'morning' } },
    { at: '2026-12-10T08:00', payload: { count: 99 } }, // 超过 7 天窗口
    { at: '2026-12-17T09:00', payload: { count: 5 }, deletedAt: '2026-12-17T09:05' },
    { at: '2026-12-17T10:00', payload: { count: 0 } },
  ];

  it('按日汇总轮数 / 总次数 / 有效次数，老数据缺 effective 时按 count 计', function () {
    const sum = fetalSummary(events, today, 7);
    expect(sum.days.length).toBe(7);
    expect(sum.days[0].date).toBe('2026-12-12');
    expect(sum.days[6].date).toBe(today);
    expect(sum.todaySessions).toBe(3);
    expect(sum.todayTotal).toBe(18);
    expect(sum.today).toBe(today);
    const todayStat = sum.days[6];
    expect(todayStat.sessions).toBe(3);
    expect(todayStat.total).toBe(18);
    expect(todayStat.effectiveTotal).toBe(6 + 5 + 3);
    expect(sum.days[5].total).toBe(20);
    expect(sum.days[4].total).toBe(30);
    expect(sum.days[3].total).toBe(0);
    expect(sum.maxDayTotal).toBe(30);
    expect(sum.totalSessions).toBe(5);
  });

  it('只拿往日有记录的日子算日均（不含今天），没有往日记录时为 null', function () {
    const sum = fetalSummary(events, today, 7);
    expect(sum.pastDays).toBe(2);
    expect(sum.baselineAvgTotal).toBe(25);
    expect(sum.baselineAvgSessions).toBe(1);

    const onlyToday = fetalSummary([{ at: '2026-12-18T09:00', payload: { count: 8 } }], today, 7);
    expect(onlyToday.pastDays).toBe(0);
    expect(onlyToday.baselineAvgTotal).toBeNull();
    expect(onlyToday.baselineAvgSessions).toBeNull();
    expect(onlyToday.maxDayTotal).toBe(8);

    const empty = fetalSummary([], today, 7);
    expect(empty.todaySessions).toBe(0);
    expect(empty.baselineAvgTotal).toBeNull();
    expect(empty.maxDayTotal).toBe(1);
    expect(empty.days.length).toBe(7);
  });

  it('窗口天数可调；窗口外记录不计入趋势', function () {
    const one = fetalSummary(events, today, 1);
    expect(one.days.length).toBe(1);
    expect(one.todaySessions).toBe(3);
    expect(one.pastDays).toBe(0);
    expect(one.baselineAvgTotal).toBeNull();
    const three = fetalSummary(events, today, 3);
    expect(three.days.length).toBe(3);
    expect(three.pastDays).toBe(2);
    expect(fetalSummary(events, today, 3).baselineAvgTotal).toBe(25);
  });

  it('最近记录附加说明：时段 / 补记 / 有效约 / 数了多久；老数据不给假信息', function () {
    expect(
      fetalEventTag({ at: '2026-12-18T20:00', payload: { count: 5, effective: 3, durationSec: 750, period: 'evening' } })
    ).toBe('晚上 · 有效约 3 次 · 数了 12 分 30 秒');
    expect(fetalEventTag({ at: '2026-12-17T08:30', payload: { count: 4, period: 'morning', backfill: true } })).toBe(
      '早上 · 补记'
    );
    expect(fetalEventTag({ at: '2026-12-17T09:00', payload: { count: 4, effective: 4 } })).toBe('');
    expect(fetalEventTag({ at: '2026-12-17', payload: {} })).toBe('');
  });
});
