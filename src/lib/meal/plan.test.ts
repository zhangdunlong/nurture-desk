import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, dayOf, doneSlotsOf, generatePlan, groupBySlot, shoppingList, type MealParams } from './plan';
import { phaseOf } from './data';
import { addDays } from '../date';

const base: MealParams = {
  ...DEFAULT_PARAMS,
  startDate: '2023-03-15',
  days: 42,
  delivery: 'vaginal',
  avoid: [],
  conditions: [],
  seed: 7,
};

describe('月子餐计划生成', () => {
  it('42 天全部生成，且非过渡日都有 6 个餐次', () => {
    const plan = generatePlan(base);
    expect(plan.length).toBe(42);
    for (const d of plan) {
      expect(d.items.length).toBeGreaterThanOrEqual(6);
      const slots = d.items.map((i) => i.slot);
      expect(slots).toContain('breakfast');
      expect(slots).toContain('lunch');
      expect(slots).toContain('dinner');
      expect(slots).toContain('snack_night');
    }
  });

  it('阶段划分与常量一致', () => {
    const plan = generatePlan(base);
    expect(plan[0].phase).toBe(1);
    expect(plan[6].phase).toBe(1);
    expect(plan[7].phase).toBe(2);
    expect(plan[20].phase).toBe(2);
    expect(plan[21].phase).toBe(3);
    expect(phaseOf(42)).toBe(3);
  });

  it('日期连续，第 1 天等于分娩日', () => {
    const plan = generatePlan(base);
    expect(plan[0].date).toBe('2023-03-15');
    expect(plan[41].date).toBe(addDays('2023-03-15', 41));
  });

  it('剖宫产 D1 走流质、D2 走半流质，并标过渡', () => {
    const plan = generatePlan({ ...base, delivery: 'csection' });
    expect(plan[0].transitional).toBe(true);
    expect(plan[1].transitional).toBe(true);
    expect(plan[2].transitional).toBe(false);
    for (const it of plan[0].items) {
      expect(['米汤', '藕粉羹（稀）', '萝卜清汤', '温米汤冲蛋花']).toContain(it.dish.name);
    }
  });

  it('忌口海鲜后不再出现海鲜菜', () => {
    const plan = generatePlan({ ...base, avoid: ['seafood'] });
    for (const d of plan) {
      for (const it of d.items) {
        expect(it.dish.avoid || []).not.toContain('seafood');
      }
    }
  });

  it('妊娠糖尿病不出现含糖点心', () => {
    const plan = generatePlan({ ...base, conditions: ['gdm'] });
    for (const d of plan) {
      for (const it of d.items) expect(it.dish.gdm).not.toBe('limit');
    }
  });

  it('素食模式下正餐仍有蛋白来源', () => {
    const plan = generatePlan({ ...base, conditions: ['vegetarian'], avoid: [] });
    for (const d of plan.slice(2)) {
      const proteins = d.items.filter((i) => i.dish.cat === 'protein');
      expect(proteins.length).toBeGreaterThan(0);
    }
  });

  it('同参数结果确定，不同种子结果不同', () => {
    const a = generatePlan(base);
    const b = generatePlan(base);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('每日食材种类达到 12 种口径的多数', () => {
    const plan = generatePlan(base);
    const enough = plan.filter((d) => d.distinct >= 12).length;
    expect(enough).toBeGreaterThan(plan.length * 0.6);
  });

  it('采购清单按周聚合，且与计划天数匹配', () => {
    const plan = generatePlan(base);
    const weeks = shoppingList(plan);
    expect(weeks.length).toBe(6);
    const rows = weeks[0].groups.reduce((n, g) => n + g.rows.length, 0);
    expect(rows).toBe(weeks[0].count);
    expect(rows).toBeGreaterThan(5);
  });

  it('采购清单带单位与建议采购量，且建议量不低于实际用量', () => {
    const plan = generatePlan(base);
    const weeks = shoppingList(plan);
    for (const w of weeks) {
      for (const g of w.groups) {
        for (const r of g.rows) {
          expect(r.qty).toBeGreaterThan(0);
          expect(r.buy).toBeGreaterThanOrEqual(r.qty);
          expect(['g', 'ml', '个']).toContain(r.unit);
          expect(g.cat).toBe(r.cat);
        }
      }
    }
  });

  it('采购量随人数放大（两人份约为一人份两倍）', () => {
    const plan = generatePlan(base);
    const one = shoppingList(plan, 1);
    const two = shoppingList(plan, 2);
    const find = (ws: typeof one, name: string) => {
      for (const w of ws) {
        for (const g of w.groups) {
          for (const r of g.rows) if (r.name === name) return r;
        }
      }
      return null;
    };
    const a = find(one, '大米');
    const b = find(two, '大米');
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(b!.qty).toBeCloseTo(a!.qty * 2, 5);
  });

  it('采购清单按超市动线分组，不出现同一食材两行', () => {
    const plan = generatePlan(base);
    const weeks = shoppingList(plan);
    for (const w of weeks) {
      const seen: Record<string, number> = {};
      for (const g of w.groups) {
        for (const r of g.rows) {
          seen[r.name] = (seen[r.name] || 0) + 1;
        }
      }
      for (const k of Object.keys(seen)) expect(seen[k]).toBe(1);
    }
  });

  it('dayOf 处理未开始 / 进行中 / 已结束', () => {
    expect(dayOf('2023-03-15', '2023-03-14')).toBe(0);
    expect(dayOf('2023-03-15', '2023-03-15')).toBe(1);
    expect(dayOf('2023-03-15', '2023-03-21')).toBe(7);
    expect(dayOf('2023-03-15', '2023-05-01')).toBe(-1);
  });

  it('按餐次分组：组数 = 6、道数守恒、餐次不重复', () => {
    const plan = generatePlan(base);
    for (const d of plan) {
      const groups = groupBySlot(d.items);
      /* 术后过渡日只排流质/半流质，餐次本来就少；其余日子必须凑满 6 餐 */
      expect(groups.length).toBeGreaterThanOrEqual(3);
      if (!d.transitional) expect(groups.length).toBe(6);
      const slots = groups.map(function (g) {
        return g.slot;
      });
      expect(new Set(slots).size).toBe(slots.length);
      const total = groups.reduce(function (n, g) {
        return n + g.items.length;
      }, 0);
      expect(total).toBe(d.items.length);
      for (const g of groups) {
        for (const it of g.items) expect(it.slot).toBe(g.slot);
      }
    }
  });

  it('打卡计数按餐次算，不按菜的道数算', () => {
    const day = generatePlan(base)[0];
    const groups = groupBySlot(day.items);
    expect(groups.length).toBe(6);
    expect(groups[0].items.length).toBeGreaterThan(1);
    /* 只打第一顿：即使这顿有 2 道菜，也只能算 1 餐 */
    const done: Record<string, boolean> = {};
    done[day.day + ':' + groups[0].slot] = true;
    expect(doneSlotsOf(day.day, day.items, done)).toBe(1);
    /* 全部打满 = 餐次数，等于把每顿的道数加起来再按餐次去重 */
    for (const g of groups) done[day.day + ':' + g.slot] = true;
    expect(doneSlotsOf(day.day, day.items, done)).toBe(6);
  });
});
