/**
 * 孕周 → 宝宝大小。
 *
 * 三条口径，写在这里免得以后被「查到的数字不一样」来回改：
 *
 * 1. **身长的量法在第 20 周换了一次**。20 周之前量「头臀长」（CRL，头顶到屁股），
 *    20 周之后量「头到脚」（顶足长）。所以 20→21 周的数字会从 16.4cm 跳到 26.7cm ——
 *    不是一周长了 10cm，是换了把尺子。这件事必须在界面上写出来，否则用户会以为
 *    「宝宝突然长了一大截」，或者反过来以为某个数据源错了。
 *
 * 2. **体重是「约」**。同一个孕周的正常范围可以有 ±15% 的差距，这里给的是中位数附近
 *    的参考值。界面上永远带「约」字，且不据此判断「偏大偏小」——那是 B 超估重的活。
 *
 * 3. **类比物品只用来建立体感，不做精确换算**。物品的 `objCm` 是它「最长那一维」的
 *    常见长度（胡萝卜取 26cm 的那一档），和身长并排画成两条比例条，是为了让
 *    「26cm 有多长」一眼看出来，不是为了让两者相等。
 *
 * 内容来源：孕周发育里程碑为教科书级别的共识（器官形成 4–8 周、胎动 18–20 周初觉、
 * 24 周为存活可能界线、37 周早期足月），注意事项一律是「去问医生」的务实提醒，
 * 不给任何用药剂量与诊断建议。
 */

export interface BabyWeek {
  /** 孕周。以末次月经第一天起算（与 gestationOf 的口径一致） */
  week: number;
  /** 常见物品类比 */
  item: string;
  /** 物品插图的 key（见 ui/itemart.tsx）。查不到就不画，不画占位圆 */
  art: string;
  /** 该物品最长一维的常见长度（cm），只用于画比例条 */
  objCm: number;
  /** 身长（cm）。< 20 周为头臀长，≥ 20 周为头到脚 */
  lenCm: number;
  /** 体重（g） */
  weightG: number;
  /** 本周发育到什么程度 */
  change: string;
  /** 本周值得注意的一件事 */
  tip: string;
}

/**
 * 21 周起改用「头到脚」量法；20 周及以前量「头臀长」。
 *
 * 这个名字容易读错，写清楚一点：它的意思是「最后一个还用量头臀长的周」，
 * 不是「从这一周起换」。表里 20 周是 16.4cm（头臀长），21 周是 26.7cm（头到脚），
 * 分界就落在这两个数之间。所以判断要写 `week > LEN_SWITCH_WEEK` 才是头到脚。
 */
export const LEN_SWITCH_WEEK = 20;

export const BABY_WEEKS: BabyWeek[] = [
  {
    week: 4,
    item: '一粒芝麻',
    art: 'sesame',
    objCm: 0.2,
    lenCm: 0.1,
    weightG: 0.4,
    change: '着床刚完成，胚胎分成三层细胞，将来分别长成神经、内脏和肌肉。',
    tip: '验孕棒现在可能还很浅，隔两三天再测一次比反复测更准；叶酸按医嘱继续。',
  },
  {
    week: 5,
    item: '一颗小米',
    art: 'millet',
    objCm: 0.3,
    lenCm: 0.2,
    weightG: 0.5,
    change: '神经管开始闭合，心脏的原基出现，还完全看不出人形。',
    tip: '恶心多半从这周开始。少量多餐比硬扛有用，空腹反而更难受。',
  },
  {
    week: 6,
    item: '一颗绿豆',
    art: 'mungbean',
    objCm: 0.6,
    lenCm: 0.6,
    weightG: 1,
    change: '心跳已经能看到（约 100–130 次/分），手臂和腿的芽孢冒出来。',
    tip: '第一次 B 超主要看有没有胎心。看不到别慌，按医嘱隔一周复查。',
  },
  {
    week: 7,
    item: '一颗蓝莓',
    art: 'blueberry',
    objCm: 1.2,
    lenCm: 1.3,
    weightG: 1.5,
    change: '大脑每天新增大量神经细胞，脸上的眼、耳、鼻轮廓开始出现。',
    tip: '早孕反应最重的一段。闻到油烟就恶心是正常的，不必强迫自己吃。',
  },
  {
    week: 8,
    item: '一颗覆盆子',
    art: 'raspberry',
    objCm: 2,
    lenCm: 1.6,
    weightG: 2,
    change: '手指脚趾分开，主要器官都已具雏形 —— 这周是器官形成的关键期。',
    tip: '器官形成期，任何用药先问医生；长期吃的药也别自己停，让医生换方案。',
  },
  {
    week: 9,
    item: '一颗樱桃',
    art: 'cherry',
    objCm: 2.5,
    lenCm: 2.3,
    weightG: 3,
    change: '从「胚胎」改叫「胎儿」，开始有小幅自主活动（你还感觉不到）。',
    tip: '建档可以开始问了。热门医院床位紧，提前一两个月排。',
  },
  {
    week: 10,
    item: '一颗草莓',
    art: 'strawberry',
    objCm: 3.5,
    lenCm: 3.1,
    weightG: 5,
    change: '指甲开始长，肾脏开始产生尿液，会吞羊水。',
    tip: 'NT 要在 11–13⁺⁶ 周做。现在就该约，过了窗口补不了。',
  },
  {
    week: 11,
    item: '一颗无花果',
    art: 'fig',
    objCm: 5,
    lenCm: 4.1,
    weightG: 8,
    change: '骨骼开始钙化，外生殖器分化完成（B 超这周前后能看出来）。',
    tip: '早期抽血项目多，按医院要求空腹；前一天别吃太油。',
  },
  {
    week: 12,
    item: '一颗青柠',
    art: 'lime',
    objCm: 5.5,
    lenCm: 5.4,
    weightG: 14,
    change: '手指能握，会皱眉、会吮吸，反射动作开始成套。',
    tip: '早孕反应多在 12 周后缓解，也有人拖到 16 周，都算正常范围。',
  },
  {
    week: 13,
    item: '一个柠檬',
    art: 'lemon',
    objCm: 7,
    lenCm: 7.4,
    weightG: 23,
    change: '声带形成，指纹开始出现 —— 这套指纹会跟他一辈子。',
    tip: '进入孕中期，体重开始稳步涨；每周 0.3–0.5kg 比较合适。',
  },
  {
    week: 14,
    item: '一个苹果',
    art: 'apple',
    objCm: 8.5,
    lenCm: 8.7,
    weightG: 43,
    change: '会做鬼脸、抓脐带，甲状腺开始分泌激素。',
    tip: '胃口回来了也别猛补。中期增重过多，后面控糖控重更难。',
  },
  {
    week: 15,
    item: '一个橙子',
    art: 'orange',
    objCm: 10,
    lenCm: 10.1,
    weightG: 70,
    change: '全身长出细软胎毛，隔着肚皮能感觉到光。',
    tip: '可以开始温和运动：散步、孕妇瑜伽。别做仰卧起坐这类压腹动作。',
  },
  {
    week: 16,
    item: '一个牛油果',
    art: 'avocado',
    objCm: 11.5,
    lenCm: 11.6,
    weightG: 110,
    change: '听觉开始工作，能听到你的心跳和血流声。',
    tip: '中期唐筛或无创的时间窗在这几周，按医院安排，别错过。',
  },
  {
    week: 17,
    item: '一个梨',
    art: 'pear',
    objCm: 13,
    lenCm: 13,
    weightG: 150,
    change: '骨骼从软骨转成硬骨，脂肪开始积累。',
    tip: '腰背开始吃力。坐着时在腰后垫个靠垫，比忍着强。',
  },
  {
    week: 18,
    item: '一个甜椒',
    art: 'pepper',
    objCm: 14,
    lenCm: 14.2,
    weightG: 200,
    change: '开始有胎动。初产妇多在 18–20 周才第一次感觉到。',
    tip: '第一次胎动像「肠子动了一下」，容易和胀气搞混，不用刻意找。',
  },
  {
    week: 19,
    item: '一个番茄',
    art: 'tomato',
    objCm: 15,
    lenCm: 15.3,
    weightG: 250,
    change: '皮肤表面开始覆盖胎脂，保护皮肤不被羊水泡坏。',
    tip: '大排畸（系统 B 超）通常约在 20–24 周，尽早排号。',
  },
  {
    week: 20,
    item: '一根香蕉',
    art: 'banana',
    objCm: 17,
    lenCm: 16.4,
    weightG: 300,
    change: '本周前后多半能确认胎动；从下周起，身长改量「头到脚」。',
    tip: '量法会在下周换一次，数字会突然变大 —— 不是长快了，见上面的说明。',
  },
  {
    week: 21,
    item: '一根胡萝卜',
    art: 'carrot',
    objCm: 26,
    lenCm: 26.7,
    weightG: 360,
    change: '会吞咽、会打嗝，你可能感觉到肚子里有规律的轻跳。',
    tip: '打嗝是正常现象，不用处理，也不用数次数。',
  },
  {
    week: 22,
    item: '一个木瓜',
    art: 'papaya',
    objCm: 28,
    lenCm: 27.8,
    weightG: 430,
    change: '眉毛和睫毛长出来，肺开始练习呼吸运动（吸的是羊水）。',
    tip: '睡觉开始需要侧卧。左侧卧位对血流更有利，但睡沉了翻身也不用自责。',
  },
  {
    week: 23,
    item: '一个芒果',
    art: 'mango',
    objCm: 29,
    lenCm: 28.9,
    weightG: 501,
    change: '听力更清楚，能分辨熟悉的声音，也会被突然的响声惊到。',
    tip: '糖耐（OGTT）通常在 24–28 周做，提前问清空腹要求。',
  },
  {
    week: 24,
    item: '一根玉米',
    art: 'corn',
    objCm: 30,
    lenCm: 30,
    weightG: 600,
    change: '肺开始产生表面活性物质。这周是「有存活可能」的医学界线。',
    tip: '这周起要认早产信号：规律宫缩、出血、流液，出现任一立即就医。',
  },
  {
    week: 25,
    item: '一根白萝卜',
    art: 'radish',
    objCm: 35,
    lenCm: 34.6,
    weightG: 660,
    change: '眼睛能睁开了，睡眠和清醒开始有规律地交替。',
    tip: '可以开始养成数胎动的习惯：每天固定时段，比想起来才数可靠。',
  },
  {
    week: 26,
    item: '一根黄瓜',
    art: 'cucumber',
    objCm: 36,
    lenCm: 35.6,
    weightG: 760,
    change: '对声音有反应，可能会被突然的响声吓得一抖。',
    tip: '腿抽筋多半和钙、镁、疲劳有关，睡前拉伸小腿有用。',
  },
  {
    week: 27,
    item: '一个花菜',
    art: 'cauliflower',
    objCm: 37,
    lenCm: 36.6,
    weightG: 875,
    change: '大脑沟回快速增加，作息开始变得比较固定。',
    tip: '进入孕晚期，产检从 4 周一次变成 2 周一次。',
  },
  {
    week: 28,
    item: '一个茄子',
    art: 'eggplant',
    objCm: 38,
    lenCm: 37.6,
    weightG: 1000,
    change: '皮下脂肪变厚，皮肤从半透明转向粉红。',
    tip: '现在开始准备待产包，别等到 36 周才买 —— 早产不会提前打招呼。',
  },
  {
    week: 29,
    item: '一个小南瓜',
    art: 'pumpkin',
    objCm: 39,
    lenCm: 38.6,
    weightG: 1150,
    change: '骨骼继续吸钙，骨髓开始承担造血。',
    tip: '补钙补铁按医嘱，别自己把几种保健品叠着吃。',
  },
  {
    week: 30,
    item: '一棵大白菜',
    art: 'cabbage',
    objCm: 40,
    lenCm: 39.9,
    weightG: 1320,
    change: '会睁眼、有痛觉，能记住一段反复听到的旋律。',
    tip: '胸闷、躺不平可以垫高枕头；持续加重或伴心慌要就医。',
  },
  {
    week: 31,
    item: '一个菠萝',
    art: 'pineapple',
    objCm: 41,
    lenCm: 41.1,
    weightG: 1500,
    change: '各器官只有肺还没成熟，这是体重增长最快的一段。',
    tip: '假性宫缩（不规律、休息能缓解）这周起常见，和真宫缩不是一回事。',
  },
  {
    week: 32,
    item: '一个冬瓜',
    art: 'wintermelon',
    objCm: 42,
    lenCm: 42.4,
    weightG: 1700,
    change: '大部分胎儿在这周前后转成头位，为出生让路。',
    tip: '产检开始关注胎位。臀位还有机会转，按医嘱做纠正操，别自己硬来。',
  },
  {
    week: 33,
    item: '一个椰子',
    art: 'coconut',
    objCm: 44,
    lenCm: 43.7,
    weightG: 1920,
    change: '免疫抗体通过胎盘传给宝宝，为出生后的头几个月做准备。',
    tip: '数胎动固定早中晚各一次更可靠，一次一小时，动 3 次以上就算过关。',
  },
  {
    week: 34,
    item: '一个哈密瓜',
    art: 'melon',
    objCm: 45,
    lenCm: 45,
    weightG: 2140,
    change: '皮肤皱褶减少，指甲长到指尖。',
    tip: '出门带上产检本。这周起随时可能被要求加做胎监。',
  },
  {
    week: 35,
    item: '一个小西瓜',
    art: 'watermelon',
    objCm: 46,
    lenCm: 46.2,
    weightG: 2380,
    change: '肾脏发育完成，肝脏能处理一部分代谢废物。',
    tip: '待产包按「证件 / 妈妈 / 宝宝」三组收，塞成一箱到时候找不到。',
  },
  {
    week: 36,
    item: '一根莴笋',
    art: 'lettuce',
    objCm: 47,
    lenCm: 47.4,
    weightG: 2620,
    change: '开始入盆。你可能会觉得呼吸变轻松，同时尿更频。',
    tip: '每周一次产检，胎监开始常规做。',
  },
  {
    week: 37,
    item: '一个大西瓜',
    art: 'watermelon',
    objCm: 48,
    lenCm: 48.5,
    weightG: 2860,
    change: '医学上叫「早期足月」，肺基本成熟，随时可以出来。',
    tip: '分清真假宫缩：真宫缩越来越规律、越来越强、休息也不缓解。',
  },
  {
    week: 38,
    item: '一个大西瓜',
    art: 'watermelon',
    objCm: 49,
    lenCm: 49.6,
    weightG: 3080,
    change: '胎脂和胎毛逐渐脱落，出生后拉的第一泡胎便就是它们。',
    tip: '见红不等于马上生。规律宫缩或破水才是出发信号。',
  },
  {
    week: 39,
    item: '一个大西瓜',
    art: 'watermelon',
    objCm: 50,
    lenCm: 50.7,
    weightG: 3290,
    change: '一切就绪，只等发动。胎盘开始出现钙化点，这是正常的。',
    tip: '把去医院的路线、证件、联系人再核一遍，写在纸上比记在脑子里稳。',
  },
  {
    week: 40,
    item: '一个大西瓜',
    art: 'watermelon',
    objCm: 51,
    lenCm: 51.2,
    weightG: 3460,
    change: '预产期只是中点，不是截止日。',
    tip: '过了预产期别焦虑，按医嘱做胎监和 B 超；有异常随时去医院。',
  },
];

/** 表里覆盖的最早/最晚孕周 */
export const BABY_WEEK_MIN = BABY_WEEKS[0].week;
export const BABY_WEEK_MAX = BABY_WEEKS[BABY_WEEKS.length - 1].week;

/**
 * 取某周的数据。
 * 早于 4 周取第 4 周（那时还测不出怀孕，硬编一个「针尖大」没有意义）；
 * 晚于 40 周取第 40 周，并把 `overdue` 标出来，界面据此换文案。
 */
export function babyAt(week: number): { data: BabyWeek; overdue: boolean; before: boolean } {
  const w = Math.round(isFinite(week) ? week : BABY_WEEK_MIN);
  if (w < BABY_WEEK_MIN) return { data: BABY_WEEKS[0], overdue: false, before: true };
  if (w > BABY_WEEK_MAX) return { data: BABY_WEEKS[BABY_WEEKS.length - 1], overdue: true, before: false };
  const hit = BABY_WEEKS.filter(function (b) {
    return b.week === w;
  })[0];
  return { data: hit || BABY_WEEKS[0], overdue: false, before: false };
}

/** 前后各一周，给「上个比喻 / 下个比喻」用；到头了就返回 null */
export function babyAround(week: number): { prev: BabyWeek | null; next: BabyWeek | null } {
  const cur = babyAt(week).data.week;
  return {
    prev: BABY_WEEKS.filter(function (b) { return b.week === cur - 1; })[0] || null,
    next: BABY_WEEKS.filter(function (b) { return b.week === cur + 1; })[0] || null,
  };
}

/** 这个孕周的身长是什么量法 */
export function lenLabel(week: number): string {
  /* 严格大于：20 周这一格的数值还是头臀长（16.4cm），标签必须跟着数值走 ——
     写成了 >= 的话，界面上会出现「16cm · 头到脚」这种自相矛盾的一行。 */
  return week > LEN_SWITCH_WEEK ? '头到脚' : '头臀长';
}

/** 身长：小于 10cm 给一位小数（0.1 / 1.6），再大就取整 —— 小数点后那位对体感没意义 */
export function fmtLen(cm: number): string {
  if (!isFinite(cm) || cm <= 0) return '—';
  return (cm < 10 ? cm.toFixed(1).replace(/\.0$/, '') : String(Math.round(cm))) + ' cm';
}

/** 体重：< 1g 说「不到 1 克」；< 1000g 用克；≥ 1000g 用「x.x kg」并对齐到 100g */
export function fmtWeight(g: number): string {
  if (!isFinite(g) || g <= 0) return '—';
  if (g < 1) return '不到 1 g';
  if (g < 1000) return Math.round(g) + ' g';
  const kg = Math.round(g / 100) / 10;
  return kg.toFixed(1) + ' kg';
}

/** 体重换算成市斤，给不习惯克的人一个参照（1 斤 = 500g） */
export function fmtJin(g: number): string {
  if (!isFinite(g) || g <= 0) return '';
  const jin = g / 500;
  if (jin < 1) return '不到 1 斤';
  return '约 ' + (Math.round(jin * 10) / 10).toFixed(1) + ' 斤';
}

/**
 * 两条比例条的长度（百分比）。
 * 以「宝宝身长」和「物品长度」里较大的那个为 100%，另一个按比例缩 ——
 * 这样任何一周都是「两把尺子并排比」，不会出现某周一边爆掉。
 */
export function scalePair(lenCm: number, objCm: number): { baby: number; obj: number } {
  const max = Math.max(lenCm, objCm, 0.1);
  const clamp = function (v: number): number {
    const p = Math.round((v / max) * 100);
    return Math.max(4, Math.min(100, p));
  };
  return { baby: clamp(lenCm), obj: clamp(objCm) };
}
