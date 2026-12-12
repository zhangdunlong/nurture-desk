import { describe, expect, it } from 'vitest';
import { shiftSummary, type ShiftInput } from './shift';

const NOW = '2026-12-08T08:00';
const BORN = '2026-12-06T09:30';

function input(over: Partial<ShiftInput>): ShiftInput {
  return Object.assign(
    {
      now: NOW,
      hours: 12,
      bornAt: BORN,
      birthWeightG: 3200,
      feeds: [],
      diapers: [],
      temps: [],
      jaundices: [],
      weights: [],
      hits: [],
    },
    over
  );
}

describe('交班窗口', () => {
  it('只统计区间内的记录', () => {
    const s = shiftSummary(
      input({
        feeds: [
          { at: '2026-12-07T21:00', method: 'breast', leftMin: 10, rightMin: 8 },
          { at: '2026-12-08T02:00', method: 'bottle_ebm', volumeMl: 60 },
          { at: '2026-12-07T06:00', method: 'breast' },
        ],
      })
    );
    expect(s.feedCount).toBe(2);
    expect(s.breastCount).toBe(1);
    expect(s.bottleEbm).toBe(1);
    expect(s.totalMin).toBe(18);
  });

  it('24 小时窗口能把 12 小时窗口漏掉的记录捞回来', () => {
    const feeds = [
      { at: '2026-12-07T10:00', method: 'breast' as const },
      { at: '2026-12-07T20:00', method: 'breast' as const },
      { at: '2026-12-08T06:00', method: 'breast' as const },
    ];
    expect(shiftSummary(input({ feeds: feeds, hours: 12 })).feedCount).toBe(2);
    expect(shiftSummary(input({ feeds: feeds, hours: 24 })).feedCount).toBe(3);
  });

  it('最后一次喂养时间取窗口内最晚一条', () => {
    const s = shiftSummary(
      input({
        feeds: [
          { at: '2026-12-08T05:10', method: 'breast' },
          { at: '2026-12-08T07:20', method: 'breast' },
        ],
      })
    );
    expect(s.lastFeedAt).toBe('2026-12-08T07:20');
  });
});

describe('尿便汇总', () => {
  it('mixed 同时计入尿与便', () => {
    const s = shiftSummary(
      input({
        diapers: [
          { at: '2026-12-08T01:00', kind: 'urine' },
          { at: '2026-12-08T03:00', kind: 'stool', stoolColor: 'yellow' },
          { at: '2026-12-08T05:00', kind: 'mixed', stoolColor: 'yellow' },
        ],
      })
    );
    expect(s.wet).toBe(2);
    expect(s.stool).toBe(2);
    expect(s.paleStool).toBe(false);
  });

  it('陶土色便在文本里点名，不能只留在数据里', () => {
    const s = shiftSummary(
      input({ diapers: [{ at: '2026-12-08T04:00', kind: 'stool', stoolColor: 'pale' }] })
    );
    expect(s.paleStool).toBe(true);
    expect(s.text).toContain('陶土色');
  });
});

describe('体温与黄疸', () => {
  it('最近体温与区间都给出来', () => {
    const s = shiftSummary(
      input({
        temps: [
          { at: '2026-12-07T23:00', celsius: 36.6 },
          { at: '2026-12-08T04:00', celsius: 37.2 },
          { at: '2026-12-08T07:30', celsius: 36.9 },
        ],
      })
    );
    expect(s.tempLast && s.tempLast.celsius).toBe(36.9);
    expect(s.tempMin).toBe(36.6);
    expect(s.tempMax).toBe(37.2);
    expect(s.text).toContain('36.6');
    expect(s.text).toContain('37.2');
  });

  it('达到 38℃ 时文本直接写出发热线', () => {
    const s = shiftSummary(input({ temps: [{ at: '2026-12-08T06:00', celsius: 38.2 }] }));
    expect(s.text).toContain('发热线');
  });

  it('黄疸取窗口内最后一次打卡的部位', () => {
    const s = shiftSummary(
      input({
        jaundices: [
          { at: '2026-12-07T10:00', site: 'face' },
          { at: '2026-12-08T06:30', site: 'chest' },
        ],
      })
    );
    expect(s.jaundiceSite).toBe('chest');
    expect(s.text).toContain('胸部');
  });
});

describe('体重与红线', () => {
  it('窗口内有称重时算出较出生的百分比', () => {
    const s = shiftSummary(input({ weights: [{ at: '2026-12-08T07:00', grams: 3040 }] }));
    expect(s.weightG).toBe(3040);
    expect(s.lossPct).toBe(5);
    expect(s.text).toContain('−5%');
  });

  it('红线命中写进文本，未命中写「无」', () => {
    const none = shiftSummary(input({}));
    expect(none.text).toContain('红线：无');
    const hit = shiftSummary(input({ hits: ['体温 38.2℃ 达 38℃ 发热线'] }));
    expect(hit.text).toContain('体温 38.2℃');
  });
});

describe('交班文本', () => {
  it('带日期、区间与免责句，能直接粘出去', () => {
    const s = shiftSummary(input({}));
    expect(s.text.indexOf('【夜班交班】')).toBe(0);
    expect(s.text).toContain('12 小时');
    expect(s.text).toContain('出生第 2 天');
    expect(s.text).toContain('不构成诊断');
  });

  it('一条记录都没有时也不出现 undefined / NaN', () => {
    const s = shiftSummary(input({}));
    expect(s.text).not.toContain('undefined');
    expect(s.text).not.toContain('NaN');
    expect(s.feedCount).toBe(0);
  });

  it('出生日期能算进日龄，别把第 2 天写成第 0 天', () => {
    const s = shiftSummary(input({}));
    expect(s.ageDay).toBe(2);
  });
});
