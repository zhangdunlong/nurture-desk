/**
 * 权威来源注册表。
 * status:
 *  - verified：链接与版本已核对（checkedAt 为实际核对日）
 *  - pending ：条目内容已按原文摘录，但链接/版本仍需二次核对 → 界面显示「链接待复核」
 * 规则：pending 的来源不得作为「已定稿知识」对外引用，只能以灰标呈现。
 */
export type SourceStatus = 'verified' | 'pending';

export interface Source {
  id: string;
  org: string;
  doc: string;
  year: string;
  version?: string;
  url: string;
  /** 章节/条目标识，精确到可查 */
  locator?: string;
  status: SourceStatus;
  checkedAt: string;
  note?: string;
}

export const SOURCES: Source[] = [
  {
    id: 'CMA-2018',
    org: '中华医学会妇产科学分会产科学组',
    doc: '孕前和孕期保健指南（2018）',
    year: '2018',
    version: '中华妇产科杂志 2018 年第 53 卷第 1 期',
    url: 'https://rs.yiigle.com/',
    locator: '产前检查孕周与项目表',
    status: 'pending',
    checkedAt: '2026-12-06',
    note: '期刊库需检索篇名；链接与页码待复核。',
  },
  {
    id: 'NRC-2016',
    org: '中国新生儿复苏项目专家组',
    doc: '中国新生儿复苏指南（2016 年修订版）',
    year: '2016',
    version: '中华儿科杂志 2016 年第 54 卷',
    url: '',
    locator: '初步复苏流程：保暖 → 摆正体位、必要时清理气道 → 擦干、刺激、重新摆正头部 → 评价呼吸与心率',
    status: 'pending',
    checkedAt: '2026-12-07',
    note: '原文收录于中华医学期刊网，需按篇名检索；本站只引用「初步复苏」这一步的顺序，不含用药与按压通气的具体参数。',
  },
  {
    id: 'ACOG-210',
    org: '美国妇产科医师学会（ACOG）',
    doc: 'Practice Bulletin No. 210: Prenatal Care',
    year: '2019',
    url: 'https://www.acog.org/clinical/clinical-guidance/practice-bulletin',
    locator: 'Prenatal care schedule',
    status: 'pending',
    checkedAt: '2026-12-07',
    note: '2026-12-07 实测：原文章页已被 ACOG 改版重定向到 /clinical/，只得改指 Practice Bulletin 栏目列表，进站后按标题检索本篇。',
  },
  {
    id: 'IOM-2009',
    org: '美国医学研究所（IOM）',
    doc: 'Weight Gain During Pregnancy: Reexamining the Guidelines',
    year: '2009',
    version: 'Institute of Medicine, National Academies Press',
    url: 'https://nap.nationalacademies.org/catalog/12584/weight-gain-during-pregnancy-reexamining-the-guidelines',
    locator: 'Table 2-1：按孕前 BMI 分层的全孕期推荐增重区间',
    status: 'pending',
    checkedAt: '2026-12-09',
    note: '只引用分层推荐增重区间。中国的《中国妇女妊娠期体重监测与评价》给出的区间与 IOM 略有差异（整体偏窄），具体目标以产检医生按本院口径给出的为准。',
  },
  {
    id: 'WHO-ANC-2016',
    org: '世界卫生组织（WHO）',
    doc: 'WHO recommendations on antenatal care for a positive pregnancy experience',
    year: '2016',
    url: 'https://www.who.int/publications/i/item/9789241549912',
    status: 'pending',
    checkedAt: '2026-12-06',
  },
  {
    id: 'WHO-GDM-2013',
    org: '世界卫生组织（WHO）',
    doc: 'Diagnostic criteria and classification of hyperglycaemia first detected in pregnancy',
    year: '2013',
    url: 'https://www.who.int/publications/i/item/9789241548731',
    locator: 'Table: diagnostic thresholds for GDM',
    status: 'pending',
    checkedAt: '2026-12-06',
  },
  {
    id: 'WHO-GROWTH',
    org: '世界卫生组织（WHO）',
    doc: 'WHO Child Growth Standards（0–5 岁）',
    year: '2006',
    url: 'https://www.who.int/tools/child-growth-standards',
    status: 'pending',
    checkedAt: '2026-12-06',
  },

  // ---------- 婴儿喂养与成长（/growth） ----------
  {
    id: 'WS-423-2022',
    org: '国家卫生健康委员会',
    doc: '7 岁以下儿童生长标准（WS/T 423—2022）',
    year: '2022',
    url: '',
    locator: '年龄别体重、年龄别身长/身高、年龄别头围的百分位与标准差表',
    status: 'pending',
    checkedAt: '2026-12-06',
    note: '卫生行业标准，正文须在卫健委标准库检索原文；本工具未逐格抄录其百分位表，因此不做百分位计算，只引用判读原则。',
  },
  {
    id: 'NHC-EARLY',
    org: '国家卫生健康委员会',
    doc: '婴幼儿早期发展服务指南（试行）及配套《3 岁以下婴幼儿心理行为发育标志自评表》',
    year: '2023（待核）',
    url: '',
    locator: '3—36 月龄心理行为发育标志（大运动 / 精细动作 / 语言 / 认知 / 社会交往）与预警征象；0—3 岁不宜接触视屏类产品',
    status: 'pending',
    checkedAt: '2026-12-06',
    note: '本模块只引用发育标志条目与「几项未出现→怎么办」的判读原则，不引用具体筛查阈值；文号与原文链接待核。',
  },
  {
    id: 'AAP-SLEEP-2022',
    org: '美国儿科学会（AAP）',
    doc: 'Sleep-Related Infant Deaths: Updated 2022 Recommendations for Reducing Infant Deaths in the Sleep Environment',
    year: '2022',
    version: 'Pediatrics 2022;150(1):e2022057990',
    url: 'https://doi.org/10.1542/peds.2022-057990',
    locator: 'Recommendations 1–19（安全睡眠环境）',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: 'DOI 直链，版本与年份可自证。',
  },
  {
    id: 'CNS-7-24',
    org: '中国营养学会',
    doc: '7–24 月龄婴幼儿喂养指南',
    year: '2022',
    version: '《中国居民膳食指南（2022）》配套指南',
    url: 'https://www.cnsoc.org/',
    locator: '辅食添加原则与食物转换',
    status: 'pending',
    checkedAt: '2026-12-06',
    note: '需在中国营养学会官网核对发布版本年份与原文条目号。',
  },
  {
    id: 'NHC-EPI-2025',
    org: '国家疾病预防控制局',
    doc: '国家免疫规划疫苗儿童免疫程序及说明（2025 年版）',
    year: '2025',
    url: 'https://www.chinacdc.cn/',
    locator: '免疫程序表',
    status: 'pending',
    checkedAt: '2026-12-06',
    note: '2025 版程序与 HPV 纳入政策须以官方原文逐条核对后定稿。',
  },

  // ---------- 产褥期膳食（月子餐模块） ----------
  {
    id: 'CNS-LACT-2022',
    org: '中国营养学会',
    doc: '哺乳期妇女膳食指南（2022）',
    year: '2022',
    version: '《中国居民膳食指南（2022）》分人群指南',
    url: 'https://www.chinanutri.cn/xxzy/xxzycbcl/202210/P020221013498346394063.pdf',
    locator: '哺乳期妇女膳食指南·核心推荐（产褥期食物多样不过量；增加优质蛋白与海产品；多喝汤和水，忌烟酒）',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: '核心推荐取自中国营养学会《中国居民平衡膳食宝塔(2022)》官方 PDF，原文可核。',
  },
  {
    id: 'CNS-DG-2022',
    org: '中国营养学会',
    doc: '中国居民膳食指南（2022）',
    year: '2022',
    version: '人民卫生出版社',
    url: 'https://www.cnsoc.org/bookpublica5/0522202019.html',
    locator: '平衡膳食八准则·核心推荐（每天 12 种以上食物、每周 25 种以上；蔬菜 300–500g、奶 300ml 以上）',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: '用于"食物多样"与每日食物量口径；哺乳期增量见 CNS-LACT-2022。',
  },

  // ---------- 新生儿喂养模块 ----------
  {
    id: 'CNS-0-6-2022',
    org: '中国营养学会',
    doc: '0~6 月龄婴儿母乳喂养指南（2022）',
    year: '2022',
    version: '《中国婴幼儿喂养指南（2022）》，2022-06-01 发布',
    url: 'https://www.cnsoc.org/chpolicy/2622002017.html',
    locator: '六条准则（1 母乳是最理想食物 / 2 生后 1 小时内开奶 / 3 回应式喂养 / 4 补充维生素 D、不需补钙 / 5 动摇母乳喂养须咨询医生 / 6 定期监测体格指标）',
    status: 'pending',
    checkedAt: '2026-12-06',
    note: '官网核心信息页为图片版；六条准则已用 2022-06-01 发布会实录（cnsoc.org/learnnews/2622002015.html）逐条核对。',
  },
  {
    id: 'CNS-0-6-2016',
    org: '中国营养学会',
    doc: '6 月龄内婴儿母乳喂养指南（2016）',
    year: '2016',
    version: '适用出生 1~180 天',
    url: 'https://www.cnsoc.org/acadconfn/70172120289.html',
    locator: '六条推荐条目及其关键推荐（体重下降 ≤7%、吸吮前不需消毒乳头、维生素 D 400IU、不需补钙、肌注维生素 K1 1mg、每天 8 次以上）',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: '官网全文页，关键推荐原文已逐条核对。',
  },
  {
    id: 'WHO-IYCF',
    org: '世界卫生组织（WHO）/ 联合国儿童基金会（UNICEF）',
    doc: 'Infant and young child feeding（fact sheet）',
    year: '2026',
    version: '页面更新 2026-08-04',
    url: 'https://www.who.int/news-room/fact-sheets/detail/infant-and-young-child-feeding',
    locator: 'Key facts：1 小时内开奶、6 个月纯母乳、持续至 2 岁或以上、除医学需要外不添加任何食物或饮品（包括水）',
    status: 'verified',
    checkedAt: '2026-12-06',
  },
  {
    id: 'WHO-IPC-2018',
    org: '世界卫生组织（WHO）',
    doc: 'WHO recommendations: intrapartum care for a positive childbirth experience',
    year: '2018',
    version: 'ISBN 978-92-4-155021-5，2018-02-07 发布',
    url: 'https://www.who.int/publications/i/item/9789241550215',
    locator: '分娩期照护建议（含母婴肌肤接触与早吸吮相关条目）',
    status: 'verified',
    checkedAt: '2026-12-06',
  },
  {
    id: 'AAP-BF-2022',
    org: '美国儿科学会（AAP）母乳喂养分会',
    doc: 'Policy Statement: Breastfeeding and the Use of Human Milk',
    year: '2022',
    version: 'Pediatrics 2022;150(1):e2022057988',
    url: 'https://doi.org/10.1542/peds.2022-057988',
    locator: 'Meek JY, Noble L. 政策声明正文（含体重下降、黄疸期继续母乳喂养、补充喂养指征）',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: 'DOI 直链；该声明自发布起 5 年后自动失效，需在 2027 年前复核。',
  },
  {
    id: 'AAP-HYPERBIL-2022',
    org: '美国儿科学会（AAP）',
    doc: 'Clinical Practice Guideline Revision: Management of Hyperbilirubinemia in the Newborn Infant 35 or More Weeks of Gestation',
    year: '2022',
    version: 'Pediatrics 2022;150(3):e2022058859',
    url: 'https://doi.org/10.1542/peds.2022-058859',
    locator: 'Kemper AR, et al. 光疗与换血阈值（按胎龄与小时龄）、神经毒性危险因素、出院后随访',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: '本工具只引用其"何时就医"的判断框架，不做阈值计算与分级诊断。',
  },
  {
    id: 'UTD-NB-ROUTINE',
    org: 'UpToDate',
    doc: 'Overview of the routine management of the healthy newborn infant',
    year: '2026',
    version: '主题更新 2026-04-21，文献综述至 2026-11',
    url: 'https://www.uptodate.com/contents/overview-of-the-routine-management-of-the-healthy-newborn-infant',
    locator: 'Routine care：体温、胎便排出时间、生理性体重下降与恢复、黄疸观察、首次洗澡时机',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: '订阅制，需机构账号；链接与更新日期已实测。',
  },
  {
    id: 'UTD-BF-INIT',
    org: 'UpToDate',
    doc: 'Initiation of breastfeeding',
    year: '2026',
    version: '主题更新 2026-06-24，文献综述至 2026-11',
    url: 'https://www.uptodate.com/contents/initiation-of-breastfeeding',
    locator: 'Kellams A. 开奶与住院期支持：按需哺乳、含接评估、胃容量与泌乳启动、补充喂养指征',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: '订阅制；胃容量与"第 4–5 天乳量上升"的具体数值以原文为准，界面同时提示以查房医嘱为准。',
  },
  {
    id: 'WHO-PNC-2022',
    org: '世界卫生组织（WHO）',
    doc: 'WHO recommendations on maternal and newborn care for a positive postnatal experience',
    year: '2022',
    version: 'ISBN 978 92 4 004598 9，2022-03-30 发布，共 242 页',
    url: 'https://www.who.int/publications/i/item/9789240045989',
    locator: 'Postnatal care contact schedule；Maternal mental health；Postpartum haemorrhage 相关推荐',
    status: 'verified',
    checkedAt: '2026-12-06',
    note: '页面与 ISBN 已核对。具体推荐条目编号（如访视次数与时间点）以原文为准，界面不写死天数。',
  },
  {
    id: 'ACOG-PP-736',
    org: '美国妇产科医师学会（ACOG）',
    doc: 'Committee Opinion No. 736: Optimizing Postpartum Care',
    year: '2018',
    url: '',
    status: 'pending',
    checkedAt: '2026-12-06',
    note: 'ACOG 站点 2026 年改版，原路径跳转到栏目首页，链接待复核；本模块仅参考其「产后访视与情绪筛查」框架，不引用具体阈值。',
  },
  {
    id: 'NHCC-CSM-2017',
    org: '国家卫生计生委',
    doc: '国家基本公共卫生服务规范（第三版）—— 0~6 岁儿童健康管理',
    year: '2017',
    version: '国卫基层发〔2017〕13 号，2017-02 印发',
    url: '',
    locator: '0~6 岁儿童健康管理：新生儿家庭访视（出院后 1 周内）、满月健康管理（28~30 天）、婴幼儿健康管理（3/6/8/12/18/24/30/36 月龄）',
    status: 'pending',
    checkedAt: '2026-12-07',
    note: '规范原文在国家卫健委官网以附件形式发布，无稳定直达链接，界面引导复制引文检索。注意：基本公卫的时点是「满月 28~30 天」，而临床上常做的「42 天复查」属于产科与儿保的常规随访安排，两者不是同一件事——本站把两个时点分开写，不混为一谈。',
  },
  {
    id: 'CMA-GDM-2022',
    org: '中华医学会妇产科学分会产科学组、中华医学会围产医学分会',
    doc: '妊娠期高血糖诊治指南（2022）',
    year: '2022',
    version: '中华妇产科杂志 2022 年第 57 卷第 2 期',
    url: '',
    locator: '妊娠期糖尿病（GDM）产后随访：产后 4~12 周行 75g OGTT 复查，此后长期随访',
    status: 'pending',
    checkedAt: '2026-12-07',
    note: '中文期刊文献，无公开直达链接，按篇名在中华医学期刊网（rs.yiigle.com）检索。本站只引用「产后需复查 OGTT」这一随访要求，不涉及具体阈值与干预方案。',
  },
  /* ---------- 选品与用品安全（标准类） ---------- */
  {
    id: 'GB-31701-2015',
    org: '国家质量监督检验检疫总局、国家标准化管理委员会',
    doc: '婴幼儿及儿童纺织产品安全技术规范',
    year: '2015',
    version: 'GB 31701-2015，强制性国家标准，2016-06-01 实施',
    url: 'https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=1698157554F00EED2E79EC6BFF7F4DF0',
    locator: '安全技术要求分类：A 类为 36 个月及以下婴幼儿纺织产品，B 类直接接触皮肤，C 类非直接接触皮肤',
    status: 'pending',
    checkedAt: '2026-12-10',
    note: '标准状态取自全国标准信息公共服务平台检索结果：现行，2022-04-02 复审结论「继续有效」，未见新版公告。本站只引用「36 个月及以下用 A 类」这一条，不展开甲醛/pH 等具体限量。',
  },
  {
    id: 'GB-4806-1-2016',
    org: '国家卫生和计划生育委员会',
    doc: '食品安全国家标准 食品接触材料及制品通用安全要求',
    year: '2016',
    version: 'GB 4806.1-2016，2017-04-19 实施',
    url: 'https://sppt.cfsa.net.cn:8086/staticPages/D81D6399-32A6-4782-97E0-822496BDBF8C.html',
    locator: '基本要求、限量要求、符合性原则、可追溯性与产品信息',
    status: 'pending',
    checkedAt: '2026-12-10',
    note: '2025-08 发布的是第二次征求意见稿，正式版尚未发布；市面上流传的「GB 4806.1-2025」目前不是有效标准，产品执行标准号仍应写 2016 版。',
  },
  {
    id: 'GB-10765-2021',
    org: '国家卫生健康委员会、国家市场监督管理总局',
    doc: '食品安全国家标准 婴儿配方食品',
    year: '2021',
    version: 'GB 10765-2021，2023-02-22 实施',
    url: 'https://www.nhc.gov.cn/sps/c100087/202103/e39973ee9f27428b91783c4149a337fc.shtml',
    locator: '适用范围为 0~6 月龄婴儿；与 GB 10766（较大婴儿）、GB 10767（幼儿）配套',
    status: 'pending',
    checkedAt: '2026-12-10',
    note: '只引用「0~6 月龄对应 GB 10765」这一适用范围，不引用任何营养素限量。配方奶的选择与是否需要补充，以儿科医生意见为准。',
  },
  {
    id: 'GB-6675-1-2025',
    org: '国家市场监督管理总局、国家标准化管理委员会',
    doc: '玩具安全 第 1 部分：基本规范',
    year: '2025',
    version: 'GB 6675.1-2025，2025-10-05 发布，2026-11-01 实施',
    url: 'https://std.sacinfo.org.cn/gnoc/queryItemInfoPlat?projectId=1003554',
    locator: '机械与物理性能、燃烧、化学、电气、卫生、辐射与玩具标识的总体安全要求',
    status: 'pending',
    checkedAt: '2026-12-10',
    note: '2025 版自 2026-11-01 起实施，同日废止 GB 6675.1-2014（全国标准信息公共服务平台标注废止日期 2026-11-01）。CCC 证书换版最迟 2027-11-01。',
  },
  {
    id: 'GB-27887-2024',
    org: '国家市场监督管理总局、国家标准化管理委员会',
    doc: '机动车儿童乘员用约束系统',
    year: '2024',
    version: 'GB 27887-2024，2024-09-29 发布，2025-07-01 实施',
    url: 'https://openstd.samr.gov.cn/bzgk/std/showGb?hcno=C0E44B876CDAA2864F33723A0DB03CA0',
    locator: '适用范围按身高划分，引入 i-Size（UN R129 体系）与支撑腿要求',
    status: 'pending',
    checkedAt: '2026-12-10',
    note: '全部代替 GB 27887-2011（2011 版已于 2025-07-01 废止）。本站只引用「按身高选组别」「反向安装」这类选购要点，不写具体安装参数。',
  },
  {
    id: 'CCC-C22-2026',
    org: '国家认证认可监督管理委员会',
    doc: '强制性产品认证目录（儿童用品）与实施规则汇总',
    year: '2026',
    version: '目录共 17 大类 106 种；儿童用品 3 种：童车 2201、玩具 2202、儿童约束系统 2207',
    url: 'https://www.cnca.gov.cn/hlwfw/ywzl/qzxcprz/ssgz/art/2026/art_5261f654e02d45edaf0805fb268c9fc9.html',
    locator: '十四、儿童用品（3 种）；实施规则 CNCA-C22-01（童车）、CNCA-C22-02（玩具）、CNCA-C22-03（约束系统）',
    status: 'pending',
    checkedAt: '2026-12-10',
    note: '玩具与童车 2026-11-01 起执行新国标与新实施规则（CNCA-C22-01:2026 / -02:2026），已获证证书最迟 2027-11-01 完成换版。证书真伪在 cx.cnca.cn 按编号查。产品是否属于目录范围有争议时，以《目录描述与界定表》与属地监管部门认定为准。',
  },
];

export function getSource(id: string): Source | undefined {
  return SOURCES.find((s) => s.id === id);
}

export function pendingCount(): number {
  return SOURCES.filter((s) => s.status === 'pending').length;
}

/**
 * 链接可达性 —— 说的是「在这台手机上能不能直接打开」，不是文献质量。
 *
 * 2026-12-07 用手机（家里网络，走透明代理）逐条 curl 实测：
 *  - ok      境内站点，直连可开，实测 < 1s（cnsoc / chinanutri / yiigle / chinacdc / jkb）
 *  - slow    能开但慢，实测 5–15s（who.int 中文页 5.9s、UN 新闻 15s、大 PDF 更久）
 *  - blocked 境内网络基本打不开，实测 000 或 403（doi.org → AAP、UpToDate、PubMed、EuropePMC）
 *
 * 为什么单独放一张表而不是写进每条：实测结果会变（站点改版、换网络），
 * 集中一处便于复核；`sources.test.ts` 里有一条断言盯着「每个 id 都要有归属」。
 */
export type SourceAccess = 'ok' | 'slow' | 'blocked';

/** 导出供测试核对「每个 id 都有归属」，防止漏写后静默退回默认值 */
export const SOURCE_ACCESS: Record<string, SourceAccess> = {
  // 境内 / 中文库：直连可开
  'CMA-2018': 'ok', // 中华医学期刊网 rs.yiigle.com
  'CNS-7-24': 'ok',
  'CNS-DG-2022': 'ok',
  'CNS-0-6-2022': 'ok',
  'CNS-0-6-2016': 'ok',
  'NRC-2016': 'ok', // 中华医学期刊网，按篇名检索
  'NHC-EPI-2025': 'ok', // 中国疾控中心
  'CNS-LACT-2022': 'slow', // 中国营养学会 PDF，几十 MB，手机上要等
  // 境外机构站：能开但慢
  'WHO-ANC-2016': 'slow',
  'WHO-GDM-2013': 'slow',
  'WHO-GROWTH': 'slow',
  'WHO-IYCF': 'slow',
  'WHO-IPC-2018': 'slow',
  'WHO-PNC-2022': 'slow',
  'ACOG-210': 'slow',
  'IOM-2009': 'blocked', // National Academies Press：境外，境内常需代理
  // 境外期刊 / 订阅站：境内网络基本打不开，只能靠引文检索
  'AAP-SLEEP-2022': 'blocked',
  'AAP-BF-2022': 'blocked',
  'AAP-HYPERBIL-2022': 'blocked',
  'UTD-NB-ROUTINE': 'blocked',
  'UTD-BF-INIT': 'blocked',
  // 没有直达链接的（url 为空），可达性无意义，按 blocked 显示并引导复制引文
  'WS-423-2022': 'blocked',
  'NHC-EARLY': 'blocked',
  'ACOG-PP-736': 'blocked',
  // 境内机构但原文在附件 / 期刊里，同样没有稳定直达链接；界面按「无固定直达链接」显示
  'NHCC-CSM-2017': 'blocked',
  'CMA-GDM-2022': 'blocked',
  // 标准与认证类：都在境内官方站点（国家标准全文公开系统 / 卫健委 / 标准信息平台 / 认监委），直连可开
  'GB-31701-2015': 'ok', // openstd.samr.gov.cn 全文公开系统
  'GB-10765-2021': 'ok', // www.nhc.gov.cn 卫健委
  'GB-6675-1-2025': 'ok', // std.sacinfo.org.cn 标准信息公共服务平台
  'GB-27887-2024': 'ok',
  'CCC-C22-2026': 'ok', // www.cnca.gov.cn 认监委
  'GB-4806-1-2016': 'slow', // 食品风险评估中心，非标准端口 8086，首次打开常要等
};

export function accessOf(src: Source): SourceAccess {
  return SOURCE_ACCESS[src.id] || 'slow';
}

export const ACCESS_LABEL: Record<SourceAccess, string> = {
  ok: '境内直连可开',
  slow: '境外站点，打开较慢',
  blocked: '境内网络常打不开',
};

/**
 * 界面上那句话。
 *
 * 「没有链接」和「有链接但打不开」是两件事：卫生行业标准、部委指南这类本来就
 * 没有固定直达页，说成「境内网络常打不开」是错的，会让人以为是网络问题。
 */
export function linkLabel(src: Source): string {
  if (!src.url) return '无固定直达链接';
  return ACCESS_LABEL[accessOf(src)];
}

/**
 * 一条能直接粘去检索的引文。
 *
 * 为什么要有它：AAP / UpToDate 这类境外期刊站在家里的网络里根本连不上，
 * 「打开来源页面」按钮点了就是白屏，读者会以为网站坏了。给一段完整引文，
 * 读者可以粘到知网、万方、学校图书馆或医院内网去查原文。
 */
export function citeText(src: Source): string {
  const lines = [src.org + '《' + src.doc + '》（' + src.year + '）'];
  if (src.version) lines.push(src.version);
  if (src.locator) lines.push('定位：' + src.locator);
  if (src.url) lines.push(src.url);
  else lines.push('原文须在该机构官网或标准库按文件名检索');
  return lines.join('\n');
}

