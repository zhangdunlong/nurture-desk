/**
 * 发育标志自查（3–36 月龄，五维度）。
 *
 * 依据：国家卫健委《婴幼儿早期发展服务指南（试行）》配套《3 岁以下婴幼儿心理行为发育标志自评表》。
 * **用途只有一个：判断「要不要去看医生」，不能用来下「发育迟缓」的结论。**
 * 所以这里只输出四档（正常 / 加强练习 / 做发育检查 / 立即就医），不出分数、不排名、不贴标签。
 */

export type Dim = 'gross' | 'fine' | 'lang' | 'cog' | 'social';

export const DIMS: { key: Dim; label: string }[] = [
  { key: 'gross', label: '大运动' },
  { key: 'fine', label: '精细动作' },
  { key: 'lang', label: '语言' },
  { key: 'cog', label: '认知' },
  { key: 'social', label: '社会交往' },
];

export interface Checkpoint {
  month: number;
  /** 五维度各一条「这个月龄通常能做到」 */
  items: Record<Dim, string>;
}

export const CHECKPOINTS: Checkpoint[] = [
  {
    month: 3,
    items: {
      gross: '竖抱时头稳稳立起',
      fine: '能把手里玩具握一会儿',
      lang: '会发声回应说话',
      cog: '能用眼睛寻找声源',
      social: '对笑脸能微笑回应',
    },
  },
  {
    month: 6,
    items: {
      gross: '能自己坐一会儿（可手撑地）',
      fine: '能把玩具从一只手传到另一只手',
      lang: '叫名字会朝声音转头',
      cog: '看到物品掉落会低头找',
      social: '能区分熟人和生人',
    },
  },
  {
    month: 8,
    items: {
      gross: '能腹部贴床面爬行',
      fine: '两手拿小东西对敲',
      lang: '发出一连串重复音节（lalala、mamama）',
      cog: '注意到物品上的细节（纽扣等）',
      social: '对陌生人出现害怕反应',
    },
  },
  {
    month: 12,
    items: {
      gross: '不扶东西能独站数秒以上',
      fine: '能把小丸放进小瓶',
      lang: '听懂 1 个以上物品名',
      cog: '模仿他人正在做的动作（拍手等）',
      social: '对他人表情有反应',
    },
  },
  {
    month: 18,
    items: {
      gross: '扶墙或栏杆上楼梯',
      fine: '会旋拧（瓶盖、上发条）',
      lang: '说出 3 个有意义的词',
      cog: '知道常用物品用途（杯子喝水）',
      social: '能与他人玩传球等互动游戏',
    },
  },
  {
    month: 24,
    items: {
      gross: '双脚同时离地跳起',
      fine: '能一页页翻书',
      lang: '说简单句子（妈妈抱宝宝）',
      cog: '玩装扮游戏（假装喂娃娃）',
      social: '主动示意大小便',
    },
  },
  {
    month: 30,
    items: {
      gross: '双脚向前跳出一段距离',
      fine: '模仿大人画横线',
      lang: '能回答简单问题（说出自己名字）',
      cog: '模仿搭火车、小桥',
      social: '懂得轮流（排队滑滑梯）',
    },
  },
  {
    month: 36,
    items: {
      gross: '单脚站 5 秒以上',
      fine: '用绳穿扣子或串珠',
      lang: '讲简单故事说出大部分情节',
      cog: '理解时间（现在、明天）',
      social: '自己穿鞋子或袜子',
    },
  },
];

export interface WarnBand {
  label: string;
  fromMonth: number;
  toMonth: number;
  items: string[];
}

export const WARNINGS: WarnBand[] = [
  {
    label: '0 — 1 岁',
    fromMonth: 0,
    toMonth: 12,
    items: [
      '3 个月后：不追视移动的人或物、对巨大声响没反应、不会笑出声、逗引不发音。',
      '6 个月后：不会翻身、扶坐时头颈软弱后仰、不会伸手抓物。',
      '8 个月后：不会独坐、不会两手传递物品、听到声音无应答、不能区分生人熟人。',
      '12 个月后：不会扶站、扶站时双脚不支撑体重、不会拇食指取小丸、不会挥手再见/拍手欢迎、呼唤名字无反应。',
    ],
  },
  {
    label: '1 — 3 岁',
    fromMonth: 12,
    toMonth: 36,
    items: [
      '18 个月：不会独走、不会拇食指捏小物、不会按要求指人或物、不会有意识叫爸爸妈妈、与人无目光对视。',
      '24 个月：不会跑、不会扶栏上楼梯、词汇少于 50 个、不会两词组合、无有意义语言、不会用勺吃饭、不会表示大小便。',
      '30 个月：不会说 2—3 个字的短句。',
      '36 个月：不会双腿跳、不会说自己的名字、不会模仿画圈、不能与其他儿童交流游戏、频繁踮脚尖走路。',
    ],
  },
];

/** 已到达的最近一个月龄点；不足 3 月龄返回 null（太小，不用对表） */
export function checkpointFor(months: number): Checkpoint | null {
  let hit: Checkpoint | null = null;
  for (let i = 0; i < CHECKPOINTS.length; i++) {
    if (months >= CHECKPOINTS[i].month) hit = CHECKPOINTS[i];
  }
  return hit;
}

/** 下一个要对照的月龄点（告诉家长「什么时候再看」） */
export function nextCheckpoint(months: number): Checkpoint | null {
  for (let i = 0; i < CHECKPOINTS.length; i++) {
    if (months < CHECKPOINTS[i].month) return CHECKPOINTS[i];
  }
  return null;
}

export function warningsFor(months: number): WarnBand[] {
  return WARNINGS.filter(function (w) {
    return months >= w.fromMonth && months < w.toMonth + 1;
  });
}

export type Grade = 'ok' | 'watch' | 'see' | 'urgent';

export interface GradeResult {
  grade: Grade;
  title: string;
  action: string;
  /** 给家长的观察窗，可空 */
  window?: string;
}

/**
 * 判读规则（照原文，不自己发明阈值）：
 *  - 0 项未出现 → 正常，按阶段继续练。
 *  - 1 项未出现 → 加强亲子交流与玩耍，并向儿保/医务人员咨询。
 *  - 2 项及以上未出现 → 带孩子到医疗机构做发育检查。
 *  - 技能倒退 → 任何年龄立即就医，不等下次体检。
 */
export function gradeOf(missed: number, regressed: boolean): GradeResult {
  if (regressed) {
    return {
      grade: 'urgent',
      title: '有技能倒退，今天就该去',
      action: '原本会的动作、词突然不会了，任何年龄都不是「再看两周」，直接去儿科或儿童发育行为科。',
    };
  }
  if (missed >= 2) {
    return {
      grade: 'see',
      title: '有 ' + missed + ' 项没出现，约个儿保号',
      action: '带孩子到医疗机构做发育检查。正式评估用标准量表（儿心量表、DDST），由专业人员做。',
    };
  }
  if (missed === 1) {
    return {
      grade: 'watch',
      title: '有 1 项没出现，先练两周再复看',
      action: '这一项多见吗？多给机会练（俯卧、面对面说话、递东西），并向儿保医生咨询一次。',
      window: '看 2—4 周，只盯这一项有没有变化，不要同时盯五项。',
    };
  }
  return {
    grade: 'ok',
    title: '这个月龄的五项都出现了',
    action: '按阶段继续给机会就好，不用加练、不用报课。',
  };
}

/** 早产儿对照提示：矫正到 24 月龄 */
export function correctedHint(months: number, gestWeeks?: number): string | null {
  if (!gestWeeks || gestWeeks >= 37 || gestWeeks < 24) return null;
  if (months >= 24) return '已满 24 月龄，不再做矫正，直接按实际月龄评估。';
  return '早产儿按矫正月龄对照，不要用实际月龄对表：矫正月龄 = 实际月龄 −（40 − 出生孕周）÷ 4.345 月。';
}
