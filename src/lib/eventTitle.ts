/**
 * 一条事件给人看的名字。
 *
 * 时间轴按类型筛、回收站按删除时间列，两处都要这句话。原先这段逻辑写死在
 * Timeline.tsx 里，未知类型直接吐出 `nb_feed`、`growth_measure` 这种内部字符串——
 * 统一事件流本来就什么都收（喂养、疫苗、恶露、选品都在里面），用户看到 snake_case
 * 只会以为页面坏了。
 *
 * 原则：认识的给具体数字，认识但字段不固定的给类型名 + 备注，完全不认识的
 * 也只给「记录」——不猜，宁可笼统也不编。
 */
import { fmtMoney } from './fee';
import { nodeName } from './schedule';
import { cleanText, readPrice } from './pick/buy';
import { pickItemName } from '../knowledge/picks';

export const EVENT_LABEL: Record<string, string> = {
  todo: '待办',
  metric: '体征',
  fetal_movement: '胎动',
  contraction: '宫缩',
  medication: '用药',
  node_done: '产检节点',
  check_appt: '产检预约',
  check_fee: '产检花费',

  pick: '选品清单',
  pick_custom: '自选采购',
  pp_bag: '待产包',
  pp_check: '产后自查',
  nanny_scope: '月嫂分工',
  nanny_asked: '月嫂沟通',

  birth_vital: '产后体征',
  birth_signal: '危险信号',
  birth_mood: '情绪记录',
  birth_lochia: '恶露',
  birth_check: '产后复查',

  nb_feed: '喂养',
  nb_pump: '吸奶',
  nb_sleep: '睡眠',
  nb_weight: '体重',
  nb_temp: '体温',
  nb_jaundice: '黄疸',
  nb_vitd: '维生素 D',
  nb_task: '护理任务',
  nb_check: '新生儿检查',
  nb_care: '洗护',
  nb_cord_off: '脐带脱落',

  meal_plan: '月子餐计划',
  meal_done: '月子餐打卡',

  growth_measure: '生长测量',
  growth_mile: '发育里程碑',
  vac_done: '疫苗接种',

  story_fav: '故事收藏',
  story_told: '故事已读',
};

export function eventLabel(type: string): string {
  return EVENT_LABEL[type] || '记录';
}

function num(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

function str(v: unknown): string {
  return v === undefined || v === null ? '' : String(v);
}

export function eventTitle(e: {
  type: string;
  payload?: Record<string, unknown>;
  note?: string;
}): string {
  const p = e.payload || {};
  const note = e.note ? String(e.note) : '';

  if (e.type === 'todo') return str(p.title) || '待办';

  /* 取消预约也是一条事件（date 为空），要能和「已预约」区分开，
     否则同一天改了三次期，事件流里会看到三行一模一样的「预约：…」。 */
  if (e.type === 'check_appt') {
    const name = nodeName(str(p.nodeId));
    if (!p.date) return '取消预约：' + name;
    return '预约：' + name + ' ' + str(p.date) + (p.time ? ' ' + str(p.time) : '');
  }

  /* 以前这里直接把 nodeId 打出来（'nt'、'ogtt'），人看不懂 */
  if (e.type === 'node_done') return '产检节点已完成：' + nodeName(str(p.nodeId));

  /* 一笔花费在时间轴上只留一句「项目 + 金额」——类别和支付方式在花费页
     有专门的统计，写进标题只会让事件流每行都很长。 */
  if (e.type === 'check_fee') {
    const fen = num(p.amountFen);
    const head = str(p.item) || '产检花费';
    return fen && fen > 0 ? head + ' ' + fmtMoney(fen) : head;
  }

  if (e.type === 'metric') {
    const kg = num(p.value);
    if (p.kind === 'weight') return kg === null ? '体重' : '体重 ' + kg + ' kg';
    const sys = num(p.sys);
    const dia = num(p.dia);
    if (p.kind === 'bp') return sys === null || dia === null ? '血压' : '血压 ' + sys + '/' + dia + ' mmHg';
    /* OGTT 是三个时点一组，只报一个空腹会让人以为记漏了两个 */
    const parts: string[] = [];
    if (p.value !== undefined && p.value !== null) parts.push('空腹 ' + str(p.value));
    if (p.f1h !== undefined && p.f1h !== null) parts.push('1h ' + str(p.f1h));
    if (p.f2h !== undefined && p.f2h !== null) parts.push('2h ' + str(p.f2h));
    return '血糖 ' + parts.join(' · ') + (parts.length ? ' mmol/L' : '');
  }

  if (e.type === 'fetal_movement') {
    const c = num(p.count);
    return c === null ? '胎动' : '胎动 ' + c + ' 次';
  }

  if (e.type === 'contraction') {
    const dur = num(p.durationSec);
    const gap = num(p.gapMin);
    const head = dur === null ? '宫缩' : '宫缩 ' + dur + ' 秒';
    /* 间隔只有能和上一次接上时才算得出来，没有就不写「间隔 0」 */
    return gap === null ? head : head + ' · 间隔 ' + gap + ' 分钟';
  }

  if (e.type === 'medication') return '用药 ' + str(p.name);

  if (e.type === 'nb_weight') {
    const g = num(p.grams);
    return g === null ? '体重' : '体重 ' + g + ' g';
  }

  if (e.type === 'nb_temp') {
    const c = num(p.celsius);
    return c === null ? '体温' : '体温 ' + c + ' ℃';
  }

  if (e.type === 'nb_feed') {
    const ml = num(p.volumeMl);
    const head = ml === null ? '喂养 亲喂' : '喂养 ' + ml + ' ml';
    return note ? head + ' · ' + note : head;
  }

  /* 吸奶和亲喂是两件事：亲喂记「两侧各吸了多久」，吸奶记「泵出来多少」。
     两者混在一个类型里，奶量统计会把泵出的奶重复算进宝宝吃进去的量。 */
  if (e.type === 'nb_pump') {
    const l = num(p.leftMin);
    const r = num(p.rightMin);
    const ml = num(p.volumeMl);
    const parts: string[] = [];
    if (l || r) parts.push('左 ' + (l || 0) + ' / 右 ' + (r || 0) + ' 分');
    if (ml !== null && ml > 0) parts.push(ml + ' ml');
    return '吸奶' + (parts.length ? ' ' + parts.join(' · ') : '');
  }

  /* 睡眠时长写进 payload（保存时算好），所以这里只读不算——
     eventTitle 拿不到 at/endAt，现场重算会和保存时的口径不一致。 */
  if (e.type === 'nb_sleep') {
    const min = num(p.min);
    const kind = p.kind === 'night' ? '夜间睡眠' : '小睡';
    return min === null || min <= 0 ? kind : kind + ' ' + min + ' 分钟';
  }

  /* 选品清单：勾中「哪一件」写出来，记了实付金额再带上金额；
     没记价的旧记录退回类型名，不猜。 */
  if (e.type === 'pick') {
    const name = pickItemName(str(p.itemId));
    const fen = readPrice(p.priceFen);
    const head = name ? '已备：' + name : '选品清单';
    return fen === null ? head : head + ' ' + fmtMoney(fen);
  }

  /* 自选条目：名字 + 待买/已买 + 记了价就带金额 */
  if (e.type === 'pick_custom') {
    const name = cleanText(p.name, 24) || '自选采购';
    const head = name + (p.bought === true ? ' · 已买' : ' · 待买');
    const fen = readPrice(p.priceFen);
    return fen === null ? head : head + ' ' + fmtMoney(fen);
  }

  const label = eventLabel(e.type);
  return note ? label + '：' + note : label;
}
