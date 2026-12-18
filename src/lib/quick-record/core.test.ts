import { describe, expect, it } from 'vitest';
import type { Profile } from '../../data/db';
import {
  QUICK_META,
  QUICK_SETS,
  STOOL_COLORS,
  buildFeedPayload,
  clampFetal,
  contractionGapMin,
  elapsedSeconds,
  formatClock,
  parseSleepRange,
  quickScopeKey,
  sleepMinutes,
} from './core';
import { homePhaseOfProfile } from '../home/phase';

/**
 * 首页 / 记录页快捷记录的纯函数口径。
 * 这些用例钉住：四格随阶段变化、计时与间隔怎么算、喂养不缩水、草稿隔离、预览不改写真实出生。
 */
describe('快捷记录 · 阶段四格', function () {
  it('孕期的四项是胎动、宫缩、体重、血压', function () {
    expect(QUICK_SETS.pregnancy).toEqual(['fetal', 'contraction', 'weight', 'bp']);
  });

  it('产褥期换成恶露、体温、心情、喂养；婴儿期换成喂养、睡眠、尿便、宝宝体重', function () {
    expect(QUICK_SETS.postpartum).toEqual(['lochia', 'temp', 'mood', 'feed']);
    expect(QUICK_SETS.infant).toEqual(['feed', 'sleep', 'diaper', 'babyWeight']);
  });

  it('每个阶段恰好四项、不重复，且每项都有文案与对象说明', function () {
    (['pregnancy', 'postpartum', 'infant'] as const).forEach(function (k) {
      const set = QUICK_SETS[k];
      expect(set.length).toBe(4);
      expect(new Set(set).size).toBe(4);
      set.forEach(function (id) {
        const m = QUICK_META[id];
        expect(m.label.length).toBeGreaterThan(0);
        expect(m.title.length).toBeGreaterThan(0);
        expect(m.intro.length).toBeGreaterThan(0);
      });
    });
  });

  it('妈妈体重和宝宝体重是两个不同入口，文案写清对象', function () {
    expect(QUICK_META.weight.title).not.toBe(QUICK_META.babyWeight.title);
    expect(QUICK_META.weight.intro).toContain('妈妈体重');
    expect(QUICK_META.babyWeight.intro).toContain('宝宝体重');
    expect(QUICK_META.babyWeight.intro).toContain('分开');
  });

  it('草稿按账号 + 宝宝 + 阶段隔离', function () {
    const a = quickScopeKey('alice', 'baby1', 'pregnancy');
    const b = quickScopeKey('bob', 'baby1', 'pregnancy');
    const c = quickScopeKey('alice', 'baby2', 'pregnancy');
    const d = quickScopeKey('alice', 'baby1', 'postpartum');
    expect(new Set([a, b, c, d]).size).toBe(4);
    expect(quickScopeKey('', '', 'infant')).toBe('_local|single|infant');
  });
});

describe('快捷记录 · 计数与计时', function () {
  it('胎动计数只接受 0–9999 的整数，负数归零', function () {
    expect(clampFetal(-3)).toBe(0);
    expect(clampFetal(2.9)).toBe(2);
    expect(clampFetal(100000)).toBe(9999);
    expect(clampFetal(NaN)).toBe(0);
  });

  it('计时秒数按真实开始时刻计算，时钟回拨不出现负数', function () {
    expect(elapsedSeconds(1000, 61000)).toBe(60);
    expect(elapsedSeconds(61000, 1000)).toBe(0);
    expect(elapsedSeconds(0, 5000)).toBe(0);
  });

  it('计时显示：不足一小时 m:ss，超过一小时 h:mm:ss', function () {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(9)).toBe('00:09');
    expect(formatClock(65)).toBe('01:05');
    expect(formatClock(3600)).toBe('01:00:00');
    expect(formatClock(-5)).toBe('00:00');
  });

  it('宫缩间隔：距上次结束不足 1 分钟不记，合法才返回整分钟', function () {
    const prevEnd = '2026-12-18T10:00:00.000Z';
    expect(contractionGapMin(new Date('2026-12-18T10:00:30.000Z').getTime(), prevEnd)).toBeUndefined();
    expect(contractionGapMin(new Date('2026-12-18T10:01:40.000Z').getTime(), prevEnd)).toBe(1);
    expect(contractionGapMin(new Date('2026-12-18T10:12:00.000Z').getTime(), prevEnd)).toBe(12);
    expect(contractionGapMin(new Date('2026-12-18T10:12:00.000Z').getTime(), undefined)).toBeUndefined();
    expect(contractionGapMin(new Date('2026-12-18T10:12:00.000Z').getTime(), 'bad-date')).toBeUndefined();
  });

  it('睡眠时长按起止取整分钟，非法或逆序返回 0', function () {
    expect(sleepMinutes('2026-12-18T13:00:00', '2026-12-18T14:30:00')).toBe(90);
    expect(sleepMinutes('2026-12-18T13:00:00', '2026-12-18T14:30:20')).toBe(90);
    expect(sleepMinutes('2026-12-18T14:00:00', '2026-12-18T13:00:00')).toBe(0);
    expect(sleepMinutes('x', 'y')).toBe(0);
  });

  it('补记睡眠：只收 HH:MM，结束必须晚于开始，落真实日期', function () {
    const ok = parseSleepRange('13:10', '14:40', '2026-12-18');
    expect(ok).toEqual({ ok: true, at: '2026-12-18T13:10', endAt: '2026-12-18T14:40', min: 90 });
    expect(parseSleepRange('', '14:40', '2026-12-18')).toEqual({ ok: false, err: '请填完整的起止时间' });
    expect(parseSleepRange('13:10', '13:10', '2026-12-18')).toEqual({ ok: false, err: '结束时间要晚于开始时间' });
    expect(parseSleepRange('14:40', '13:10', '2026-12-18')).toEqual({ ok: false, err: '结束时间要晚于开始时间' });
    expect(parseSleepRange('9:00', '10:00', '2026-12-18')).toEqual({ ok: false, err: '请填完整的起止时间' });
  });
});

describe('快捷记录 · 喂养与尿便', function () {
  const base = { latch: 'good' as const, cues: ['张嘴觅食'], burped: true };

  it('瓶喂必须有奶量，写入 formula 与 volumeMl', function () {
    const bad = buildFeedPayload({ ...base, method: 'bottle', leftMin: 0, rightMin: 0, volumeMl: 0 });
    expect(bad.ok).toBe(false);
    const ok = buildFeedPayload({ ...base, method: 'bottle', leftMin: 0, rightMin: 0, volumeMl: 120 });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.data.payload.method).toBe('formula');
    expect(ok.data.payload.volumeMl).toBe(120);
    expect(ok.data.payload.side).toBeUndefined();
    expect(ok.data.label).toBe('瓶喂 · 120 ml');
    expect(ok.data.note).toBeUndefined();
  });

  it('亲喂按左右分钟写入 breast，保留 side 与时长备注', function () {
    const ok = buildFeedPayload({ ...base, method: 'breast', leftMin: 12, rightMin: 8, volumeMl: 0 });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.data.payload.method).toBe('breast');
    expect(ok.data.payload.side).toBe('both');
    expect(ok.data.payload.leftMin).toBe(12);
    expect(ok.data.payload.rightMin).toBe(8);
    expect(ok.data.payload.cues).toEqual(['张嘴觅食']);
    expect(ok.data.payload.burped).toBe(true);
    expect(ok.data.label).toBe('亲喂 · 左 12 / 右 8 分');
    expect(ok.data.note).toBe('左 12 分 / 右 8 分');
  });

  it('单侧亲喂只写对应 side；亲喂完全没填分钟要报错', function () {
    const r = buildFeedPayload({ ...base, method: 'breast', leftMin: 0, rightMin: 10, volumeMl: 0 });
    expect(r.ok && r.data.payload.side).toBe('R');
    const none = buildFeedPayload({ ...base, method: 'breast', leftMin: 0, rightMin: 0, volumeMl: 0 });
    expect(none.ok).toBe(false);
  });

  it('亲喂同时填了瓶喂量按混合（mixed）记；超过 1000ml 拦截', function () {
    const mixed = buildFeedPayload({ ...base, method: 'mixed', leftMin: 5, rightMin: 0, volumeMl: 60 });
    expect(mixed.ok).toBe(true);
    if (!mixed.ok) return;
    expect(mixed.data.payload.method).toBe('mixed');
    expect(mixed.data.payload.side).toBe('L');
    expect(mixed.data.label).toBe('混合 · 60 ml');
    expect(mixed.data.note).toBe('左 5 分 / 右 0 分');
    const huge = buildFeedPayload({ ...base, method: 'bottle', leftMin: 0, rightMin: 0, volumeMl: 1001 });
    expect(huge.ok).toBe(false);
  });

  it('尿便颜色表含胎便、过渡、母乳便与两种异常色', function () {
    const keys = STOOL_COLORS.map(function (c) {
      return c.key;
    });
    expect(keys).toEqual(['meconium', 'transitional', 'yellow', 'green', 'pale', 'bloody']);
    STOOL_COLORS.forEach(function (c) {
      expect(c.label.length).toBeGreaterThan(0);
      expect(c.cls.indexOf('sw-')).toBe(0);
    });
  });
});

describe('首页阶段判定 · 从档案取真实出生', function () {
  function profile(extra: Partial<Profile>): Profile {
    return {
      lmp: '2026-06-05',
      eddSource: 'lmp',
      eddHistory: [],
      deviceName: 'test',
      ...extra,
    } as Profile;
  }

  it('没有真实出生时，用 lmp 推预产期；预览过了预产期才按预产期预演并标 demo', function () {
    const p = profile({});
    const before = homePhaseOfProfile(p, '2026-12-18', '2026-12-18', null);
    expect(before.kind).toBe('pregnancy');
    expect(before.demo).toBe(false);

    const after = homePhaseOfProfile(p, '2027-03-20', '2026-12-18', '2027-03-20');
    expect(after.kind).toBe('postpartum');
    expect(after.demo).toBe(true);
    expect(after.bornAt).toBe('2027-03-12');
  });

  it('有真实出生记录时以真实出生为准，不再因预览日期变成 demo', function () {
    const p = profile({ nbBirth: { bornAt: '2026-12-10' } as Profile['nbBirth'] });
    const ph = homePhaseOfProfile(p, '2026-12-18', '2026-12-18', '2027-06-01');
    expect(ph.kind).toBe('postpartum');
    expect(ph.demo).toBe(false);
    expect(ph.postDay).toBe(9);
    expect(ph.bornAt).toBe('2026-12-10');
  });

  it('多宝宝时取当前选中的那个宝宝的出生日', function () {
    const p = profile({
      activeBabyId: 'b2',
      babies: [
        { id: 'b1', name: '大宝', birth: { bornAt: '2025-01-02' } },
        { id: 'b2', name: '二宝', birth: { bornAt: '2026-12-16' } },
      ] as Profile['babies'],
    });
    const ph = homePhaseOfProfile(p, '2026-12-18', '2026-12-18', null);
    expect(ph.kind).toBe('postpartum');
    expect(ph.postDay).toBe(3);
    expect(ph.bornAt).toBe('2026-12-16');
  });
});
