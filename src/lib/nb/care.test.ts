import { describe, expect, it } from 'vitest';
import { CARE_GUIDES, BATH_GUIDE, CORD_GUIDE, TOUCH_GUIDE, careProgress, cordStatus, guideOf, remainingSec } from './care';

describe('护理分步卡', () => {
  it('三档都在，且每档步骤 id 全局唯一', function () {
    const ids: string[] = [];
    for (let i = 0; i < CARE_GUIDES.length; i++) {
      const g = CARE_GUIDES[i];
      for (let j = 0; j < g.steps.length; j++) ids.push(g.steps[j].id);
    }
    expect(CARE_GUIDES.length).toBe(3);
    expect(ids.length).toBe(new Set(ids).size);
  });

  it('每步都有标题和要点，标题长度控制在手机一行内', function () {
    for (let i = 0; i < CARE_GUIDES.length; i++) {
      const g = CARE_GUIDES[i];
      for (let j = 0; j < g.steps.length; j++) {
        expect(g.steps[j].title.length).toBeGreaterThanOrEqual(2);
        expect(g.steps[j].title.length).toBeLessThanOrEqual(12);
        expect(g.steps[j].detail.length).toBeGreaterThan(10);
      }
    }
  });

  it('脐部与洗澡每一步都写了「常见错误」', function () {
    // 这两档是纯操作流程，错法比正法更值得写
    const miss: string[] = [];
    [CORD_GUIDE, BATH_GUIDE].forEach(function (g) {
      g.steps.forEach(function (s) {
        if (!s.wrong) miss.push(s.id);
      });
    });
    expect(miss).toEqual([]);
  });

  it('挂指南的必须有定位，不挂来源的必须没有 sourceId', function () {
    CARE_GUIDES.forEach(function (g) {
      if (g.evidence === 'guideline') {
        expect(Boolean(g.sourceId)).toBe(true);
        expect(Boolean(g.locator)).toBe(true);
      } else {
        expect(g.sourceId).toBeUndefined();
      }
    });
  });

  it('脐部把酒精与干燥护理的分歧写出来了，没有替用户选', function () {
    expect(CORD_GUIDE.dispute).toBeTruthy();
    expect(CORD_GUIDE.dispute).toContain('干燥护理');
    expect(CORD_GUIDE.dispute).toContain('以出院时医院的医嘱为准');
  });

  it('抚触是共识级，不冒充指南', function () {
    expect(TOUCH_GUIDE.evidence).toBe('consensus');
    expect(TOUCH_GUIDE.sourceId).toBeUndefined();
  });

  it('三档都有红线，且都给了去向', function () {
    CARE_GUIDES.forEach(function (g) {
      expect(g.redFlags.length).toBeGreaterThan(0);
      g.redFlags.forEach(function (r) {
        expect(['立即就医', '当日就医', '门诊处理'].indexOf(r.action)).toBeGreaterThan(-1);
      });
    });
  });

  it('guideOf 认得出三档，遇到野值兜底到脐部', function () {
    expect(guideOf('bath').kind).toBe('bath');
    expect(guideOf('touch').kind).toBe('touch');
    expect(guideOf('nonsense').kind).toBe('cord');
  });
});

describe('护理进度', function () {
  it('空进度从第一步开始', function () {
    const p = careProgress('cord', []);
    expect(p.done).toBe(0);
    expect(p.total).toBe(CORD_GUIDE.steps.length);
    expect(p.pct).toBe(0);
    expect(p.nextIndex).toBe(0);
  });

  it('跳过中间一步时，nextIndex 指向第一个没做的', function () {
    const p = careProgress('cord', [CORD_GUIDE.steps[0].id, CORD_GUIDE.steps[2].id]);
    expect(p.done).toBe(2);
    expect(p.nextIndex).toBe(1);
  });

  it('全部做完 pct 是 100，nextIndex 等于总数', function () {
    const all = CORD_GUIDE.steps.map(function (s) {
      return s.id;
    });
    const p = careProgress('cord', all);
    expect(p.pct).toBe(100);
    expect(p.nextIndex).toBe(p.total);
  });

  it('认不出 id 的脏数据不会把进度撑爆', function () {
    const p = careProgress('cord', ['ghost-a', 'ghost-b']);
    expect(p.done).toBe(0);
    expect(p.pct).toBe(0);
  });

  it('剩余时间只算没做完的步骤', function () {
    const all = BATH_GUIDE.steps.map(function (s) {
      return s.id;
    });
    const full = remainingSec('bath', []);
    const half = remainingSec('bath', all.slice(0, 4));
    expect(full).toBeGreaterThan(half);
    expect(remainingSec('bath', all)).toBe(0);
  });
});

describe('脐带脱落状态', function () {
  const BORN = '2026-12-01T09:30';

  it('还没掉、在第 5 天：给出还剩几天', function () {
    const c = cordStatus(BORN, '', 5);
    expect(c.overdue).toBe(false);
    expect(c.daysLeft).toBe(9);
    expect(c.note).toContain('第 5 天');
  });

  it('超过 14 天还没掉：标 overdue 但不吓人', function () {
    const c = cordStatus(BORN, '', 18);
    expect(c.overdue).toBe(true);
    expect(c.daysLeft).toBe(0);
    expect(c.note).toContain('不算异常');
  });

  it('已脱落：算出第几天掉的', function () {
    const c = cordStatus(BORN, '2026-12-09T10:00', 8);
    expect(c.fallenAt).toBe('2026-12-09T10:00');
    expect(c.note).toContain('第 8 天脱落');
    expect(c.overdue).toBe(false);
  });

  it('纯日期与完整时间混用也能算对', function () {
    const c = cordStatus(BORN, '2026-12-09', 8);
    expect(c.note).toContain('第 8 天脱落');
  });

  it('拖到第 25 天才掉：提示下次体检提一句', function () {
    const c = cordStatus(BORN, '2026-12-26', 25);
    expect(c.overdue).toBe(true);
    expect(c.note).toContain('下次体检');
  });
});
