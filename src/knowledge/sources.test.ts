import { describe, expect, it } from 'vitest';
import {
  ACCESS_LABEL,
  accessOf,
  citeText,
  getSource,
  linkLabel,
  pendingCount,
  SOURCES,
  SOURCE_ACCESS,
} from './sources';

describe('来源表结构', () => {
  it('id 不重复', function () {
    const ids = SOURCES.map(function (s) {
      return s.id;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每条来源都有可达性归属（漏写会退回默认值，需显式覆盖）', function () {
    const missing = SOURCES.filter(function (s) {
      return !SOURCE_ACCESS[s.id];
    }).map(function (s) {
      return s.id;
    });
    expect(missing).toEqual([]);
  });

  it('可达性只有三档，且都有中文标签', function () {
    SOURCES.forEach(function (s) {
      expect(['ok', 'slow', 'blocked']).toContain(accessOf(s));
      expect(ACCESS_LABEL[accessOf(s)].length).toBeGreaterThan(0);
    });
  });

  it('url 非空时必须是 https（http 会被浏览器拦或降级）', function () {
    SOURCES.forEach(function (s) {
      if (!s.url) return;
      expect(s.url.indexOf('https://'), s.id).toBe(0);
    });
  });
});

/**
 * 这条是这次「有些来源打不开」的直接教训：
 * 原先「已核对」却把 url 留空的条目点「原文」会跳回本页（href=""），看着就是坏了。
 */
describe('来源可追溯性', () => {
  it('没有直达链接的来源不能标成「已核对」', function () {
    const bad = SOURCES.filter(function (s) {
      return !s.url && s.status === 'verified';
    }).map(function (s) {
      return s.id;
    });
    expect(bad).toEqual([]);
  });

  it('标成「境内直连可开」的必须是境内机构', function () {
    const bad = SOURCES.filter(function (s) {
      return accessOf(s) === 'ok' && /美国|世界卫生组织|UpToDate|ACOG/.test(s.org);
    }).map(function (s) {
      return s.id;
    });
    expect(bad).toEqual([]);
  });

  it('标成「境内网络常打不开」的境外来源，引文里必须带得走的检索信息', function () {
    SOURCES.filter(function (s) {
      return accessOf(s) === 'blocked';
    }).forEach(function (s) {
      const t = citeText(s);
      expect(t.indexOf(s.doc), s.id).toBeGreaterThanOrEqual(0);
      expect(t.indexOf(s.year), s.id).toBeGreaterThanOrEqual(0);
      // 没有 url 的要明确告诉读者去哪儿找
      if (!s.url) expect(t).toContain('检索');
    });
  });
});

describe('复制引文', () => {
  it('包含机构、文献名、年份，且不带尾部空行', function () {
    SOURCES.forEach(function (s) {
      const t = citeText(s);
      expect(t.indexOf(s.org), s.id).toBe(0);
      expect(t.indexOf(s.doc)).toBeGreaterThan(0);
      expect(t.indexOf(s.year)).toBeGreaterThan(0);
      expect(t.slice(-1)).not.toBe('\n');
    });
  });

  it('有定位信息时写成「定位：…」，方便读者翻到具体条目', function () {
    const s = getSource('AAP-SLEEP-2022');
    expect(s).toBeTruthy();
    if (s) expect(citeText(s)).toContain('定位：');
  });

  it('有链接时把链接也带上，便于粘贴后直接点开', function () {
    const s = getSource('CNS-DG-2022');
    expect(s).toBeTruthy();
    if (s) expect(citeText(s)).toContain(s.url);
  });

  it('待复核数量与实际条目一致', function () {
    const n = SOURCES.filter(function (s) {
      return s.status === 'pending';
    }).length;
    expect(pendingCount()).toBe(n);
  });
});

describe('界面上的链接说明', () => {
  /** 「没有链接」和「有链接打不开」不能混为一谈，否则读者会当网络故障 */
  it('没有直达链接的说「无固定直达链接」，不说「打不开」', function () {
    const noUrl = SOURCES.filter(function (s) {
      return !s.url;
    });
    expect(noUrl.length).toBeGreaterThan(0);
    noUrl.forEach(function (s) {
      expect(linkLabel(s), s.id).toBe('无固定直达链接');
    });
  });

  it('有链接的按可达性给出三档说法之一', function () {
    SOURCES.filter(function (s) {
      return Boolean(s.url);
    }).forEach(function (s) {
      expect(Object.keys(ACCESS_LABEL).map(function (k) {
        return ACCESS_LABEL[k as keyof typeof ACCESS_LABEL];
      }), s.id).toContain(linkLabel(s));
    });
  });
});
