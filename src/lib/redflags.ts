import { getSource } from '../knowledge/sources';

export type RedFlagDomain = 'pregnancy' | 'newborn' | 'infant';

export interface RedFlagRule {
  id: string;
  domain: RedFlagDomain;
  label: string;
  detail: string;
  action: '立即就医' | '呼叫急救' | '当日就诊';
  /**
   * 依据来源。留空 = 只有临床共识、不存在单一指南原文（例如「持续尖叫」）。
   * 空着比硬塞一条不相干的来源诚实 —— 原先 10 条婴儿红线全指 AAP-SLEEP-2022（安全睡眠），
   * 抽搐、误食异物跟睡眠环境没有关系。
   */
  sourceId?: string;
  /** 该来源里的具体位置 */
  locator?: string;
  evidence: 'guideline' | 'consensus';
  /** 口径说明：为什么这条是共识级 */
  note?: string;
}

export const RED_FLAGS: RedFlagRule[] = [
  // ---------- 孕期 ----------
  {
    id: 'rf-bleeding',
    domain: 'pregnancy',
    label: '阴道出血',
    detail: '任何孕周的阴道出血，无论量多少、是否伴腹痛，都不自行观察等待。',
    action: '立即就医',
    sourceId: 'ACOG-210',
    locator: 'Prenatal care：需立即评估的产科症状',
    evidence: 'guideline',
  },
  {
    id: 'rf-fluid',
    domain: 'pregnancy',
    label: '流液（疑破水）',
    detail: '不受控制的阴道流液、内裤持续潮湿，尤其伴宫缩或发热。',
    action: '立即就医',
    sourceId: 'ACOG-210',
    locator: 'Prenatal care：需立即评估的产科症状',
    evidence: 'guideline',
  },
  {
    id: 'rf-fetal-movement',
    domain: 'pregnancy',
    label: '胎动明显减少或消失',
    detail: '与自己平日规律相比明显减少；不要靠甜食或活动「刺激」后继续在家等。',
    action: '立即就医',
    sourceId: 'CMA-2018',
    locator: '孕期保健：胎动监测与就诊指征',
    evidence: 'guideline',
  },
  {
    id: 'rf-contraction',
    domain: 'pregnancy',
    label: '持续腹痛/规律宫缩（未足月）',
    detail: '未到 37 周出现规律且逐渐增强的宫缩，或持续腹痛不缓解。',
    action: '立即就医',
    sourceId: 'ACOG-210',
    locator: 'Prenatal care：早产相关症状的评估',
    evidence: 'guideline',
  },
  {
    id: 'rf-bp',
    domain: 'pregnancy',
    label: '血压 ≥140/90 mmHg',
    detail: '安静休息后复测仍达到；伴头痛、视物模糊、上腹痛时风险更高。',
    action: '当日就诊',
    sourceId: 'CMA-2018',
    locator: '子痫前期：血压阈值 140/90 mmHg 与复测要求',
    evidence: 'guideline',
  },
  {
    id: 'rf-headache',
    domain: 'pregnancy',
    label: '剧烈头痛 / 视物模糊',
    detail: '突发且程度重，或伴恶心呕吐、上腹不适、明显水肿。',
    action: '立即就医',
    sourceId: 'CMA-2018',
    locator: '子痫前期的严重表现（头痛、视物模糊、上腹不适）',
    evidence: 'guideline',
  },
  {
    id: 'rf-vomit',
    domain: 'pregnancy',
    label: '持续呕吐',
    detail: '无法进食进水、尿量明显减少、体重下降，需排除妊娠剧吐。',
    action: '当日就诊',
    sourceId: 'ACOG-210',
    locator: 'Prenatal care：恶心呕吐的评估与补液指征',
    evidence: 'guideline',
  },

  // ---------- 新生儿 ----------
  {
    id: 'rf-breath',
    domain: 'newborn',
    label: '口鼻青紫或呼吸暂停',
    detail: '出现发绀、呼吸暂停、喘息样呼吸、明显三凹征。',
    action: '呼叫急救',
    sourceId: 'NRC-2016',
    locator: '初步复苏流程：评价呼吸与心率（呼吸暂停、发绀的识别）',
    evidence: 'guideline',
  },
  {
    id: 'rf-seizure',
    domain: 'newborn',
    label: '抽搐',
    detail: '肢体节律性抽动、双眼凝视、意识丧失，无论持续多久。',
    action: '呼叫急救',
    sourceId: 'WHO-PNC-2022',
    locator: '新生儿危险征象（danger signs）：惊厥',
    evidence: 'guideline',
  },
  {
    id: 'rf-feeding',
    domain: 'newborn',
    label: '拒奶 / 嗜睡',
    detail: '叫不醒、吸吮无力、拒奶超过一个喂养周期、尿布明显减少。',
    action: '立即就医',
    sourceId: 'WHO-PNC-2022',
    locator: '新生儿危险征象（danger signs）：喂养困难、嗜睡',
    evidence: 'guideline',
  },
  {
    id: 'rf-jaundice-newborn',
    domain: 'newborn',
    label: '黄疸 24 小时内出现，或蔓延至手心脚心',
    detail: '出生第一天就黄、黄到手心脚心、大便发白、精神反应差 —— 任一条都当天就诊，不要等复查。',
    action: '立即就医',
    sourceId: 'AAP-HYPERBIL-2022',
    locator: '光疗与换血阈值（按胎龄与小时龄）、神经毒性危险因素、出院后随访',
    evidence: 'guideline',
  },

  // ---------- 婴儿 ----------
  {
    id: 'rf-fever',
    domain: 'infant',
    label: '3 月龄内发热 ≥38℃',
    detail: '腋温达到 38℃ 及以上，不要先喂退烧药观察 —— 这个月龄的发热按急症处理。',
    action: '立即就医',
    sourceId: 'WHO-PNC-2022',
    locator: '新生儿危险征象（danger signs）：发热',
    evidence: 'guideline',
    note: '「3 月龄内」这条月龄界限来自儿科临床通行处置，WHO 原文只把发热列为危险征象、未给月龄切点。',
  },
  {
    id: 'rf-cry',
    domain: 'infant',
    label: '持续尖叫',
    detail: '高调、尖锐、与平时哭声不同且难以安抚。',
    action: '立即就医',
    evidence: 'consensus',
    note: '属儿科急症识别要点（高调尖叫常见于颅内病变、肠套叠等），没有单一指南原文可引，故不挂来源。',
  },
  {
    id: 'rf-mottle',
    domain: 'infant',
    label: '皮肤花斑',
    detail: '皮肤大理石样花纹、苍白或发灰，伴肢端冰凉。',
    action: '立即就医',
    evidence: 'consensus',
    note: '属休克/严重感染的床旁识别要点（共识级），无单一指南原文可引。',
  },
  {
    id: 'rf-jaundice',
    domain: 'infant',
    label: '黄疸迅速加重或蔓延至四肢',
    detail: '24 小时内出现、手心脚心发黄、大便陶土色、精神反应差。',
    action: '当日就诊',
    sourceId: 'AAP-HYPERBIL-2022',
    locator: '光疗与换血阈值（按胎龄与小时龄）、神经毒性危险因素',
    evidence: 'guideline',
  },
  {
    id: 'rf-foreign',
    domain: 'infant',
    label: '误食异物',
    detail: '尤其电池、磁铁、尖锐物、纽扣；不要自行催吐或用手抠。',
    action: '呼叫急救',
    evidence: 'consensus',
    note: '处置要点（不催吐、不手抠）属儿科急救通行做法；纽扣电池与磁铁须急诊取出，这一点各来源一致。',
  },
  {
    id: 'rf-cough',
    domain: 'infant',
    label: '严重呛咳 / 呼吸困难',
    detail: '呛咳后持续喘息、声音嘶哑、口唇发绀、无法安抚。',
    action: '呼叫急救',
    sourceId: 'NRC-2016',
    locator: '初步复苏流程：摆正体位、清理气道、评价呼吸',
    evidence: 'guideline',
  },
];

export function flagsOf(domain: RedFlagDomain): RedFlagRule[] {
  // 新生儿与婴儿共用一套婴儿红线，保持入口一致
  if (domain === 'infant') return RED_FLAGS.filter((r) => r.domain === 'infant' || r.domain === 'newborn');
  return RED_FLAGS.filter((r) => r.domain === domain);
}

export function ruleSource(id: string) {
  const rule = RED_FLAGS.find((r) => r.id === id);
  if (!rule || !rule.sourceId) return undefined;
  return getSource(rule.sourceId);
}
