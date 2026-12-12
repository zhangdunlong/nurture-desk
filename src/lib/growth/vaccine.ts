/**
 * 0–3 岁免疫规划排期（只做提醒，不做接种决策）。
 *
 * 依据：国家疾病预防控制局《国家免疫规划疫苗儿童免疫程序及说明》（2025 年版）。
 * **这条线的边界必须写在页面上**：具体接种时点、补种方案、禁忌症一律以接种门诊
 * 与《预防接种证》为准；各地供应与程序细则不同，本表只回答「大概什么时候该去」。
 *
 * 所以这里只给月龄，不给具体日期 —— 给日期会让人误以为可以照着日历自己安排。
 */
import { addMonths, diffDays, type YMD } from '../date';

export interface VacItem {
  key: string;
  /** 月龄（0 = 出生时） */
  month: number;
  name: string;
  note?: string;
}

export const NIP_SCHEDULE: VacItem[] = [
  { key: 'hepb1', month: 0, name: '乙肝疫苗 第 1 剂', note: '出生 24 小时内，一般在院内完成' },
  { key: 'bcg', month: 0, name: '卡介苗 第 1 剂', note: '出生时，一般在院内完成' },
  { key: 'hepb2', month: 1, name: '乙肝疫苗 第 2 剂' },
  { key: 'ipv1', month: 2, name: '脊灰灭活疫苗（IPV）第 1 剂' },
  { key: 'ipv2', month: 3, name: '脊灰灭活疫苗（IPV）第 2 剂', note: '与百白破第 1 剂常在同一次门诊' },
  { key: 'dtap1', month: 3, name: '百白破疫苗 第 1 剂' },
  { key: 'bopv3', month: 4, name: '脊灰减毒活疫苗（bOPV）第 3 剂' },
  { key: 'dtap2', month: 4, name: '百白破疫苗 第 2 剂' },
  { key: 'dtap3', month: 5, name: '百白破疫苗 第 3 剂' },
  { key: 'hepb3', month: 6, name: '乙肝疫苗 第 3 剂' },
  { key: 'mena1', month: 6, name: 'A 群流脑多糖疫苗 第 1 剂' },
  { key: 'mmr1', month: 8, name: '麻腮风疫苗 第 1 剂', note: '鸡蛋过敏不是常规禁忌，接种前告知门诊即可' },
  { key: 'je1', month: 8, name: '乙脑减毒活疫苗 第 1 剂' },
  { key: 'mena2', month: 9, name: 'A 群流脑多糖疫苗 第 2 剂', note: '与第 1 剂间隔不少于 3 个月' },
  { key: 'dtap4', month: 18, name: '百白破疫苗 第 4 剂' },
  { key: 'mmr2', month: 18, name: '麻腮风疫苗 第 2 剂' },
  { key: 'hepa1', month: 18, name: '甲肝减毒活疫苗 第 1 剂' },
  { key: 'je2', month: 24, name: '乙脑减毒活疫苗 第 2 剂' },
  { key: 'menac1', month: 36, name: 'A 群 C 群流脑多糖疫苗 第 1 剂' },
];

/** 常见的非免疫规划（自费）疫苗：知情、自愿、按当地供应 */
export interface OptionalVac {
  name: string;
  when: string;
  why: string;
}

export const OPTIONAL_VACCINES: OptionalVac[] = [
  { name: '轮状病毒疫苗', when: '6 周龄起，按产品程序口服', why: '预防秋季腹泻，越早接种保护越早' },
  { name: '13 价肺炎球菌结合疫苗', when: '6 周龄起按程序', why: '肺炎链球菌是婴幼儿侵袭性感染的主要病原' },
  { name: 'EV71 手足口病疫苗', when: '6 月龄起，共 2 剂', why: '预防 EV71 相关重症手足口' },
  { name: '水痘疫苗', when: '12 月龄起（部分地区已纳入免费）', why: '水痘传染性极强，园所传播常见' },
  { name: '流感疫苗', when: '6 月龄起，每年秋季', why: '6 月龄–5 岁是流感高风险人群' },
];

export interface VacRow extends VacItem {
  /** 已到月龄 */
  due: boolean;
  /** 到期日期（出生日 + 月龄，仅供排序与提醒，不是接种日） */
  around: YMD;
  done: boolean;
  /** 距离到期天数（负=已过） */
  daysTo: number;
}

/**
 * 排期表：以出生日为基准，按月龄折算到期时间。
 * doneKeys 来自本机记录（接种门诊打完一次勾一个），不联网、不上传。
 */
export function scheduleOf(bornAt: string, today: YMD, doneKeys: string[]): VacRow[] {
  const birth = (bornAt || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return [];
  const rows: VacRow[] = NIP_SCHEDULE.map(function (v) {
    const around = addMonths(birth, v.month);
    const daysTo = diffDays(today, around);
    return {
      key: v.key,
      month: v.month,
      name: v.name,
      note: v.note,
      around: around,
      daysTo: daysTo,
      due: daysTo <= 0,
      done: doneKeys.indexOf(v.key) >= 0,
    };
  });
  return rows;
}

export interface VacStats {
  total: number;
  done: number;
  /** 已到期未勾的条数 */
  overdue: number;
  /** 最近一条未完成 */
  next: VacRow | null;
}

export function vacStats(rows: VacRow[]): VacStats {
  let done = 0;
  let overdue = 0;
  let next: VacRow | null = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.done) done += 1;
    else if (r.due) overdue += 1;
    if (!r.done && !next) next = r;
  }
  return { total: rows.length, done: done, overdue: overdue, next: next };
}

/** 逾期不算「出事」，只提示去门诊核对 —— 绝大多数逾期都能补种 */
export const OVERDUE_NOTE =
  '逾期不等于失效。绝大多数疫苗都可以补种，带《预防接种证》去接种门诊，由医生按补种原则安排，不要自己重新开始一轮。';
