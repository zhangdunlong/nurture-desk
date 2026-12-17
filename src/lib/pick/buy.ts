/**
 * 选品清单里的「自己记的价格」与「自选采购项」。
 *
 * 和上一层的口径分开：
 *  - picks.ts 是站方给的选品知识（该不该买、看哪条标准、别买什么样的），不写参考价，
 *    因为本站没有可溯源的价目数据，写出来就是编；
 *  - 这里处理的是**用户自己**买完后的实付金额，以及用户自己加进清单的条目。
 *    价格只存进用户自己的事件记录（跟随账号同步），不参与任何推荐排序。
 *
 * 金额口径与产检花费一致：存整数「分」，解析时一次转好，之后只做整数加法。
 * 与 `parseFen` 的区别：这里允许 0（别人送、赠品也该能记一笔），上限、小数位一致。
 */
import type { Ev } from '../../data/db';
import { FEE_MAX_FEN } from '../fee';
import { PICK_CATS, type PickCat } from '../../knowledge/picks';

/** 自选采购项的事件类型。一条自选 = 一条事件，编辑、删除、恢复都走通用事件流 */
export const PICK_CUSTOM_TYPE = 'pick_custom';

export interface PickPriceInfo {
  /** 实付金额（分）；null 表示还没记价。0 是合法值（赠品） */
  priceFen: number | null;
  /** 购买备注（选填）：几包、哪买的、满减后多少 */
  buyNote: string;
}

export interface CustomPick {
  /** 事件 id：编辑 / 删除 / 记价都认它 */
  evId: string;
  cid: string;
  name: string;
  cat: PickCat;
  qty: string;
  note: string;
  bought: boolean;
  priceFen: number | null;
  buyNote: string;
  at: string;
}

/** 自选表单提交的草稿（已 trim / 截断） */
export interface CustomDraft {
  name: string;
  cat: PickCat;
  qty: string;
  note: string;
  /** null = 没填 / 清空价格 */
  priceFen: number | null;
}

const NAME_MAX = 24;
const QTY_MAX = 12;
const NOTE_MAX = 60;
const BUYNOTE_MAX = 40;

/** 单行文本：折叠换行、去首尾空白、截断到上限 */
export function cleanText(v: unknown, max: number): string {
  return String(v === undefined || v === null ? '' : v)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * 价格输入框 → 整数分。
 * 接受 `0`、`128`、`59.9`、`1,280.50`、`¥59`、全角数字；非法 / 负数 / 3 位以上小数返回 null。
 */
export function parsePriceFen(text: string): number | null {
  const raw = String(text === undefined || text === null ? '' : text)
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
  if (!isFinite(fen) || fen < 0 || fen > FEE_MAX_FEN) return null;
  return fen;
}

/** 从事件 payload 读价格：缺失、负数、超上限、非数字都当没记 */
export function readPrice(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!isFinite(n) || n < 0 || n > FEE_MAX_FEN) return null;
  return Math.round(n);
}

/** 一条 `pick`（内置条目勾选）事件上记的实付金额与备注 */
export function readPickPrice(e: Ev | null | undefined): PickPriceInfo {
  const p = (e && e.payload ? e.payload : {}) as Record<string, unknown>;
  return { priceFen: readPrice(p.priceFen), buyNote: cleanText(p.buyNote, BUYNOTE_MAX) };
}

/** 一条 `pick_custom` 事件 → 自选条目；缺名字或已软删返回 null */
export function readCustom(e: Ev | null | undefined): CustomPick | null {
  if (!e || e.type !== PICK_CUSTOM_TYPE || e.deletedAt) return null;
  const p = (e.payload ? e.payload : {}) as Record<string, unknown>;
  const name = cleanText(p.name, NAME_MAX);
  if (!name) return null;
  const cat = PICK_CATS.some(function (c) {
    return c[0] === p.cat;
  })
    ? (p.cat as PickCat)
    : 'birth';
  return {
    evId: e.id,
    cid: String(p.cid || e.id),
    name: name,
    cat: cat,
    qty: cleanText(p.qty, QTY_MAX),
    note: cleanText(p.note, NOTE_MAX),
    bought: p.bought === true,
    priceFen: readPrice(p.priceFen),
    buyNote: cleanText(p.buyNote, BUYNOTE_MAX),
    at: String(e.at || ''),
  };
}

/** 自选条目的随机 id（与事件 id 分开：编辑时事件 id 不变，cid 只是条目的稳定标记） */
export function newCustomId(): string {
  return 'pc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/**
 * 把表单草稿拼成 `pick_custom` 的 payload。
 * 编辑时传入 base（保留 cid / 已记价格等字段）与 existingBought：
 * 记下价格即视为已备 —— 没买的东西不会有实付价。
 */
export function buildCustomPayload(
  d: CustomDraft,
  base?: Record<string, unknown>,
  existingBought?: boolean
): Record<string, unknown> {
  const p: Record<string, unknown> = { ...(base || {}) };
  p.name = cleanText(d.name, NAME_MAX);
  p.cat = d.cat;
  p.bought = existingBought === true || d.priceFen !== null;
  const qty = cleanText(d.qty, QTY_MAX);
  if (qty) p.qty = qty;
  else delete p.qty;
  const note = cleanText(d.note, NOTE_MAX);
  if (note) p.note = note;
  else delete p.note;
  if (d.priceFen === null) delete p.priceFen;
  else p.priceFen = Math.round(d.priceFen);
  return p;
}

export interface PickSpend {
  totalFen: number;
  /** 记了价的件数（不是已备件数：没记价的已备件不进分母） */
  priced: number;
}

/** 汇总已记花费：内置条目看勾选记录上的价，自选条目只算已备的 */
export function pickSpend(prices: (PickPriceInfo | null | undefined)[], customs: CustomPick[]): PickSpend {
  let totalFen = 0;
  let priced = 0;
  prices.forEach(function (p) {
    if (p && p.priceFen !== null) {
      totalFen += p.priceFen;
      priced += 1;
    }
  });
  customs.forEach(function (c) {
    if (c.bought && c.priceFen !== null) {
      totalFen += c.priceFen;
      priced += 1;
    }
  });
  return { totalFen: totalFen, priced: priced };
}
