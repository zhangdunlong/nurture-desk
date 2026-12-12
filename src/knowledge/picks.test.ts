import { describe, it, expect } from 'vitest';
import { SOURCES } from './sources';
import {
  NEED_LABEL,
  PICK_CATS,
  PICK_GROUPS,
  PICK_ITEMS,
  PICK_STDS,
  PICK_TIMING,
  missingMust,
  pickStats,
  timingIndex,
} from './picks';

/**
 * 选品清单的数据体检。
 *
 * 这张表是「照着买」用的，错一个标准号比错一句话严重得多，所以把几条硬规则钉在测试里：
 *  - 只能引用本页标准清单里出现过的标准号（防止随手写一个不存在的版本）；
 *  - 每条的依据 id 必须在来源注册表里存在（防止死链和幽灵来源）；
 *  - 「别买」的条目必须写清为什么，不能只挂个红标；
 *  - 采购进度只算必需项（可选与别买不能进分母，否则有些清单永远做不完）。
 */
const ALLOWED_STD = PICK_STDS.map(function (s) {
  return s.code;
}).concat(['CCC 2201', 'CCC 2202', 'CCC 2207']);

const SOURCE_IDS = SOURCES.map(function (s) {
  return s.id;
});

describe('选品清单数据', () => {
  it('id 不重复', function () {
    const ids = PICK_ITEMS.map(function (i) {
      return i.id;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('类别都在 PICK_CATS 里，且每个类别至少 2 条', function () {
    const cats = PICK_CATS.map(function (c) {
      return c[0];
    });
    PICK_ITEMS.forEach(function (it) {
      expect(cats, it.id).toContain(it.cat);
    });
    cats.forEach(function (c) {
      const n = PICK_ITEMS.filter(function (i) {
        return i.cat === c;
      }).length;
      expect(n, c).toBeGreaterThanOrEqual(2);
    });
  });

  it('必需项不少于 12 条（清单要真能当清单用）', function () {
    const must = PICK_ITEMS.filter(function (i) {
      return i.need === 'must';
    });
    expect(must.length).toBeGreaterThanOrEqual(12);
  });

  it('引用到的标准号都在标准清单白名单里', function () {
    PICK_ITEMS.forEach(function (it) {
      (it.stds || []).forEach(function (code) {
        expect(ALLOWED_STD, it.id).toContain(code);
      });
    });
  });

  it('每条的依据 id 都能在来源表里查到', function () {
    PICK_ITEMS.forEach(function (it) {
      it.sourceIds.forEach(function (id) {
        expect(SOURCE_IDS, it.id).toContain(id);
      });
    });
  });

  it('标准清单的 sourceId 也都能查到', function () {
    PICK_STDS.forEach(function (s) {
      expect(SOURCE_IDS, s.code).toContain(s.sourceId);
    });
  });

  it('必需与可选都写了建议数量', function () {
    PICK_ITEMS.forEach(function (it) {
      if (it.need === 'avoid') return;
      expect(it.qty, it.id).toBeTruthy();
    });
  });

  it('「别买」的条目必须写清原因，且不给数量', function () {
    const avoid = PICK_ITEMS.filter(function (it) {
      return it.need === 'avoid';
    });
    expect(avoid.length).toBeGreaterThanOrEqual(2);
    avoid.forEach(function (it) {
      expect(it.avoid, it.id).toBeTruthy();
      expect(String(it.avoid).length, it.id).toBeGreaterThan(10);
      expect(it.qty, it.id).toBeFalsy();
    });
  });

  it('买了会踩坑的条目要给出「什么样的别买」', function () {
    /* 这是上一轮整理出来的口径：只说「要买好点的」等于没说，
       必须能落到具体特征（没有执行标准号、二手、带绳……） */
    const withAvoid = PICK_ITEMS.filter(function (it) {
      return it.need !== 'avoid' && it.avoid;
    });
    expect(withAvoid.length).toBeGreaterThanOrEqual(6);
  });

  it('每条选购要点都不是空话（≥ 20 字）', function () {
    PICK_ITEMS.forEach(function (it) {
      expect(String(it.tips).length, it.id).toBeGreaterThan(19);
    });
  });

  it('需要看标准的条目至少挂了一个依据', function () {
    PICK_ITEMS.forEach(function (it) {
      if (!it.stds || !it.stds.length) return;
      expect(it.sourceIds.length, it.id).toBeGreaterThan(0);
    });
  });

  it('三档必需性都有中文标签', function () {
    expect(NEED_LABEL.must).toBe('必需');
    expect(NEED_LABEL.nice).toBe('可选');
    expect(NEED_LABEL.avoid).toBe('别买');
  });
});

describe('待产包分组（只有 birth 用 group）', () => {
  const GROUP_KEYS = PICK_GROUPS.map(function (g) {
    return g[0] as string;
  });
  const birth = PICK_ITEMS.filter(function (it) {
    return it.cat === 'birth';
  });

  it('待产包每条都分了组，且组名在白名单里', function () {
    birth.forEach(function (it) {
      expect(it.group, it.id).toBeTruthy();
      expect(GROUP_KEYS, it.id).toContain(it.group as string);
    });
  });

  it('待产包三组都有人住', function () {
    GROUP_KEYS.forEach(function (k) {
      const n = birth.filter(function (it) {
        return it.group === k;
      }).length;
      expect(n, k).toBeGreaterThan(0);
    });
  });

  it('其余品类不分组（避免清单变成表格）', function () {
    PICK_ITEMS.forEach(function (it) {
      if (it.cat === 'birth') return;
      expect(it.group, it.id).toBe(undefined);
    });
  });

  /* 这一轮补的就是「妈妈身上穿的、用的」——以前只列了产褥垫和拖鞋，
     长袜、头巾、睡衣、出院衣服全不在表上，入院那几天只能临时找家里人要 */
  it('妈妈向的保暖与穿戴都在表上', function () {
    const need = ['长筒袜', '头巾', '前开襟哺乳睡衣', '出院穿的衣服'];
    need.forEach(function (kw) {
      const hit = PICK_ITEMS.filter(function (it) {
        return it.name.indexOf(kw) >= 0;
      })[0];
      expect(hit, kw).toBeTruthy();
      expect(hit.need, kw).toBe('must');
    });
  });

  it('住院期间的卫生与哺乳消耗品也在表上', function () {
    const need = ['产妇卫生巾', '一次性马桶垫', '抽纸', '毛巾', '防溢乳垫', '乳头修护霜'];
    need.forEach(function (kw) {
      const hit = PICK_ITEMS.filter(function (it) {
        return it.name.indexOf(kw) >= 0;
      })[0];
      expect(hit, kw).toBeTruthy();
      expect(hit.need, kw).toBe('must');
    });
  });

  it('只在一种分娩方式下才用得到的，标可选并在要点里写明', function () {
    const onlyOne = ['会阴冲洗器', '束腹带 / 骨盆带'];
    onlyOne.forEach(function (nm) {
      const hit = PICK_ITEMS.filter(function (it) {
        return it.name === nm;
      })[0];
      expect(hit, nm).toBeTruthy();
      expect(hit.need, nm).toBe('nice');
      expect(
        hit.tips.indexOf('顺产') >= 0 || hit.tips.indexOf('剖宫产') >= 0,
        nm
      ).toBe(true);
    });
  });

  it('名称不重复（同一个东西不该在两个分类里各列一遍）', function () {
    const names = PICK_ITEMS.map(function (it) {
      return it.name;
    });
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('采购进度', () => {
  it('只把必需项算进分母', function () {
    const st = pickStats([]);
    const must = PICK_ITEMS.filter(function (i) {
      return i.need === 'must';
    }).length;
    const avoid = PICK_ITEMS.filter(function (i) {
      return i.need === 'avoid';
    }).length;
    expect(st.must).toBe(must);
    expect(st.done).toBe(0);
    expect(st.avoid).toBe(avoid);
  });

  it('勾了可选与别买，进度不动', function () {
    const nice = PICK_ITEMS.filter(function (i) {
      return i.need === 'nice';
    })[0];
    const avoid = PICK_ITEMS.filter(function (i) {
      return i.need === 'avoid';
    })[0];
    const st = pickStats([nice.id, avoid.id]);
    expect(st.done).toBe(0);
    expect(st.must).toBe(pickStats([]).must);
  });

  it('勾了必需项，分子加一、类别计数也加一', function () {
    const must = PICK_ITEMS.filter(function (i) {
      return i.need === 'must';
    })[0];
    const st = pickStats([must.id]);
    expect(st.done).toBe(1);
    expect(st.doneOf[must.cat]).toBe(1);
    expect(st.totalOf[must.cat]).toBeGreaterThan(0);
  });

  it('重复勾同一项不会让分子翻倍', function () {
    const must = PICK_ITEMS.filter(function (i) {
      return i.need === 'must';
    })[0];
    expect(pickStats([must.id, must.id]).done).toBe(1);
  });

  it('缺件清单按时间顺序给出未勾的必需项', function () {
    const all = PICK_ITEMS.filter(function (i) {
      return i.need === 'must';
    }).map(function (i) {
      return i.id;
    });
    expect(missingMust(all).length).toBe(0);
    const first = missingMust([])[0];
    expect(first.need).toBe('must');
    expect(missingMust([first.id]).map(function (i) { return i.id; })).not.toContain(first.id);
  });
});

describe('采购时间表', () => {
  it('孕周落到正确的段落', function () {
    expect(timingIndex(20)).toBe(-1);
    expect(timingIndex(28)).toBe(0);
    expect(timingIndex(31)).toBe(0);
    expect(timingIndex(32)).toBe(1);
    expect(timingIndex(36)).toBe(1);
    expect(timingIndex(37)).toBe(2);
    expect(timingIndex(40)).toBe(2);
  });

  it('三段都有标题与正文', function () {
    expect(PICK_TIMING.length).toBe(3);
    PICK_TIMING.forEach(function (t) {
      expect(t.weeks).toBeTruthy();
      expect(t.title).toBeTruthy();
      expect(t.body.length).toBeGreaterThan(20);
    });
  });
});
