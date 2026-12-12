import { dateOfGA } from './gestation';
import { diffDays, type YMD } from './date';

export type NodeState = 'done' | 'active' | 'upcoming' | 'overdue';

export interface CheckNode {
  id: string;
  name: string;
  /** [周, 天] */
  startAt: [number, number];
  endAt: [number, number];
  items?: string[];
  note?: string;
  /** 检查前准备：预约时最需要提前知道的一句话（空腹 / 憋尿 / 带报告） */
  prep?: string;
  sourceId: string;
  knowledgeId?: string;
  /** 单个时间点（如“41 周警戒”）而非窗口 */
  point?: boolean;
}

export interface ScheduledNode extends CheckNode {
  start: YMD;
  end: YMD;
  state: NodeState;
  /** 距窗口开始的天数（负=已开始） */
  daysToStart: number;
  daysToEnd: number;
}

/**
 * 标准产检节点。完全对应方案第二节 A 条，逐条挂 sourceId。
 * 注意：这是“通用程序”，个体化加减项以产检医生医嘱为准。
 */
export const CHECK_NODES: CheckNode[] = [
  {
    id: 'booking',
    name: '建册与首次产检',
    startAt: [6, 0],
    endAt: [13, 6],
    prep: '空腹 8 小时（尽量约上午），带身份证与既往报告；部分项目需憋尿，到院先问导诊。',
    items: ['建档建册', '血常规、尿常规', '血型（ABO+Rh）', '肝肾功能', '空腹血糖', '乙肝/梅毒/HIV 筛查', '心电图'],
    note: '空腹项目较多，建议上午空腹前往；携带身份证与既往报告。',
    sourceId: 'CMA-2018',
  },
  {
    id: 'nt',
    name: 'NT 超声（颈项透明层）',
    startAt: [11, 0],
    endAt: [13, 6],
    prep: '不需要空腹，可正常吃早饭；不需要憋尿。约在 12-13 周更稳，太早可能因胎儿偏小测不出。',
    items: ['NT 测量', '早孕期结构筛查'],
    note: '最佳窗口 11⁺⁰–13⁺⁶ 周；超过 14 周颈项透明层生理性消失，无法补测。',
    sourceId: 'CMA-2018',
    knowledgeId: 'k-nt-window',
  },
  {
    id: 'aneuploidy',
    name: '唐筛 / 无创 DNA（NIPT）/ 产前诊断',
    startAt: [14, 0],
    endAt: [19, 6],
    prep: '血清学筛查需空腹；做 NIPT 不需要空腹。抽血前先确认这次做的是哪一种。',
    items: ['中期血清学筛查', '或 NIPT', '高龄/高危者按医嘱行产前诊断'],
    note: '三选一，按年龄、既往史与医生建议决定，不存在“越贵越好”。',
    sourceId: 'CMA-2018',
  },
  {
    id: 'anomaly-scan',
    name: '系统超声（大排畸）',
    startAt: [20, 0],
    endAt: [24, 6],
    prep: '不需要空腹，也不需憋尿；穿分体衣，检查可能持续 20-40 分钟。',
    items: ['胎儿系统结构筛查', '胎盘、羊水评估'],
    note: '无需空腹、无需憋尿；热门医院需提前预约，建议 18 周前锁定档期。',
    sourceId: 'CMA-2018',
  },
  {
    id: 'ogtt',
    name: '75g OGTT 糖耐量筛查',
    startAt: [24, 0],
    endAt: [28, 6],
    prep: '前一晚 22:00 后禁食（可少量饮水），带水杯；抽完最后一次血再吃东西，中途不要走动。',
    items: ['空腹血糖', '服糖后 1 小时', '服糖后 2 小时'],
    note: '前一晚 22:00 后禁食（可少量饮水）；三次采血期间静坐、不吸烟、不剧烈走动。',
    sourceId: 'CMA-2018',
    knowledgeId: 'k-ogtt-threshold',
  },
  {
    id: 'growth-scan',
    name: '小排畸超声（生长评估）',
    startAt: [28, 0],
    endAt: [32, 0],
    prep: '不需要空腹；如果同时要查宫颈长度，需提前排空膀胱，到院后按超声科要求。',
    items: ['胎儿生长发育', '胎盘位置与成熟度', '羊水量'],
    sourceId: 'CMA-2018',
  },
  {
    id: 'biweekly',
    name: '每 2 周产检',
    startAt: [28, 0],
    endAt: [36, 6],
    prep: '留尿样后再测血压；把在家的血压、体重记录一并带来。',
    items: ['血压、体重、宫高腹围', '尿蛋白', '胎心'],
    sourceId: 'CMA-2018',
  },
  {
    id: 'kick-count',
    name: '每日自数胎动',
    startAt: [28, 0],
    endAt: [41, 6],
    prep: '不需要来医院：每天固定时段静卧计数，记下用时与次数即可。',
    items: ['固定时段计数', '记录到胎动明显减少即就诊'],
    note: '从 28 周起每日进行；本工作台会在该日起自动打开胎动计数器提醒。',
    sourceId: 'CMA-2018',
    knowledgeId: 'k-fetal-movement',
  },
  {
    id: 'nst',
    name: '胎心监护（NST）',
    startAt: [32, 0],
    endAt: [41, 6],
    prep: '吃点东西再来，别空腹；宝宝活动时更容易一次通过，久坐不动可能要延长监护时间。',
    items: ['无应激试验', '按医嘱频次复查'],
    sourceId: 'CMA-2018',
  },
  {
    id: 'gbs',
    name: 'GBS 筛查（B 族链球菌）',
    startAt: [35, 0],
    endAt: [37, 6],
    prep: '不需要空腹；取样前不要自行冲洗阴道或使用栓剂，否则培养结果不可靠。',
    items: ['阴道下段 + 直肠拭子培养'],
    note: '是否开展以分娩医院常规为准。',
    sourceId: 'CMA-2018',
  },
  {
    id: 'weekly',
    name: '每周产检',
    startAt: [37, 0],
    endAt: [41, 0],
    prep: '留尿样、测血压、做胎心监护，一次流程约 2 小时，预留时间。',
    items: ['胎心监护', '宫颈与分娩准备评估'],
    sourceId: 'CMA-2018',
  },
  {
    id: 'mode-eval',
    name: '分娩方式评估',
    startAt: [37, 0],
    endAt: [38, 6],
    prep: '带既往所有超声报告与手术记录（尤其剖宫产史），评估分娩方式要用到。',
    items: ['骨盆与胎儿大小评估', '瘢痕子宫/胎位等个体因素'],
    sourceId: 'CMA-2018',
  },
  {
    id: 'post-term',
    name: '过期妊娠警戒（≥41 周）',
    startAt: [41, 0],
    endAt: [41, 0],
    prep: '不需要预约准备：满 41 周当天直接到产科就诊评估，不要等下一次门诊。',
    items: ['立即就诊评估', '加强胎儿监护'],
    note: '满 41 周即属过期妊娠范畴，需及时就诊，不自行等待。',
    sourceId: 'CMA-2018',
    point: true,
  },
];

/** 节点 id → 中文名。时间轴的事件流里存的是 id，回显时要换成名字。 */
export function nodeName(id: string): string {
  const hit = CHECK_NODES.filter(function (n) {
    return n.id === id;
  })[0];
  return hit ? hit.name : id;
}

export function scheduleNodes(edd: YMD, today: YMD, doneIds: string[] = [], custom: CheckNode[] = []): ScheduledNode[] {
  const all = custom.concat(CHECK_NODES);
  return all
    .map((n) => {
      const start = dateOfGA(edd, n.startAt[0], n.startAt[1]);
      const end = dateOfGA(edd, n.endAt[0], n.endAt[1]);
      const done = doneIds.indexOf(n.id) >= 0;
      const daysToStart = diffDays(today, start);
      const daysToEnd = diffDays(today, end);
      let state: NodeState;
      if (done) state = 'done';
      else if (daysToEnd < 0) state = 'overdue';
      else if (daysToStart <= 0) state = 'active';
      else state = 'upcoming';
      return { ...n, start, end, state, daysToStart, daysToEnd };
    })
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

/** 下一个待办：优先级 = 进行中 > 已逾期 > 最近即将开始 */
export function nextNode(nodes: ScheduledNode[]): ScheduledNode | undefined {  const active = nodes.filter((n) => n.state === 'active');
  if (active.length) return active[0];
  const overdue = nodes.filter((n) => n.state === 'overdue');
  if (overdue.length) return overdue[0];
  return nodes.filter((n) => n.state === 'upcoming')[0];
}

export function stateLabel(state: NodeState): string {
  return state === 'done' ? '已完成' : state === 'active' ? '进行中' : state === 'overdue' ? '已逾期' : '未开始';
}
