/**
 * 产检花费：金额口径、分类、汇总。
 *
 * 三条规则，写在最前面，因为后面所有界面都按它来：
 *
 * 1. **金额存「分」，整数**。一百多笔账要在手机上求和、要跟着事件同步到另一半手机，
 *    用浮点存 0.1 + 0.2 会在第 N 笔之后长出 0.000000000000004 —— 对账时差一分钱，
 *    用户会怀疑整个功能。入口处一次解析成整数分，之后只做整数加法。
 *
 * 2. **类别和支付方式是固定枚举，不是自由文本**。汇总要按它们分组，
 *    一旦允许手输，「检查费」「检查费用」「产检费」就会变成三个篮子，统计等于没有。
 *    不确定的一律选「其他」。
 *
 * 3. **医保统筹不算自付**。产检单上「总费用 480、医保统筹 300、自付 180」，
 *    用户真正想知道的是后者。所以汇总里 total 照实记全额，另外单独给 selfPay。
 *    「医保个账」算自付 —— 那还是自己账户里的钱，只是支付渠道不同。
 */
import type { Ev } from '../data/db';

/** 类别：按产检单上的收费项归类，不是按科室 */
export const FEE_CATEGORIES = [
  '检查费',
  '化验费',
  '药品耗材',
  '挂号诊疗',
  '交通',
  '营养餐食',
  '住院押金',
  '其他',
];

/** 支付方式：先分「医保结算」和「自己掏」，再分渠道 */
export const FEE_PAYS = [
  '医保统筹',
  '医保个账',
  '微信',
  '支付宝',
  '银行卡',
  '现金',
  '商业保险',
  '其他',
];

/** 这些支付方式的钱不是从自己口袋里当场出的，不计入 selfPay */
const INSURED = ['医保统筹', '商业保险'];

export function isInsured(pay: string): boolean {
  return INSURED.indexOf(pay) >= 0;
}

/** 一条花费。`at` 是花出去的那天（不是录入那天），`nodeId` 是关联的产检节点，可空。 */
export interface FeeRec {
  id: string;
  at: string;
  nodeId: string;
  item: string;
  amountFen: number;
  category: string;
  pay: string;
  note: string;
  /**
   * 这笔账里**医保统筹 / 商保付掉**的那部分，整数分。0 表示整笔都按 `pay` 这个渠道算。
   *
   * 为什么单独留一个数，而不是把一笔拆成「统筹一条 + 自付一条」：
   * 产检单的写法是一行一个收费项、后面跟着「统筹 310.40 / 个账 3.16 / 现金 320.05」，
   * 拆两条会让明细里同一天同一项目出现两次，看着像重复录账；而只记一条「现金 ¥633.61」，
   * 又会让人以为自己掏了 633 块 —— 两种都失真。一个附带金额把「全额」和「自付」同时说清。
   *
   * 旧记录没有这个字段，读到就是 0，行为与以前完全一致（见 `insuredOf`）。
   */
  insFen: number;
}

/**
 * 这笔账里「不算自己掏」的那部分。
 *
 * 两条路：`pay` 本身就是医保统筹 / 商保 → 整笔都不算自付（这条同时兜住所有旧数据）；
 * 否则看 `insFen`（混合支付：一张单子统筹出一部分、自己出一部分）。
 *
 * 上限夹在 amountFen：录入时已经校验过，但同步过来的数据可能来自另一台设备的旧版本，
 * 一个比总额还大的统筹额会让 selfPay 变成负数，界面上就是「自己付 -¥120」。
 */
export function insuredOf(f: FeeRec): number {
  if (isInsured(f.pay)) return f.amountFen;
  const ins = Number(f.insFen);
  if (!isFinite(ins) || ins <= 0) return 0;
  return Math.min(Math.round(ins), f.amountFen);
}

/** 一条账最多 100 万元：再多几乎一定是多打了一个 0，当场拦下比让它污染汇总好 */
export const FEE_MAX_FEN = 1000000 * 100;

/**
 * 把用户输入解析成「分」。
 * 接受 `280`、`280.5`、`1,280.50`、`¥280`、全角数字；非法或为 0 返回 null。
 *
 * 故意不接受负数：这是支出账，退款请记成一笔负号也用不上的「其他」并写备注 ——
 * 一旦允许负数，汇总里的「平均每次」会开始出现负值，比退款本身更难解释。
 */
export function parseFen(text: string): number | null {
  const raw = String(text === undefined || text === null ? '' : text)
    /* 全角数字与全角标点：手机上从计算器或聊天记录里粘过来很常见 */
    .replace(/[０-９]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
    })
    .replace(/[．，]/g, function (c) {
      return c === '．' ? '.' : ',';
    })
    .replace(/[¥￥\s,]/g, '');
  if (!raw) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const fen = Math.round(Number(raw) * 100);
  if (!isFinite(fen) || fen <= 0 || fen > FEE_MAX_FEN) return null;
  return fen;
}

/** 分 → 元的显示串：整数不带小数点，有角分才带两位；带千分位 */
export function fmtYuan(fen: number): string {
  const n = Math.round(fen);
  if (!isFinite(n)) return '0';
  const neg = n < 0;
  const abs = Math.abs(n);
  const yuan = Math.floor(abs / 100);
  const cent = abs % 100;
  const head = String(yuan).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = cent ? head + '.' + String(cent).padStart(2, '0') : head;
  return (neg ? '-' : '') + body;
}

export function fmtMoney(fen: number): string {
  return '¥' + fmtYuan(fen);
}

/** 事件 → 花费。字段缺一个就当它不成立，宁可漏一条也不让脏数据进汇总 */
export function feeOfEvent(e: Ev): FeeRec | null {
  if (!e || e.type !== 'check_fee' || e.deletedAt) return null;
  const p = (e.payload || {}) as Record<string, unknown>;
  const item = String(p.item === undefined || p.item === null ? '' : p.item).trim();
  const fen = Number(p.amountFen);
  if (!item || !isFinite(fen) || fen <= 0) return null;
  const amountFen = Math.round(fen);
  /* 统筹额是导入和混合支付才有的字段：缺失、非数字、超过总额一律按 0 处理 ——
     不能在这里抛，否则一条脏记录会让整张花费页白屏。 */
  const rawIns = Number(p.insFen);
  const insFen = isFinite(rawIns) && rawIns > 0 ? Math.min(Math.round(rawIns), amountFen) : 0;
  return {
    id: e.id,
    at: String(e.at || '').slice(0, 10),
    nodeId: String(p.nodeId || ''),
    item: item,
    amountFen: amountFen,
    category: String(p.category || '其他'),
    pay: String(p.pay || '其他'),
    note: String(e.note || p.note || ''),
    insFen: insFen,
  };
}

export interface FeeBucket {
  key: string;
  total: number;
  count: number;
}

export interface FeeSummary {
  /** 全额：产检单上写了多少就是多少，不管谁付的 */
  total: number;
  count: number;
  /** 医保统筹 + 商业保险那部分（含混合支付里单独标出来的统筹额） */
  insured: number;
  /** 自己实际掏的 */
  selfPay: number;
  /** 平均每笔（整数分） */
  avg: number;
  byCategory: FeeBucket[];
  /**
   * 按支付渠道分。
   *
   * 注意 `count`：一笔混合支付的账会同时进「医保统筹」和它自付的那个渠道，
   * 所以这里各项 count 加起来**不等于**总笔数 —— 它回答的是「多少笔涉及这个渠道」。
   * 金额加起来仍然等于 total（ins + self 就是全额，不重不漏）。
   */
  byPay: FeeBucket[];
  /** key 是 'YYYY-MM'，按月升序；用来画趋势 */
  byMonth: FeeBucket[];
  /** 金额最大的那一笔，给「最贵的是哪次」用 */
  max: FeeRec | null;
}

function push(map: Record<string, FeeBucket>, key: string, fen: number): void {
  const k = key || '其他';
  if (!map[k]) map[k] = { key: k, total: 0, count: 0 };
  map[k].total += fen;
  map[k].count += 1;
}

function buckets(map: Record<string, FeeBucket>, sort: 'total' | 'key'): FeeBucket[] {
  const list = Object.keys(map).map(function (k) {
    return map[k];
  });
  list.sort(function (a, b) {
    if (sort === 'key') return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    /* 金额降序；金额一样时按名字排，保证两次渲染顺序一致（否则列表会跳） */
    return b.total - a.total || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  });
  return list;
}

export function monthOf(ymd: string): string {
  return String(ymd || '').slice(0, 7);
}

export function summarize(list: FeeRec[]): FeeSummary {
  const cat: Record<string, FeeBucket> = {};
  const pay: Record<string, FeeBucket> = {};
  const mon: Record<string, FeeBucket> = {};
  let total = 0;
  let insured = 0;
  let max: FeeRec | null = null;

  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const ins = insuredOf(f);
    total += f.amountFen;
    insured += ins;
    push(cat, f.category, f.amountFen);
    /* 支付方式要按「钱从哪出」拆开，不能整笔挂在 pay 上：
       一笔 633.61 里 310.40 是统筹、323.21 是自己出，如果全记成「现金」，
       那张支付方式图会说「现金 ¥633」—— 用户当天钱包里并没有出去这么多。
       反过来只记统筹，又会把自付那半抹掉。所以一段 ins、一段 self，两截都记。 */
    if (ins > 0) push(pay, isInsured(f.pay) ? f.pay : '医保统筹', ins);
    const self = f.amountFen - ins;
    if (self > 0) push(pay, f.pay, self);
    push(mon, monthOf(f.at), f.amountFen);
    if (!max || f.amountFen > max.amountFen) max = f;
  }

  return {
    total: total,
    count: list.length,
    insured: insured,
    selfPay: total - insured,
    avg: list.length ? Math.round(total / list.length) : 0,
    byCategory: buckets(cat, 'total'),
    byPay: buckets(pay, 'total'),
    byMonth: buckets(mon, 'key'),
    max: max,
  };
}

/** 按产检节点归集，给时间轴上的「已记 ¥x」用 */
export function feeByNode(list: FeeRec[]): Record<string, { total: number; count: number }> {
  const out: Record<string, { total: number; count: number }> = {};
  for (let i = 0; i < list.length; i++) {
    const id = list[i].nodeId;
    if (!id) continue;
    if (!out[id]) out[id] = { total: 0, count: 0 };
    out[id].total += list[i].amountFen;
    out[id].count += 1;
  }
  return out;
}

/** 同一类别下的笔数最多能取多少条：明细列表里折叠用 */
export function recent(list: FeeRec[], n: number): FeeRec[] {
  return list
    .slice()
    /* 按日期倒序；同一天按 id 倒序，让「后记的」排在前面（与其它列表一致） */
    .sort(function (a, b) {
      if (a.at !== b.at) return a.at < b.at ? 1 : -1;
      return a.id < b.id ? 1 : -1;
    })
    .slice(0, n);
}
