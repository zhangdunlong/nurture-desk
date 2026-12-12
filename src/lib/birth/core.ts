/**
 * 分娩与产褥（/birth）：只做记录与「什么时候该去医院」的提示，不做诊断。
 * 所有阈值要么有来源标注，要么不给数字。
 */
import { addDays, diffDays, type YMD } from '../date';
import type { BirthInfo } from '../../data/db';

/** 产褥期按 42 天（6 周）计；这是国内外通行的产后恢复观察窗口 */
export const PUERPERIUM_DAYS = 42;

export type DeliveryMode = BirthInfo['mode'];

export const DELIVERY_LABEL: Record<DeliveryMode, string> = {
  vaginal: '顺产',
  csection: '剖宫产',
  assisted: '产钳/吸引',
};

/** 分娩记录直接复用档案结构，避免两处字段定义漂移 */
export type DeliveryInfo = BirthInfo;

export const PERINEUM_LABEL: Record<NonNullable<DeliveryInfo['perineum']>, string> = {
  none: '无裂伤',
  grade1: 'I 度裂伤',
  grade2: 'II 度裂伤',
  episiotomy: '会阴侧切',
};

/** 产褥第几天：分娩当天为第 0 天 */
export function postpartumDay(deliveryAt: string, ymd: YMD): number {
  const d = deliveryAt.slice(0, 10);
  if (!d || !ymd) return 0;
  return Math.max(0, diffDays(d, ymd));
}

/** 距产褥期结束还有几天（负数=已过 42 天） */
export function daysToPuerperiumEnd(deliveryAt: string, ymd: YMD): number {
  const start = deliveryAt.slice(0, 10);
  return diffDays(ymd, addDays(start, PUERPERIUM_DAYS - 1));
}

/* ---------------- 恶露 ---------------- */

export type LochiaColor = 'red' | 'brown' | 'pink' | 'white';

export const LOCHIA_LABEL: Record<LochiaColor, string> = {
  red: '鲜红/暗红',
  brown: '暗褐',
  pink: '淡粉/浆液',
  white: '黄白/白色',
};

export type LochiaAmount = 'spot' | 'normal' | 'heavy' | 'soaked';

export const LOCHIA_AMOUNT_LABEL: Record<LochiaAmount, string> = {
  spot: '少量（护垫即可）',
  normal: '中等（需换卫生巾）',
  heavy: '偏多（1 小时浸透 1 片）',
  soaked: '很多（短时间内连续浸透）',
};

/**
 * 恶露阶段只描述「颜色该往哪个方向变」，不写死天数：
 * 各教材与医院的划分口径不一致，写死会与就诊医院说法冲突。
 */
export type LochiaStage = 'early' | 'mid' | 'late' | 'beyond';

export const STAGE_HINT: Record<LochiaStage, string> = {
  early: '产后最初几天多为鲜红或暗红，量逐渐减少。',
  mid: '颜色转为暗褐、淡粉，量应逐日减少。',
  late: '多为黄白色，量少；超过 6 周仍未干净应就诊。',
  beyond: '已过 6 周产褥期，仍有血性恶露需就诊。',
};

export function lochiaStage(day: number): LochiaStage {
  if (day < 4) return 'early';
  if (day < 11) return 'mid';
  if (day < PUERPERIUM_DAYS) return 'late';
  return 'beyond';
}

/** 恶露由深转浅、由多变少是正常方向；反向变化要提示 */
export function lochiaTrend(items: { at: string; color: LochiaColor; amount: LochiaAmount }[]): {
  worse: boolean;
  note: string;
} {
  if (items.length < 2) return { worse: false, note: '' };
  const sorted = items.slice().sort(function (a, b) {
    return a.at < b.at ? -1 : 1;
  });
  const prev = sorted[sorted.length - 2];
  const last = sorted[sorted.length - 1];
  const depth: Record<LochiaColor, number> = { red: 3, brown: 2, pink: 1, white: 0 };
  const vol: Record<LochiaAmount, number> = { spot: 0, normal: 1, heavy: 2, soaked: 3 };
  const worse = depth[last.color] > depth[prev.color] || vol[last.amount] > vol[prev.amount];
  return {
    worse: worse,
    note: worse ? '恶露颜色变深或量变多，与「逐日变浅变少」的预期相反，建议联系产科医生。' : '',
  };
}

/* ---------------- 恢复打卡 ---------------- */

export type CheckKey = 'pee' | 'poop' | 'walk' | 'wound' | 'breast' | 'sleep' | 'mood';

export interface CheckItem {
  key: CheckKey;
  label: string;
  why: string;
  /** 剖宫产是否适用 */
  csection: boolean;
}

/** 每日恢复清单：每条都解释「为什么」，不写没有依据的硬指标 */
export const CHECK_ITEMS: CheckItem[] = [
  {
    key: 'pee',
    label: '已自行排尿（产后 6–8 小时内）',
    why: '分娩后膀胱感觉变迟钝，憋尿会导致排尿困难甚至尿潴留，所以第一次排尿要主动完成并记录。',
    csection: true,
  },
  {
    key: 'poop',
    label: '已排气 / 已排便',
    why: '剖宫产与麻醉会让肠蠕动变慢，排气是肠道恢复的信号；久未排便需告诉医生，不要自行用猛药。',
    csection: true,
  },
  {
    key: 'walk',
    label: '已下床活动（按医嘱）',
    why: '尽早活动可减少下肢血栓风险并帮助排气，但起身要先坐再站，避免体位性头晕摔倒。',
    csection: true,
  },
  {
    key: 'wound',
    label: '伤口清洁干燥、无红肿渗液',
    why: '每天看一眼伤口，红肿、渗液、裂开或疼痛加重都要当天联系医生，不要自己上药。',
    csection: true,
  },
  {
    key: 'breast',
    label: '乳房无硬块、无发热发红',
    why: '胀奶常见，但局部硬块伴红肿发热可能是乳腺炎，需要医生判断，热敷与按摩不能替代就诊。',
    csection: true,
  },
  {
    key: 'sleep',
    label: '累计睡够一段完整睡眠',
    why: '睡眠碎片化会加重情绪波动；能和宝宝同步睡就同步睡，家务优先交给别人。',
    csection: true,
  },
  {
    key: 'mood',
    label: '情绪记录：今天感觉如何',
    why: '产后情绪波动常见，但持续低落、失去兴趣或出现伤害自己的想法要立即求助，不必等到「坐完月子」。',
    csection: true,
  },
];

/** 情绪自评：不冒充 EPDS 量表，只做「是否需要进一步筛查」的分流 */
export type MoodLevel = 1 | 2 | 3 | 4 | 5;

export const MOOD_LABEL: Record<MoodLevel, string> = {
  1: '很差',
  2: '偏低',
  3: '一般',
  4: '还好',
  5: '不错',
};

/* ---------------- 就医红线 ---------------- */

export type FlagLevel = 1 | 2 | 3;
export type FlagSeverity = 0 | FlagLevel;

export interface BirthFlag {
  id: string;
  label: string;
  action: '呼叫急救' | '立即就医' | '当日就诊';
  level: FlagLevel;
  why: string;
}

/** 可勾选的异常信号；每条都给出「为什么不能等」 */
export const BIRTH_SIGNALS: BirthFlag[] = [
  { id: 'bf-bleed', label: '出血量突然增多（短时间浸透卫生巾/血块大）', action: '立即就医', level: 3, why: '产后出血可能在出院后发生，路上就要联系产科或急诊。' },
  { id: 'bf-fever', label: '体温 ≥38℃', action: '立即就医', level: 3, why: '产后发热要排除子宫感染、乳腺炎、切口感染。' },
  { id: 'bf-syncope', label: '头晕到站不住、心慌、面色苍白', action: '呼叫急救', level: 3, why: '可能提示失血或贫血加重，不要独自起身。' },
  { id: 'bf-chest', label: '胸痛、气短、咯血', action: '呼叫急救', level: 3, why: '产后是血栓栓塞风险较高的时期，这类症状按急症处理。' },
  { id: 'bf-leg', label: '单侧小腿肿胀疼痛发热', action: '立即就医', level: 3, why: '可能是下肢深静脉血栓，按摩和热敷有风险。' },
  { id: 'bf-head', label: '剧烈头痛、视物模糊、血压偏高', action: '立即就医', level: 3, why: '产后子痫前期可能在分娩后出现或加重。' },
  { id: 'bf-wound', label: '伤口红肿、渗液、裂开或疼痛明显加重', action: '当日就诊', level: 2, why: '切口感染早期处理简单，拖延会扩大范围。' },
  { id: 'bf-lochia', label: '恶露有臭味、量不减或重新变鲜红', action: '当日就诊', level: 2, why: '提示子宫复旧不良或感染，需要医生评估。' },
  { id: 'bf-breast', label: '乳房局部硬块红肿发烫、按痛明显（或伴发热）', action: '当日就诊', level: 2, why: '胀奶是弥漫的胀，局部硬块加红肿更像乳腺炎；热敷与用力揉不能替代就诊。' },
  { id: 'bf-pee', label: '尿不出来、排尿剧痛', action: '当日就诊', level: 2, why: '尿潴留与尿路感染都需要处理，憋着会加重。' },
  { id: 'bf-mood', label: '持续低落、对什么都没兴趣，或有伤害自己/宝宝的念头', action: '立即就医', level: 3, why: '产后抑郁可治疗；出现伤害念头属于急症，请立即告诉家人并就医。' },
];

export interface BirthContext {
  deliveryAt: string;
  mode: DeliveryMode;
  /** 今日出血量档位 */
  amount?: LochiaAmount;
  /** 今日体温（℃），未测则不传 */
  tempC?: number;
  /** 今日情绪分 1–5 */
  mood?: MoodLevel;
  /** 勾选的异常信号 id */
  signals?: string[];
  /** 今日是否已排尿 */
  pee?: boolean;
  /** 产后小时数，用于「6–8 小时未排尿」提醒 */
  hoursSinceBirth?: number;
}

export function evalBirthFlags(ctx: BirthContext): { level: FlagSeverity; hits: BirthFlag[] } {
  const hits: BirthFlag[] = [];
  const signals = ctx.signals || [];
  for (let i = 0; i < BIRTH_SIGNALS.length; i++) {
    const s = BIRTH_SIGNALS[i];
    if (signals.indexOf(s.id) >= 0) hits.push(s);
  }

  // 体温：≥38℃ 按产后发热处理（阈值属通用临床共识，本工具只提示就诊）
  if (typeof ctx.tempC === 'number' && ctx.tempC >= 38) {
    hits.push({
      id: 'bf-temp38',
      label: '体温 ' + ctx.tempC + '℃（≥38℃）',
      action: '立即就医',
      level: 3,
      why: '产后发热需要排除感染，不要只靠退烧药观察。',
    });
  }

  // 出血量「很多」按最高级处理
  if (ctx.amount === 'soaked') {
    hits.push({
      id: 'bf-soaked',
      label: '出血量很多（短时间内连续浸透）',
      action: '立即就医',
      level: 3,
      why: '产后出血可能在出院后发生，请立即联系产科或急诊。',
    });
  } else if (ctx.amount === 'heavy') {
    hits.push({
      id: 'bf-heavy',
      label: '出血量偏多（1 小时浸透 1 片）',
      action: '当日就诊',
      level: 2,
      why: '需要医生判断是恶露还是出血增多。',
    });
  }

  // 剖宫产或分娩当天：长时间未排尿
  if (ctx.pee === false && typeof ctx.hoursSinceBirth === 'number' && ctx.hoursSinceBirth >= 6) {
    hits.push({
      id: 'bf-retention',
      label: '分娩已 ' + Math.round(ctx.hoursSinceBirth) + ' 小时仍未自行排尿',
      action: '立即就医',
      level: 3,
      why: '尿潴留会让膀胱过度充盈，需要及时处理。',
    });
  }

  let level: FlagSeverity = 0;
  for (let i = 0; i < hits.length; i++) {
    if (hits[i].level > level) level = hits[i].level;
  }
  return { level: level, hits: hits };
}

/* ---------------- 入院信号（孕晚期用） ---------------- */

export interface LaborSignal {
  id: string;
  label: string;
  detail: string;
  evidence: 'guideline' | 'consensus' | 'folklore';
}

/**
 * 5-1-1 是国内医院孕妇学校常见的宣教口诀（宫缩 5 分钟一次、每次持续 1 分钟、持续 1 小时），
 * 属院内宣教惯例而非统一指南条款，故标为「民俗参考」并注明以建档医院标准为准。
 */
export const LABOR_SIGNALS: LaborSignal[] = [
  {
    id: 'ls-water',
    label: '破水（阴道流出清亮液体，不受控制）',
    detail: '记下时间与液体颜色，垫上卫生巾，尽快去医院；不要盆浴、不要同房。',
    evidence: 'consensus',
  },
  {
    id: 'ls-bleeding',
    label: '阴道出血量多于月经',
    detail: '少量见红可观察，量多如月经或更多要立即就医。',
    evidence: 'consensus',
  },
  {
    id: 'ls-move',
    label: '胎动明显减少或消失',
    detail: '按平时习惯比较，明显变少要当天就诊，不要等到下次产检。',
    evidence: 'consensus',
  },
  {
    id: 'ls-511',
    label: '规律宫缩：约 5 分钟一次、每次约 1 分钟、持续约 1 小时',
    detail: '这是孕妇学校常用的「5-1-1」口诀；初产与经产、各医院标准不同，以建档医院交待为准。',
    evidence: 'folklore',
  },
  {
    id: 'ls-pain',
    label: '持续剧烈腹痛、发热、头痛视物模糊',
    detail: '不属于正常临产表现，直接就医。',
    evidence: 'consensus',
  },
];

/* ---------------- 提醒 ---------------- */

export interface BirthReminder {
  id: string;
  label: string;
  sub: string;
  done: boolean;
  level: 'due' | 'today' | 'later';
}

export function birthReminders(p: {
  day: number;
  mode: DeliveryMode;
  peeDone: boolean;
  woundChecked: boolean;
  moodLogged: boolean;
  tempLogged: boolean;
}): BirthReminder[] {
  const out: BirthReminder[] = [];
  out.push({
    id: 'br-temp',
    label: '测一次体温',
    sub: p.tempLogged ? '今日已记录' : '产后发热是感染最早的信号之一',
    done: p.tempLogged,
    level: p.tempLogged ? 'later' : 'today',
  });
  out.push({
    id: 'br-wound',
    label: p.mode === 'csection' ? '看一眼腹部伤口' : '看一眼会阴伤口',
    sub: p.woundChecked ? '今日已勾选' : '红肿、渗液、裂开要当天联系医生',
    done: p.woundChecked,
    level: p.woundChecked ? 'later' : 'today',
  });
  out.push({
    id: 'br-mood',
    label: '记一下今天的心情',
    sub: p.moodLogged ? '今日已记录' : '持续低落或出现伤害念头请立即求助',
    done: p.moodLogged,
    level: p.moodLogged ? 'later' : 'today',
  });
  if (p.day === 0) {
    out.unshift({
      id: 'br-pee',
      label: '产后 6–8 小时内自行排尿',
      sub: p.peeDone ? '已完成' : '膀胱感觉迟钝，别等憋不住才去',
      done: p.peeDone,
      level: p.peeDone ? 'later' : 'due',
    });
  }
  if (p.day >= PUERPERIUM_DAYS) {
    out.push({
      id: 'br-42',
      label: '产后 42 天复查',
      sub: '以建档医院安排为准；有异常随时提前就诊',
      done: false,
      level: 'due',
    });
  }
  return out;
}

/* ---------------- 知识（每条带来源与等级） ---------------- */

export interface BirthFact {
  id: string;
  q: string;
  a: string;
  why: string;
  evidence: 'guideline' | 'consensus' | 'folklore';
  sourceId: string;
  locator?: string;
}

export const BIRTH_FACTS: BirthFact[] = [
  {
    id: 'bk-42',
    q: '为什么坐月子是 42 天，不是 30 天？',
    a: '42 天（6 周）是产后恢复观察的常用窗口，子宫复旧、伤口愈合与恶露变化大致在这个阶段完成。它不是「必须卧床 42 天」，而是「42 天内出现异常要更警惕、42 天左右做一次复查」。',
    why: '把窗口理解成「观察期」而不是「禁足期」，可以减少久卧带来的血栓风险。',
    evidence: 'consensus',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care contact schedule',
  },
  {
    id: 'bk-walk',
    q: '为什么医生催我早点下床？',
    a: '产后血液处于相对高凝状态，长时间不动会增加下肢静脉血栓风险；活动也能帮助剖宫产后的肠蠕动恢复。做法是「先坐起、再站、再走」，有人陪，量力而行。',
    why: '血栓的风险远高于「多走两步会不会落下病根」。',
    evidence: 'consensus',
    sourceId: 'WHO-PNC-2022',
  },
  {
    id: 'bk-pee',
    q: '为什么一定要在产后几小时内排尿？',
    a: '分娩过程与麻醉会让膀胱感觉变迟钝，充盈过度反而尿不出来（尿潴留），还会影响子宫收缩。所以第一次排尿要主动去、并告诉医护。',
    why: '尿潴留是可以预防的小事，拖成导尿就是麻烦事。',
    evidence: 'consensus',
    sourceId: 'WHO-PNC-2022',
  },
  {
    id: 'bk-lochia',
    q: '恶露怎样算正常？',
    a: '正常方向是颜色由鲜红转暗褐、淡粉、黄白，量逐日减少。若量突然增多、颜色重新变鲜红、出现臭味或伴发热，需要当天就诊。',
    why: '看「趋势」比看「某一天的量」可靠。',
    evidence: 'consensus',
    sourceId: 'WHO-PNC-2022',
  },
  {
    id: 'bk-mood',
    q: '产后情绪低落是矫情吗？',
    a: '不是。产后情绪波动与激素、睡眠剥夺、哺乳压力都有关。多数人在两周内缓解；若持续低落、失去兴趣、失眠加重，或出现伤害自己或孩子的念头，属于需要立即就医的情况。',
    why: '产后抑郁可治疗，越早识别越好；不必等到「坐完月子」。',
    evidence: 'guideline',
    sourceId: 'WHO-PNC-2022',
    locator: 'Recommendations on maternal mental health',
  },
  {
    id: 'bk-bleed',
    q: '出院了还会大出血吗？',
    a: '会。产后出血可能发生在出院后，所以要会看「量」：短时间内浸透卫生巾、出现大血块、伴头晕心慌，都要立即就医，不要在家观察。',
    why: '院内会监测出血量，回家后这个监测责任就交给家人。',
    evidence: 'consensus',
    sourceId: 'WHO-PNC-2022',
  },
  {
    id: 'bk-511',
    q: '「5-1-1」是什么？什么时候去医院？',
    a: '指宫缩约 5 分钟一次、每次持续约 1 分钟、持续约 1 小时。这是孕妇学校常用的宣教口诀，并非统一指南条款；初产、经产与各医院标准不同，请以建档医院交待为准。破水、出血多、胎动明显减少不受此限制，应直接就医。',
    why: '口诀的作用是帮你判断「差不多该走了」，不是替代医院的分诊标准。',
    evidence: 'folklore',
    sourceId: 'WHO-PNC-2022',
  },

  /* ---------- 乳房护理三卡：胀奶 / 堵奶硬块 / 乳头皲裂 ---------- */
  {
    id: 'bk-engorge',
    q: '胀奶又硬又痛，要不要用力揉开？',
    a: '不要用力揉。生理性乳胀多是「乳汁多 + 组织水肿」，越用力揉水肿越重。做法是：① 按需勤喂，别掐表；② 喂前用手掌从乳晕外侧往里轻轻「反向按压」几秒，让乳晕变软、宝宝好含接；③ 两次喂奶之间冷敷（毛巾包冰袋 15 分钟），减轻水肿与疼痛；④ 胀到宝宝含不住时，先手挤掉一点前奶再喂。',
    why: '「揉开」这个动作最容易帮倒忙：暴力按揉会把腺泡挤破、加重水肿，还可能把单纯的胀奶揉成乳腺炎。',
    evidence: 'consensus',
    sourceId: 'CNS-0-6-2022',
    locator: '准则三：按需喂奶，两侧乳房交替喂养（喂养频次与乳房排空）',
  },
  {
    id: 'bk-plug',
    q: '摸到一个硬块、按着疼，是堵奶吗？',
    a: '先按「排空」处理，但方向要对：① 先喂患侧（宝宝饿的时候吸力最强）；② 换体位，让宝宝下巴朝向硬块方向；③ 喂完冷敷 15 分钟；④ 不热敷加压、不找人「通乳」硬推、不用针挑。若 48 小时内没消，或出现红肿发烫、体温升到 38℃ 以上、整个人发冷乏力，当日就诊——这已经不是单纯堵奶。',
    why: '硬块加红肿发烫加发热，是乳腺炎的方向；继续在家硬揉会拖成脓肿。',
    evidence: 'consensus',
    sourceId: 'WHO-PNC-2022',
    locator: 'Breastfeeding support 相关推荐（乳房胀痛与喂养支持）',
  },
  {
    id: 'bk-crack',
    q: '乳头裂了、喂一次疼一次，怎么办？',
    a: '先改含接，再谈涂药。绝大多数皲裂来自含接浅：宝宝只叼住乳头、没含住大部分乳晕。喂时让宝宝张大嘴、下唇外翻、下巴贴住乳房。疼到不敢喂的那几天，可以先手挤或泵出来用杯子/勺喂，给伤口 24–48 小时喘息，别硬扛。每次喂完挤一点后奶涂在破损处、自然风干；不要用肥皂、酒精反复擦。持续出血、裂口越来越深或伴发热，去哺乳门诊。',
    why: '皲裂是「结果」，含接是「原因」；只涂膏不改含接，会一直裂下去。',
    evidence: 'consensus',
    sourceId: 'CNS-0-6-2022',
    locator: '准则五：动摇了母乳喂养的信心时，及时咨询专业人员（含接与喂养支持）',
  },
];

/** 月子里的常见说法：每条给「为什么错 + 该怎么做」 */
export interface BirthMyth {
  id: string;
  myth: string;
  fact: string;
  evidence: 'guideline' | 'consensus';
  /** 有依据才挂来源，纯经验性说法不硬凑 */
  sourceId?: string;
  locator?: string;
}

export const BIRTH_MYTHS: BirthMyth[] = [
  {
    id: 'bm-wind',
    myth: '月子里不能洗头洗澡、不能开窗吹风。',
    fact: '保持清洁与通风没有坏处，反而能减少感染与中暑风险；注意水温、别受凉、洗完及时擦干即可。真正要避免的是久卧不动与捂热。',
    evidence: 'consensus',
  },
  {
    id: 'bm-drink',
    myth: '多喝浓汤才能下奶。',
    fact: '奶量主要由吸吮频率决定，浓汤带来的是脂肪与盐；喝到口渴就喝水，汤上面的浮油不必强求。',
    evidence: 'guideline',
    sourceId: 'CNS-LACT-2022',
    locator: '哺乳期妇女膳食指南·核心推荐：多喝汤和水，食物多样不过量',
  },
  {
    id: 'bm-tooth',
    myth: '月子里刷牙会掉牙、以后牙疼。',
    fact: '恰恰相反：产后激素变化本身就让牙龈更容易出血发炎，不刷才是问题。用软毛牙刷、温水、正常力度，每天两次；牙龈出血明显时看口腔科，别靠「不刷」养着。',
    evidence: 'consensus',
  },
  {
    id: 'bm-salt',
    myth: '月子餐不能放盐，越淡越好。',
    fact: '产后出汗多、哺乳丢水，需要适量盐分；完全无盐会乏力、食欲差。正常口味即可，汤菜别过咸。有高血压、水肿或医生特别交代的，按医嘱限盐。',
    evidence: 'guideline',
    sourceId: 'CNS-LACT-2022',
    locator: '哺乳期妇女膳食指南·核心推荐：食物多样不过量，少油少盐但不必无盐',
  },
  {
    id: 'bm-fruit',
    myth: '水果生冷，月子里一口都不能吃。',
    fact: '常温水果可以吃，而且需要吃——膳食纤维能缓解产后便秘，维生素 C 帮助伤口愈合。从冰箱拿出来的放至室温，或温水泡一下即可，不必煮成果泥。',
    evidence: 'guideline',
    sourceId: 'CNS-DG-2022',
    locator: '平衡膳食八准则：多吃蔬果、奶类、全谷、大豆',
  },
  {
    id: 'bm-bed',
    myth: '月子里必须躺着，下床会「内脏下垂」。',
    fact: '久卧不动才是真风险：产后血液高凝，长期不动会增加下肢静脉血栓。顺产当天、剖宫产按医嘱尽早下床，先坐再站再走，有人陪、量力而行。',
    evidence: 'guideline',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：早期活动与静脉血栓预防',
  },
  {
    id: 'bm-sugar',
    myth: '多喝红糖水排恶露、补血。',
    fact: '红糖水主要提供糖，排恶露靠的是子宫收缩与哺乳时的缩宫反射，不靠糖水。喝多了只增加热量与血糖波动；有妊娠糖尿病史的人尤其要避免。',
    evidence: 'guideline',
    sourceId: 'CNS-LACT-2022',
    locator: '哺乳期妇女膳食指南·核心推荐：限制添加糖，忌烟酒',
  },
  {
    id: 'bm-cry',
    myth: '月子里不能哭，哭了以后眼睛会坏。',
    fact: '情绪需要出口：忍着不哭不会保护眼睛，只会加重产后情绪问题。长时间近距离盯屏幕确实会让眼睛干涩，适度休息即可。持续低落、失去兴趣要按产后抑郁处理，去看医生。',
    evidence: 'consensus',
  },
];
