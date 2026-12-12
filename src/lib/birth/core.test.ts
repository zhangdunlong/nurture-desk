import { describe, expect, it } from 'vitest';
import {
  birthReminders,
  BIRTH_FACTS,
  BIRTH_SIGNALS,
  daysToPuerperiumEnd,
  evalBirthFlags,
  lochiaStage,
  lochiaTrend,
  postpartumDay,
  PUERPERIUM_DAYS,
} from './core';

describe('产褥天数', () => {
  it('分娩当天为第 0 天，次日为第 1 天', () => {
    expect(postpartumDay('2026-12-01T09:30', '2026-12-01')).toBe(0);
    expect(postpartumDay('2026-12-01T09:30', '2026-12-02')).toBe(1);
    expect(postpartumDay('2026-12-01T23:59', '2026-12-08')).toBe(7);
  });

  it('42 天窗口的剩余天数与结束判断', () => {
    expect(daysToPuerperiumEnd('2026-12-01T09:30', '2026-12-01')).toBe(PUERPERIUM_DAYS - 1);
    expect(daysToPuerperiumEnd('2026-12-01T09:30', '2027-01-11')).toBe(0);
    expect(daysToPuerperiumEnd('2026-12-01T09:30', '2027-01-12')).toBe(-1);
  });

  it('分娩日期晚于今天时不出现负数天', () => {
    expect(postpartumDay('2026-12-05T09:30', '2026-12-01')).toBe(0);
  });
});

describe('恶露阶段与趋势', () => {
  it('按产褥天数分段，超过 42 天标记 beyond', () => {
    expect(lochiaStage(0)).toBe('early');
    expect(lochiaStage(3)).toBe('early');
    expect(lochiaStage(4)).toBe('mid');
    expect(lochiaStage(10)).toBe('mid');
    expect(lochiaStage(11)).toBe('late');
    expect(lochiaStage(41)).toBe('late');
    expect(lochiaStage(42)).toBe('beyond');
  });

  it('由深转浅、由多变少判为好转', () => {
    const r = lochiaTrend([
      { at: '2026-12-02T09:00', color: 'red', amount: 'heavy' },
      { at: '2026-12-05T09:00', color: 'pink', amount: 'normal' },
    ]);
    expect(r.worse).toBe(false);
    expect(r.note).toBe('');
  });

  it('重新变鲜红或量变多判为反向变化并给出提示', () => {
    const back = lochiaTrend([
      { at: '2026-12-05T09:00', color: 'pink', amount: 'normal' },
      { at: '2026-12-06T09:00', color: 'red', amount: 'normal' },
    ]);
    expect(back.worse).toBe(true);
    expect(back.note.indexOf('建议联系产科医生') >= 0).toBe(true);

    const more = lochiaTrend([
      { at: '2026-12-05T09:00', color: 'pink', amount: 'spot' },
      { at: '2026-12-06T09:00', color: 'pink', amount: 'heavy' },
    ]);
    expect(more.worse).toBe(true);
  });

  it('只有一条记录时不下结论', () => {
    expect(lochiaTrend([{ at: '2026-12-05T09:00', color: 'red', amount: 'normal' }]).worse).toBe(false);
  });
});

describe('产褥红线', () => {
  const base = { deliveryAt: '2026-12-01T09:30', mode: 'vaginal' as const };

  it('无异常信号时不报警', () => {
    const r = evalBirthFlags({ ...base, amount: 'normal', tempC: 36.8, mood: 4, signals: [] });
    expect(r.level).toBe(0);
    expect(r.hits.length).toBe(0);
  });

  it('体温 ≥38℃ 触发最高级', () => {
    const r = evalBirthFlags({ ...base, tempC: 38.2 });
    expect(r.level).toBe(3);
    expect(r.hits[0].action).toBe('立即就医');
  });

  it('出血量「很多」触发最高级，「偏多」只到当日就诊', () => {
    expect(evalBirthFlags({ ...base, amount: 'soaked' }).level).toBe(3);
    const heavy = evalBirthFlags({ ...base, amount: 'heavy' });
    expect(heavy.level).toBe(2);
    expect(heavy.hits[0].action).toBe('当日就诊');
  });

  it('勾选伤害自己的念头触发最高级', () => {
    const r = evalBirthFlags({ ...base, signals: ['bf-mood'] });
    expect(r.level).toBe(3);
  });

  it('产后 6 小时未排尿触发最高级，6 小时以内不触发', () => {
    expect(evalBirthFlags({ ...base, pee: false, hoursSinceBirth: 6 }).level).toBe(3);
    expect(evalBirthFlags({ ...base, pee: false, hoursSinceBirth: 5 }).level).toBe(0);
    expect(evalBirthFlags({ ...base, pee: true, hoursSinceBirth: 8 }).level).toBe(0);
  });

  it('多条同时存在时取最高级并全部列出', () => {
    const r = evalBirthFlags({ ...base, amount: 'heavy', tempC: 38.5, signals: ['bf-wound'] });
    expect(r.level).toBe(3);
    expect(r.hits.length).toBe(3);
  });
});

describe('产褥提醒', () => {
  const base = { day: 3, mode: 'csection' as const, peeDone: false, woundChecked: false, moodLogged: false, tempLogged: false };

  it('第 0 天出现首次排尿提醒，之后不再出现', () => {
    const r0 = birthReminders({ ...base, day: 0 });
    expect(r0.filter(function (x) { return x.id === 'br-pee'; }).length).toBe(1);
    const r3 = birthReminders(base);
    expect(r3.filter(function (x) { return x.id === 'br-pee'; }).length).toBe(0);
  });

  it('剖宫产提示看腹部伤口', () => {
    const r = birthReminders(base);
    const w = r.filter(function (x) { return x.id === 'br-wound'; })[0];
    expect(w.label.indexOf('腹部') >= 0).toBe(true);
  });

  it('满 42 天出现复查提醒', () => {
    const r = birthReminders({ ...base, day: 42 });
    expect(r.filter(function (x) { return x.id === 'br-42'; }).length).toBe(1);
  });
});

describe('乳房护理三卡', () => {
  const byId = function (id: string) {
    return BIRTH_FACTS.filter(function (f) {
      return f.id === id;
    })[0];
  };

  it('胀奶、堵奶硬块、乳头皲裂三张卡都在', () => {
    expect(byId('bk-engorge')).toBeTruthy();
    expect(byId('bk-plug')).toBeTruthy();
    expect(byId('bk-crack')).toBeTruthy();
  });

  it('三张卡都有来源与定位，不留空引用', () => {
    ['bk-engorge', 'bk-plug', 'bk-crack'].forEach(function (id) {
      const f = byId(id);
      expect(f.sourceId.length, id).toBeGreaterThan(0);
      expect(Boolean(f.locator), id).toBe(true);
      expect(['guideline', 'consensus']).toContain(f.evidence);
    });
  });

  it('胀奶卡明确写「不要用力揉」，不能被写成通乳手法', () => {
    const t = byId('bk-engorge').a;
    expect(t).toContain('不要用力揉');
    expect(t).toContain('冷敷');
  });

  it('堵奶卡给出硬指标：48 小时不退或发热就就诊', () => {
    const t = byId('bk-plug').a;
    expect(t).toContain('48 小时');
    expect(t).toContain('38');
  });

  it('皲裂卡先讲含接、再讲涂膏（不是只让涂药）', () => {
    const t = byId('bk-crack').a;
    expect(t.indexOf('含接')).toBeGreaterThan(-1);
    expect(t.indexOf('含接')).toBeLessThan(t.indexOf('涂'));
  });

  it('红线里有「乳房局部硬块红肿」这一条，且不升级为呼叫急救', () => {
    const s = BIRTH_SIGNALS.filter(function (x) {
      return x.id === 'bf-breast';
    })[0];
    expect(s).toBeTruthy();
    expect(s.level).toBe(2);
    expect(s.action).toBe('当日就诊');
  });

  it('勾选乳房硬块会进红线结果', () => {
    const r = evalBirthFlags({
      deliveryAt: '2026-12-01T09:30',
      mode: 'vaginal',
      signals: ['bf-breast'],
    });
    expect(r.hits.filter(function (x) { return x.id === 'bf-breast'; }).length).toBe(1);
  });
});
