/**
 * 新生儿日常护理分步卡：脐部 / 洗澡 / 抚触。
 *
 * 设计原则（沿用红线模块的定调）：
 * 1. 步骤是「可执行的动作序列」，不是科普段落——每步只讲一件事，且必须写清「常见错误」。
 * 2. 数值只在来源原文支持时给出；来源之间有分歧就并列，不替用户选。
 * 3. 没有单一指南原文的（抚触），evidence 标 consensus 且不挂 sourceId。
 */

export type CareKind = 'cord' | 'bath' | 'touch';

export interface CareStep {
  id: string;
  title: string;
  detail: string;
  /** 这一步最容易做错的地方 */
  wrong?: string;
  /** 建议用时（秒），仅用于引导模式的节奏参考 */
  sec?: number;
}

export interface CareRedFlag {
  text: string;
  action: '立即就医' | '当日就医' | '门诊处理';
}

export interface CareGuide {
  kind: CareKind;
  label: string;
  title: string;
  sub: string;
  /** 频次 */
  rhythm: string;
  /** 用时 */
  duration: string;
  steps: CareStep[];
  /** 做完之后的注意事项 */
  cautions: string[];
  redFlags: CareRedFlag[];
  evidence: 'guideline' | 'consensus';
  sourceId?: string;
  locator?: string;
  /** 来源分歧说明：并列呈现，不替用户选 */
  dispute?: string;
}

/* ---------------- 脐部 ---------------- */

export const CORD_GUIDE: CareGuide = {
  kind: 'cord',
  label: '脐部',
  title: '脐部护理',
  sub: '擦的是「根部那一圈沟」，不是残端表面',
  rhythm: '每天 1~2 次',
  duration: '单次约 2 分钟',
  steps: [
    {
      id: 'cord-prepare',
      title: '备物、洗手',
      detail: '75% 酒精（或出院时医院给的碘伏）棉签 3~4 根、干棉签 1 根。先洗手擦干，手凉的话先搓热再碰宝宝。',
      wrong: '用爽身粉、紫药水、艾灰去「收干」——会把感染迹象一起盖住，等到发现时往往已经晚了。',
      sec: 30,
    },
    {
      id: 'cord-expose',
      title: '露出脐部',
      detail: '解开尿布，把尿布上缘折到脐部以下，让残端完全露出来。不要用尿布或衣服盖住残端。',
      wrong: '尿布边缘正好压在脐带上，来回摩擦导致渗血、脱落一再往后拖。',
      sec: 15,
    },
    {
      id: 'cord-spread',
      title: '轻轻撑开脐窝',
      detail: '一只手把脐周皮肤向两侧轻压，让脐带根部和皮肤交界的那圈沟露出来。不拉扯残端本身。',
      wrong: '只擦残端表面。真正需要清洁的是根部那一圈沟，分泌物藏在里面才容易发臭、延迟脱落。',
      sec: 20,
    },
    {
      id: 'cord-swab',
      title: '由内向外擦根部',
      detail: '棉签蘸湿但不滴液，从根部交界开始，沿脐窝由内向外螺旋擦一圈。一根棉签只走一圈，脏了就换新的。',
      wrong: '一根棉签反复来回擦——等于把外圈的细菌带回根部。',
      sec: 40,
    },
    {
      id: 'cord-dry',
      title: '敞开晾干',
      detail: '擦完不要马上包起来，敞开晾 30 秒左右，让残端和脐窝彻底干透。',
      wrong: '用吹风机热风吹。距离和温度都不好控制，新生儿皮肤薄，很容易烫伤。',
      sec: 30,
    },
    {
      id: 'cord-air',
      title: '不包、不捂、不压',
      detail: '不盖纱布、不绑护脐带、不贴创可贴长期捂着。衣服宽松一点，让空气能进去。',
      wrong: '用硬币或布条把脐部「压平」——老做法，会增加感染和出血风险，别做。',
      sec: 10,
    },
    {
      id: 'cord-check',
      title: '换尿布时顺手看一眼',
      detail: '每次换尿布顺便看三件事：残端有没有渗血、有没有渗黄色液体或臭味、脐周皮肤有没有发红。发红范围在扩大是最早的信号。',
      wrong: '只盯着残端掉没掉，不看周围那圈皮肤。感染最早的表现往往在脐周皮肤上，而不是残端本身。',
      sec: 20,
    },
  ],
  cautions: [
    '脱落时间 1~2 周不等，5 天掉和 20 天掉都算正常——只要干爽、不红不臭，就等它自己掉。',
    '快掉的时候会挂着一根细丝，等它自己断，不要剪也不要扯。',
    '脱落后脐窝可能有一点点渗液或淡血丝，继续擦 2~3 天保持干燥；持续渗液超过 3 天要看医生。',
    '洗澡溅到一点水不要紧，擦干、消毒就行，不用紧张。',
  ],
  redFlags: [
    { text: '脐周皮肤发红、发硬，而且范围在扩大', action: '当日就医' },
    { text: '渗黄色脓液，或者有明显臭味', action: '当日就医' },
    { text: '渗血不止（超过一元硬币大小或一直渗）', action: '立即就医' },
    { text: '脐窝长了肉芽样的小突起、反复渗液', action: '门诊处理' },
    { text: '伴发热 ≥38℃、精神差、拒奶', action: '立即就医' },
  ],
  evidence: 'guideline',
  sourceId: 'UTD-NB-ROUTINE',
  locator: 'Routine care：脐部护理与脐带脱落时间',
  dispute:
    '这一项存在真实分歧：WHO 与 UpToDate 对卫生条件良好、家庭护理得当的新生儿推荐「干燥护理」——只用清水清洁、保持干燥，不常规使用消毒剂；国内产科出院医嘱普遍仍是 75% 酒精或碘伏每日 1~2 次消毒根部。两种做法都不算错，以出院时医院的医嘱为准，不要中途自己换来换去。',
};

/* ---------------- 洗澡 ---------------- */

export const BATH_GUIDE: CareGuide = {
  kind: 'bath',
  label: '洗澡',
  title: '洗澡',
  sub: '先冷水后热水，手腕内侧试温，5~10 分钟结束',
  rhythm: '每天或隔天 1 次',
  duration: '全程 5~10 分钟',
  steps: [
    {
      id: 'bath-room',
      title: '关窗、调室温',
      detail: '关好门窗、避开空调出风口，室温 26~28℃。冬天可以先把浴室烘热，洗澡时关掉浴霸，别让强光直射宝宝眼睛。',
      wrong: '边洗边开暖风直吹——水分蒸发带走热量，洗完反而发抖。',
      sec: 60,
    },
    {
      id: 'bath-water',
      title: '先放冷水，再加热水',
      detail: '盆里先放冷水，再加热水，用手搅匀。用手腕内侧或肘部试温，感觉温热不烫为准，37~38℃。',
      wrong: '先热水后冷水——万一忘了加冷水就是烫伤。用手掌试温也不准，成人手掌耐热比宝宝皮肤高得多。',
      sec: 60,
    },
    {
      id: 'bath-stuff',
      title: '按顺序把东西摆好',
      detail: '浴巾、干净尿布、衣服、护臀霜、棉柔巾全部放在伸手可及的地方，按使用的先后排好。脐带没掉的话备防水脐贴（也可以不用，改分段洗）。',
      wrong: '洗到一半发现忘拿浴巾，转身去柜子翻——只要盆里有水，一秒都不能离开人。',
      sec: 60,
    },
    {
      id: 'bath-face',
      title: '先洗脸（不脱衣）',
      detail: '用浴巾包住身体只露头。湿棉柔巾或毛巾的一个角，从内眼角向外擦，一只眼睛用一个角；再换角擦另一只眼、鼻翼、耳廓外侧。',
      wrong: '一个角来回擦两只眼睛——眼部分泌物就在两眼之间搬来搬去。',
      sec: 40,
    },
    {
      id: 'bath-hair',
      title: '洗头',
      detail: '一手托住头颈，拇指和中指轻压两侧耳廓盖住耳道，另一手洗头。囟门用指腹轻揉，不用指甲抓。',
      wrong: '用力抠囟门上的乳痂，或者让水积在耳道里。',
      sec: 60,
    },
    {
      id: 'bath-in',
      title: '入水姿势',
      detail: '一手从宝宝对侧腋下扣住肩颈（拇指在肩前、四指在肩后），身体呈半卧半坐，先放脚、再放臀，头高脚低。',
      wrong: '直接竖着往水里放，或者只抓胳膊——滑脱风险最高的两个动作。',
      sec: 30,
    },
    {
      id: 'bath-body',
      title: '洗身体：先皱褶，再大面',
      detail: '顺序：颈下 → 胸腹 → 上肢 → 下肢。重点洗皱褶处：脖子下面、腋下、腹股沟、手指脚趾缝。女婴外阴从前向后洗。',
      wrong: '掰开女婴阴唇搓洗；或者只洗「看得见」的地方，皱褶里的奶渍汗渍一直没清。',
      sec: 120,
    },
    {
      id: 'bath-cord',
      title: '脐带没掉：避开水',
      detail: '分段洗（先洗上半身包好、再洗下半身），或者贴防水脐贴；洗完立刻取下脐贴并消毒一次。',
      wrong: '让残端一直泡在水里，或者脐贴贴一整天不摘——闷着比进水更容易感染。',
      sec: 20,
    },
    {
      id: 'bath-out',
      title: '出水到穿好，3 分钟内',
      detail: '捞出立刻用浴巾包住，按压吸干（不要来回搓），先擦皱褶。3 分钟内穿好衣服。之后消毒脐部、必要时涂护臀霜。',
      wrong: '擦干后光着玩一会儿、拍照；或者先穿衣服，然后才想起脐部还没消毒。',
      sec: 120,
    },
  ],
  cautions: [
    '全程不超过 10 分钟。时间长了皮肤屏障容易受损，也更容易受凉。',
    '新生儿不必每次都用沐浴露，一周 1~2 次足够，平时清水为主；不要用成人浴液。夏天出汗多可以每天洗，冬天皮肤干隔天洗也行。',
    '打疫苗当天、发热、皮肤有破损或湿疹渗液时，改成擦浴。',
    '喂奶后 1 小时内不洗，容易吐奶。',
  ],
  redFlags: [
    { text: '洗完体温 <36℃ 或 ≥38℃', action: '立即就医' },
    { text: '呛水后咳嗽不止、呼吸费力、口唇发绀', action: '立即就医' },
    { text: '皮肤大片红斑、水疱、脱皮伴渗液', action: '当日就医' },
    { text: '脐部进水后红肿、渗液', action: '当日就医' },
  ],
  evidence: 'guideline',
  sourceId: 'UTD-NB-ROUTINE',
  locator: 'Routine care：首次洗澡时机、水温与体温管理',
};

/* ---------------- 抚触 ---------------- */

export const TOUCH_GUIDE: CareGuide = {
  kind: 'touch',
  label: '抚触',
  title: '抚触',
  sub: '喂奶后 1 小时，顺时针揉肚子，10~15 分钟',
  rhythm: '每天 1~2 次',
  duration: '10~15 分钟',
  steps: [
    {
      id: 'touch-when',
      title: '选时机',
      detail: '喂奶后 1 小时、宝宝清醒不哭闹、尿布干爽，室温 26~28℃。固定时段（比如洗完澡后）更容易坚持。',
      wrong: '刚吃完就做（会吐奶），或者宝宝困得睁不开眼还硬做（越做越烦躁）。',
      sec: 30,
    },
    {
      id: 'touch-prep',
      title: '备好自己的手',
      detail: '洗手、剪短指甲、摘掉手表戒指；手心倒一点婴儿油搓热，让手掌温度和宝宝皮肤接近。',
      wrong: '手上抹清凉油、风油精、成人润肤露。',
      sec: 40,
    },
    {
      id: 'touch-head',
      title: '头面部',
      detail: '两手拇指从眉心向两侧太阳穴轻推 3~5 次；再从下颌中央向两侧耳前推。力度以皮肤微微泛红为准。',
      wrong: '按压囟门，或者「捏高鼻梁」——没有依据，还可能伤到。',
      sec: 60,
    },
    {
      id: 'touch-chest',
      title: '胸部',
      detail: '双手放在宝宝肋缘下方，向对侧肩部方向交叉轻推，避开乳头。',
      wrong: '用力压胸骨。',
      sec: 40,
    },
    {
      id: 'touch-belly',
      title: '腹部：一定顺时针',
      detail: '掌心以肚脐为中心顺时针画圈——肠管走向就是这个方向。脐带未脱落时绕开脐部，只在周围轻抚。',
      wrong: '逆时针揉，对肠胀气没有帮助；或者直接压在还没掉的脐带上。',
      sec: 60,
    },
    {
      id: 'touch-limb',
      title: '四肢',
      detail: '从近端向远端（肩膀到小手、大腿到小脚）轻捏，再搓手掌脚掌、逐根手指脚趾。关节处不做旋转扳动。',
      wrong: '拉胳膊「抻长」、掰腿做青蛙操——新生儿关节松，过度牵拉有风险。',
      sec: 90,
    },
    {
      id: 'touch-back',
      title: '背部',
      detail: '让宝宝俯卧、头偏向一侧保持气道通畅，从脊柱两侧由内向外、由上向下推。',
      wrong: '俯卧时不管头的位置，让脸埋进床面。',
      sec: 60,
    },
    {
      id: 'touch-stop',
      title: '知道什么时候停',
      detail: '全程 10~15 分钟。宝宝哭闹、打挺、皮肤发花、吐奶，立刻停下来抱起来安抚。',
      wrong: '觉得「做够时间才有效」，硬撑完。',
      sec: 20,
    },
  ],
  cautions: [
    '发热、皮肤破损或湿疹渗液、刚接种疫苗 24 小时内不做。',
    '抚触不是「促进发育的必修课」，做不了不必有负担——换尿布时的抚摸、洗澡后的按摩同样算。',
    '力度参考：宝宝放松、皮肤微微泛红为准，不是越重越好。',
  ],
  redFlags: [
    { text: '抚触时某处一碰就哭、有硬块或两侧活动不对称', action: '门诊处理' },
    { text: '皮肤出现大片红疹、风团', action: '当日就医' },
  ],
  evidence: 'consensus',
};

export const CARE_GUIDES: CareGuide[] = [CORD_GUIDE, BATH_GUIDE, TOUCH_GUIDE];

export function guideOf(kind: string): CareGuide {
  const hit = CARE_GUIDES.filter(function (g) {
    return g.kind === kind;
  })[0];
  return hit || CORD_GUIDE;
}

/* ---------------- 进度 ---------------- */

export interface CareProgress {
  done: number;
  total: number;
  pct: number;
  nextIndex: number;
}

/**
 * 完成进度。nextIndex 指向第一个没勾的步骤；全部完成时等于 total。
 * 用于引导模式「从上次停下的地方继续」。
 */
export function careProgress(kind: CareKind, doneIds: string[]): CareProgress {
  const g = guideOf(kind);
  const total = g.steps.length;
  let done = 0;
  let nextIndex = total;
  for (let i = 0; i < g.steps.length; i++) {
    if (doneIds.indexOf(g.steps[i].id) >= 0) {
      done++;
    } else if (nextIndex === total) {
      nextIndex = i;
    }
  }
  return { done: done, total: total, pct: total ? Math.round((done / total) * 100) : 0, nextIndex: nextIndex };
}

/** 引导模式预计剩余秒数（只算没做完的步骤） */
export function remainingSec(kind: CareKind, doneIds: string[]): number {
  const g = guideOf(kind);
  let sum = 0;
  for (let i = 0; i < g.steps.length; i++) {
    if (doneIds.indexOf(g.steps[i].id) < 0) sum += g.steps[i].sec || 0;
  }
  return sum;
}

/**
 * 脐带脱落状态。
 * 脱落时间 1~2 周不等，超过 14 天不算异常，只是该在下次体检时问一句。
 */
export interface CordStatus {
  fallenAt?: string;
  ageDay: number;
  daysLeft: number;
  overdue: boolean;
  note: string;
}

export function cordStatus(bornAt: string, fallenAt: string, ageDay: number): CordStatus {
  if (fallenAt) {
    const day = Math.max(0, Math.round((new Date(fallenAt.slice(0, 10) + 'T12:00').getTime() - new Date(bornAt.slice(0, 10) + 'T12:00').getTime()) / 86400000));
    return {
      fallenAt: fallenAt,
      ageDay: ageDay,
      daysLeft: 0,
      overdue: day > 21,
      note: '出生第 ' + day + ' 天脱落' + (day > 21 ? '，比常见时间晚，下次体检提一句即可' : ''),
    };
  }
  const daysLeft = 14 - ageDay;
  if (ageDay <= 14) {
    return {
      ageDay: ageDay,
      daysLeft: daysLeft,
      overdue: false,
      note: '出生第 ' + ageDay + ' 天，还在等它自己掉（常见 1~2 周）',
    };
  }
  return {
    ageDay: ageDay,
    daysLeft: 0,
    overdue: true,
    note: '出生第 ' + ageDay + ' 天还没掉。超过两周不算异常，但下次体检时问一下医生',
  };
}
