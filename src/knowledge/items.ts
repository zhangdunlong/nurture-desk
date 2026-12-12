import { addDays } from '../lib/date';

export type Evidence = 'guideline' | 'consensus' | 'folklore';
export type Domain = 'pregnancy' | 'birth' | 'newborn' | 'infant' | 'nutrition' | 'vaccine' | 'safety';

export interface KnowledgeItem {
  id: string;
  domain: Domain;
  kind: 'fact' | 'myth';
  title: string;
  summary: string;
  body?: string[];
  /** 反误区专用 */
  claim?: string;
  whyWrong?: string;
  correct?: string;
  evidence: Evidence;
  sourceId: string;
  sourceLocator: string;
  reviewedAt: string;
  numbers?: { label: string; value: string; unit?: string; note?: string }[];
  actions?: string[];
  redFlags?: string[];
  /** 补充说明：数值口径差异、使用时点差异等 */
  note?: string;
}

/** 复核到期 = 核对日 + 12 个月 */
export function reviewDue(item: KnowledgeItem): string {
  const [y, m, d] = item.reviewedAt.split('-').map(Number);
  const next = new Date(Date.UTC(y + 1, m - 1, d, 12));
  return next.toISOString().slice(0, 10);
}

export function isStale(item: KnowledgeItem, today: string): boolean {
  return reviewDue(item) < today;
}

export const REVIEWED_AT = '2026-12-06';

export const KNOWLEDGE: KnowledgeItem[] = [
  {
    id: 'k-ogtt-threshold',
    domain: 'pregnancy',
    kind: 'fact',
    title: 'OGTT 三点阈值：任一项达到即诊断 GDM',
    summary: '75g 口服葡萄糖耐量试验，三次采血任一达到切点即可诊断妊娠期糖尿病。',
    body: [
      '采血点为空腹、服糖后 1 小时、服糖后 2 小时。三个数值分别对照切点，只要有一项达到或超过切点，即符合妊娠期糖尿病（GDM）诊断。',
      '诊断成立后由产科与营养科共同管理，多数通过饮食与运动即可控制，不必恐慌，也不可自行忽略。',
    ],
    numbers: [
      { label: '空腹', value: '< 5.1', unit: 'mmol/L', note: '达到或超过 5.1 即异常' },
      { label: '服糖后 1 小时', value: '< 10.0', unit: 'mmol/L', note: '达到或超过 10.0 即异常' },
      { label: '服糖后 2 小时', value: '< 8.5', unit: 'mmol/L', note: '达到或超过 8.5 即异常' },
    ],
    actions: ['检查前一晚 22:00 后禁食，可少量饮水', '三次采血期间静坐，不吸烟、不爬楼', '结果异常按产科医嘱复查或转诊'],
    evidence: 'guideline',
    sourceId: 'WHO-GDM-2013',
    sourceLocator: 'Diagnostic thresholds for GDM（空腹/1h/2h 三切点）',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'k-nt-window',
    domain: 'pregnancy',
    kind: 'fact',
    title: 'NT 只有 11⁺⁰–13⁺⁶ 周这一个窗口',
    summary: '超过 14 周颈项透明层生理性消失，无法补测，只能改做其他筛查。',
    body: [
      'NT（颈项透明层）超声依赖胎儿颈后皮下积液，该积液在 11 周前可能尚未形成、14 周后逐渐吸收，因此窗口固定且不可延后。',
      '错过窗口不等于失去所有筛查手段，可与医生讨论中期血清学筛查、NIPT 或产前诊断，但替代方案不等价。',
    ],
    evidence: 'guideline',
    sourceId: 'CMA-2018',
    sourceLocator: '超声检查：NT 检查孕周 11–13⁺⁶ 周',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'k-fetal-movement',
    domain: 'pregnancy',
    kind: 'fact',
    title: '28 周起每日数胎动，重点看“和自己比”',
    summary: '胎动的绝对次数个体差异极大，有意义的是与自己平日的规律相比是否明显减少。',
    body: [
      '从 28 周开始每日固定时段计数，形成自己的基线。判断依据是“较平日明显减少”，而不是与他人比较，也不是套用统一数字。',
      '若某时段胎动明显少于平日、或长时间无胎动，不要等到第二天，也不要靠喝糖水/爬楼“刺激”后自行观察，应直接就诊。',
      '具体计数方法（餐后 1 小时计数、2 小时计数、10 次计数法等）以产检医院要求为准，本工具不预设唯一方法。',
    ],
    actions: ['固定时段（如晚餐后）静卧计数', '记录本次计数与耗时，形成趋势', '明显减少立即就诊，不带侥幸'],
    evidence: 'guideline',
    sourceId: 'CMA-2018',
    sourceLocator: '孕晚期保健：自数胎动',
    redFlags: ['rf-fetal-movement'],
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'k-bp-threshold',
    domain: 'pregnancy',
    kind: 'fact',
    title: '孕期血压 ≥140/90 mmHg 需要就诊',
    summary: '两次测量达到 140/90 mmHg 即属血压异常范围；≥160/110 mmHg 属重度范围，需立即处理。',
    body: [
      '居家测量应在安静坐位休息 5 分钟后进行，同侧上臂、袖带与心脏同高。单次偏高可复测一次，但不应反复“测到正常为止”。',
      '血压升高伴头痛、视物模糊、上腹不适、水肿加重时，警惕子痫前期，须立即就医而不是在家观察。',
    ],
    numbers: [
      { label: '血压异常', value: '≥ 140/90', unit: 'mmHg', note: '两次测量均达到' },
      { label: '重度范围', value: '≥ 160/110', unit: 'mmHg', note: '立即就医' },
    ],
    evidence: 'guideline',
    sourceId: 'ACOG-210',
    sourceLocator: 'Hypertensive disorders: thresholds for elevated BP',
    redFlags: ['rf-bp'],
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'k-anc-schedule',
    domain: 'pregnancy',
    kind: 'fact',
    title: '产检频次：28 周后每 2 周，37 周后每周',
    summary: '按孕周递进的产检频次不是形式，而是为了在并发症高发阶段提高监测密度。',
    body: [
      '28–36 周每 2 周一次，37 周起每周一次，≥41 周属过期妊娠需及时就诊评估。',
      '这是通用程序。双胎、瘢痕子宫、GDM、高血压等情况会被要求加密，以医生医嘱为准。',
    ],
    evidence: 'guideline',
    sourceId: 'CMA-2018',
    sourceLocator: '产前检查次数与孕周',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'k-safe-sleep',
    domain: 'newborn',
    kind: 'fact',
    title: '安全睡眠六条：仰卧、硬床、同房不同床、床内清空',
    summary: '降低婴儿猝死综合征（SIDS）与睡眠相关意外窒息的核心措施，每一条都有明确依据。',
    body: [
      '每次入睡都取仰卧位，不在婴儿会翻身后自行改变睡姿的前提下干预。',
      '睡眠面硬质、平坦、无倾斜；与父母同房但不同床，至少前 6 个月。',
      '婴儿床内清空：无枕头、毛绒玩具、防撞垫、厚被、床围。用睡袋替代被子，避免过热。',
      '不在沙发、扶手椅、成人床软垫上哄睡或让婴儿睡着。',
      '孕期与产后避免二手烟暴露。',
      '清醒且有人看护时，可进行俯卧练习（tummy time），与睡眠体位是两件事。',
    ],
    evidence: 'guideline',
    sourceId: 'AAP-SLEEP-2022',
    sourceLocator: 'Recommendations for a safe sleep environment',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'k-first-food',
    domain: 'nutrition',
    kind: 'fact',
    title: '满 6 月龄起加辅食，第一口要“富铁”',
    summary: '出生 180 天左右开始，首选强化铁米粉、肉泥等富铁泥糊状食物，继续母乳喂养至 2 岁及以上。',
    body: [
      '从一日一次、一小勺开始，由少到多、由稀到稠、由细到粗。',
      '每次只引入一种新食物，连续观察 2–3 天无异常（皮疹、呕吐、腹泻、血便）再加下一种。',
      '不加盐、糖与刺激性调味品；1 岁内不吃蜂蜜；整粒坚果、果冻属窒息风险食物。',
      '顺应喂养：鼓励但不强迫，进餐环境安静、不看电视，单餐不超过 20 分钟。',
      '早产儿按矫正月龄评估，添加时机遵医嘱。',
    ],
    evidence: 'guideline',
    sourceId: 'CNS-7-24',
    sourceLocator: '辅食添加时机与顺序',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'k-overheat',
    domain: 'newborn',
    kind: 'fact',
    title: '过热是 SIDS 的独立风险因素',
    summary: '穿盖过厚、房间过热、蒙头睡都会增加风险；“手脚凉”不是判断冷热的依据。',
    body: [
      '判断冷热摸后颈：温热干燥为适度，出汗潮湿即过热。',
      '婴儿床内不使用厚被与枕头，用睡袋按季节选择厚度；不戴帽子睡觉。',
      '发热时更不要“捂汗退烧”，捂热会加重脱水与高热。',
    ],
    evidence: 'guideline',
    sourceId: 'AAP-SLEEP-2022',
    sourceLocator: 'Avoid overheating / avoid bed sharing on soft surfaces',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'm-prone-sleep',
    domain: 'newborn',
    kind: 'myth',
    title: '趴睡更安稳、头型更好？',
    summary: '趴睡显著增加 SIDS 与窒息风险，任何“睡得更沉”的观察都不能抵消这一点。',
    claim: '趴睡睡得沉、不惊跳，还能睡出好头型',
    whyWrong: '趴睡时婴儿重复吸入呼出气体、气道受压、散热受限，SIDS 风险成倍上升；这不是“概率小”可以接受的代价。',
    correct: '每次入睡都仰卧；头型问题靠清醒时俯卧练习与交替方向摆放头部解决，不靠睡姿。',
    evidence: 'guideline',
    sourceId: 'AAP-SLEEP-2022',
    sourceLocator: 'Supine sleep position',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'm-salt',
    domain: 'nutrition',
    kind: 'myth',
    title: '辅食不加盐孩子没力气？',
    summary: '1 岁内不需要额外加盐，天然食物中的钠已足够，肾脏排钠能力尚未成熟。',
    claim: '不吃盐没劲，辅食得放点盐才肯吃',
    whyWrong: '婴儿肾脏浓缩稀释能力有限，额外钠增加负担；过早重口味还会抬高日后偏咸的饮食偏好。',
    correct: '1 岁内辅食不加盐、糖与调味品；用食材本味与质地变化提升接受度。',
    evidence: 'guideline',
    sourceId: 'CNS-7-24',
    sourceLocator: '辅食不加盐、糖及刺激性调味品',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'm-honey',
    domain: 'nutrition',
    kind: 'myth',
    title: '咳嗽喝点蜂蜜水润喉？',
    summary: '1 岁内绝对不吃蜂蜜，包括任何含蜂蜜的食品与“土蜂蜜”。',
    claim: '蜂蜜润喉止咳，天然又安全',
    whyWrong: '蜂蜜可能含肉毒杆菌芽孢，1 岁内肠道菌群未成熟，芽孢萌发可致婴儿肉毒中毒，表现为便秘、嗜睡、吸吮无力。',
    correct: '1 岁内不给蜂蜜及其制品；1 岁后也不以蜂蜜作为日常糖源。',
    evidence: 'guideline',
    sourceId: 'CNS-7-24',
    sourceLocator: '1 岁内避免蜂蜜',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'm-overheat',
    domain: 'newborn',
    kind: 'myth',
    title: '捂热出汗才是睡得香？',
    summary: '过热是睡眠相关婴儿死亡的独立风险因素，“手脚凉”不是判断冷热的可靠依据。',
    claim: '多盖一层、戴帽子睡，出汗了才说明暖和、睡得踏实',
    whyWrong: '婴儿散热能力有限，包裹过厚与蒙头睡会使核心温度升高，风险随过热程度上升；出汗恰恰是过热的信号，不是睡得香的标志。',
    correct: '摸后颈判断冷热（温热干燥为适度）；用睡袋替代厚被，不戴帽子睡觉，房间保持通风不过热。',
    evidence: 'guideline',
    sourceId: 'AAP-SLEEP-2022',
    sourceLocator: 'Avoid overheating; no hats during sleep',
    reviewedAt: REVIEWED_AT,
  },
  {
    id: 'm-egg-yolk',
    domain: 'nutrition',
    kind: 'myth',
    title: '蛋黄补铁最靠谱？',
    summary: '蛋黄含铁但绝对量有限、吸收率不高，不能作为补铁主力。',
    claim: '四个月加蛋黄，补铁又补脑',
    whyWrong: '蛋黄铁含量约每 100g 数毫克，一次实际摄入量很小，且卵黄高磷蛋白会抑制铁吸收；靠蛋黄“补够铁”在数学上不成立。',
    correct: '首选强化铁婴儿米粉、红肉泥、肝泥等富铁且吸收率高的食物；6 月龄后按儿保建议评估是否需铁剂。',
    evidence: 'guideline',
    sourceId: 'CNS-7-24',
    sourceLocator: '首选富铁泥糊状食物',
    reviewedAt: REVIEWED_AT,
  },
];

export function itemsOf(domain?: Domain): KnowledgeItem[] {
  return domain ? KNOWLEDGE.filter((k) => k.domain === domain) : KNOWLEDGE;
}

/** 演示用：把“待复核”条目的到期日提前，便于界面展示复核提醒 */
export function overdueDemo(): string {
  return addDays(REVIEWED_AT, -400);
}
