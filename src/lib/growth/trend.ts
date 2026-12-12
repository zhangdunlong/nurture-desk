/**
 * 生长趋势判读（体重 / 身长 / 头围）。
 *
 * **这里刻意不做百分位。**
 * 百分位要按年龄别、性别查 WHO 或 WS/T 423—2022 的完整百分位表，本工具没有把那张表
 * 逐格抄进来，也不该用印象里的数字硬画 —— 那等于编数据，家长照着一条假曲线判断
 * 「我孩子是不是太瘦」，比没有曲线更危险。
 *
 * 所以这里只做三件不需要百分位表也能做对的事：
 *  1. 把自家几次测量连成趋势，看斜率有没有变。
 *  2. 按定性规则提示「哪几种情况要挂号」（掉称、停滞、间隔太久）。
 *  3. 明确告诉家长：百分位必须以儿保门诊的曲线图为准。
 */
import { diffDays, type YMD } from '../date';

export type Indicator = 'weight' | 'length' | 'head';

export const INDICATORS: { key: Indicator; label: string; unit: string; step: string }[] = [
  { key: 'weight', label: '体重', unit: 'kg', step: '0.01' },
  { key: 'length', label: '身长', unit: 'cm', step: '0.1' },
  { key: 'head', label: '头围', unit: 'cm', step: '0.1' },
];

export interface Measure {
  id: string;
  /** 测量日 YYYY-MM-DD */
  date: YMD;
  weightKg?: number;
  lengthCm?: number;
  headCm?: number;
}

export interface Point {
  date: YMD;
  value: number;
}

export function pointsOf(list: Measure[], key: Indicator): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const v = key === 'weight' ? m.weightKg : key === 'length' ? m.lengthCm : m.headCm;
    if (typeof v === 'number' && v > 0) out.push({ date: m.date, value: v });
  }
  return out.sort(function (a, b) {
    return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
  });
}

export interface TrendInfo {
  count: number;
  latest: Point | null;
  prev: Point | null;
  /** 最近一次 − 上一次 */
  delta: number | null;
  /** 两次之间相隔天数 */
  gapDays: number | null;
  /** 平均每月变化（首末两点） */
  perMonth: number | null;
  /** 距今天数 */
  sinceDays: number | null;
}

export function trendOf(points: Point[], today?: YMD): TrendInfo {
  const n = points.length;
  if (!n) return { count: 0, latest: null, prev: null, delta: null, gapDays: null, perMonth: null, sinceDays: null };
  const latest = points[n - 1];
  const prev = n >= 2 ? points[n - 2] : null;
  const first = points[0];
  const spanDays = n >= 2 ? diffDays(first.date, latest.date) : 0;
  const perMonth = n >= 2 && spanDays >= 20 ? (latest.value - first.value) / (spanDays / 30.44) : null;
  return {
    count: n,
    latest: latest,
    prev: prev,
    delta: prev ? latest.value - prev.value : null,
    gapDays: prev ? diffDays(prev.date, latest.date) : null,
    perMonth: perMonth,
    sinceDays: today ? diffDays(latest.date, today) : null,
  };
}

export type Level = 'ok' | 'watch' | 'see';

export interface Judgement {
  level: Level;
  title: string;
  detail: string;
}

/**
 * 定性判读。规则来自儿科通行的读曲线口径（看趋势不看单点、掉两条主百分位线要就诊），
 * 但这里只做「要不要挂号」的判断，不换算百分位、不判断胖瘦。
 */
export function judge(key: Indicator, t: TrendInfo): Judgement {
  if (!t.count) {
    return { level: 'ok', title: '还没有记录', detail: '量一次记一次就行，不用为了画曲线专门跑一趟。' };
  }
  const label = key === 'weight' ? '体重' : key === 'length' ? '身长' : '头围';
  if (t.count === 1) {
    return {
      level: 'ok',
      title: '只有 1 次记录',
      detail: '单次数字判断不了什么，' + label + '要看趋势。下次体检或在家量完再记一次，两次就能连线了。',
    };
  }
  if (t.sinceDays !== null && t.sinceDays > 75) {
    return {
      level: 'watch',
      title: '已经 ' + t.sinceDays + ' 天没量了',
      detail: '这一段长得快，隔太久看不出趋势。建议补量一次' + label + '，和上次一起看。',
    };
  }
  const d = t.delta === null ? 0 : t.delta;
  if (key === 'weight') {
    if (d < -0.05) {
      return {
        level: 'watch',
        title: '比上次轻了 ' + Math.abs(d).toFixed(2) + ' kg',
        detail:
          '一次生病、换奶粉、刚开始加辅食都可能掉一点，通常 2—4 周会追回来。看两周：还在掉、或同时精神差/吃得少 → 约儿保。',
      };
    }
    if (Math.abs(d) < 0.02 && t.gapDays !== null && t.gapDays >= 30) {
      return {
        level: 'see',
        title: '一个月体重基本没动',
        detail:
          '间隔一个月以上几乎不长，先排查：吃得够不够（奶量与餐次）、有没有慢性腹泻或反复生病。带上记录去儿保，让医生看曲线。',
      };
    }
  }
  if (key === 'head') {
    if (Math.abs(d) < 0.1 && t.gapDays !== null && t.gapDays >= 60) {
      return {
        level: 'see',
        title: '头围两个月没长',
        detail: '头围增长停滞或增长过快（跨线）都要让儿保医生看一次，不要自己在家里反复量。',
      };
    }
  }
  if (key === 'length' && Math.abs(d) < 0.2 && t.gapDays !== null && t.gapDays >= 60) {
    return {
      level: 'watch',
      title: '身长两个月几乎没长',
      detail: '在家量身长误差大（要两人、要贴墙、要压平脚跟）。先确认量法对不对，再考虑挂号。',
    };
  }
  const dir = d > 0 ? '长了' : d < 0 ? '少了' : '持平';
  const abs = Math.abs(d);
  const shown = key === 'weight' ? abs.toFixed(2) + ' kg' : abs.toFixed(1) + ' cm';
  return {
    level: 'ok',
    title: '比上次' + dir + (abs > 0 ? ' ' + shown : ''),
    detail: '趋势比单次数字更重要。继续按月记，掉两条主要百分位线以上再去找医生看。',
  };
}

/** 测量频率建议：只说频率，不指定具体日期 */
export function measureCadence(months: number): string {
  if (months < 12) return '1 岁前建议每月量一次体重、身长、头围；打疫苗或体检时顺带量最省事。';
  if (months < 36) return '1—3 岁建议每 2—3 个月量一次；具体跟着儿保体检走。';
  return '3 岁后按幼儿园体检与儿保安排即可。';
}

/** 页面常驻的口径说明 */
export const PERCENTILE_NOTE =
  '本页不做百分位计算。百分位要按性别与年龄别查 WHO 儿童生长标准或我国《7 岁以下儿童生长标准》（WS/T 423—2022）的完整百分位表，那张表在这里没有被逐格抄入，所以不画、也不猜。判读请以儿保门诊打印的曲线图为准。';

export const CURVE_RULES: string[] = [
  '看趋势线，不看单次数值，更不和「别人家孩子」比。',
  '体重、身长、头围三条线应大致平行上升。',
  '连续下降跨越两条主要百分位线（例如从第 50 掉到第 15 以下），或长期低于第 3 百分位 → 咨询医生。',
  '一次生病掉称是正常的，恢复期会追回来。',
  '胖不等于养得好：生长过快同样需要关注。',
];
