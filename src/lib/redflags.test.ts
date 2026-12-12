import { describe, expect, it } from 'vitest';
import { flagsOf, RED_FLAGS, ruleSource } from './redflags';
import { getSource } from '../knowledge/sources';

describe('红线表结构', () => {
  it('id 不重复', function () {
    const ids = RED_FLAGS.map(function (r) {
      return r.id;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每条都有证据等级，且动作只有三种', function () {
    RED_FLAGS.forEach(function (r) {
      expect(['guideline', 'consensus'], r.id).toContain(r.evidence);
      expect(['立即就医', '呼叫急救', '当日就诊'], r.id).toContain(r.action);
    });
  });

  it('指南级必须挂到已登记的来源，并给到定位', function () {
    RED_FLAGS.filter(function (r) {
      return r.evidence === 'guideline';
    }).forEach(function (r) {
      expect(Boolean(r.sourceId), r.id).toBe(true);
      if (r.sourceId) expect(Boolean(getSource(r.sourceId)), r.id + ' → ' + r.sourceId).toBe(true);
      expect(Boolean(r.locator), r.id).toBe(true);
    });
  });

  it('共识级不硬塞来源，但必须写清为什么', function () {
    RED_FLAGS.filter(function (r) {
      return r.evidence === 'consensus';
    }).forEach(function (r) {
      expect(Boolean(r.note), r.id).toBe(true);
      expect(r.sourceId, r.id).toBe(undefined);
    });
  });

  /**
   * 这次修的就是它：10 条婴儿红线原先把来源全指到 AAP-SLEEP-2022（安全睡眠），
   * 抽搐、误食异物、发热跟睡眠环境毫无关系。留这条断言防止再被批量改回去。
   */
  it('睡眠指南不再冒充全科依据', function () {
    const sleep = RED_FLAGS.filter(function (r) {
      return r.sourceId === 'AAP-SLEEP-2022';
    }).map(function (r) {
      return r.id;
    });
    expect(sleep).toEqual([]);
  });

  it('黄疸类红线指向高胆红素指南，而不是喂养或睡眠文件', function () {
    const jaundice = RED_FLAGS.filter(function (r) {
      return r.id.indexOf('jaundice') >= 0;
    });
    expect(jaundice.length).toBeGreaterThanOrEqual(2);
    jaundice.forEach(function (r) {
      expect(r.sourceId, r.id).toBe('AAP-HYPERBIL-2022');
    });
  });

  it('呼吸/发绀类指向新生儿复苏指南', function () {
    ['rf-breath', 'rf-cough'].forEach(function (id) {
      const r = RED_FLAGS.filter(function (x) {
        return x.id === id;
      })[0];
      expect(r).toBeTruthy();
      expect(r.sourceId).toBe('NRC-2016');
    });
  });
});

describe('红线分组', () => {
  it('婴儿页包含新生儿条目（新生儿也是婴儿）', function () {
    const baby = flagsOf('infant');
    expect(baby.some(function (r) { return r.domain === 'newborn'; })).toBe(true);
    expect(baby.some(function (r) { return r.domain === 'infant'; })).toBe(true);
  });

  it('孕期页不混入婴儿条目', function () {
    flagsOf('pregnancy').forEach(function (r) {
      expect(r.domain).toBe('pregnancy');
    });
  });

  it('新生儿页有黄疸这一条（最高频的新生儿问题不能缺）', function () {
    const nb = flagsOf('newborn');
    expect(nb.some(function (r) { return r.id === 'rf-jaundice-newborn'; })).toBe(true);
  });

  it('共识级条目查来源返回 undefined，不会渲染出空链接', function () {
    RED_FLAGS.filter(function (r) {
      return r.evidence === 'consensus';
    }).forEach(function (r) {
      expect(ruleSource(r.id), r.id).toBe(undefined);
    });
  });
});
