import { describe, expect, it } from 'vitest';
import { jaundiceTrend } from './core';

const BORN = '2026-12-01T09:30';
/** 出生后第 n 天的中午，避免时区/边界把 ageDay 算偏 */
function day(n: number): string {
  const d = new Date(BORN);
  d.setDate(d.getDate() + n);
  const p = function (x: number) {
    return x < 10 ? '0' + x : String(x);
  };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T12:00';
}

describe('黄疸走势', () => {
  it('按出生日算日龄，乱序输入也会排好', () => {
    const t = jaundiceTrend(
      [
        { at: day(3), site: 'abdomen' },
        { at: day(1), site: 'face' },
        { at: day(2), site: 'chest' },
      ],
      BORN
    );
    expect(
      t.points.map(function (p) {
        return p.ageDay;
      })
    ).toEqual([1, 2, 3]);
    expect(
      t.points.map(function (p) {
        return p.site;
      })
    ).toEqual(['face', 'chest', 'abdomen']);
  });

  it('部位换算成 0–4 的深浅档', () => {
    const t = jaundiceTrend(
      [
        { at: day(1), site: 'face' },
        { at: day(2), site: 'palms_soles' },
      ],
      BORN
    );
    expect(t.points[0].rank).toBe(0);
    expect(t.points[1].rank).toBe(4);
  });

  it('到过的最深部位记在 worst 上', () => {
    const t = jaundiceTrend(
      [
        { at: day(1), site: 'face' },
        { at: day(4), site: 'limbs' },
        { at: day(2), site: 'chest' },
      ],
      BORN
    );
    expect(t.worst).toBeTruthy();
    expect(t.worst && t.worst.site).toBe('limbs');
    expect(t.maxAge).toBe(4);
  });

  it('逐日变浅不算恶化', () => {
    const t = jaundiceTrend(
      [
        { at: day(1), site: 'face' },
        { at: day(3), site: 'chest' },
        { at: day(6), site: 'face' },
      ],
      BORN
    );
    expect(t.worsening).toBe(false);
    expect(t.note).toContain('逐步消退');
  });

  it('最近一次比上一次更深要提示方向不对', () => {
    const t = jaundiceTrend(
      [
        { at: day(3), site: 'face' },
        { at: day(6), site: 'abdomen' },
      ],
      BORN
    );
    expect(t.worsening).toBe(true);
    expect(t.note).toContain('当天联系儿科');
  });

  it('到达手心脚心按最高优先级提示', () => {
    const t = jaundiceTrend(
      [
        { at: day(1), site: 'face' },
        { at: day(2), site: 'palms_soles' },
      ],
      BORN
    );
    expect(t.reachedPalms).toBe(true);
    expect(t.note).toContain('手心脚心');
    expect(t.note).toContain('尽快就诊');
  });

  it('出生当天就出现，提示不能按常规节奏观察', () => {
    const t = jaundiceTrend([{ at: day(0), site: 'face' }], BORN);
    expect(t.tooEarly).toBe(true);
    expect(t.note).toContain('24 小时内');
  });

  it('手心脚心的提示优先于「太早出现」', () => {
    const t = jaundiceTrend([{ at: day(0), site: 'palms_soles' }], BORN);
    expect(t.tooEarly).toBe(true);
    expect(t.reachedPalms).toBe(true);
    expect(t.note).toContain('手心脚心');
  });

  it('只有一次记录时说明看不出走势', () => {
    const t = jaundiceTrend([{ at: day(2), site: 'chest' }], BORN);
    expect(t.points.length).toBe(1);
    expect(t.worsening).toBe(false);
    expect(t.note).toContain('看不出走势');
  });

  it('空数组与坏数据不炸，worst 为空', () => {
    const t = jaundiceTrend([], BORN);
    expect(t.points).toEqual([]);
    expect(t.worst).toBe(undefined);
    expect(t.maxAge).toBe(0);
    expect(t.note.length).toBeGreaterThan(0);
  });

  it('保留经皮胆红素数值，供图上标点用', () => {
    const t = jaundiceTrend([{ at: day(3), site: 'chest', valueMgDl: 12.4 }], BORN);
    expect(t.points[0].valueMgDl).toBe(12.4);
  });
});

describe('纯日期打卡的日龄折算', () => {
  it('存的是 YYYY-MM-DD 时按当天中午算，不会少一天', function () {
    // 09:30 出生，次日打卡若按 UTC 零点解析会落在出生后 22.5 小时，被算成第 0 天
    const t = jaundiceTrend([{ at: '2026-12-02', site: 'chest' }], BORN);
    expect(t.points[0].ageDay).toBe(1);
  });

  it('出生当天打卡算第 0 天', function () {
    const t = jaundiceTrend([{ at: '2026-12-01', site: 'face' }], BORN);
    expect(t.points[0].ageDay).toBe(0);
    expect(t.tooEarly).toBe(true);
  });

  it('完整时间与纯日期混用也能正确排序', function () {
    const t = jaundiceTrend(
      [
        { at: '2026-12-05', site: 'abdomen' },
        { at: '2026-12-02T14:00', site: 'face' },
      ],
      BORN
    );
    expect(
      t.points.map(function (p) {
        return p.ageDay;
      })
    ).toEqual([1, 4]);
  });
});
