import { describe, expect, it } from 'vitest';
import { NB_KNOWLEDGE } from './nb-items';
import { getSource } from './sources';
import { TOP_SIGNALS, MANUAL_SYMPTOMS } from '../lib/nb/core';

const byId = function (id: string) {
  return NB_KNOWLEDGE.filter(function (k) {
    return k.id === id;
  })[0];
};

describe('新生儿知识库结构', () => {
  it('id 不重复', function () {
    const ids = NB_KNOWLEDGE.map(function (k) {
      return k.id;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每条都能追到已登记的来源', function () {
    const missing = NB_KNOWLEDGE.filter(function (k) {
      return !getSource(k.sourceId);
    }).map(function (k) {
      return k.id + ' → ' + k.sourceId;
    });
    expect(missing).toEqual([]);
  });

  it('每条都写了定位，不写「见原文」这种空指代', function () {
    const bad = NB_KNOWLEDGE.filter(function (k) {
      return !k.sourceLocator || k.sourceLocator.length < 4;
    }).map(function (k) {
      return k.id;
    });
    expect(bad).toEqual([]);
  });

  it('反误区条目必须填齐 claim / whyWrong / correct', function () {
    NB_KNOWLEDGE.filter(function (k) {
      return k.kind === 'myth';
    }).forEach(function (k) {
      expect(Boolean(k.claim), k.id).toBe(true);
      expect(Boolean(k.whyWrong), k.id).toBe(true);
      expect(Boolean(k.correct), k.id).toBe(true);
    });
  });

  it('正条目必须有正文，不能只有一句摘要', function () {
    NB_KNOWLEDGE.filter(function (k) {
      return k.kind === 'fact';
    }).forEach(function (k) {
      expect((k.body || []).length, k.id).toBeGreaterThan(1);
    });
  });
});

describe('呛奶处置卡', () => {
  it('溢奶/吐奶/呛奶三种都做了区分', function () {
    const k = byId('nk-spitup-types');
    expect(k).toBeTruthy();
    const t = (k.body || []).join('');
    expect(t).toContain('溢奶');
    expect(t).toContain('吐奶');
    expect(t).toContain('呛奶');
  });

  it('处置卡顺序写死：先侧卧清口鼻，再拍背', function () {
    const k = byId('nk-choke-card');
    expect(k).toBeTruthy();
    const t = (k.body || []).join('');
    // 体位在拍背之前
    expect(t.indexOf('侧卧位')).toBeGreaterThan(-1);
    expect(t.indexOf('侧卧位')).toBeLessThan(t.indexOf('拍两肩胛骨'));
    // 明确禁止「马上竖抱」和「深掏」
    expect(t).toContain('不要马上竖抱');
    expect(t).toContain('不要用手指伸进喉咙深掏');
  });

  it('给出不可等的去向：不哭 / 发绀 / 呼吸费力 → 120', function () {
    const k = byId('nk-choke-card');
    expect(k).toBeTruthy();
    const t = (k.body || []).join('');
    expect(t).toContain('120');
    expect(t).toContain('发绀');
    expect(t).toContain('复苏');
  });

  it('「竖抱拍背」被写成误区，且给了正确替代', function () {
    const k = byId('nm-choke-upright');
    expect(k).toBeTruthy();
    expect(k.kind).toBe('myth');
    expect(k.correct).toContain('侧卧');
  });
});

describe('呛奶红线接线', () => {
  it('呛奶是 level 3、立即就医的手动信号', function () {
    const s = MANUAL_SYMPTOMS.filter(function (m) {
      return m.id === 'ns-choke';
    })[0];
    expect(s).toBeTruthy();
    expect(s.level).toBe(3);
    expect(s.action).toBe('立即就医');
  });

  it('今日页四条提醒里有呛奶，也有两条体温', function () {
    const ids = TOP_SIGNALS.map(function (m) {
      return m.id;
    });
    expect(ids).toEqual(['ns-temp-high', 'ns-temp-low', 'ns-choke', 'ns-breath']);
  });
});
