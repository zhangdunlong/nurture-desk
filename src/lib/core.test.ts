import { describe, expect, it } from 'vitest';
import { fromLMP, gaOfDate, dateOfGA } from './gestation';
import { scheduleNodes, nextNode } from './schedule';
import { diffDays, addDays } from './date';

describe('孕周与预产期（验收 1）', () => {
  const g = fromLMP('2022-06-08', '2022-12-06');

  it('LMP + 280 天得到预产期', () => {
    expect(g.edd).toBe('2023-03-15');
    expect(diffDays('2022-06-08', g.edd)).toBe(280);
  });

  it('当前孕周 25 周 6 天', () => {
    expect(g.days).toBe(181);
    expect(g.weeks).toBe(25);
    expect(g.dayInWeek).toBe(6);
    expect(g.label).toBe('25 周 6 天');
  });

  it('剩余天数与进度', () => {
    expect(g.remaining).toBe(99);
    expect(Number(g.progress.toFixed(3))).toBe(0.646);
  });

  it('孕周与日期双向换算一致', () => {
    const d = dateOfGA(g.edd, 24, 0);
    const back = gaOfDate(g.edd, d);
    expect(back.weeks).toBe(24);
    expect(back.dayInWeek).toBe(0);
    expect(addDays(g.lmp, 168)).toBe(d);
  });
});

describe('产检排期（验收 2）', () => {
  const nodes = scheduleNodes('2023-03-15', '2022-12-06', ['booking', 'nt', 'aneuploidy', 'anomaly-scan']);

  it('内置节点数量与窗口正确', () => {
    expect(nodes.length).toBe(13);
    const nt = nodes.filter((n) => n.id === 'nt')[0];
    expect(nt.start).toBe('2022-08-24');
    expect(nt.end).toBe('2022-09-13');
    expect(nt.state).toBe('done');
  });

  it('OGTT 处于进行中，小排畸未开始', () => {
    const ogtt = nodes.filter((n) => n.id === 'ogtt')[0];
    const small = nodes.filter((n) => n.id === 'growth-scan')[0];
    expect(ogtt.state).toBe('active');
    expect(small.state).toBe('upcoming');
    expect(nextNode(nodes) && nextNode(nodes)!.id).toBe('ogtt');
  });

  it('超过窗口的未完成节点标记逾期', () => {
    const late = scheduleNodes('2023-03-15', '2022-12-06', []);
    const nt = late.filter((n) => n.id === 'nt')[0];
    expect(nt.state).toBe('overdue');
  });
});
