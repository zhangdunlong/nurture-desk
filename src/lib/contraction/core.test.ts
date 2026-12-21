import { describe, expect, it } from 'vitest';
import {
  buildContractionPayload,
  contractionGapSec,
  contractionNote,
  contractionViews,
  formatPadClock,
  lastContractionEndMs,
  localClock,
  parseContractionEvent,
} from './core';

/**
 * 宫缩计时口径（与常见孕期 App「数宫缩」一致）：
 * 开始 / 结束点同一个大圆；自动算开始时间 HH:MM:SS、持续时长 mm:ss、间隔 mm:ss。
 * 间隔不足 1 分钟不记（不出现「间隔 0」）；payload 保留 durationSec/gapMin 兼容旧数据与事件标题。
 */
describe('宫缩 · 时长与间隔口径', function () {
  const t0 = new Date('2026-12-18T10:16:53').getTime();

  it('时钟与时长文案', function () {
    expect(localClock(t0)).toBe('10:16:53');
    expect(localClock(NaN)).toBe('');
    expect(formatPadClock(0)).toBe('00:00');
    expect(formatPadClock(10)).toBe('00:10');
    expect(formatPadClock(62)).toBe('01:02');
    expect(formatPadClock(3661)).toBe('1:01:01');
    expect(formatPadClock(-5)).toBe('00:00');
  });

  it('第一次没有上一次结束：无间隔；时长至少 1 秒；保留 gapMin 兼容字段仅在有间隔时写', function () {
    const p = buildContractionPayload(t0, t0 + 10000, null);
    expect(p.durationSec).toBe(10);
    expect(p.startClock).toBe('10:16:53');
    expect(p.endClock).toBe('10:17:03');
    expect(p.endMs).toBe(t0 + 10000);
    expect(p.gapSec).toBeUndefined();
    expect(p.gapMin).toBeUndefined();
    const zero = buildContractionPayload(t0, t0);
    expect(zero.durationSec).toBe(1);
    const back = buildContractionPayload(t0, t0 - 5000);
    expect(back.durationSec).toBe(1);
    expect(back.endMs).toBe(t0);
  });

  it('距上一次结束 ≥ 1 分钟才有间隔；不足 1 分钟当作无间隔', function () {
    const prevEnd = t0 - 5 * 60 * 1000 - 9000; // 5 分 09 秒前
    const p = buildContractionPayload(t0, t0 + 26000, prevEnd);
    expect(p.durationSec).toBe(26);
    expect(p.gapSec).toBe(309);
    expect(p.gapMin).toBe(5);
    expect(contractionNote(p.gapSec)).toBe('间隔 5 分 9 秒');
    expect(contractionGapSec(t0, t0 - 59000)).toBeNull();
    expect(contractionGapSec(t0, t0 - 60000)).toBe(60);
    expect(contractionGapSec(t0, undefined)).toBeNull();
    expect(contractionGapSec(t0, NaN as unknown as number)).toBeNull();
    const short = buildContractionPayload(t0, t0 + 1000, t0 - 30000);
    expect(short.gapSec).toBeUndefined();
    expect(short.gapMin).toBeUndefined();
    expect(contractionNote(undefined)).toBeUndefined();
    expect(contractionNote(59)).toBeUndefined();
  });
});

describe('宫缩 · 事件解析与历史列表', function () {
  const base = new Date('2026-12-18T10:16:53').getTime();

  it('新数据：完整解析开始时间 / 持续时长 / 间隔', function () {
    const v = parseContractionEvent({
      id: 'c1',
      at: '2026-12-18T10:16:53',
      endAt: '2026-12-18T10:17:19',
      payload: {
        durationSec: 26,
        gapSec: 309,
        gapMin: 5,
        startClock: '10:16:53',
        endClock: '10:17:19',
        endMs: base + 26000,
      },
    });
    expect(v).not.toBeNull();
    if (!v) return;
    expect(v.id).toBe('c1');
    expect(v.startClock).toBe('10:16:53');
    expect(v.endClock).toBe('10:17:19');
    expect(v.durSec).toBe(26);
    expect(v.durText).toBe('00:26');
    expect(v.gapSec).toBe(309);
    expect(v.gapText).toBe('05:09');
  });

  it('老数据：只有 durationSec / gapMin / 分钟级 at、endAt 时也能显示', function () {
    const old = parseContractionEvent({
      at: '2026-12-18T10:16',
      endAt: '2026-12-18T10:17',
      payload: { durationSec: 45, gapMin: 6 },
    });
    expect(old).not.toBeNull();
    if (!old) return;
    expect(old.startClock).toBe('10:16');
    expect(old.endClock).toBe('10:17');
    expect(old.durSec).toBe(45);
    expect(old.gapSec).toBe(360);
    expect(old.gapText).toBe('06:00');
    const noGap = parseContractionEvent({ at: '2026-12-18T10:16:53', payload: { durationSec: 12 } });
    expect(noGap && noGap.endClock).toBe('');
    expect(noGap && noGap.gapSec).toBeNull();
    expect(noGap && noGap.gapText).toBe('—');
    const derived = parseContractionEvent({ at: '2026-12-18T10:00:00', endAt: '2026-12-18T10:00:30', payload: {} });
    expect(derived && derived.durSec).toBe(30);
    expect(derived && derived.endMs).toBe(new Date('2026-12-18T10:00:30').getTime());
    expect(parseContractionEvent({ at: 'bad', payload: {} })).toBeNull();
    expect(parseContractionEvent({ at: '2026-12-18T10:00:00', payload: {}, deletedAt: '2026-12-18T10:01' })).toBeNull();
  });

  it('列表最新在前；上一次结束时刻取开始最晚的一条', function () {
    const events = [
      { id: 'a', at: '2026-12-18T10:16:53', payload: { durationSec: 10, endMs: base + 10000 } },
      { id: 'b', at: '2026-12-18T10:26:45', endAt: '2026-12-18T10:27:11', payload: { durationSec: 26 } },
      { id: 'c', at: '2026-12-18T10:06:00', payload: { durationSec: 5 } },
      { at: '2026-12-18T11:00:00', payload: { durationSec: 5 }, deletedAt: '2026-12-18T11:01' },
    ];
    const views = contractionViews(events);
    expect(views.map(function (v) { return v.id; })).toEqual(['b', 'a', 'c']);
    expect(lastContractionEndMs(events)).toBe(new Date('2026-12-18T10:27:11').getTime());
    expect(lastContractionEndMs([])).toBeNull();
  });
});
