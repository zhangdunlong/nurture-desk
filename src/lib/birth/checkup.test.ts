import { describe, expect, it } from 'vitest';
import { getSource } from '../../knowledge/sources';
import {
  CHECKUP_ITEMS,
  checkupStats,
  checkupWindow,
  groupsOf,
  HOSPITAL_BAG,
  itemsOf,
  LEVEL_NOTE,
  EPDS_NOTE,
} from './checkup';

describe('42 天复查清单', () => {
  it('id 不重复', function () {
    const ids = CHECKUP_ITEMS.map(function (x) {
      return x.id;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每条都写了「为什么查」，不能只留一个项目名', function () {
    const thin = CHECKUP_ITEMS.filter(function (x) {
      return x.why.length < 15;
    }).map(function (x) {
      return x.id;
    });
    expect(thin).toEqual([]);
  });

  it('每条都挂在已登记的来源上', function () {
    const bad = CHECKUP_ITEMS.filter(function (x) {
      return !getSource(x.sourceId);
    }).map(function (x) {
      return x.id + ' → ' + x.sourceId;
    });
    expect(bad).toEqual([]);
  });

  it('每条都有定位，能翻到具体条目', function () {
    const bad = CHECKUP_ITEMS.filter(function (x) {
      return !x.locator;
    }).map(function (x) {
      return x.id;
    });
    expect(bad).toEqual([]);
  });

  it('妈妈和宝宝都有内容，且都分了组', function () {
    expect(CHECKUP_ITEMS.filter(function (x) { return x.owner === 'mom'; }).length).toBeGreaterThanOrEqual(10);
    expect(CHECKUP_ITEMS.filter(function (x) { return x.owner === 'baby'; }).length).toBeGreaterThanOrEqual(10);
    expect(groupsOf('mom').length).toBeGreaterThanOrEqual(3);
    expect(groupsOf('baby').length).toBeGreaterThanOrEqual(3);
  });

  it('分组顺序稳定，且能按组取到条目', function () {
    expect(groupsOf('mom')[0]).toBe('伤口与子宫');
    const g = groupsOf('baby')[0];
    expect(itemsOf('baby', g).length).toBeGreaterThan(0);
    expect(itemsOf('baby', '不存在的组')).toEqual([]);
  });

  it('GDM 产后 OGTT 必须挂到妊娠期高血糖指南，不能挂在儿科来源上', function () {
    const it2 = CHECKUP_ITEMS.filter(function (x) {
      return x.id === 'm-ogtt';
    })[0];
    expect(it2).toBeTruthy();
    expect(it2.sourceId).toBe('CMA-GDM-2022');
    expect(it2.why).toContain('4~12 周');
  });

  it('情绪筛查是必查项，且理由里点名 EPDS 阈值来自量表而非确诊', function () {
    const it2 = CHECKUP_ITEMS.filter(function (x) {
      return x.id === 'm-epds';
    })[0];
    expect(it2.level).toBe('must');
    expect(EPDS_NOTE).toContain('≥10');
    expect(EPDS_NOTE).toContain('不等于确诊');
  });
});

describe('复查进度', function () {
  it('空清单：必查剩余数 = 必查项总数', function () {
    const s = checkupStats('mom', []);
    const must = CHECKUP_ITEMS.filter(function (x) {
      return x.owner === 'mom' && x.level === 'must';
    }).length;
    expect(s.done).toBe(0);
    expect(s.pct).toBe(0);
    expect(s.mustLeft).toBe(must);
  });

  it('勾掉一条必查，必查剩余数减一', function () {
    const before = checkupStats('mom', []);
    const after = checkupStats('mom', ['m-wound']);
    expect(after.done).toBe(1);
    expect(after.mustLeft).toBe(before.mustLeft - 1);
  });

  it('只勾「建议」项不影响必查剩余数', function () {
    const before = checkupStats('mom', []);
    const after = checkupStats('mom', ['m-diastasis']);
    expect(after.mustLeft).toBe(before.mustLeft);
    expect(after.done).toBe(1);
  });

  it('妈妈的勾选不会算进宝宝的进度', function () {
    const b = checkupStats('baby', ['m-wound', 'm-epds']);
    expect(b.done).toBe(0);
  });

  it('全部勾完 pct 是 100、必查剩余 0', function () {
    const all = CHECKUP_ITEMS.filter(function (x) {
      return x.owner === 'baby';
    }).map(function (x) {
      return x.id;
    });
    const s = checkupStats('baby', all);
    expect(s.pct).toBe(100);
    expect(s.mustLeft).toBe(0);
  });
});

describe('复查窗口', function () {
  const D = '2026-10-26';

  it('没记录分娩日期时返回 null，不瞎猜', function () {
    expect(checkupWindow('', '2026-12-07')).toBeNull();
  });

  it('第 34 天还在窗口前', function () {
    const w = checkupWindow(D, '2026-11-29');
    expect(w).toBeTruthy();
    if (!w) return;
    expect(w.day).toBe(34);
    expect(w.phase).toBe('before');
    expect(w.daysLeft).toBe(8);
  });

  it('第 35 天进入窗口（不逼着第 42 天当天去）', function () {
    const w = checkupWindow(D, '2026-11-30');
    expect(w).toBeTruthy();
    if (!w) return;
    expect(w.day).toBe(35);
    expect(w.phase).toBe('due');
  });

  it('第 42 天在窗口内', function () {
    const w = checkupWindow(D, '2026-12-07');
    expect(w).toBeTruthy();
    if (!w) return;
    expect(w.day).toBe(42);
    expect(w.phase).toBe('due');
    expect(w.daysLeft).toBe(0);
  });

  it('第 49 天仍是窗口最后一天', function () {
    const w = checkupWindow(D, '2026-12-14');
    expect(w).toBeTruthy();
    if (!w) return;
    expect(w.phase).toBe('due');
  });

  it('第 50 天转为已过，但提示「别因为晚了就跳过」', function () {
    const w = checkupWindow(D, '2026-12-15');
    expect(w).toBeTruthy();
    if (!w) return;
    expect(w.phase).toBe('late');
    expect(w.note).toContain('别因为');
  });

  it('跨月跨年也算得对', function () {
    const w = checkupWindow('2026-12-20', '2027-01-31');
    expect(w).toBeTruthy();
    if (!w) return;
    expect(w.day).toBe(42);
  });

  it('日期带时间也能算（只要前 10 位是日期）', function () {
    const w = checkupWindow('2026-10-26T23:40', '2026-12-07T08:00');
    expect(w).toBeTruthy();
    if (!w) return;
    expect(w.day).toBe(42);
  });
});

describe('带去医院的东西', function () {
  it('剖宫产必须带出院小结与手术记录', function () {
    const t = HOSPITAL_BAG.map(function (x) {
      return x.text;
    }).join(' ');
    expect(t).toContain('出院小结');
    expect(t).toContain('手术记录');
  });

  it('证件、手册、疫苗本都在', function () {
    const t = HOSPITAL_BAG.map(function (x) {
      return x.text;
    }).join(' ');
    expect(t).toContain('医保卡');
    expect(t).toContain('母子健康手册');
    expect(t).toContain('预防接种证');
  });

  it('必查 / 建议 有界面可读的说明', function () {
    expect(LEVEL_NOTE.must.length).toBeGreaterThan(4);
    expect(LEVEL_NOTE.good.length).toBeGreaterThan(4);
  });
});
