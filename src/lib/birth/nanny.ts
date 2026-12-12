/**
 * 请月嫂：面试题库 + 红旗信号 + 服务范围清单 + 合同要点。
 *
 * 边界说明：这一份是**雇佣实务建议**，不是医学指南，因此整个模块不挂医学来源。
 * 题库里凡是涉及医学判断的（趴睡、黄疸、脐部），答案锚点都指向站内已有的红线与知识条目，
 * 界面用「去看红线」链接，而不是在这里另编一套标准。
 */

export type NannyGroup = 'newborn' | 'mom' | 'coop';

export interface NannyQuestion {
  id: string;
  group: NannyGroup;
  q: string;
  /** 好回答里应该出现的要点——面试时对照着听 */
  lookFor: string;
  /** 出现这种回答基本可以排除 */
  redFlag: string;
}

export const GROUP_LABEL: Record<NannyGroup, string> = {
  newborn: '新生儿',
  mom: '产妇',
  coop: '协作',
};

export const NANNY_QUESTIONS: NannyQuestion[] = [
  {
    id: 'n-burp',
    group: 'newborn',
    q: '宝宝吃完奶拍嗝怎么拍？拍不出来怎么办？',
    lookFor: '竖抱让头靠在自己肩上、空心掌由下往上、5~10 分钟；拍不出来不硬来，让宝宝右侧卧一会儿。',
    redFlag: '说「不用拍」，或者「拍不出来就晃一晃」——摇晃哄睡是婴儿摇晃综合征的直接风险。',
  },
  {
    id: 'n-cord',
    group: 'newborn',
    q: '脐部怎么护理？',
    lookFor: '保持干燥暴露、擦的是根部那一圈沟、不包不捂；能主动说出红肿渗脓有臭味要就医。',
    redFlag: '说「绑个布条压平」，或者用艾灰、爽身粉去「收干」——会把感染迹象盖住。',
  },
  {
    id: 'n-jaundice',
    group: 'newborn',
    q: '黄疸怎么看？什么情况必须去医院？',
    lookFor: '按蔓延顺序看（面部→胸腹→四肢→手心脚心），同时看精神、吃奶量、尿量；说得出要到医院测胆红素。',
    redFlag: '只说「多晒太阳」「喂点葡萄糖水」，一个就医指征都说不出。',
  },
  {
    id: 'n-sleep',
    group: 'newborn',
    q: '夜里宝宝怎么睡？',
    lookFor: '仰卧、床面坚实、床上不放枕头被子和玩偶、同房不同床。',
    redFlag: '说趴睡或侧睡「头型好看」，或者说要枕定型枕。这一条最不能妥协。',
  },
  {
    id: 'n-milk',
    group: 'newborn',
    q: '冲奶粉的水温和比例怎么定？',
    lookFor: '按奶粉罐上的说明、先水后粉、用手腕内侧试温。',
    redFlag: '说「凭感觉」，或者「冲浓一点更抗饿」——浓度过高会增加肾脏负担。',
  },
  {
    id: 'n-cry',
    group: 'newborn',
    q: '宝宝一直哭，你会按什么顺序排查？',
    lookFor: '饿、尿布、胀气、穿盖太热、困，逐项排；抱起安抚；排除完仍哭闹不止要建议就医。',
    redFlag: '说「哭够了自己就不哭了」「让他哭着练肺」。',
  },
  {
    id: 'm-meal',
    group: 'mom',
    q: '头两周的月子餐怎么安排？',
    lookFor: '先说清淡、易消化、少量多餐，再按恶露和排便情况逐步调整；能说出具体菜和上菜顺序。',
    redFlag: '上来就是猪蹄汤、大量催乳汤；或者说「不能吃盐」「水果是凉的不能吃」。',
  },
  {
    id: 'm-milk',
    group: 'mom',
    q: '奶少怎么办，第一件事做什么？',
    lookFor: '先评估含接和吸吮频率、增加有效吸吮次数，再谈休息和饮食。',
    redFlag: '第一反应就是加奶粉，或者找人「揉开」——暴力通乳会伤乳腺。',
  },
  {
    id: 'm-mood',
    group: 'mom',
    q: '产妇情绪低落，你会怎么处理？',
    lookFor: '先共情，观察睡眠和食欲，跟家属沟通，必要时提醒就医；知道有 EPDS 这类筛查更好。',
    redFlag: '说「让她想开点」「都是这么过来的」「别矫情」。',
  },
  {
    id: 'm-wound',
    group: 'mom',
    q: '剖宫产伤口和会阴伤口怎么观察？',
    lookFor: '看红肿、渗液、裂开、疼痛是否加重；说得出什么情况要联系医生；知道不能自己上药。',
    redFlag: '说「抹点碘伏就行」，或者「伤口痒是在长肉，不用管」。',
  },
  {
    id: 'c-night',
    group: 'coop',
    q: '夜间分工你打算怎么排？',
    lookFor: '给出跟产妇作息匹配的具体方案（比如前半夜她睡你守、后半夜换手），说得出自己怎么补觉。',
    redFlag: '「我全包了」这种不可持续的承诺，或者反过来「夜里我不起」。',
  },
  {
    id: 'c-elder',
    group: 'coop',
    q: '跟家里老人观念冲突，你怎么办？',
    lookFor: '借医生和儿保的话来沟通，不当面顶撞，把分歧交给家属去协调。',
    redFlag: '说「在这个家我说了算」，或者反过来「那就都听老人的」。',
  },
];

export function questionsOf(group: NannyGroup): NannyQuestion[] {
  return NANNY_QUESTIONS.filter(function (q) {
    return q.group === group;
  });
}

/* ---------------- 需求排序 ---------------- */

export interface NannyFocus {
  key: string;
  label: string;
  hint: string;
  /** 这个诉求下最该追问的题 */
  emphasize: string[];
}

export const NANNY_FOCUS: NannyFocus[] = [
  {
    key: 'baby',
    label: '带娃为主',
    hint: '重点问新生儿那 6 题。睡眠与黄疸这两题答不好，别的都不用再问了。',
    emphasize: ['n-sleep', 'n-jaundice', 'n-burp', 'n-cord', 'n-milk', 'n-cry'],
  },
  {
    key: 'mom',
    label: '产妇护理为主',
    hint: '重点问乳房、伤口、情绪这三题——这三项最能看出是不是真带过人。',
    emphasize: ['m-milk', 'm-wound', 'm-mood'],
  },
  {
    key: 'meal',
    label: '月子餐为主',
    hint: '让她把「第一周第 1 天三餐两点」具体说出来，别只听「我会做」。',
    emphasize: ['m-meal'],
  },
];

/* ---------------- 红旗信号 ---------------- */

export const NANNY_REDFLAGS: { text: string; why: string }[] = [
  {
    text: '演示时说趴睡、侧睡、摇晃哄睡',
    why: '趴睡与侧睡增加婴儿猝死风险；摇晃哄睡可能导致摇晃综合征。这两条没有商量余地。',
  },
  {
    text: '自备「偏方 / 土方药」给产妇或宝宝用',
    why: '成分不明，新生儿肝肾代谢能力有限，出了问题很难追溯。',
  },
  {
    text: '拒绝现场演示手法，也说不出任何就医指征',
    why: '真做过的人不怕被看，也不怕说「这种情况要去医院」。',
  },
  {
    text: '要求私签、不签合同，或没有健康证与母婴护理培训证明',
    why: '出了问题没有可追责的主体。私单看着省钱，风险全在自己身上。',
  },
];

/* ---------------- 服务范围 ---------------- */

export const NANNY_SCOPE: { id: string; label: string; note: string }[] = [
  {
    id: 'sc-baby',
    label: '新生儿：喂养、拍嗝、洗澡、脐部、红臀护理、衣物清洗',
    note: '问清「衣物清洗」是否含手洗和消毒，夜里换下来的怎么处理。',
  },
  {
    id: 'sc-mom',
    label: '产妇：三餐三点、伤口观察、哺乳支持、恶露观察',
    note: '「哺乳支持」很容易被含糊带过，问清是否含含接指导与堵奶处理。',
  },
  {
    id: 'sc-night',
    label: '夜间：谁起夜、几点到几点',
    note: '把时段写进合同，不要只写「包夜间」。',
  },
  {
    id: 'sc-house',
    label: '家务边界：只做母婴房还是全屋、给不给家属做饭',
    note: '这一项最容易在第二周开始扯皮，事先讲清。',
  },
  {
    id: 'sc-rest',
    label: '休息安排：月休几天、夜间怎么补觉',
    note: '不给人休息时间的安排撑不到满月。',
  },
  {
    id: 'sc-change',
    label: '换人条款与保险',
    note: '问清什么情况可以要求换人、提前几天说、费用怎么算。',
  },
];

/* ---------------- 合同要点 ---------------- */

export const NANNY_CONTRACT: string[] = [
  '服务起止日期与计费单位。26 天 / 月是常见口径，具体价格按本地行情谈，本站不给价格参考。',
  '服务范围逐项写进合同，不要只写「母婴护理」四个字。',
  '换人条款：什么情况可以要求换人、提前几天提出、已付费用怎么结算。',
  '保险与责任：意外伤害、财物损坏、健康证明由谁提供。',
  '付款节奏：定金比例、尾款时间、违约与延期的处理方式。',
  '证件核验：健康证、母婴护理培训证明、身份信息。培训证是培训证明，不等于国家职业资格，别被话术绕进去。',
];

/* ---------------- 面试进度 ---------------- */

export interface NannyStats {
  asked: number;
  total: number;
  pct: number;
  redFound: number;
}

export function nannyStats(askedIds: string[]): NannyStats {
  const total = NANNY_QUESTIONS.length;
  const asked = NANNY_QUESTIONS.filter(function (q) {
    return askedIds.indexOf(q.id) >= 0;
  }).length;
  return { asked: asked, total: total, pct: total ? Math.round((asked / total) * 100) : 0, redFound: 0 };
}

/** 这个诉求下，题目是不是「重点题」 */
export function isFocused(focusKey: string, qid: string): boolean {
  const f = NANNY_FOCUS.filter(function (x) {
    return x.key === focusKey;
  })[0];
  return Boolean(f && f.emphasize.indexOf(qid) >= 0);
}

/**
 * 重点题的追问次序：0 是「第一个该问的」，没进重点列表的返回 999。
 * 光有 isFocused 不够——布尔值排不出先后，组内仍会按原书写顺序排，重点就白标了。
 */
export function focusRank(focusKey: string, qid: string): number {
  const f = NANNY_FOCUS.filter(function (x) {
    return x.key === focusKey;
  })[0];
  if (!f) return 999;
  const i = f.emphasize.indexOf(qid);
  return i < 0 ? 999 : i;
}

export const NANNY_BOUNDARY =
  '这一页是雇佣实务建议，不是医学指南，所以不挂医学来源。题库里涉及医学判断的部分（睡眠、黄疸、脐部），答案锚点见「新生儿 · 就医红线」与护理分步卡——面试时你可以直接拿那两条去对照。';
