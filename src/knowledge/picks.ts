/**
 * 母婴选品清单（待产 → 3 个月）。
 *
 * 为什么做成一张清单而不是「好物推荐」：
 *  - 推荐要靠厂商价目与实测，本站没有这类数据，编不得（见 sources.ts 的口径）。
 *    能站得住的是「这个东西必须满足哪条安全要求」「哪些东西根本不用买」，
 *    这两件事都能落到强制标准与公开目录上。
 *  - 所以每条只写三样：建议数量、选购时要看的硬指标、什么情况下别买；
 *    不写参考价、不写品牌推荐，避免把「参考」卖成「结论」。
 *    买完后的实付金额由用户自己记在清单里（见 lib/pick/buy.ts），只存进自己的记录。
 *
 * `need` 三档的含义：
 *  - must：没有会明显影响住院或头一个月的照护；
 *  - nice：有更顺手，没有也能过；
 *  - avoid：不建议买，条目下的 avoid 写清为什么（这类不给「标记已备」）。
 */

export type PickCat = 'birth' | 'feed' | 'sleep' | 'wash' | 'travel' | 'cloth' | 'play';
export type PickNeed = 'must' | 'nice' | 'avoid';
/** 什么时候用得上：入院待产 / 出生后头一个月 / 3 个月以后再说 */
export type PickWhen = 'hospital' | 'newborn' | 'later';

/**
 * 分类内的二级分组：只有「待产住院」需要。
 *
 * 待产包按「入院那天怎么走」拆成三摞，比按物品属性拆（衣物/卫生/哺乳）更贴合实际：
 * 进产房时只拎第一个袋子，其余留在病房；回家前只需要再从第三个袋子里确认一遍。
 * 其他品类一个分区就够，不给它们分组，免得清单变得像表格。
 */
export type PickGroupKey = 'pack' | 'mom' | 'carer';

export interface PickItem {
  id: string;
  name: string;
  cat: PickCat;
  /** 仅 cat==='birth' 用；其余品类留空 */
  group?: PickGroupKey;
  need: PickNeed;
  when: PickWhen;
  /** 建议数量。写区间是因为它跟喂养方式、季节、家里有没有洗衣机直接相关 */
  qty?: string;
  tips: string;
  /** 只给 need==='avoid' 的条目写；must/nice 用它写「什么样的别买」 */
  avoid?: string;
  /** 只填本页标准清单里出现过的号，避免各处随手写标准号 */
  stds?: string[];
  sourceIds: string[];
}

export const PICK_GROUPS: [PickGroupKey, string][] = [
  ['pack', '打包与手续'],
  ['mom', '妈妈用品'],
  ['carer', '陪护'],
];

export const PICK_CATS: [PickCat, string][] = [
  ['birth', '待产住院'],
  ['feed', '喂养'],
  ['sleep', '睡眠'],
  ['wash', '洗护'],
  ['travel', '出行'],
  ['cloth', '衣物'],
  ['play', '玩具早教'],
];

export const WHEN_LABEL: Record<PickWhen, string> = {
  hospital: '入院',
  newborn: '出生后',
  later: '3 个月后',
};

export const NEED_LABEL: Record<PickNeed, string> = {
  must: '必需',
  nice: '可选',
  avoid: '别买',
};

/** 安全标准清单：只收本页真正引用到的，且都挂 sourceId */
export interface StdRow {
  code: string;
  name: string;
  state: string;
  /** 买的时候具体看什么 */
  look: string;
  sourceId: string;
}

export const PICK_STDS: StdRow[] = [
  {
    code: 'GB 31701-2015',
    name: '婴幼儿及儿童纺织产品安全技术规范',
    state: '现行（2016-06-01 实施，2022 年复审继续有效）',
    look: '衣服、包被、口水巾、浴巾的吊牌要有「GB 31701」与安全类别；36 个月及以下必须是 A 类。',
    sourceId: 'GB-31701-2015',
  },
  {
    code: 'GB 4806.1-2016',
    name: '食品接触材料及制品通用安全要求',
    state: '现行（2025 年第二次征求意见稿尚未发布，市面「-2025」不是有效标准）',
    look: '奶瓶、储奶袋、辅食餐具包装上要有「食品接触用」字样与符合性声明，而不是只有「母婴级」三个字。',
    sourceId: 'GB-4806-1-2016',
  },
  {
    code: 'GB 10765-2021',
    name: '婴儿配方食品',
    state: '现行（2023-02-22 实施）',
    look: '0~6 月龄配方奶的执行标准号，配合包装上的「国食注字 YP」注册号一起看。',
    sourceId: 'GB-10765-2021',
  },
  {
    code: 'GB 6675.1-2025',
    name: '玩具安全 第 1 部分：基本规范',
    state: '2026-11-01 起实施，同日废止 2014 版',
    look: '牙胶、摇铃、黑白卡这类入口或近口玩具，看 CCC 标志与执行标准号；2026-11-01 之后仍标 2014 版的属于旧库存。',
    sourceId: 'GB-6675-1-2025',
  },
  {
    code: 'GB 27887-2024',
    name: '机动车儿童乘员用约束系统',
    state: '现行（2025-07-01 实施，代替 2011 版）',
    look: '安全座椅按身高选组别，包装上要有 CCC（2207）与 GB 27887-2024；只写「通用型」而无组别的不买。',
    sourceId: 'GB-27887-2024',
  },
  {
    code: 'CCC 儿童用品（2201 / 2202 / 2207）',
    name: '童车、玩具、机动车儿童乘员用约束系统',
    state: '目录内产品必须认证；玩具与童车 2026-11-01 起执行新国标与新实施规则',
    look: '推车、学步车、玩具、安全座椅看机身 CCC 标志，证书编号可在 cx.cnca.cn 查真伪。',
    sourceId: 'CCC-C22-2026',
  },
];

const S = {
  cloth: 'GB-31701-2015',
  food: 'GB-4806-1-2016',
  formula: 'GB-10765-2021',
  toy: 'GB-6675-1-2025',
  seat: 'GB-27887-2024',
  ccc: 'CCC-C22-2026',
  sleep: 'AAP-SLEEP-2022',
  lac: 'CNS-LACT-2022',
};

export const PICK_ITEMS: PickItem[] = [
  /* ---------------- 待产住院 ----------------
     这一组按「入院那天怎么走」排：先手续、再妈妈、最后陪护。
     医院自己的入院须知差别很大（有的统一发病号服、产褥垫、冲洗瓶），
     所以每条都写清「先问护士站」这句，不让清单变成硬性采购单。 */
  {
    id: 'p-docs',
    name: '证件与产检资料袋',
    cat: 'birth',
    group: 'pack',
    need: 'must',
    when: 'hospital',
    qty: '1 个',
    tips: '身份证、医保卡、母子健康手册、全部产检报告（尤其 B 超单与 OGTT 结果）。各院要求不同，入院前问清护士站要带什么。',
    avoid: '别只存手机相册：入院登记与麻醉评估常要纸质件，产房门口没有打印的地方。',
    sourceIds: [],
  },
  {
    id: 'p-cert-extra',
    name: '结婚证 / 生育登记材料（按当地）',
    cat: 'birth',
    group: 'pack',
    need: 'nice',
    when: 'hospital',
    qty: '按当地要求',
    tips: '部分地区办出生医学证明、生育险报销仍要看结婚证或生育登记服务单。各省差别很大，打一个电话问产科，比到窗口才发现强。',
    avoid: '别照网上的「全国通用清单」准备：这类材料属地差异最大，以你建档医院的入院须知为准。',
    sourceIds: [],
  },
  {
    id: 'p-cash',
    name: '少量现金与银行卡',
    cat: 'birth',
    group: 'pack',
    need: 'nice',
    when: 'hospital',
    qty: '两三百元 + 1 张卡',
    tips: '押金窗口、院内便利店、停车缴费不一定都能扫码。带一点应急就够，不用多。',
    avoid: '别把大额现金放病房抽屉：产科病房进出人多，陪护也常不在床边。',
    sourceIds: [],
  },
  {
    id: 'p-two-bags',
    name: '分两个包：产房袋 + 病房袋',
    cat: 'birth',
    group: 'pack',
    need: 'nice',
    when: 'hospital',
    qty: '1 手提袋 + 1 箱',
    tips: '产房只带证件、水杯、吸管、小食、产褥垫这几样，装一个手提袋；其余装箱留在病房。产房床位窄，整箱拖进去只会挡路。',
    sourceIds: [],
  },

  {
    id: 'p-sock',
    name: '长筒袜 / 月子袜',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '2~3 双',
    tips: '松口、不勒脚踝，能盖过小腿肚；棉或羊毛混纺。产房和病房空调都足，但下床、去卫生间时脚后跟最容易受凉，脏了也得有得换。',
    avoid: '别买「收小腿」的紧口压力袜：勒住脚踝反而影响回流，产后本来就有水肿。',
    sourceIds: [],
  },
  {
    id: 'p-headscarf',
    name: '头巾 / 月子帽',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1~2 条',
    tips: '出院路上戴，风大时护住额头和耳后。病房里不必整天裹着——产褥汗多，闷着更难受。选薄棉或针织，能塞进外套帽子里。',
    avoid: '别买勒得很紧的「收额头」发带：箍一天会头痛。',
    sourceIds: [],
  },
  {
    id: 'p-pajama',
    name: '前开襟哺乳睡衣',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '2 套',
    tips: '纯棉、前开或侧开扣，裤腰可调（产后肚子还像孕 5~6 个月）。产褥汗多，一天可能要换一套；多数医院发病号服，但喂奶时开襟款方便得多。',
    sourceIds: [],
  },
  {
    id: 'p-home-outfit',
    name: '出院穿的衣服',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 套',
    tips: '宽松、前开襟，按出院那几天的天气加外套。入院时就穿这一套最省事——当天肚子还大，来回换反而折腾。',
    avoid: '别带孕前的牛仔裤：出院时腰围通常还差 3~5 cm，硬穿会压到伤口。',
    sourceIds: [],
  },
  {
    id: 'p-pad',
    name: '产褥垫（护理垫）',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '10~15 片',
    tips: '60×90 cm 加厚款、独立包装；入院先带 5 片，其余留家里（恶露期在家里也用得上）。',
    avoid: '别买带香型或标榜「药物护理」的，产后皮肤敏感，成分越简单越好。',
    sourceIds: [],
  },
  {
    id: 'p-sanitary',
    name: '产妇卫生巾（L / M 号）',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '各 1 包',
    tips: '产后头两三天用 L 号配产褥垫，之后换 M 号。也可以用「夜用加长 420」替代，便宜、随处能补货，效果差不太多。',
    avoid: '别买带香型或「草本芯片」的；包装上看不到卫生许可证号（卫消证字）的不要。',
    sourceIds: [],
  },
  {
    id: 'p-underwear',
    name: '一次性内裤',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 包（约 10 条）',
    tips: '纯棉面层、高腰款；剖宫产要避开压在切口上的低腰边。',
    sourceIds: [],
  },
  {
    id: 'p-toilet-seat',
    name: '一次性马桶垫',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 包（10 片）',
    tips: '多人病房共用卫生间；起身不方便时也省得擦。一包十片够住三五天。',
    sourceIds: [],
  },
  {
    id: 'p-wash-bottle',
    name: '会阴冲洗器',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '1 个',
    tips: '顺产（尤其侧切、撕裂）后每次如厕用温水冲，比用纸擦干净也不疼。剖宫产用不上；医院也常发简易冲洗瓶，先问再买。',
    sourceIds: [],
  },
  {
    id: 'p-tissue',
    name: '抽纸与湿厕纸',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '各 1 包',
    tips: '抽纸两包，床头和卫生间各放一包；湿厕纸选无香、可冲散的，产后擦拭比干纸省力。',
    sourceIds: [],
  },
  {
    id: 'p-towel',
    name: '毛巾 3 条 + 脸盆 2 个',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '3 条 + 2 个',
    tips: '擦脸、擦身、擦下身分开，用颜色区分而不是靠记；脸盆一个洗脸、一个洗下身。医院一般不提供毛巾。',
    sourceIds: [],
  },
  {
    id: 'p-slipper',
    name: '包跟防滑拖鞋',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 双',
    tips: '包后跟、鞋底有纹路、可整双机洗；产房与病房地面常有水。冬天再加一双厚袜（见「长筒袜」）。',
    sourceIds: [],
  },
  {
    id: 'p-cup',
    name: '保温杯 / 带盖水杯',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 个',
    tips: '产后要多喝水、喝汤，病房开水房往往在走廊尽头。带吸管的保温杯最省事，躺着也能喝。',
    sourceIds: [],
  },
  {
    id: 'p-straw',
    name: '弯头吸管 / 吸管杯',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 包',
    tips: '产后头一两天多为躺着，喝水、喝粥都靠它；选可弯折、独立包装的。',
    sourceIds: [],
  },
  {
    id: 'p-bra',
    name: '哺乳文胸',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '2 件',
    tips: '无钢圈、前开或上开扣、预留涨奶余量；尺码按孕晚期胸围再加一个罩杯估，别按孕前买。',
    sourceIds: [],
  },
  {
    id: 'p-breastpad',
    name: '防溢乳垫',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 盒（约 30 片）',
    tips: '下奶后另一侧会跟着漏，住院期间就要用。先买一次性小盒，回家再换可洗款更省。',
    avoid: '别买带塑料底膜的过夜厚款：不透气，闷出痱子更麻烦。',
    sourceIds: [],
  },
  {
    id: 'p-nipple-cream',
    name: '乳头修护霜（羊毛脂）',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 支',
    tips: '初期衔乳疼是常态，涂完不用擦掉就能喂。成分越简单越好，纯羊毛脂即可。',
    avoid: '别用带香精、薄荷或「清凉感」的：宝宝会吃到。',
    sourceIds: [],
  },
  {
    id: 'p-belt',
    name: '束腹带 / 骨盆带',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '1 条（按医嘱）',
    tips: '剖宫产术后常用，帮助固定切口、下床时减痛；用哪种、绑多久听医生。顺产不是必需品。',
    avoid: '别把它当瘦身工具：长时间紧绑影响循环，也不减脂肪。',
    sourceIds: [],
  },
  {
    id: 'p-tooth',
    name: '软毛牙刷与无酒精漱口水',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '1 套',
    tips: '产后牙龈容易出血，选超软毛；漱口水选无酒精、无薄荷刺激的。',
    sourceIds: [],
  },
  {
    id: 'p-groom',
    name: '梳子、发圈、指甲剪',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '1 套',
    tips: '长发一定带发圈：躺着喂奶、做检查时头发散着很难受。指甲剪给陪护和宝宝都用得上。',
    sourceIds: [],
  },
  {
    id: 'p-lip',
    name: '润唇膏与保湿霜',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '各 1',
    tips: '产房干燥、张口呼吸，嘴唇容易裂；病房暖气也干。选无香、成分简单的。',
    sourceIds: [],
  },
  {
    id: 'p-eye',
    name: '眼罩与耳塞',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '各 1',
    tips: '多人病房夜里不关灯，监护仪会响；白天补觉得靠它们。',
    sourceIds: [],
  },
  {
    id: 'p-mask',
    name: '口罩与免洗洗手液',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '各 1',
    tips: '产科病房常仍要求陪护戴口罩；洗手液放床头，抱宝宝前搓一下。按你所在医院的实际要求准备。',
    sourceIds: [],
  },
  {
    id: 'p-snack',
    name: '高能量小食',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '少量',
    tips: '待产期允许进食时用（面包、巧克力、电解质饮料）。是否禁食、何时禁食，一律听产房安排。',
    sourceIds: [],
  },
  {
    id: 'p-bowl',
    name: '饭盒、碗筷与洗洁精',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '1 套',
    tips: '医院食堂或家里送饭要用；剖宫产术后先吃流食，带盖的碗更方便。洗洁精装小瓶。',
    sourceIds: [],
  },
  {
    id: 'p-plastic-bag',
    name: '塑料袋 / 脏衣袋',
    cat: 'birth',
    group: 'mom',
    need: 'nice',
    when: 'hospital',
    qty: '3~5 个',
    tips: '装脏衣服、湿毛巾、垃圾；出院时把脏东西一次带走，别和干净衣服混在箱子里。',
    sourceIds: [],
  },
  {
    id: 'p-power',
    name: '充电宝与长充电线',
    cat: 'birth',
    group: 'mom',
    need: 'must',
    when: 'hospital',
    qty: '1 套',
    tips: '待产可能十几小时，病房插座常被监护设备占着；线要够长（2 m 起），能拉到床上。',
    sourceIds: [],
  },
  {
    id: 'p-carer',
    name: '陪护人物品',
    cat: 'birth',
    group: 'carer',
    need: 'nice',
    when: 'hospital',
    qty: '1 套',
    tips: '换洗衣物、拖鞋、洗漱袋各一份。折叠床或陪护椅多数医院可租，先问护士站，别自己扛行军床。',
    avoid: '别只带一套换洗：陪护常连住三五天，出汗比想象中多。',
    sourceIds: [],
  },

  /* ---------------- 喂养 ---------------- */
  {
    id: 'f-bottle',
    name: '奶瓶',
    cat: 'feed',
    need: 'must',
    when: 'newborn',
    qty: '2 个（小 + 大）',
    tips: '玻璃或 PPSU，先买一小（约 160 ml）一大（约 240 ml）。包装上要有 GB 4806.1 的食品接触标识与符合性声明。',
    avoid: '别买只有「母婴级」「食品级」字样、却没有执行标准号的。',
    stds: ['GB 4806.1-2016'],
    sourceIds: [S.food],
  },
  {
    id: 'f-nipple',
    name: '备用奶嘴',
    cat: 'feed',
    need: 'nice',
    when: 'newborn',
    qty: '2 个',
    tips: '与奶瓶同品牌同型号，流速从最慢档开始；硅胶件老化就换（一般 2~3 个月）。',
    stds: ['GB 4806.1-2016'],
    sourceIds: [S.food],
  },
  {
    id: 'f-steril',
    name: '奶瓶消毒与烘干',
    cat: 'feed',
    need: 'nice',
    when: 'newborn',
    qty: '1 台',
    tips: '蒸汽消毒带烘干最省事；容量按一次能放 4 个奶瓶估。也可先用家里的锅煮沸，不急着买。',
    sourceIds: [],
  },
  {
    id: 'f-pump',
    name: '吸奶器',
    cat: 'feed',
    need: 'nice',
    when: 'newborn',
    qty: '1 台',
    tips: '先别急着买：不少医院或母婴店可租医用级，试过再定。真要买，双边电动更省时间；喇叭罩按乳头直径选，多数人用标配会偏大。',
    sourceIds: [S.lac],
  },
  {
    id: 'f-bag',
    name: '储奶袋',
    cat: 'feed',
    need: 'nice',
    when: 'newborn',
    qty: '1 盒',
    tips: '带刻度、可立式、双层封口；按「一次喂养量」分装，解冻后不重复冻。',
    stds: ['GB 4806.1-2016'],
    sourceIds: [S.food],
  },
  {
    id: 'f-formula',
    name: '配方奶粉（备用）',
    cat: 'feed',
    need: 'nice',
    when: 'hospital',
    qty: '1 小罐',
    tips: '母乳是首选，备用罐只在医护建议下开：0~6 月龄对应 GB 10765-2021，包装上有「国食注字 YP」注册号。冲调按罐上比例，不自行加浓或加米粉。',
    avoid: '别信「接近母乳」「不上火」这类说法，配方奶之间没有公认的排序结论。',
    stds: ['GB 10765-2021'],
    sourceIds: [S.formula, S.lac],
  },
  {
    id: 'f-bib',
    name: '围嘴 / 口水巾',
    cat: 'feed',
    need: 'must',
    when: 'newborn',
    qty: '3~5 条',
    tips: '双层纯棉或纱布，A 类；按扣比魔术贴好洗。',
    stds: ['GB 31701-2015'],
    sourceIds: [S.cloth],
  },
  {
    id: 'f-burp',
    name: '拍嗝巾',
    cat: 'feed',
    need: 'must',
    when: 'newborn',
    qty: '3 条',
    tips: '6 层以上纱布、尺寸大过成人手掌；吐奶期一天换两三条很正常。',
    stds: ['GB 31701-2015'],
    sourceIds: [S.cloth],
  },

  /* ---------------- 睡眠 ---------------- */
  {
    id: 's-crib',
    name: '婴儿床',
    cat: 'sleep',
    need: 'must',
    when: 'newborn',
    qty: '1 张',
    tips: '硬质平整床垫、床垫与床栏之间没有缝隙；与父母同房不同床，床挨着大床放。',
    avoid: '别买带软包、床围、摇篮一体的多功能床——多出来的每一项都在给睡眠环境加软物。',
    sourceIds: [S.sleep],
  },
  {
    id: 's-mattress',
    name: '婴儿床垫',
    cat: 'sleep',
    need: 'must',
    when: 'newborn',
    qty: '1 张',
    tips: '偏硬、平整、与床架严丝合缝；手指压下去能回弹但不陷。',
    avoid: '不用记忆棉、乳胶软垫或加厚床褥，软会陷、陷会捂。',
    sourceIds: [S.sleep],
  },
  {
    id: 's-bag',
    name: '婴儿睡袋',
    cat: 'sleep',
    need: 'must',
    when: 'newborn',
    qty: '2 件',
    tips: '按室温选厚度（TOG 标注）；0~3 个月可用襁褓式，但下半身要能自然外展，不能把腿裹直。',
    avoid: '别用被子、毯子盖到胸口以上，也别用绳子把襁褓绑紧。',
    sourceIds: [S.sleep],
  },
  {
    id: 's-sheet',
    name: '床单',
    cat: 'sleep',
    need: 'must',
    when: 'newborn',
    qty: '2 条',
    tips: '纯棉、能整圈包住床垫、没有外露的松紧带；多备一条方便吐奶后换。',
    stds: ['GB 31701-2015'],
    sourceIds: [S.cloth],
  },
  {
    id: 's-pillow',
    name: '定型枕 / 防偏头枕',
    cat: 'sleep',
    need: 'avoid',
    when: 'newborn',
    tips: '1 岁以内不需要枕头。头型问题看睡姿与俯卧清醒练习，不靠枕头。',
    avoid: '软枕会抬高头部、增加口鼻被遮挡的机会；睡眠环境里越少软物越好。',
    sourceIds: [S.sleep],
  },
  {
    id: 's-bumper',
    name: '床围 / 防撞床围',
    cat: 'sleep',
    need: 'avoid',
    when: 'newborn',
    tips: '床栏间隙符合标准的床，本来就不需要床围。',
    avoid: '床围会挡住视线、可能缠住肢体，也让孩子踩上去翻出床外。',
    sourceIds: [S.sleep],
  },
  {
    id: 's-monitor',
    name: '婴儿监视器',
    cat: 'sleep',
    need: 'nice',
    when: 'later',
    qty: '1 台',
    tips: '只当辅助：它替代不了同房看护，也不用于判断呼吸是否正常。',
    sourceIds: [S.sleep],
  },

  /* ---------------- 洗护 ---------------- */
  {
    id: 'w-tub',
    name: '浴盆',
    cat: 'wash',
    need: 'must',
    when: 'newborn',
    qty: '1 个',
    tips: '带防滑凸点与底部排水塞；新生儿期加一个浴网，一个人也能洗。',
    sourceIds: [],
  },
  {
    id: 'w-towel',
    name: '浴巾',
    cat: 'wash',
    need: 'must',
    when: 'newborn',
    qty: '2 条',
    tips: '纯棉 A 类、尺寸大于 90×90 cm，能把整个人包住；连帽款更好抱。',
    stds: ['GB 31701-2015'],
    sourceIds: [S.cloth],
  },
  {
    id: 'w-diaper',
    name: '纸尿裤（NB 码）',
    cat: 'wash',
    need: 'must',
    when: 'hospital',
    qty: '1 包',
    tips: '新生儿码只穿到 5 kg 左右，先买 1 包，出院后按实际体重再补；看回渗与腰围勒痕。',
    avoid: '别一次囤三箱：换码比换牌子快得多。',
    sourceIds: [],
  },
  {
    id: 'w-wipe',
    name: '湿巾 / 棉柔巾',
    cat: 'wash',
    need: 'must',
    when: 'newborn',
    qty: '2 包',
    tips: '无香、无酒精、水刺无纺布；换尿布首选温水 + 棉柔巾，湿巾用于外出。',
    sourceIds: [],
  },
  {
    id: 'w-lotion',
    name: '婴儿润肤露',
    cat: 'wash',
    need: 'nice',
    when: 'newborn',
    qty: '1 支',
    tips: '无香、无酒精；新生儿期尽量少用，先在耳后小面积试两天。',
    sourceIds: [],
  },
  {
    id: 'w-nail',
    name: '婴儿指甲剪',
    cat: 'wash',
    need: 'nice',
    when: 'newborn',
    qty: '1 套',
    tips: '圆头小剪 + 磨甲条，睡着时剪最稳；不要用成人指甲剪。',
    sourceIds: [],
  },

  /* ---------------- 出行 ---------------- */
  {
    id: 't-seat',
    name: '安全座椅',
    cat: 'travel',
    need: 'must',
    when: 'newborn',
    qty: '1 台',
    tips: '出院第一次坐车就要用。按身高选组别、0~13 kg 反向安装；包装上要有 CCC（2207）与 GB 27887-2024。',
    avoid: '不买二手、不买没有 CCC 的；只用安全带固定却无组别标注的「通用型」别买。',
    stds: ['GB 27887-2024', 'CCC 2207'],
    sourceIds: [S.seat, S.ccc],
  },
  {
    id: 't-stroller',
    name: '婴儿推车',
    cat: 'travel',
    need: 'must',
    when: 'newborn',
    qty: '1 台',
    tips: '认准 CCC（2201）。新生儿要能平躺（靠背可放到接近平），单手收车、收起来能放进后备箱。',
    avoid: '别买只有「多功能高景观」宣传、却查不到 CCC 证书编号的。',
    stds: ['CCC 2201'],
    sourceIds: [S.ccc],
  },
  {
    id: 't-carrier',
    name: '背带 / 腰凳',
    cat: 'travel',
    need: 'nice',
    when: 'later',
    qty: '1 个',
    tips: '要能托住大腿、让髋部呈 M 型（膝盖高于臀部）；0~4 个月朝内、托住头颈。',
    avoid: '别用把腿吊直的窄兜式背带。',
    sourceIds: [],
  },
  {
    id: 't-bag',
    name: '妈妈包',
    cat: 'travel',
    need: 'nice',
    when: 'newborn',
    qty: '1 个',
    tips: '分层够用、能挂车把、有一层隔热放奶瓶；普通双肩包加几个收纳袋也行。',
    sourceIds: [],
  },

  /* ---------------- 衣物 ---------------- */
  {
    id: 'c-cloth',
    name: '连体衣 / 和尚服',
    cat: 'cloth',
    need: 'must',
    when: 'newborn',
    qty: '5~6 件',
    tips: 'A 类、前开襟、按扣不硌背；袖口能翻过来当手套。新生儿长得快，52/59 码各备一半就够。',
    avoid: '别买套头款与后开扣款，换尿布时穿脱太折腾。',
    stds: ['GB 31701-2015'],
    sourceIds: [S.cloth],
  },
  {
    id: 'c-bean',
    name: '包被 / 襁褓巾',
    cat: 'cloth',
    need: 'must',
    when: 'hospital',
    qty: '2 条',
    tips: 'A 类，薄厚各一条；出院当天就要用，襁褓要裹上身不裹直腿。',
    stds: ['GB 31701-2015'],
    sourceIds: [S.cloth],
  },
  {
    id: 'c-sock',
    name: '婴儿袜',
    cat: 'cloth',
    need: 'must',
    when: 'newborn',
    qty: '4 双',
    tips: '松口不勒脚踝、翻面无长线头；新生儿脚凉不等于冷，摸后颈更准。',
    stds: ['GB 31701-2015'],
    sourceIds: [S.cloth],
  },
  {
    id: 'c-hat',
    name: '婴儿帽',
    cat: 'cloth',
    need: 'nice',
    when: 'hospital',
    qty: '2 顶',
    tips: '纯棉薄帽室内用，外出换遮阳款；别选带抽绳的。',
    stds: ['GB 31701-2015'],
    sourceIds: [S.cloth],
  },
  {
    id: 'c-detergent',
    name: '婴儿洗衣液',
    cat: 'cloth',
    need: 'nice',
    when: 'newborn',
    qty: '1 瓶',
    tips: '无荧光增白剂、无香；新衣物先洗一遍再穿，与成人衣物分开洗。',
    sourceIds: [],
  },

  /* ---------------- 玩具早教 ---------------- */
  {
    id: 'y-teether',
    name: '牙胶',
    cat: 'play',
    need: 'must',
    when: 'later',
    qty: '2 个',
    tips: '一体成型、没有可脱落小零件，可冷藏；看 CCC 与玩具标准号。',
    avoid: '不买注水牙胶（破了会漏）与带绳、带铃铛的款式。',
    stds: ['GB 6675.1-2025', 'CCC 2202'],
    sourceIds: [S.toy, S.ccc],
  },
  {
    id: 'y-rattle',
    name: '摇铃 / 抓握玩具',
    cat: 'play',
    need: 'nice',
    when: 'newborn',
    qty: '2~3 个',
    tips: '声音柔和、可整只抓握、能水洗；同样是 CCC + 玩具标准。',
    stds: ['GB 6675.1-2025', 'CCC 2202'],
    sourceIds: [S.toy, S.ccc],
  },
  {
    id: 'y-card',
    name: '黑白卡 / 彩色卡',
    cat: 'play',
    need: 'nice',
    when: 'newborn',
    qty: '1 套',
    tips: '纸质哑光不反光，尺寸大过成人手掌；0~3 个月看黑白高对比，3 个月后换彩色。',
    sourceIds: [],
  },
  {
    id: 'y-walker',
    name: '学步车',
    cat: 'play',
    need: 'avoid',
    when: 'later',
    tips: '爬行、扶站、扶走都能自己练，学步车替代不了其中任何一步。',
    avoid: '坐在里面用脚蹬地移动，速度快、重心高，遇到台阶或地毯边缘容易翻；真要用也只在平整封闭区域短时使用，且不系在学步车里久坐。',
    sourceIds: [],
  },
];

/** 采购时间表：孕周不同，要准备的东西不一样 */
export interface TimingRow {
  weeks: string;
  title: string;
  body: string;
}

export const PICK_TIMING: TimingRow[] = [
  {
    weeks: '28~32 周',
    title: '先定大件',
    body: '婴儿床、床垫、推车、安全座椅这四样到货要装、要试推，别等到 36 周以后。安全座椅按身高组别选，装好后在车里试一次。',
  },
  {
    weeks: '32~36 周',
    title: '待产包与洗晒',
    body: '待产包按 34 周前收好（早产不打招呼）。新衣物、包被、浴巾全部洗一遍晒透再收；纸尿裤只买 1 包 NB。',
  },
  {
    weeks: '37 周以后',
    title: '只补不囤',
    body: '这个阶段别再下单大件。缺什么记在清单上，等出院后按实际用量补——奶粉、湿巾、纸尿裤都容易被囤多。',
  },
];

/** 当前孕周落在哪一段，用来高亮时间表 */
export function timingIndex(weeks: number): number {
  if (weeks < 28) return -1;
  if (weeks < 32) return 0;
  if (weeks < 37) return 1;
  return 2;
}

export interface PickStats {
  must: number;
  done: number;
  avoid: number;
  /** 已备数量按类别分，用于类别标题 */
  doneOf: Record<string, number>;
  totalOf: Record<string, number>;
}

/** 统计只看 must：可选与别买不该进「准备度」 */
export function pickStats(doneIds: string[]): PickStats {
  const set: Record<string, boolean> = {};
  doneIds.forEach(function (id) {
    set[id] = true;
  });
  const st: PickStats = { must: 0, done: 0, avoid: 0, doneOf: {}, totalOf: {} };
  PICK_ITEMS.forEach(function (it) {
    if (it.need === 'avoid') {
      st.avoid += 1;
      return;
    }
    st.totalOf[it.cat] = (st.totalOf[it.cat] || 0) + 1;
    const has = !!set[it.id];
    if (has) {
      st.doneOf[it.cat] = (st.doneOf[it.cat] || 0) + 1;
    }
    if (it.need !== 'must') return;
    st.must += 1;
    if (has) st.done += 1;
  });
  return st;
}

/** 按 id 查条目名：时间轴 / 回收站里把一次勾选写成人看得懂的名字 */
export function pickItemName(id: string): string {
  const hit = PICK_ITEMS.filter(function (it) {
    return it.id === id;
  })[0];
  return hit ? hit.name : '';
}

/** 页面上「还差哪几件必需」用得上：先按时间顺序排，入院项在最前 */
export function missingMust(doneIds: string[]): PickItem[] {
  const set: Record<string, boolean> = {};
  doneIds.forEach(function (id) {
    set[id] = true;
  });
  return PICK_ITEMS.filter(function (it) {
    return it.need === 'must' && !set[it.id];
  });
}
