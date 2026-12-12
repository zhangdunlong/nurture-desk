import { describe, expect, it } from 'vitest';
import {
  focusRank,
  GROUP_LABEL,
  isFocused,
  NANNY_BOUNDARY,
  NANNY_CONTRACT,
  NANNY_FOCUS,
  NANNY_QUESTIONS,
  NANNY_REDFLAGS,
  NANNY_SCOPE,
  nannyStats,
  questionsOf,
} from './nanny';

describe('月嫂面试题库', () => {
  it('题号和题目不重复', function () {
    const ids = NANNY_QUESTIONS.map(function (q) {
      return q.id;
    });
    expect(new Set(ids).size).toBe(ids.length);
    const qs = NANNY_QUESTIONS.map(function (q) {
      return q.q;
    });
    expect(new Set(qs).size).toBe(qs.length);
  });

  it('新生儿 / 产妇 / 协作三组都有题', function () {
    expect(questionsOf('newborn').length).toBeGreaterThanOrEqual(4);
    expect(questionsOf('mom').length).toBeGreaterThanOrEqual(3);
    expect(questionsOf('coop').length).toBeGreaterThanOrEqual(2);
    expect(GROUP_LABEL.newborn).toBe('新生儿');
  });

  it('每题都写了「听什么」和「红旗回答」——只问不判等于没问', function () {
    const bad = NANNY_QUESTIONS.filter(function (q) {
      return !q.lookFor || q.lookFor.length < 10 || !q.redFlag || q.redFlag.length < 10;
    }).map(function (q) {
      return q.id;
    });
    expect(bad).toEqual([]);
  });

  it('睡眠这题的红旗必须点名趴睡或摇晃，不能含糊', function () {
    const q = NANNY_QUESTIONS.filter(function (x) {
      return x.id === 'n-sleep';
    })[0];
    expect(q).toBeTruthy();
    expect(q.redFlag).toContain('趴睡');
  });

  it('黄疸这题要求说出「测胆红素」而不是只晒天阳', function () {
    const q = NANNY_QUESTIONS.filter(function (x) {
      return x.id === 'n-jaundice';
    })[0];
    expect(q.lookFor).toContain('胆红素');
    expect(q.redFlag).toContain('晒太阳');
  });
});

describe('红旗信号', function () {
  it('每条都解释了为什么不能接受', function () {
    expect(NANNY_REDFLAGS.length).toBeGreaterThanOrEqual(4);
    NANNY_REDFLAGS.forEach(function (r) {
      expect(r.why.length).toBeGreaterThan(10);
    });
  });

  it('第一条直指趴睡与摇晃，不是笼统的「不专业」', function () {
    expect(NANNY_REDFLAGS[0].text).toContain('趴睡');
    expect(NANNY_REDFLAGS[0].why).toContain('猝死');
  });
});

describe('服务范围与合同', function () {
  it('六项服务范围都带「要问清什么」', function () {
    expect(NANNY_SCOPE.length).toBe(6);
    NANNY_SCOPE.forEach(function (s) {
      expect(s.note.length).toBeGreaterThan(8);
    });
  });

  it('合同要点覆盖换人、保险、付款、证件', function () {
    const t = NANNY_CONTRACT.join(' ');
    expect(t).toContain('换人');
    expect(t).toContain('保险');
    expect(t).toContain('付款');
    expect(t).toContain('健康证');
  });

  it('证件那条把「培训证不等于职业资格」说清楚，不留话术空间', function () {
    const t = NANNY_CONTRACT.join(' ');
    expect(t).toContain('不等于国家职业资格');
  });

  it('不给具体价格——地域差价太大，编一个数字只会误导', function () {
    const t = NANNY_CONTRACT.join(' ');
    expect(t).toContain('不给价格参考');
    expect(/¥|\d+\s*元\/月/.test(t)).toBe(false);
  });
});

describe('需求排序', function () {
  it('三种诉求都能对上真实存在的题目 id', function () {
    const ids = NANNY_QUESTIONS.map(function (q) {
      return q.id;
    });
    NANNY_FOCUS.forEach(function (f) {
      expect(f.emphasize.length).toBeGreaterThan(0);
      f.emphasize.forEach(function (id) {
        expect(ids.indexOf(id), f.key + ' → ' + id).toBeGreaterThan(-1);
      });
    });
  });

  it('「带娃为主」把睡眠和黄疸排在最前两位', function () {
    const f = NANNY_FOCUS.filter(function (x) {
      return x.key === 'baby';
    })[0];
    expect(f.emphasize[0]).toBe('n-sleep');
    expect(f.emphasize[1]).toBe('n-jaundice');
  });

  it('isFocused 认得出重点题，也不会把别的诉求的重点算进来', function () {
    expect(isFocused('baby', 'n-sleep')).toBe(true);
    expect(isFocused('baby', 'm-meal')).toBe(false);
    expect(isFocused('meal', 'm-meal')).toBe(true);
    expect(isFocused('不存在', 'n-sleep')).toBe(false);
  });

  it('focusRank 排得出先后——布尔值排不出顺序，界面会退回原书写顺序', function () {
    // 「带娃为主」里睡眠是第一、黄疸第二，拍嗝靠后
    expect(focusRank('baby', 'n-sleep')).toBe(0);
    expect(focusRank('baby', 'n-jaundice')).toBe(1);
    expect(focusRank('baby', 'n-burp')).toBeGreaterThan(focusRank('baby', 'n-sleep'));
    // 不在重点列表里的排到最后
    expect(focusRank('baby', 'm-meal')).toBe(999);
    expect(focusRank('不存在', 'n-sleep')).toBe(999);
  });

  it('按 focusRank 排序真的把重点题顶到前面', function () {
    const rows = questionsOf('newborn')
      .slice()
      .sort(function (a, b) {
        return focusRank('baby', a.id) - focusRank('baby', b.id);
      });
    expect(rows[0].id).toBe('n-sleep');
    expect(rows[1].id).toBe('n-jaundice');
  });
});

describe('面试进度', function () {
  it('空进度是 0', function () {
    const s = nannyStats([]);
    expect(s.asked).toBe(0);
    expect(s.pct).toBe(0);
    expect(s.total).toBe(NANNY_QUESTIONS.length);
  });

  it('问过的题数得对，脏 id 不算数', function () {
    const s = nannyStats(['n-sleep', 'm-mood', 'ghost']);
    expect(s.asked).toBe(2);
    expect(s.pct).toBe(Math.round((2 / NANNY_QUESTIONS.length) * 100));
  });
});

describe('边界声明', function () {
  it('明说不是医学指南、不挂医学来源', function () {
    expect(NANNY_BOUNDARY).toContain('不是医学指南');
    expect(NANNY_BOUNDARY).toContain('不挂医学来源');
  });

  it('把医学判断指回站内已有的红线，不另编一套标准', function () {
    expect(NANNY_BOUNDARY).toContain('就医红线');
  });
});
