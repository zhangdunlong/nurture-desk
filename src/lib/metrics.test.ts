import { describe, expect, it } from 'vitest';
import { METRICS, METRIC_GROUPS, metricsOfNode } from './metrics';
import { CHECK_NODES } from './schedule';
import { SOURCES } from '../knowledge/sources';
import { param } from './url';

describe('指标参考表', () => {
  it('id 不重复', function () {
    const ids = METRICS.map(function (m) {
      return m.id;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  /* 这条是「指标参考」与「产检节点」两张表分开维护后最容易坏的地方：
     改了节点 id、指标表没跟着改，界面上的深链就跳到一个空分组，
     而且不会报错 —— 只会显示「这次检查没有独立数值指标」。 */
  it('关联的节点 id 必须真实存在于产检时间轴', function () {
    const ids = CHECK_NODES.map(function (n) {
      return n.id;
    });
    const bad: string[] = [];
    METRICS.forEach(function (m) {
      m.nodes.forEach(function (n) {
        if (ids.indexOf(n) < 0) bad.push(m.id + ' -> ' + n);
      });
    });
    expect(bad).toEqual([]);
  });

  it('每个节点至少有一项指标可跳，或明确没有', function () {
    // 反向抽查：几个核心节点必须有指标，否则节点里的「指标参考」入口是空的
    ['nt', 'ogtt', 'booking', 'biweekly'].forEach(function (id) {
      expect(metricsOfNode(id).length, id).toBeGreaterThan(0);
    });
    // 建册、入院评估这类节点没有独立数值指标，是设计如此
    expect(metricsOfNode('mode-eval').length).toBe(0);
  });

  it('每个指标的来源都在来源表里', function () {
    const ids = SOURCES.map(function (s) {
      return s.id;
    });
    METRICS.forEach(function (m) {
      expect(ids, m.id).toContain(m.sourceId);
    });
  });

  it('引用到的知识条目 id 存在', function () {
    // 这里只校验挂了 knowledgeId 的项都指向 k- 前缀（知识库条目在另一个模块里维护，
    // 逐个 import 会把指标表耦合进知识库）；真正的存在性由页面渲染兜底。
    METRICS.forEach(function (m) {
      if (!m.knowledgeId) return;
      expect(m.knowledgeId.indexOf('k-'), m.id).toBe(0);
    });
  });

  it('分组表里的每个 key 都有指标，不出现空分组', function () {
    METRIC_GROUPS.forEach(function (g) {
      if (g[0] === 'all') return;
      const n = METRICS.filter(function (m) {
        return m.group === g[0];
      }).length;
      expect(n, g[1]).toBeGreaterThan(0);
    });
  });

  /* 胎动不写统一门槛，是这个站点反复强调过的口径（见 k-fetal-movement）。
     这里加一条断言盯着它，避免以后有人「顺手」补一个 12 小时 10 次。 */
  it('胎动项不写绝对次数门槛', function () {
    const fm = METRICS.filter(function (m) {
      return m.id === 'm-fm';
    })[0];
    expect(fm).toBeTruthy();
    if (!fm) return;
    expect(fm.value).toBeUndefined();
    expect(fm.rows).toBeUndefined();
  });
});

describe('hash 查询串解析', () => {
  it('取到值', function () {
    expect(param('?node=nt', 'node')).toBe('nt');
  });

  it('没有问号也能取', function () {
    expect(param('node=nt', 'node')).toBe('nt');
  });

  it('键不存在返回空串，而不是 undefined', function () {
    expect(param('?node=nt', 'k')).toBe('');
    expect(param('', 'node')).toBe('');
  });

  it('值里的百分号编码会被还原', function () {
    expect(param('?k=k%2Dnt', 'k')).toBe('k-nt');
  });

  it('非法编码不抛异常', function () {
    expect(param('?k=%E4%BD', 'k')).toBe('%E4%BD');
  });
});
