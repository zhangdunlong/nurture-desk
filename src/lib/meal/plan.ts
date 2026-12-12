/** 月子餐计划生成：确定性（同日同参数恒定）+ 约束过滤（忌口/术式/控糖/素食/每周上限）。 */

import { addDays, diffDays } from '../date';
import {
  DISHES,
  ING_CAT_LABEL,
  ING_CAT_ORDER,
  LIQUID,
  SEMI_LIQUID,
  SLOTS,
  catOf,
  ingOf,
  phaseMeta,
  phaseOf,
  type AvoidTag,
  type Cat,
  type Dish,
  type IngCat,
  type Slot,
  type Unit,
} from './data';

export type Condition = 'gdm' | 'anemia' | 'hypertension' | 'vegetarian';

export interface MealParams {
  /** 分娩日（未分娩时填预产期，按"预计"展示） */
  startDate: string;
  days: number;
  delivery: 'vaginal' | 'csection';
  avoid: AvoidTag[];
  conditions: Condition[];
  seed: number;
}

export const DEFAULT_PARAMS: MealParams = {
  startDate: '',
  days: 42,
  delivery: 'vaginal',
  avoid: [],
  conditions: [],
  seed: 7,
};

const MEAT: AvoidTag[] = ['pork', 'beef', 'chicken', 'offal', 'seafood'];
const MAX_DAYS = 42;

export function normalizeParams(p: MealParams): MealParams {
  const days = p.days === 21 ? 21 : MAX_DAYS;
  const avoid = p.avoid.filter(function (v, i, a) {
    return a.indexOf(v) === i;
  });
  const conditions = p.conditions.filter(function (v, i, a) {
    return a.indexOf(v) === i;
  });
  return {
    startDate: p.startDate,
    days: days,
    delivery: p.delivery === 'csection' ? 'csection' : 'vaginal',
    avoid: avoid,
    conditions: conditions,
    seed: p.seed || 7,
  };
}

function has(p: MealParams, c: Condition): boolean {
  return p.conditions.indexOf(c) >= 0;
}

/** 单道菜是否可用 */
function allowed(d: Dish, p: MealParams, day: number): boolean {
  if (d.phases.indexOf(phaseOf(day)) < 0) return false;
  for (let i = 0; i < p.avoid.length; i++) {
    if (d.avoid && d.avoid.indexOf(p.avoid[i]) >= 0) return false;
  }
  if (has(p, 'vegetarian')) {
    for (let i = 0; i < MEAT.length; i++) {
      if (d.avoid && d.avoid.indexOf(MEAT[i]) >= 0) return false;
    }
  }
  // 妊娠糖尿病：甜点心与高糖水果不入选
  if (has(p, 'gdm') && d.gdm === 'limit') return false;
  return true;
}

interface Scope {
  slot: Slot;
  cat: Cat;
}

function pool(p: MealParams, day: number, sc: Scope): Dish[] {
  return DISHES.concat(SEMI_LIQUID).filter(function (d) {
    return (
      d.cat === sc.cat &&
      d.slots.indexOf(sc.slot) >= 0 &&
      allowed(d, p, day)
    );
  });
}

/** 某个餐次里所有品类的候选（品类被筛空时兜底用） */
function slotPool(p: MealParams, day: number, slot: Slot): Dish[] {
  return DISHES.concat(SEMI_LIQUID).filter(function (d) {
    return d.slots.indexOf(slot) >= 0 && allowed(d, p, day);
  });
}

/** 稳定轮转：同日同参数结果恒定；跳过近 3 天用过的菜；尊重每周上限 */
function pick(
  list: Dish[],
  day: number,
  salt: number,
  recent: string[],
  weekCount: Record<string, number>
): Dish | null {
  if (!list.length) return null;
  const start = Math.abs(day * 7 + salt * 13 + 3) % list.length;
  let fallback: Dish = list[start];
  for (let k = 0; k < list.length; k++) {
    const d = list[(start + k) % list.length];
    if (recent.indexOf(d.id) >= 0) continue;
    if (d.maxPerWeek && (weekCount[d.id] || 0) >= d.maxPerWeek) continue;
    return d;
  }
  return fallback;
}

export interface MealItem {
  slot: Slot;
  dish: Dish;
}

export interface SlotGroup {
  slot: Slot;
  label: string;
  /** 建议时间，例如 07:00 */
  time: string;
  items: MealItem[];
}

/**
 * 把一天的菜品按 6 个餐次归组。
 * 一顿饭常常是好道菜（午餐 = 主食 + 荤 + 素 + 汤），平铺成一行一道会出现
 * 好几个「早餐 07:00」，看着像重复渲染。归组后餐次名只出现一次。
 */
export function groupBySlot(items: MealItem[]): SlotGroup[] {
  const out: SlotGroup[] = [];
  for (let i = 0; i < SLOTS.length; i++) {
    const meta = SLOTS[i];
    const list = items.filter(function (it) {
      return it.slot === meta.slot;
    });
    if (list.length) out.push({ slot: meta.slot, label: meta.label, time: meta.time, items: list });
  }
  return out;
}

/**
 * 已打卡的餐次数。
 * 打卡的粒度是「餐次」（meal_done 的 payload 只有 day + slot），
 * 所以不能按菜的道数算 —— 否则一顿早餐吃两样会显示成打了 2 次卡。
 */
export function doneSlotsOf(day: number, items: MealItem[], done: Record<string, boolean>): number {
  const seen: Record<string, true> = {};
  let n = 0;
  for (let i = 0; i < items.length; i++) {
    const slot = items[i].slot;
    if (seen[slot]) continue;
    if (done[day + ':' + slot]) {
      seen[slot] = true;
      n += 1;
    }
  }
  return n;
}

export interface DayPlan {
  day: number;
  date: string;
  phase: 1 | 2 | 3;
  phaseName: string;
  phaseGoal: string;
  items: MealItem[];
  distinct: number;
  /** 剖宫产术后过渡饮食 */
  transitional: boolean;
}

function fixedDay(day: number, date: string, list: Dish[], transitional: boolean): DayPlan {
  const meta = phaseMeta(day);
  const items: MealItem[] = [];
  const bySlot: Record<string, Dish[]> = {};
  for (let i = 0; i < list.length; i++) {
    const d = list[i];
    for (let j = 0; j < d.slots.length; j++) {
      const s = d.slots[j];
      if (!bySlot[s]) bySlot[s] = [];
      bySlot[s].push(d);
    }
  }
  for (let i = 0; i < SLOTS.length; i++) {
    const s = SLOTS[i].slot;
    const cands = bySlot[s];
    if (!cands || !cands.length) continue;
    items.push({ slot: s, dish: cands[Math.abs(day + i) % cands.length] });
  }
  return {
    day: day,
    date: date,
    phase: meta.phase,
    phaseName: meta.name,
    phaseGoal: meta.goal,
    items: items,
    distinct: distinctOf(items),
    transitional: transitional,
  };
}

function distinctOf(items: MealItem[]): number {
  const set: Record<string, true> = {};
  for (let i = 0; i < items.length; i++) {
    const ing = ingOf(items[i].dish);
    for (let j = 0; j < ing.length; j++) set[ing[j].n] = true;
  }
  return Object.keys(set).length;
}

export function generatePlan(input: MealParams): DayPlan[] {
  const p = normalizeParams(input);
  const out: DayPlan[] = [];
  let weekCount: Record<string, number> = {};
  let recent: string[] = [];

  for (let day = 1; day <= p.days; day++) {
    const date = addDays(p.startDate, day - 1);
    if (day % 7 === 1) weekCount = {};

    // 剖宫产术后：D1 流质、D2 半流质（不叠加其他约束，安全优先）
    if (p.delivery === 'csection' && day === 1) {
      out.push(fixedDay(day, date, LIQUID, true));
      continue;
    }
    if (p.delivery === 'csection' && day === 2) {
      out.push(fixedDay(day, date, SEMI_LIQUID, true));
      continue;
    }

    const items: MealItem[] = [];
    const usedToday: string[] = [];

    function push(slot: Slot, cat: Cat, salt: number): void {
      function avail(list: Dish[]): Dish[] {
        return list.filter(function (d) {
          return usedToday.indexOf(d.id) < 0;
        });
      }
      let cands = avail(pool(p, day, { slot: slot, cat: cat }));
      /* 第一阶段每个品类可选的菜很少，上午加餐吃掉当天唯一那份水果后，
         下午加餐就会一个候选都不剩，整餐凭空消失（42 天里有 7 天少一顿）。
         所以按三级兜底：换品类 → 允许当天重复 → 实在没有才跳过。 */
      if (!cands.length) cands = avail(slotPool(p, day, slot));
      if (!cands.length) cands = pool(p, day, { slot: slot, cat: cat });
      const d = pick(cands, day + salt, salt, recent, weekCount);
      if (!d) return;
      items.push({ slot: slot, dish: d });
      usedToday.push(d.id);
      weekCount[d.id] = (weekCount[d.id] || 0) + 1;
    }

    // 早餐：主食 + 蛋白/奶
    push('breakfast', 'staple', 1);
    push('breakfast', 'protein', 2);
    // 上午加餐：加餐或饮品
    if (!pick(pool(p, day, { slot: 'snack_am', cat: 'snack' }), day, 3, recent, weekCount)) {
      push('snack_am', 'drink', 3);
    } else {
      push('snack_am', 'snack', 3);
    }
    // 午餐：主食 + 荤 + 素 + 汤
    push('lunch', 'staple', 4);
    push('lunch', 'protein', 5);
    push('lunch', 'veg', 6);
    push('lunch', 'soup', 7);
    // 下午加餐
    push('snack_pm', 'snack', 8);
    // 晚餐：主食 + 荤 + 素
    push('dinner', 'staple', 9);
    push('dinner', 'protein', 10);
    push('dinner', 'veg', 11);
    // 睡前：饮品优先
    if (!pick(pool(p, day, { slot: 'snack_night', cat: 'drink' }), day, 12, recent, weekCount)) {
      push('snack_night', 'snack', 12);
    } else {
      push('snack_night', 'drink', 12);
    }

    const ordered = SLOTS.map(function (s) {
      return items.filter(function (it) {
        return it.slot === s.slot;
      });
    }).reduce(function (acc: MealItem[], cur) {
      return acc.concat(cur);
    }, []);

    const meta = phaseMeta(day);
    out.push({
      day: day,
      date: date,
      phase: meta.phase,
      phaseName: meta.name,
      phaseGoal: meta.goal,
      items: ordered,
      distinct: distinctOf(ordered),
      transitional: false,
    });

    recent = recent.concat(usedToday).slice(-9);
  }

  return out;
}

export interface ShoppingRow {
  name: string;
  cat: IngCat;
  unit: Unit;
  /** 一周实际用量（已按份数换算） */
  qty: number;
  /** 建议采购量（按常见包装向上取整，见 roundBuy） */
  buy: number;
  /** 一周内出现在几道菜里 */
  times: number;
}

export interface ShoppingGroup {
  cat: IngCat;
  label: string;
  rows: ShoppingRow[];
}

export interface WeekShopping {
  week: number;
  from: string;
  to: string;
  /** 按超市动线分组后的行 */
  groups: ShoppingGroup[];
  /** 食材种数 */
  count: number;
}

/**
 * 建议采购量：按常见售卖规格向上取整，别让人对着「需 137g」发呆。
 * - 克：≤100 取整到 10g，≤600 取整到 50g，再多取整到 100g
 * - 毫升：取整到 250ml（一盒/一袋的常见规格）
 * - 个：直接向上取整
 */
export function roundBuy(q: number, u: Unit): number {
  if (u === 'ml') return Math.max(250, Math.ceil(q / 250) * 250);
  if (u === '个') return Math.max(1, Math.ceil(q));
  if (q <= 100) return Math.ceil(q / 10) * 10;
  if (q <= 600) return Math.ceil(q / 50) * 50;
  return Math.ceil(q / 100) * 100;
}

/** 按周汇总采购量；persons 为同吃人数（产妇 + 家人），默认只算产妇一人份 */
export function shoppingList(plan: DayPlan[], persons?: number): WeekShopping[] {
  const ppl = persons && persons > 0 ? persons : 1;
  const weeks: WeekShopping[] = [];
  const acc: Record<number, Record<string, { qty: number; u: Unit; times: number }>> = {};

  for (let i = 0; i < plan.length; i++) {
    const d = plan[i];
    const w = Math.floor((d.day - 1) / 7) + 1;
    if (!acc[w]) acc[w] = {};
    for (let j = 0; j < d.items.length; j++) {
      const ing = ingOf(d.items[j].dish);
      for (let k = 0; k < ing.length; k++) {
        const it = ing[k];
        const cur = acc[w][it.n];
        if (cur) {
          cur.qty += it.q;
          cur.times += 1;
        } else {
          acc[w][it.n] = { qty: it.q, u: it.u, times: 1 };
        }
      }
    }
  }

  const keys = Object.keys(acc)
    .map(Number)
    .sort(function (a, b) {
      return a - b;
    });

  for (let i = 0; i < keys.length; i++) {
    const w = keys[i];
    const bucket = acc[w];
    const rows: ShoppingRow[] = Object.keys(bucket).map(function (name) {
      const v = bucket[name];
      const qty = v.qty * ppl;
      return {
        name: name,
        cat: catOf(name),
        unit: v.u,
        qty: qty,
        buy: roundBuy(qty, v.u),
        times: v.times,
      };
    });

    const groups: ShoppingGroup[] = [];
    for (let c = 0; c < ING_CAT_ORDER.length; c++) {
      const cat = ING_CAT_ORDER[c];
      const inCat = rows
        .filter(function (r) {
          return r.cat === cat;
        })
        .sort(function (a, b) {
          return a.name < b.name ? -1 : 1;
        });
      if (inCat.length) groups.push({ cat: cat, label: ING_CAT_LABEL[cat], rows: inCat });
    }

    const startDay = (w - 1) * 7 + 1;
    const endDay = Math.min(w * 7, plan.length);
    weeks.push({
      week: w,
      from: plan[startDay - 1].date,
      to: plan[endDay - 1].date,
      groups: groups,
      count: rows.length,
    });
  }
  return weeks;
}

/**
 * 用量显示：能整除才换 kg / L，否则保留克数。
 * 不这么写会出现 1060 g 显示成「1.1 kg」的假精度 —— 买菜按这个数字会少买。
 */
export function fmtQty(q: number, u: Unit): string {
  const r = Math.round(q * 10) / 10;
  if (u === 'ml') {
    if (r >= 1000 && r % 100 === 0) return (r / 1000).toFixed(r % 1000 === 0 ? 0 : 1) + ' L';
    return r + ' ml';
  }
  if (u === 'g') {
    if (r >= 1000 && r % 100 === 0) return (r / 1000).toFixed(r % 1000 === 0 ? 0 : 1) + ' kg';
    return r + ' g';
  }
  return r + ' ' + u;
}

/** 今天处于产褥期第几天（1 起）；未开始返回 0，已结束返回 -1 */
export function dayOf(startDate: string, today: string): number {
  if (!startDate) return 0;
  const diff = diffDays(startDate, today) + 1;
  if (diff < 1) return 0;
  if (diff > MAX_DAYS) return -1;
  return diff;
}

export function planOfDay(plan: DayPlan[], day: number): DayPlan | null {
  for (let i = 0; i < plan.length; i++) if (plan[i].day === day) return plan[i];
  return null;
}

/** 当日完成数（打卡事件为 meal_done: {day, slot}） */
export function doneKey(day: number, slot: Slot): string {
  return day + ':' + slot;
}
