/**
 * 孕期关键指标参考表。
 *
 * 为什么单独成表，而不是散在知识库里：
 *  - 知识库回答「为什么」，指标表回答「这个数算不算高」。产检当天的真实场景是手里
 *    捏着一张报告单，需要的是「参考范围 / 危险线 / 下一步做什么」三件事连在一起，
 *    而不是一篇科普。原来这三件事分散在 5 篇知识条目和若干节点备注里。
 *  - 每条都挂 sourceId，且只写有公认切点的数字。没有公认切点的项（宫高绝对值、
 *    胎动次数）只写判读方法，不给假精确的范围 —— 与知识库同一套口径。
 *
 * 与产检节点的关系：`nodes` 记录「这项指标在哪几次产检里查」。
 * 时间轴节点 → 指标参考 的跳转就靠它反查，指标 → 节点只做文字提示，不做反向跳转
 * （节点详情是一个弹层，深链进去再回来会丢失上下文）。
 */

export type MetricGroup = 'bp' | 'weight' | 'blood' | 'urine' | 'scan' | 'monitor';

/** 本表的核对日：界面上「数据从哪来」显示的就是这个日期 */
export const METRICS_CHECKED_AT = '2026-12-09';

export const METRIC_GROUPS: [MetricGroup | 'all', string][] = [
  ['all', '全部'],
  ['bp', '血压'],
  ['weight', '体重'],
  ['blood', '血糖'],
  ['urine', '尿液'],
  ['scan', '超声'],
  ['monitor', '胎心 · 胎动'],
];

export interface MetricRow {
  label: string;
  value: string;
  unit?: string;
  note?: string;
}

export interface MetricRef {
  id: string;
  group: MetricGroup;
  name: string;
  /** 一句话结论，显示在标题下 */
  headline: string;
  /** 主参考值；分项写在 rows 里时这里留空 */
  value?: string;
  unit?: string;
  rows?: MetricRow[];
  /** 高了意味着什么 */
  high?: string;
  /** 低了意味着什么 */
  low?: string;
  /** 判读方法与常见误区 */
  note?: string;
  /** 什么时候开始看（孕周口径） */
  from?: string;
  sourceId: string;
  knowledgeId?: string;
  nodes: string[];
}

export const METRICS: MetricRef[] = [
  {
    id: 'm-bp',
    group: 'bp',
    name: '血压',
    headline: '两次达到 140/90 mmHg 才算异常，但「正常」不等于 120/80 以上可以不管。',
    value: '< 140 / 90',
    unit: 'mmHg',
    rows: [
      { label: '理想', value: '< 120 / 80', unit: 'mmHg' },
      { label: '正常高值', value: '120–139 / 80–89', unit: 'mmHg', note: '不是病，但每次产检都要测' },
      { label: '异常（需评估）', value: '≥ 140 / 90', unit: 'mmHg', note: '间隔 4 小时以上复测仍高即成立' },
      { label: '重度范围', value: '≥ 160 / 110', unit: 'mmHg', note: '立即就医，不居家观察' },
    ],
    high: '血压升高伴头痛、视物模糊、上腹不适、水肿明显加重 → 按子痫前期处理，当天就诊。',
    note: '居家测量先安静坐 5 分钟，袖带与心脏同高；单次偏高可以复测一次，但不要「测到正常为止」。',
    from: '建册起每次产检',
    sourceId: 'ACOG-210',
    knowledgeId: 'k-bp-threshold',
    nodes: ['booking', 'biweekly', 'weekly', 'nst'],
  },
  {
    id: 'm-weight',
    group: 'weight',
    name: '体重增长',
    headline: '目标不是一个固定公斤数，而是按孕前 BMI 分层的一条区间。',
    rows: [
      { label: '孕前低体重（BMI < 18.5）', value: '12.5–18.0', unit: 'kg', note: '全孕期总增重' },
      { label: '孕前正常（18.5–24.9）', value: '11.5–16.0', unit: 'kg' },
      { label: '孕前超重（25.0–29.9）', value: '7.0–11.5', unit: 'kg' },
      { label: '孕前肥胖（≥ 30.0）', value: '5.0–9.0', unit: 'kg' },
    ],
    high: '一周涨 1 kg 以上、或短期水肿明显加重，要排除水钠潴留而不是「吃多了」。',
    low: '孕中晚期体重不增或下降，需评估摄入与胎儿生长，不要当成「控制得好」。',
    note: '孕早期（前 12 周）总增重通常只有 0.5–2 kg，孕吐期间掉秤也常见；上表的区间主要看孕中晚期的走向，不看单次称重。',
    from: '建册起每次产检',
    sourceId: 'IOM-2009',
    nodes: ['booking', 'biweekly', 'weekly'],
  },
  {
    id: 'm-ogtt',
    group: 'blood',
    name: '75g OGTT 三点血糖',
    headline: '三个时点任一项达到切点即诊断妊娠期糖尿病，不是「三项都高才算」。',
    rows: [
      { label: '空腹', value: '< 5.1', unit: 'mmol/L', note: '≥ 5.1 即异常' },
      { label: '服糖后 1 小时', value: '< 10.0', unit: 'mmol/L', note: '≥ 10.0 即异常' },
      { label: '服糖后 2 小时', value: '< 8.5', unit: 'mmol/L', note: '≥ 8.5 即异常' },
    ],
    high: '任一项达到切点即成立 GDM，由产科与营养科共同管理；多数靠饮食与运动即可控制。',
    note: '前一晚 22:00 后禁食，可少量饮水；三次采血期间静坐、不爬楼、不吸烟，否则结果不可判读。',
    from: '24–28 周',
    sourceId: 'WHO-GDM-2013',
    knowledgeId: 'k-ogtt-threshold',
    nodes: ['ogtt'],
  },
  {
    id: 'm-urine',
    group: 'urine',
    name: '尿蛋白',
    headline: '报告单上的「-」才是阴性；出现「±」或「+」要结合血压一起看。',
    value: '阴性（-）',
    rows: [
      { label: '阴性', value: '-', note: '正常' },
      { label: '弱阳性', value: '±', note: '常见于取样污染或分泌物，需清洁后复测' },
      { label: '阳性', value: '+ 及以上', note: '伴血压 ≥140/90 时按子痫前期评估' },
    ],
    high: '尿蛋白阳性 + 血压升高 + 水肿/头痛，三者出现任意两条就不要等下次产检。',
    note: '留取中段尿、避开分泌物，结果的假阳性率会明显下降；一次「±」不等于肾脏有问题。',
    from: '建册起每次产检',
    sourceId: 'CMA-2018',
    nodes: ['booking', 'biweekly', 'weekly'],
  },
  {
    id: 'm-nt',
    group: 'scan',
    name: 'NT 厚度（颈项透明层）',
    headline: 'NT 只在 11⁺⁰–13⁺⁶ 周可测，超过 14 周生理性消失，没有补测这一说。',
    value: '≤ 2.5',
    unit: 'mm',
    rows: [
      { label: '常用参考', value: '≤ 2.5', unit: 'mm' },
      { label: '灰区', value: '2.5–3.0', unit: 'mm', note: '结合血清学筛查与年龄综合判断' },
      { label: '增厚', value: '≥ 3.0', unit: 'mm', note: '建议产前诊断咨询，不等于胎儿异常' },
    ],
    high: 'NT 增厚是「需要进一步检查」的信号，不是诊断结论；后续以无创 DNA 或产前诊断结果为准。',
    note: '不同医院采用的切点与判读方式略有差异，以出具报告医院的参考范围为准；本表只用于理解报告，不替代判读。',
    from: '11⁺⁰–13⁺⁶ 周',
    sourceId: 'CMA-2018',
    knowledgeId: 'k-nt-window',
    nodes: ['nt'],
  },
  {
    id: 'm-afi',
    group: 'scan',
    name: '羊水指数（AFI）',
    headline: 'AFI 是一个区间指标，偏多偏少都要结合孕周与胎儿情况判断。',
    value: '5 – 25',
    unit: 'cm',
    rows: [
      { label: '过少', value: '< 5', unit: 'cm', note: '需评估胎儿与胎盘功能' },
      { label: '正常范围', value: '5 – 25', unit: 'cm' },
      { label: '过多', value: '> 25', unit: 'cm', note: '需排除血糖异常与结构因素' },
    ],
    note: 'AFI 受测量切面与胎儿体位影响，同一天不同医生测出的数值可以差 2–3 cm，单次轻度偏离通常复查即可。',
    from: '大排畸起每次超声',
    sourceId: 'CMA-2018',
    nodes: ['anomaly-scan', 'growth-scan'],
  },
  {
    id: 'm-fhr',
    group: 'monitor',
    name: '胎心率',
    headline: '110–160 次/分是基线范围，看的是「基线 + 变异 + 加速」，不是单看一个数。',
    value: '110 – 160',
    unit: '次/分',
    rows: [
      { label: '过缓', value: '< 110', unit: '次/分', note: '持续 10 分钟以上需处理' },
      { label: '正常基线', value: '110 – 160', unit: '次/分' },
      { label: '过速', value: '> 160', unit: '次/分', note: '需排除母体发热、感染、药物因素' },
    ],
    note: '家用胎心仪听到的瞬时数值不能替代胎心监护（NST）。数到 150 就安心、数到 165 就恐慌，都是误读。',
    from: '32 周起（按医嘱）',
    sourceId: 'CMA-2018',
    nodes: ['nst', 'biweekly', 'weekly'],
  },
  {
    id: 'm-fm',
    group: 'monitor',
    name: '胎动',
    headline: '不设统一数字，比的是「和你自己的平时比是否明显减少」。',
    note: '胎动的绝对次数个体差异极大：有人一小时 3 次，有人 20 次，都在正常范围。本工具因此不写「12 小时少于 10 次」这类统一门槛，只要求形成自己的基线。',
    high: '突然异常频繁后转为明显减少，同样按「减少」处理，不要因为「刚才动得厉害」而放心。',
    low: '某时段明显少于平日、或长时间无胎动 → 当天就诊，不等到第二天，也不靠喝糖水、爬楼「刺激后再观察」。',
    from: '28 周起每日',
    sourceId: 'CMA-2018',
    knowledgeId: 'k-fetal-movement',
    nodes: ['kick-count'],
  },
  {
    id: 'm-fundus',
    group: 'monitor',
    name: '宫高',
    headline: '20–34 周之间，宫高（cm）大致等于孕周，允许 ±2 的偏差。',
    value: '≈ 孕周 ± 2',
    unit: 'cm',
    rows: [
      { label: '20–34 周', value: '宫高 ≈ 孕周 ± 2', unit: 'cm', note: '例：28 周时 26–30 cm' },
      { label: '34 周之后', value: '增长放缓', note: '不再套用「等于孕周」的规律' },
    ],
    note: '宫高受孕妇体型、胎位、羊水量影响很大，单次偏离 1–2 cm 常见；连续两次偏低或偏高才需要进一步评估（超声估重）。',
    from: '20 周起每次产检',
    sourceId: 'CMA-2018',
    nodes: ['biweekly', 'weekly', 'growth-scan'],
  },
  {
    id: 'm-gbs',
    group: 'urine',
    name: 'GBS（B 族链球菌）筛查',
    headline: '35–37 周取阴道下段与直肠拭子，结果阴性者 5 周内有效。',
    value: '阴性',
    rows: [
      { label: '阴性', value: '-', note: '临产后按常规处理' },
      { label: '阳性', value: '+', note: '不是疾病，临产后预防性使用抗生素即可' },
    ],
    high: '阳性不代表要提前剖宫产，也不代表宝宝一定会感染；规范做法是临产后静脉使用抗生素预防。',
    note: '是否开展这项筛查以分娩医院常规为准；部分医院对所有孕妇筛查，部分只对高危者筛查。',
    from: '35–37 周',
    sourceId: 'CMA-2018',
    nodes: ['gbs'],
  },
];

/** 某个产检节点关联的指标 */
export function metricsOfNode(nodeId: string): MetricRef[] {
  return METRICS.filter(function (m) {
    return m.nodes.indexOf(nodeId) >= 0;
  });
}

export function groupLabel(g: MetricGroup): string {
  const hit = METRIC_GROUPS.filter(function (p) {
    return p[0] === g;
  })[0];
  return hit ? hit[1] : '其他';
}

/** 该节点在指标表里有没有对应项 —— 决定节点详情里「指标参考」是否可点 */
export function hasMetrics(nodeId: string): boolean {
  return metricsOfNode(nodeId).length > 0;
}
