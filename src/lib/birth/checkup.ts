/**
 * 产后 42 天复查清单（妈妈 + 宝宝）。
 *
 * 两条时点必须分开，不能混：
 *  - 产科/儿保常规的「42 天复查」= 产后 6 周，WHO 与 ACOG 都把它作为产后随访的关键节点；
 *  - 国家基本公共卫生服务的「满月健康管理」= 出生 28~30 天，是另一套随访安排。
 * 站内两处都写，不合并成一句「42 天体检」，否则读者会以为漏了一次。
 */

export type CheckOwner = 'mom' | 'baby';
export type CheckLevel = 'must' | 'good';

export interface CheckupItem {
  id: string;
  owner: CheckOwner;
  group: string;
  label: string;
  /** 为什么查——不写理由的清单最后都会被跳过 */
  why: string;
  level: CheckLevel;
  sourceId: string;
  locator: string;
}

export const CHECKUP_ITEMS: CheckupItem[] = [
  /* ---------------- 妈妈 ---------------- */
  {
    id: 'm-wound',
    owner: 'mom',
    group: '伤口与子宫',
    label: '会阴或剖宫产伤口愈合',
    why: '看有无硬结、线头、渗液、压痛或瘢痕增生。剖宫产还要看切口上下有没有积液。',
    level: 'must',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：产后母亲评估（伤口、子宫复旧、感染征象）',
  },
  {
    id: 'm-uterus',
    owner: 'mom',
    group: '伤口与子宫',
    label: '子宫复旧',
    why: '42 天子宫应回到盆腔内、接近孕前大小。摸起来还大，或伴腹痛、恶露不净，需要做 B 超看有无残留。',
    level: 'must',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：子宫复旧与宫腔残留的评估',
  },
  {
    id: 'm-lochia',
    owner: 'mom',
    group: '伤口与子宫',
    label: '恶露是否干净',
    why: '42 天仍有血性恶露、或有臭味、量突然增多，要查宫腔残留或感染，不能只当「恢复慢」。',
    level: 'must',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：恶露异常的识别与转诊',
  },
  {
    id: 'm-pelvic',
    owner: 'mom',
    group: '盆底与体态',
    label: '盆底肌功能评估',
    why: '漏尿、下坠感、阴道口松弛、产后同房疼痛，这些不是「过段时间就好」。42 天是评估窗口，各院方式不同（手法 / 肌电 / 超声）。',
    level: 'must',
    sourceId: 'ACOG-PP-736',
    locator: 'Postpartum assessment：盆底功能与产后随访内容',
  },
  {
    id: 'm-diastasis',
    owner: 'mom',
    group: '盆底与体态',
    label: '腹直肌分离测量',
    why: '脐上或脐下分离两指以上需要康复指导。自己瞎做卷腹、仰卧起坐可能越练越开。',
    level: 'good',
    sourceId: 'ACOG-PP-736',
    locator: 'Postpartum assessment：腹部与体态评估',
  },
  {
    id: 'm-bp',
    owner: 'mom',
    group: '化验与慢病',
    label: '血压',
    why: '有妊娠期高血压或子痫前期史的人，产后血压仍可能升高，不能因为「已经生完了」就不测。',
    level: 'must',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：妊娠期高血压疾病的产后随访',
  },
  {
    id: 'm-ogtt',
    owner: 'mom',
    group: '化验与慢病',
    label: '血糖复查（有 GDM 史必做）',
    why: '这一项最容易漏：产后血糖看着正常就以为好了。指南要求 GDM 产妇产后 4~12 周做 75g OGTT 复查，之后长期随访。',
    level: 'must',
    sourceId: 'CMA-GDM-2022',
    locator: '妊娠期糖尿病（GDM）产后随访：产后 4~12 周行 75g OGTT 复查',
  },
  {
    id: 'm-cbc',
    owner: 'mom',
    group: '化验与慢病',
    label: '血常规',
    why: '产后贫血很常见（分娩失血加哺乳期需求），乏力、头晕、奶量少都可能跟它有关，补不补铁要看结果。',
    level: 'good',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：产后贫血的筛查',
  },
  {
    id: 'm-thyroid',
    owner: 'mom',
    group: '化验与慢病',
    label: '甲状腺功能',
    why: '有甲减、甲亢或妊娠期甲状腺异常史的必须复查。产后甲状腺炎也正好出现在这个窗口。',
    level: 'good',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：产后甲状腺功能评估',
  },
  {
    id: 'm-epds',
    owner: 'mom',
    group: '情绪',
    label: '情绪筛查',
    why: '产后情绪问题不是「想开点」能解决的。常用 EPDS 10 题自评，≥10 分建议找专业评估。筛查阳性不等于确诊，但值得认真对待。',
    level: 'must',
    sourceId: 'WHO-PNC-2022',
    locator: 'Maternal mental health：产后抑郁筛查与转诊',
  },
  {
    id: 'm-breast',
    owner: 'mom',
    group: '哺乳与避孕',
    label: '乳房与哺乳评估',
    why: '乳头破损、反复堵奶、乳腺炎史，要看含接与排空。这些问题拖到 42 天不解决，后面更难。',
    level: 'good',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：母乳喂养支持与乳房问题处理',
  },
  {
    id: 'm-contra',
    owner: 'mom',
    group: '哺乳与避孕',
    label: '避孕与再孕间隔咨询',
    why: '产后排卵可能比月经先恢复，纯母乳喂养不是可靠的避孕方式。下次妊娠间隔跟医生当面讨论。',
    level: 'must',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：产后避孕与妊娠间隔',
  },

  /* ---------------- 宝宝 ---------------- */
  {
    id: 'b-growth',
    owner: 'baby',
    group: '体格与营养',
    label: '体重、身长、头围 + 生长曲线',
    why: '不只看单次数值，要看落在曲线的哪条线上、和上一次比有没有掉档。掉两条线比绝对值低更值得问。',
    level: 'must',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：满月健康管理的体格测量与评价',
  },
  {
    id: 'b-jaundice',
    owner: 'baby',
    group: '黄疸与脐部',
    label: '黄疸',
    why: '满月仍明显黄疸要复查。母乳性黄疸可以持续较久，但得先排除其他原因才能这么判断。',
    level: 'must',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：黄疸与贫血等常见问题筛查',
  },
  {
    id: 'b-cord',
    owner: 'baby',
    group: '黄疸与脐部',
    label: '脐部是否完全愈合',
    why: '脐窝干不干、有没有渗液、有没有脐疝。多数脐疝会自愈，但要看会怎么观察、什么情况要处理。',
    level: 'must',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：新生儿脐部护理与异常识别',
  },
  {
    id: 'b-hip',
    owner: 'baby',
    group: '发育与筛查',
    label: '髋关节筛查',
    why: '体格检查看双腿是否等长、外展是否受限、有没有弹响。臀位产、有家族史或体检可疑的要做 B 超——越早发现，处理越简单。',
    level: 'must',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：发育性髋关节发育不良筛查',
  },
  {
    id: 'b-hearing',
    owner: 'baby',
    group: '发育与筛查',
    label: '听力复筛',
    why: '出生时初筛未通过、或有高危因素的，按医嘱复筛。别因为「叫他好像有反应」就跳过。',
    level: 'must',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：听力筛查与复筛',
  },
  {
    id: 'b-heart',
    owner: 'baby',
    group: '发育与筛查',
    label: '心脏听诊',
    why: '杂音、股动脉搏动、经皮血氧，是先心病筛查的一部分——安静状态下听最准。',
    level: 'must',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：先天性心脏病筛查',
  },
  {
    id: 'b-dev',
    owner: 'baby',
    group: '发育与筛查',
    label: '追视追听、俯卧抬头、肌张力',
    why: '42 天左右应该会追视红球、听到声音有反应、俯卧能短暂抬头。肌张力过高或过低都要记录下来给医生看。',
    level: 'must',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：生长发育与神经心理行为发育评估',
  },
  {
    id: 'b-reflex',
    owner: 'baby',
    group: '发育与筛查',
    label: '原始反射',
    why: '握持反射、拥抱反射应逐渐减弱。持续存在或明显左右不对称，需要进一步评估。',
    level: 'good',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：神经反射检查',
  },
  {
    id: 'b-vitd',
    owner: 'baby',
    group: '疫苗与记录',
    label: '维生素 D 是否在吃',
    why: '每天 400 IU，从出生数日开始。这不是体检项目，但体检时顺手确认一下有没有真的天天在喂。',
    level: 'must',
    sourceId: 'CNS-0-6-2022',
    locator: '准则四：出生数日开始每天补充维生素 D 400IU，不需补钙',
  },
  {
    id: 'b-vax',
    owner: 'baby',
    group: '疫苗与记录',
    label: '疫苗本核对',
    why: '乙肝第二针、卡介苗有没有按时接种并登记。漏了要补，别只看本子上有没有章。',
    level: 'must',
    sourceId: 'NHCC-CSM-2017',
    locator: '0~6 岁儿童健康管理：预防接种与记录核查',
  },
  {
    id: 'b-feed',
    owner: 'baby',
    group: '体格与营养',
    label: '喂养与大便回顾',
    why: '次数、量、有没有痛苦（胀气、吐奶）。母乳喂养的看含接和有效吸吮，而不是只看吃了多久。',
    level: 'good',
    sourceId: 'WHO-PNC-2022',
    locator: 'Postnatal care：婴儿喂养评估与支持',
  },
];

/* ---------------- 分组 ---------------- */

export function groupsOf(owner: CheckOwner): string[] {
  const out: string[] = [];
  for (let i = 0; i < CHECKUP_ITEMS.length; i++) {
    const it = CHECKUP_ITEMS[i];
    if (it.owner !== owner) continue;
    if (out.indexOf(it.group) < 0) out.push(it.group);
  }
  return out;
}

export function itemsOf(owner: CheckOwner, group: string): CheckupItem[] {
  return CHECKUP_ITEMS.filter(function (it) {
    return it.owner === owner && it.group === group;
  });
}

export interface CheckupStats {
  done: number;
  total: number;
  pct: number;
  mustLeft: number;
}

export function checkupStats(owner: CheckOwner, doneIds: string[]): CheckupStats {
  const rows = CHECKUP_ITEMS.filter(function (it) {
    return it.owner === owner;
  });
  let done = 0;
  let mustLeft = 0;
  for (let i = 0; i < rows.length; i++) {
    const on = doneIds.indexOf(rows[i].id) >= 0;
    if (on) done++;
    else if (rows[i].level === 'must') mustLeft++;
  }
  return { done: done, total: rows.length, pct: rows.length ? Math.round((done / rows.length) * 100) : 0, mustLeft: mustLeft };
}

/* ---------------- 复查窗口 ---------------- */

export interface CheckupWindow {
  /** 产后第几天 */
  day: number;
  /** 距 42 天还有几天，负数表示已过 */
  daysLeft: number;
  phase: 'before' | 'due' | 'late';
  note: string;
}

/**
 * 42 天是标称时点，实际复查常被安排在 ±1 周内。
 * 所以 35~49 天都算「窗口内」，不逼着人在第 42 天当天去。
 */
export function checkupWindow(deliveredAt: string, today: string): CheckupWindow | null {
  if (!deliveredAt || !today) return null;
  const a = new Date(deliveredAt.slice(0, 10) + 'T00:00:00').getTime();
  const b = new Date(today.slice(0, 10) + 'T00:00:00').getTime();
  if (isNaN(a) || isNaN(b)) return null;
  const day = Math.max(0, Math.round((b - a) / 86400000));
  const daysLeft = 42 - day;
  if (day < 35) {
    return { day: day, daysLeft: daysLeft, phase: 'before', note: '产后第 ' + day + ' 天，距离 42 天还有 ' + daysLeft + ' 天' };
  }
  if (day <= 49) {
    return { day: day, daysLeft: daysLeft, phase: 'due', note: '产后第 ' + day + ' 天，现在正是复查窗口（42 天前后各一周都算）' };
  }
  return { day: day, daysLeft: daysLeft, phase: 'late', note: '产后第 ' + day + ' 天，已经过了 42 天——尽快补上，别因为「晚了」就跳过' };
}

/* ---------------- 带去医院 ---------------- */

export const HOSPITAL_BAG: { id: string; text: string }[] = [
  { id: 'hb-card', text: '身份证 / 医保卡 / 就诊卡' },
  { id: 'hb-book', text: '母子健康手册（孕产妇保健手册 + 儿童保健手册）' },
  { id: 'hb-vax', text: '预防接种证' },
  { id: 'hb-discharge', text: '出院小结、手术记录（剖宫产的尤其要带）' },
  { id: 'hb-lab', text: '孕期化验单：OGTT、甲功、血型、乙肝等' },
  { id: 'hb-diaper', text: '尿不湿 3~4 片 + 湿巾（宝宝要脱衣服检查）' },
  { id: 'hb-cloth', text: '一套换洗衣服 + 包被（B 超室和检查室偏凉）' },
  { id: 'hb-feed', text: '喂奶的东西：哺乳巾或一瓶备用的奶' },
  { id: 'hb-water', text: '水和小零食（排队时间长，哺乳妈妈容易饿）' },
];

export const EPDS_NOTE =
  '情绪筛查常用 EPDS（爱丁堡产后抑郁量表）10 题自评。评分 ≥10 分提示需要专业评估，但不等于确诊抑郁——它是一个「该找医生聊聊」的信号，不是给自己贴标签。如果出现伤害自己或孩子的念头，不用等复查，当天就去。';

/** 必查 / 建议 的说明，避免读者把清单当成「都得做」 */
export const LEVEL_NOTE = {
  must: '这个时点通常都会做',
  good: '按医院安排和个人情况选做',
};
