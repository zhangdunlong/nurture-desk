import { describe, expect, it } from 'vitest';
import { fmtMin, sleepMinutes, sleepStats } from './core';

/**
 * 睡眠统计的边界都在这里。
 * 最容易错的三处：跨夜按哪天归属、没结束的段不能当 0 分钟算进平均、
 * 「最长一段」不能被正在睡的那段顶掉。
 */
describe('睡眠记录统计', () => {
  const now = new Date('2026-12-10T12:00:00');

  it('一段完整睡眠：时长按起止算', () => {
    expect(sleepMinutes({ at: '2026-12-10T09:00', endAt: '2026-12-10T10:30' })).toBe(90);
  });

  it('没有结束时间的不算时长——不假装它已经睡完', () => {
    expect(sleepMinutes({ at: '2026-12-10T09:00' })).toBe(0);
  });

  it('结束早于开始（数据脏）返回 0，不返回负数', () => {
    expect(sleepMinutes({ at: '2026-12-10T10:00', endAt: '2026-12-10T09:00' })).toBe(0);
  });

  it('按入睡那天归属：23:00 睡到次日 07:00 记在前一天', () => {
    const items = [{ at: '2026-12-09T23:00', endAt: '2026-12-10T07:00', kind: 'night' }];
    expect(sleepStats(items, '2026-12-09').totalMin).toBe(480);
    /* 第二天不应该因为「醒了」就把这 8 小时再算一遍 */
    expect(sleepStats(items, '2026-12-10').totalMin).toBe(0);
  });

  it('小睡与夜间分开累计，总时长是两者之和', () => {
    const items = [
      { at: '2026-12-10T09:00', endAt: '2026-12-10T09:45', kind: 'nap' },
      { at: '2026-12-10T13:00', endAt: '2026-12-10T14:30', kind: 'nap' },
      { at: '2026-12-10T20:00', endAt: '2026-12-10T22:00', kind: 'night' },
    ];
    const st = sleepStats(items, '2026-12-10', now);
    expect(st.sessions).toBe(3);
    expect(st.napMin).toBe(135);
    expect(st.nightMin).toBe(120);
    expect(st.totalMin).toBe(255);
    expect(st.longestMin).toBe(120);
  });

  it('没有 kind 的旧记录按小睡计入，不丢时长', () => {
    const st = sleepStats([{ at: '2026-12-10T09:00', endAt: '2026-12-10T10:00' }], '2026-12-10', now);
    expect(st.napMin).toBe(60);
    expect(st.totalMin).toBe(60);
  });

  it('距上次醒来按最近一次有结束时间的段算', () => {
    const items = [
      { at: '2026-12-10T09:00', endAt: '2026-12-10T10:00' },
      { at: '2026-12-10T10:40', endAt: '2026-12-10T11:00' },
    ];
    expect(sleepStats(items, '2026-12-10', now).sinceWakeMin).toBe(60);
  });

  it('没有任何记录时 sinceWakeMin 为 -1，不显示成 0 分钟前', () => {
    expect(sleepStats([], '2026-12-10', now).sinceWakeMin).toBe(-1);
  });

  it('fmtMin 人话化', () => {
    expect(fmtMin(0)).toBe('0 分');
    expect(fmtMin(45)).toBe('45 分');
    expect(fmtMin(60)).toBe('1 小时');
    expect(fmtMin(135)).toBe('2 小时 15 分');
  });
});
