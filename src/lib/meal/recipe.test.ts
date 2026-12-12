import { describe, expect, it } from 'vitest';
import { allDishes, catOf, ingOf, parseIng, type Unit } from './data';
import { recipeOf, scaledIng } from './recipe';

const UNITS: Unit[] = ['g', 'ml', '个'];

describe('食材用量数据', () => {
  it('每道菜的每条用量都能解析出数量与单位', () => {
    const bad: string[] = [];
    for (const d of allDishes()) {
      for (const raw of d.ing) {
        const i = parseIng(raw);
        if (!UNITS.includes(i.u) || !(i.q > 0) || !i.n) bad.push(d.id + ' → ' + raw);
      }
    }
    expect(bad).toEqual([]);
  });

  it('每道菜都有 1–4 样食材，且没有重复写法', () => {
    for (const d of allDishes()) {
      const list = ingOf(d);
      expect(list.length).toBeGreaterThan(0);
      expect(list.length).toBeLessThanOrEqual(4);
      const names = list.map(function (x) {
        return x.n;
      });
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('用量落在合理区间（不会出现 5g 米饭或 2kg 姜）', () => {
    const odd: string[] = [];
    for (const d of allDishes()) {
      for (const i of ingOf(d)) {
        const isSeason = i.n === '姜' || i.n === '虾皮' || i.n === '紫菜' || i.n === '芝麻酱' || i.n === '花生酱';
        const max = isSeason ? 20 : i.u === 'ml' ? 500 : i.u === '个' ? 2 : 300;
        if (i.q > max) odd.push(d.id + ' ' + i.n + ' ' + i.q + i.u);
      }
    }
    expect(odd).toEqual([]);
  });

  it('食材都能归到一个采购分类', () => {
    for (const d of allDishes()) {
      for (const i of ingOf(d)) {
        expect(['grain', 'meat', 'egg', 'fish', 'soy', 'veg', 'mushroom', 'dairy', 'fruit', 'nut', 'dry', 'season']).toContain(catOf(i.n));
      }
    }
  });

  it('按人数放大不会改变食材种类', () => {
    for (const d of allDishes()) {
      const one = scaledIng(d, 1);
      const three = scaledIng(d, 3);
      expect(three.length).toBe(one.length);
      for (let i = 0; i < one.length; i++) {
        expect(three[i].n).toBe(one[i].n);
        expect(three[i].q).toBeCloseTo(one[i].q * 3, 5);
      }
    }
  });
});

describe('分步做法', () => {
  it('每道菜都有可执行的分步做法（≥3 步、有时长）', () => {
    const bad: string[] = [];
    for (const d of allDishes()) {
      const r = recipeOf(d);
      if (r.steps.length < 3) bad.push(d.id + ' 步数 ' + r.steps.length);
      if (!(r.totalMin > 0)) bad.push(d.id + ' 无总时长');
      for (const s of r.steps) {
        if (!s.h || !s.b) bad.push(d.id + ' 空步骤');
        if (s.b.length < 6) bad.push(d.id + ' 步骤说明过短');
      }
      if (!r.keys.length) bad.push(d.id + ' 无关键点');
    }
    expect(bad).toEqual([]);
  });

  it('食品安全相关的菜写成硬性动作，不含含糊说法', () => {
    const byId = (id: string) => {
      const hit = allDishes().filter(function (d) {
        return d.id === id;
      });
      return recipeOf(hit[0]);
    };
    const doujiang = byId('sn-doujiang').steps.map((s) => s.h + s.b).join(' ');
    expect(doujiang).toContain('彻底煮沸');
    const zhugan = byId('pr-zhugan').steps.map((s) => s.h + s.b).join(' ');
    expect(zhugan).toContain('泡');
    expect(zhugan).toContain('完全变色');
    const jiyu = byId('sp-jiyu').steps.map((s) => s.h + s.b).join(' ');
    expect(jiyu).toContain('开水');
  });

  it('做法文字里不出现「适量 / 少许」这类无法执行的量词', () => {
    const bad: string[] = [];
    for (const d of allDishes()) {
      const r = recipeOf(d);
      const text = r.steps.map((s) => s.h + s.b + (s.tip || '')).join('');
      if (/适量|少许/.test(text)) bad.push(d.id);
    }
    expect(bad).toEqual([]);
  });

  it('同一道菜的做法稳定（不随机）', () => {
    const a = allDishes().map((d) => recipeOf(d).steps.length).join(',');
    const b = allDishes().map((d) => recipeOf(d).steps.length).join(',');
    expect(a).toBe(b);
  });
});
