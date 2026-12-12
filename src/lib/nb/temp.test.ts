import { describe, expect, it } from 'vitest';
import { evalRedFlags, tempBand, tempStats } from './core';

const BORN = '2023-03-15T08:00';

/** 造一条「刚刚测的」体温，避免固定日期随日历失效 */
function justNow(minAgo: number): string {
  return new Date(Date.now() - minAgo * 60000).toISOString();
}

function tempHits(hits: { id: string }[]): string[] {
  return hits
    .filter(function (h) {
      return h.id.indexOf('nrf-temp') === 0;
    })
    .map(function (h) {
      return h.id;
    });
}

describe('体温分档', () => {
  it('<36 偏低、36–37.4 正常、37.5–37.9 偏高、≥38 发热', function () {
    expect(tempBand(35.5)).toBe('low');
    expect(tempBand(36)).toBe('normal');
    expect(tempBand(37.4)).toBe('normal');
    expect(tempBand(37.5)).toBe('warm');
    expect(tempBand(37.9)).toBe('warm');
    expect(tempBand(38)).toBe('fever');
    expect(tempBand(39.2)).toBe('fever');
  });

  it('统计今日次数、今日最高与最近一次', function () {
    const st = tempStats(
      [
        { at: '2026-03-10T08:00', celsius: 36.8 },
        { at: '2026-03-11T08:10', celsius: 37.6 },
        { at: '2026-03-11T20:05', celsius: 36.9 },
      ],
      '2026-03-11'
    );
    expect(st.todayCount).toBe(2);
    expect(st.maxToday).toBe(37.6);
    expect(st.todayLast && st.todayLast.celsius).toBe(36.9);
    expect(st.last && st.last.celsius).toBe(36.9);
  });

  it('一条都没有时不炸，返回空统计', function () {
    const st = tempStats([], '2026-03-11');
    expect(st.last).toBeUndefined();
    expect(st.todayCount).toBe(0);
    expect(st.maxToday).toBe(0);
  });
});

describe('体温接进红线', () => {
  it('≥38℃ 触发最高级，动作是立即就医，文案带数值', function () {
    const flags = evalRedFlags({
      ageDays: 3,
      wet: 6,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 2,
      symptoms: [],
      tempC: 38.4,
      tempAt: justNow(10),
    });
    const hit = flags.hits.filter(function (h) {
      return h.id === 'nrf-temp-fever';
    })[0];
    expect(hit).toBeTruthy();
    expect(hit.level).toBe(3);
    expect(hit.action).toBe('立即就医');
    expect(hit.label.indexOf('38.4')).toBeGreaterThan(0);
  });

  it('<36℃ 也触发最高级（低体温不是小事）', function () {
    const flags = evalRedFlags({
      ageDays: 1,
      wet: 3,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 3,
      symptoms: [],
      tempC: 35.6,
      tempAt: justNow(5),
    });
    expect(flags.level).toBe(3);
    expect(tempHits(flags.hits)).toContain('nrf-temp-low');
  });

  it('37.5–37.9 只提醒复测，不升级为立即就医', function () {
    const flags = evalRedFlags({
      ageDays: 3,
      wet: 6,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 2,
      symptoms: [],
      tempC: 37.7,
      tempAt: justNow(30),
    });
    expect(tempHits(flags.hits)).toContain('nrf-temp-warm');
    expect(flags.level).toBeLessThan(3);
  });

  it('超过 24 小时的旧体温不再挂横幅', function () {
    const stale = evalRedFlags({
      ageDays: 5,
      wet: 6,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 1,
      symptoms: [],
      tempC: 38.6,
      tempAt: new Date(Date.now() - 30 * 3600 * 1000).toISOString(),
    });
    expect(tempHits(stale.hits)).toEqual([]);
  });

  it('跨零点但未满 24 小时的仍算数（凌晨测的发热不该因为过了零点就消失）', function () {
    const fresh = evalRedFlags({
      ageDays: 1,
      wet: 6,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 1,
      symptoms: [],
      tempC: 38.6,
      tempAt: new Date(Date.now() - 20 * 3600 * 1000).toISOString(),
    });
    expect(tempHits(fresh.hits)).toContain('nrf-temp-fever');
  });

  it('没记体温时不会凭空产生体温红线', function () {
    const flags = evalRedFlags({
      ageDays: 3,
      wet: 6,
      firstStoolAt: 'x',
      bornAt: BORN,
      weightLossPct: 2,
      symptoms: [],
    });
    expect(tempHits(flags.hits)).toEqual([]);
  });
});

describe('呛奶进了最高级信号表', function () {
  it('ns-choke 存在且为 level 3', async function () {
    const core = await import('./core');
    const hit = core.MANUAL_SYMPTOMS.filter(function (m) {
      return m.id === 'ns-choke';
    })[0];
    expect(hit).toBeTruthy();
    expect(hit.level).toBe(3);
    expect(hit.action).toBe('立即就医');
  });

  it('今日页只列四条，且包含呛奶与两条体温', async function () {
    const core = await import('./core');
    expect(core.TOP_SIGNALS.length).toBe(4);
    const ids = core.TOP_SIGNALS.map(function (m) {
      return m.id;
    });
    expect(ids).toContain('ns-choke');
    expect(ids).toContain('ns-temp-high');
    expect(ids).toContain('ns-temp-low');
  });
});
