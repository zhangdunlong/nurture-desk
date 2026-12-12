/**
 * 月子餐（产褥期膳食）数据层。
 *
 * 证据分层：
 *  - 阶段划分、食物多样、蛋白/蔬果/奶/汤水/忌酒 —— 对应《中国居民膳食指南(2022)》哺乳期妇女膳食指南核心推荐，标 guideline
 *  - 具体做法与搭配（撇油、焯水、少量多餐）—— 营养学通行建议但非条文，标 consensus
 *  - 各地月子习俗菜（红枣桂圆糕、萝卜汤、木瓜炖奶）—— 标 folklore，并注明"无指南依据"
 *
 * 本文件不含任何药物、剂量或治疗建议；数值区间一律来自公开膳食指南，不自行编造。
 */

export type Phase = 1 | 2 | 3;
export type Slot = 'breakfast' | 'snack_am' | 'lunch' | 'snack_pm' | 'dinner' | 'snack_night';
export type Cat = 'staple' | 'protein' | 'veg' | 'soup' | 'snack' | 'drink';
export type Goal = 'protein' | 'iron' | 'calcium' | 'vitA' | 'iodine' | 'fiber' | 'fluid' | 'energy' | 'dha';
export type AvoidTag = 'seafood' | 'egg' | 'milk' | 'nuts' | 'gluten' | 'soy' | 'pork' | 'beef' | 'chicken' | 'offal';
export type Gdm = 'ok' | 'limit';

/**
 * 食材用量写成「名称 数量单位」的短串，例如 '小米 40g'、'牛奶 250ml'、'鸡蛋 1个'。
 * 为什么用短串而不是对象：75 道菜 × 2–3 样食材，对象字面量会把数据文件撑成三倍长，
 * 也没人愿意维护。解析规则只有一条正则（见 ingOf），并有单测逐条校验，不会悄悄解析错。
 */
export interface Ing {
  /** 食材名（采购清单按此合并） */
  n: string;
  /** 一人份用量 */
  q: number;
  u: Unit;
}

export type Unit = 'g' | 'ml' | '个';

export interface Dish {
  id: string;
  name: string;
  cat: Cat;
  /** 可出现的餐次 */
  slots: Slot[];
  phases: Phase[];
  /** 一句话「为什么」 */
  why: string;
  tags: Goal[];
  /** 食材与一人份用量，用于采购清单 */
  ing: string[];
  /** 含该成分即排除 */
  avoid?: AvoidTag[];
  gdm?: Gdm;
  evidence: 'guideline' | 'consensus' | 'folklore';
  note?: string;
  /** 每周最多出现次数（如猪肝每周 1–2 次） */
  maxPerWeek?: number;
}

const ING_RE = /^(.+?)\s*(\d+(?:\.\d+)?)\s*(g|ml|个)$/;

/** 解析一条用量串；解析不了时按「名称 + 0」返回，由单测保证数据里没有这种情况 */
export function parseIng(raw: string): Ing {
  const m = ING_RE.exec(String(raw).trim());
  if (!m) return { n: String(raw), q: 0, u: 'g' };
  return { n: m[1], q: Number(m[2]), u: m[3] as Unit };
}

const ingCache: Record<string, Ing[]> = {};

/** 取某道菜的食材与用量（按 id 缓存，42 天全期反复读取也只解析一次） */
export function ingOf(d: Dish): Ing[] {
  let hit = ingCache[d.id];
  if (!hit) {
    hit = d.ing.map(parseIng);
    ingCache[d.id] = hit;
  }
  return hit;
}

/* ---------------- 采购分类：按超市动线分组，避免清单是一长串乱序 ---------------- */

export type IngCat = 'grain' | 'meat' | 'egg' | 'fish' | 'soy' | 'veg' | 'mushroom' | 'dairy' | 'fruit' | 'nut' | 'dry' | 'season';

export const ING_CAT_LABEL: Record<IngCat, string> = {
  grain: '主食米面',
  meat: '肉禽',
  egg: '蛋类',
  fish: '水产',
  soy: '豆制品',
  veg: '蔬菜',
  mushroom: '菌藻干货',
  dairy: '奶类',
  fruit: '水果',
  nut: '坚果',
  dry: '干货药食',
  season: '调味',
};

/** 商品名 → 分类；没收录的走 catOf 里的关键词兜底 */
const CAT_MAP: Record<string, IngCat> = {
  大米: 'grain', 小米: 'grain', 糙米: 'grain', 紫米: 'grain', 藜麦: 'grain', 玉米碴: 'grain',
  面粉: 'grain', 全麦粉: 'grain', 面条: 'grain', 荞麦面: 'grain', 全麦面包: 'grain', 藕粉: 'grain',
  燕麦: 'grain', 红薯: 'grain', 紫薯: 'grain',
  猪里脊: 'meat', 牛腩: 'meat', 牛肉: 'meat', 鸡胸肉: 'meat', 鸡腿: 'meat', 鸡腿肉: 'meat',
  排骨: 'meat', 猪肝: 'meat', 鸭血: 'meat',
  鸡蛋: 'egg',
  鲈鱼: 'fish', 鲫鱼: 'fish', 带鱼: 'fish', 三文鱼: 'fish', 基围虾: 'fish', 虾仁: 'fish', 虾皮: 'fish',
  北豆腐: 'soy', 香干: 'soy', 毛豆: 'soy', 黄豆: 'soy',
  小白菜: 'veg', 菠菜: 'veg', 西兰花: 'veg', 荷兰豆: 'veg', 胡萝卜: 'veg', 南瓜: 'veg',
  包菜: 'veg', 丝瓜: 'veg', 冬瓜: 'veg', 秋葵: 'veg', 紫甘蓝: 'veg', 黄瓜: 'veg',
  番茄: 'veg', 白萝卜: 'veg', 莲藕: 'veg', 山药: 'veg', 时令蔬菜: 'veg',
  香菇: 'mushroom', 木耳: 'mushroom', 紫菜: 'mushroom', 海带: 'mushroom', 银耳: 'mushroom', 莲子: 'mushroom',
  牛奶: 'dairy', 酸奶: 'dairy',
  苹果: 'fruit', 香蕉: 'fruit', 木瓜: 'fruit', 蓝莓: 'fruit',
  核桃: 'nut', 杏仁: 'nut', 花生: 'nut', 花生酱: 'nut', 芝麻酱: 'nut',
  红枣: 'dry', 桂圆: 'dry',
  姜: 'season',
};

export function catOf(name: string): IngCat {
  if (CAT_MAP[name]) return CAT_MAP[name];
  if (/鱼|虾|蟹|贝|蛤/.test(name)) return 'fish';
  if (/菜|瓜|茄|萝卜|藕|笋|豆芽|椒|葱|蒜/.test(name)) return 'veg';
  if (/菇|耳|菜干|藻/.test(name)) return 'mushroom';
  if (/肉|骨|肝|血|翅|腿/.test(name)) return 'meat';
  if (/奶|酪/.test(name)) return 'dairy';
  if (/仁|果|桃/.test(name)) return 'nut';
  return 'season';
}

/** 采购分组顺序（按动线：干货 → 蔬菜 → 肉蛋 → 水产 → 豆奶 → 水果） */
export const ING_CAT_ORDER: IngCat[] = ['grain', 'veg', 'meat', 'egg', 'fish', 'soy', 'dairy', 'mushroom', 'dry', 'nut', 'fruit', 'season'];

export const PHASES: { phase: Phase; from: number; to: number; name: string; goal: string }[] = [
  { phase: 1, from: 1, to: 7, name: '清补期', goal: '排恶露、消水肿、伤口修复，忌浓汤大补' },
  { phase: 2, from: 8, to: 21, name: '温补期', goal: '补铁补蛋白、稳步促泌乳，汤水撇油' },
  { phase: 3, from: 22, to: 42, name: '巩固期', goal: '接近家庭均衡餐，少油少盐，稳住奶量' },
];

export function phaseOf(day: number): Phase {
  if (day <= 7) return 1;
  if (day <= 21) return 2;
  return 3;
}

export function phaseMeta(day: number) {
  return PHASES[phaseOf(day) - 1];
}

/** 餐次顺序与命名（三正餐 + 三加餐，符合"少量多餐、餐餐有汤水"） */
export const SLOTS: { slot: Slot; label: string; time: string }[] = [
  { slot: 'breakfast', label: '早餐', time: '07:00' },
  { slot: 'snack_am', label: '上午加餐', time: '10:00' },
  { slot: 'lunch', label: '午餐', time: '12:00' },
  { slot: 'snack_pm', label: '下午加餐', time: '15:30' },
  { slot: 'dinner', label: '晚餐', time: '18:00' },
  { slot: 'snack_night', label: '睡前加餐', time: '21:30' },
];

export const AVOID_LABEL: Record<AvoidTag, string> = {
  seafood: '海鲜',
  egg: '鸡蛋',
  milk: '牛奶乳制品',
  nuts: '坚果花生',
  gluten: '小麦麸质',
  soy: '大豆制品',
  pork: '猪肉',
  beef: '牛肉',
  chicken: '鸡肉',
  offal: '动物内脏',
};

/** 剖宫产术后：D1 流质、D2 半流质，排气后转普通月子餐 */
export const LIQUID: Dish[] = [
  { id: 'l-mitang', name: '米汤', cat: 'staple', slots: ['breakfast', 'lunch', 'dinner'], phases: [1], why: '术后先给清流质，试耐受，不刺激肠道', tags: ['fluid', 'energy'], ing: ['大米 30g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'l-oufen', name: '藕粉羹（稀）', cat: 'staple', slots: ['snack_am', 'snack_pm'], phases: [1], why: '易消化碳水，少量补充能量', tags: ['energy'], ing: ['藕粉 20g'], evidence: 'folklore', gdm: 'limit', note: '含糖，妊娠糖尿病产妇不用' },
  { id: 'l-luobo', name: '萝卜清汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [1], why: '民间用于术后促排气；排气主要靠尽早下床活动', tags: ['fluid'], ing: ['白萝卜 150g'], evidence: 'folklore', gdm: 'ok', note: '无指南依据，可作清汤饮用' },
  { id: 'l-mizhi', name: '温米汤冲蛋花', cat: 'protein', slots: ['breakfast'], phases: [1], why: '补充少量蛋白，质地柔软', tags: ['protein'], ing: ['鸡蛋 1个', '大米 20g'], avoid: ['egg'], evidence: 'consensus', gdm: 'ok' },
];

export const SEMI_LIQUID: Dish[] = [
  { id: 's-mianpian', name: '面片汤（少油）', cat: 'staple', slots: ['breakfast', 'lunch'], phases: [1], why: '半流质主食，好吞咽、好消化', tags: ['energy'], ing: ['面粉 60g', '小白菜 80g'], avoid: ['gluten'], evidence: 'consensus', gdm: 'ok' },
  { id: 's-yamizhou', name: '山药大米粥', cat: 'staple', slots: ['breakfast', 'dinner'], phases: [1], why: '温和碳水，术后肠道负担小', tags: ['energy', 'fiber'], ing: ['山药 100g', '大米 40g'], evidence: 'folklore', gdm: 'ok' },
  { id: 's-zhou', name: '瘦肉末青菜粥', cat: 'staple', slots: ['breakfast', 'dinner'], phases: [1], why: '碳水 + 少量蛋白，逐步恢复正餐', tags: ['protein', 'energy'], ing: ['猪里脊 40g', '小白菜 80g', '大米 40g'], avoid: ['pork'], evidence: 'consensus', gdm: 'ok' },
];

export const DISHES: Dish[] = [
  // ---------- 主食 ----------
  { id: 'st-mixiaomi', name: '小米粥', cat: 'staple', slots: ['breakfast'], phases: [1, 2, 3], why: '温和易消化，B 族维生素来源，产后第一周打底', tags: ['energy', 'fiber'], ing: ['小米 45g'], evidence: 'folklore', gdm: 'ok' },
  { id: 'st-nangua', name: '南瓜小米粥', cat: 'staple', slots: ['breakfast'], phases: [1, 2, 3], why: '补 β-胡萝卜素，口感甜糯易入口', tags: ['vitA', 'energy'], ing: ['南瓜 120g', '小米 35g'], evidence: 'consensus', gdm: 'limit' },
  { id: 'st-ruanfan', name: '软米饭', cat: 'staple', slots: ['lunch', 'dinner'], phases: [1, 2], why: '主食打底，比硬饭更易消化', tags: ['energy'], ing: ['大米 60g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'st-zaliang', name: '杂粮饭（糙米 + 藜麦）', cat: 'staple', slots: ['lunch', 'dinner'], phases: [2, 3], why: '全谷物占主食 1/3 以上，稳定血糖、防便秘', tags: ['fiber', 'energy'], ing: ['糙米 40g', '藜麦 20g'], evidence: 'guideline', gdm: 'ok' },
  { id: 'st-quanmai', name: '全麦馒头', cat: 'staple', slots: ['breakfast'], phases: [2, 3], why: '全谷物替换精白面，膳食纤维更高', tags: ['fiber'], ing: ['全麦粉 70g'], avoid: ['gluten'], evidence: 'guideline', gdm: 'ok' },
  { id: 'st-qiaomai', name: '荞麦面（配青菜）', cat: 'staple', slots: ['lunch'], phases: [2, 3], why: '低升糖主食，适合需要控糖的产妇', tags: ['fiber', 'energy'], ing: ['荞麦面 70g', '小白菜 80g'], avoid: ['gluten'], evidence: 'consensus', gdm: 'ok' },
  { id: 'st-tangmian', name: '瘦肉青菜汤面', cat: 'staple', slots: ['breakfast', 'lunch'], phases: [1, 2], why: '一碗同时给到主食、蛋白和汤水，省力', tags: ['protein', 'fluid'], ing: ['面条 70g', '猪里脊 50g', '小白菜 80g'], avoid: ['gluten', 'pork'], evidence: 'consensus', gdm: 'ok' },
  { id: 'st-yam', name: '山药粥', cat: 'staple', slots: ['breakfast'], phases: [1, 2], why: '质地绵软，食欲差时也吃得下', tags: ['energy'], ing: ['山药 120g', '大米 35g'], evidence: 'folklore', gdm: 'ok' },
  { id: 'st-hongshu', name: '蒸红薯', cat: 'staple', slots: ['breakfast', 'snack_pm'], phases: [2, 3], why: '膳食纤维与钾，缓解产后便秘', tags: ['fiber'], ing: ['红薯 150g'], evidence: 'consensus', gdm: 'limit' },
  { id: 'st-yanmai', name: '燕麦牛奶粥', cat: 'staple', slots: ['breakfast'], phases: [2, 3], why: 'β-葡聚糖 + 乳钙，早餐一份到位', tags: ['calcium', 'fiber'], ing: ['燕麦 40g', '牛奶 200ml'], avoid: ['milk'], evidence: 'guideline', gdm: 'ok' },
  { id: 'st-yumizha', name: '玉米碴粥', cat: 'staple', slots: ['breakfast'], phases: [1, 2], why: '粗粮轮换，避免顿顿白米', tags: ['fiber'], ing: ['玉米碴 45g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'st-zimi', name: '紫米饭', cat: 'staple', slots: ['lunch', 'dinner'], phases: [2, 3], why: '花青素与膳食纤维，换口味不换营养', tags: ['fiber'], ing: ['紫米 50g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'st-lizi', name: '藜麦蔬菜粥', cat: 'staple', slots: ['breakfast'], phases: [2, 3], why: '植物蛋白完整，配蔬菜补纤维', tags: ['protein', 'fiber'], ing: ['藜麦 40g', '胡萝卜 60g'], evidence: 'consensus', gdm: 'ok' },

  // ---------- 蛋白（荤）----------
  { id: 'pr-zhengdan', name: '蒸蛋羹', cat: 'protein', slots: ['breakfast', 'lunch', 'dinner'], phases: [1, 2, 3], why: '优质蛋白且质地软，伤口修复期首选', tags: ['protein'], ing: ['鸡蛋 1个'], avoid: ['egg'], evidence: 'guideline', gdm: 'ok' },
  { id: 'pr-luyu', name: '清蒸鲈鱼', cat: 'protein', slots: ['lunch', 'dinner'], phases: [1, 2, 3], why: '优质蛋白 + DHA，清蒸少油，第一周就能吃', tags: ['protein', 'dha'], ing: ['鲈鱼 120g', '姜 5g'], avoid: ['seafood'], evidence: 'guideline', gdm: 'ok' },
  { id: 'pr-zhugan', name: '猪肝炒菠菜', cat: 'protein', slots: ['lunch'], phases: [2], why: '血红素铁与维生素 A 密度最高，每周 1–2 次即可', tags: ['iron', 'vitA'], ing: ['猪肝 50g', '菠菜 100g'], avoid: ['offal', 'pork'], evidence: 'guideline', gdm: 'ok', maxPerWeek: 2, note: '每周不超过 2 次，过量维生素 A 无益' },
  { id: 'pr-niurou', name: '牛肉炖胡萝卜', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2, 3], why: '血红素铁 + 优质蛋白，改善产后贫血风险', tags: ['iron', 'protein'], ing: ['牛腩 80g', '胡萝卜 100g'], avoid: ['beef'], evidence: 'guideline', gdm: 'ok' },
  { id: 'pr-jixiong', name: '鸡胸肉炒时蔬', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2, 3], why: '低脂高蛋白，控体重又保奶量', tags: ['protein'], ing: ['鸡胸肉 80g', '西兰花 120g'], avoid: ['chicken'], evidence: 'guideline', gdm: 'ok' },
  { id: 'pr-xiaren', name: '虾仁蒸蛋', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2], why: '蛋白 + 碘与硒，蒸制不上火', tags: ['protein', 'iodine'], ing: ['虾仁 50g', '鸡蛋 1个'], avoid: ['seafood', 'egg'], evidence: 'guideline', gdm: 'ok' },
  { id: 'pr-jitui', name: '清炖鸡腿（去皮）', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2, 3], why: '去皮后脂肪低，蛋白足，汤可撇油后喝', tags: ['protein'], ing: ['鸡腿 120g'], avoid: ['chicken'], evidence: 'consensus', gdm: 'ok' },
  { id: 'pr-xianggu', name: '香菇滑鸡', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2, 3], why: '换口味用菇类提鲜，减少用盐', tags: ['protein'], ing: ['鸡腿肉 90g', '香菇 60g'], avoid: ['chicken'], evidence: 'consensus', gdm: 'ok' },
  { id: 'pr-fanqie', name: '番茄炒蛋', cat: 'protein', slots: ['breakfast', 'lunch', 'dinner'], phases: [2, 3], why: '最省事的优质蛋白，配番茄补维 C 助铁吸收', tags: ['protein'], ing: ['番茄 120g', '鸡蛋 1个'], avoid: ['egg'], evidence: 'consensus', gdm: 'ok' },
  { id: 'pr-doufu', name: '豆腐蒸肉末', cat: 'protein', slots: ['lunch', 'dinner'], phases: [1, 2, 3], why: '植物 + 动物蛋白互补，钙也不缺', tags: ['protein', 'calcium'], ing: ['北豆腐 120g', '猪里脊 40g'], avoid: ['soy', 'pork'], evidence: 'consensus', gdm: 'ok' },
  { id: 'pr-baizhuo', name: '白灼虾', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2], why: '补充碘与优质蛋白，白灼不额外加油', tags: ['protein', 'iodine'], ing: ['基围虾 100g'], avoid: ['seafood'], evidence: 'guideline', gdm: 'ok' },
  { id: 'pr-daiyu', name: '少油煎带鱼', cat: 'protein', slots: ['lunch'], phases: [2], why: '海鱼换着吃，每周吃鱼 2 次更稳', tags: ['protein', 'dha'], ing: ['带鱼 100g'], avoid: ['seafood'], evidence: 'guideline', gdm: 'ok' },
  { id: 'pr-sanwenyu', name: '蒸三文鱼', cat: 'protein', slots: ['dinner'], phases: [2, 3], why: 'DHA 含量高，蒸制保留最多', tags: ['dha', 'protein'], ing: ['三文鱼 100g'], avoid: ['seafood'], evidence: 'guideline', gdm: 'ok' },
  { id: 'pr-jisi', name: '鸡丝拌黄瓜', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2, 3], why: '清爽开胃，食欲差时的过渡菜', tags: ['protein'], ing: ['鸡胸肉 70g', '黄瓜 100g'], avoid: ['chicken'], evidence: 'consensus', gdm: 'ok' },
  { id: 'pr-muer', name: '里脊木耳', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2, 3], why: '瘦肉补铁，木耳补膳食纤维', tags: ['iron', 'fiber'], ing: ['猪里脊 60g', '木耳（干）8g'], avoid: ['pork'], evidence: 'consensus', gdm: 'ok' },
  { id: 'pr-xianggu-doufu', name: '香菇烧豆腐', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2, 3], why: '素食日的蛋白主力，钙也不低', tags: ['protein', 'calcium'], ing: ['北豆腐 120g', '香菇 60g'], avoid: ['soy'], evidence: 'consensus', gdm: 'ok' },
  { id: 'pr-maodou', name: '毛豆炒香干', cat: 'protein', slots: ['lunch', 'dinner'], phases: [2, 3], why: '植物蛋白 + 钙，素食也能吃够蛋白', tags: ['protein', 'calcium'], ing: ['毛豆 60g', '香干 60g'], avoid: ['soy'], evidence: 'consensus', gdm: 'ok' },
  { id: 'pr-xiapizhengdan', name: '虾皮蒸蛋', cat: 'protein', slots: ['breakfast', 'lunch'], phases: [2, 3], why: '虾皮带钙，蒸蛋好消化', tags: ['calcium', 'protein'], ing: ['虾皮 5g', '鸡蛋 1个'], avoid: ['seafood', 'egg'], evidence: 'consensus', gdm: 'ok', note: '虾皮含盐，少放、不另加盐' },

  // ---------- 素菜 ----------
  { id: 'vg-xiaobaicai', name: '清炒小白菜', cat: 'veg', slots: ['lunch', 'dinner'], phases: [1, 2, 3], why: '深色蔬菜占一半以上，钙与叶酸都在里面', tags: ['calcium', 'fiber'], ing: ['小白菜 150g'], evidence: 'guideline', gdm: 'ok' },
  { id: 'vg-xilanhua', name: '蒜蓉西兰花', cat: 'veg', slots: ['lunch', 'dinner'], phases: [1, 2, 3], why: '维 C 与纤维，快炒保脆少油', tags: ['fiber'], ing: ['西兰花 150g'], evidence: 'guideline', gdm: 'ok' },
  { id: 'vg-bocai', name: '焯水菠菜', cat: 'veg', slots: ['lunch', 'dinner'], phases: [2, 3], why: '焯水去草酸后再吃，叶酸与铁更好利用', tags: ['iron', 'fiber'], ing: ['菠菜 150g'], evidence: 'consensus', gdm: 'ok', note: '先焯水 30 秒，避免草酸影响钙吸收' },
  { id: 'vg-hedou', name: '清炒荷兰豆', cat: 'veg', slots: ['lunch', 'dinner'], phases: [2, 3], why: '换季蔬菜轮着吃，避免顿顿同一种', tags: ['fiber'], ing: ['荷兰豆 130g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'vg-huluobo', name: '胡萝卜炒木耳', cat: 'veg', slots: ['lunch', 'dinner'], phases: [2, 3], why: 'β-胡萝卜素需油带，快炒正好', tags: ['vitA', 'fiber'], ing: ['胡萝卜 100g', '木耳（干）8g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'vg-nangua', name: '蒸南瓜', cat: 'veg', slots: ['lunch', 'dinner'], phases: [1, 2, 3], why: '软烂好入口，替代部分精白主食', tags: ['vitA', 'fiber'], ing: ['南瓜 180g'], evidence: 'consensus', gdm: 'limit' },
  { id: 'vg-baocai', name: '手撕包菜', cat: 'veg', slots: ['lunch', 'dinner'], phases: [2, 3], why: '维 C 与纤维，少油快炒', tags: ['fiber'], ing: ['包菜 150g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'vg-sigua', name: '清炒丝瓜', cat: 'veg', slots: ['lunch', 'dinner'], phases: [1, 2], why: '水分足、性温和，第一周解腻', tags: ['fluid', 'fiber'], ing: ['丝瓜 150g'], evidence: 'folklore', gdm: 'ok' },
  { id: 'vg-shishu', name: '当季时蔬（清炒）', cat: 'veg', slots: ['lunch', 'dinner'], phases: [1, 2, 3], why: '每天蔬菜 300–500g，深色占一半', tags: ['fiber'], ing: ['时令蔬菜 150g'], evidence: 'guideline', gdm: 'ok' },
  { id: 'vg-donggua', name: '清炒冬瓜', cat: 'veg', slots: ['lunch', 'dinner'], phases: [1], why: '利水消肿，产后早期水肿常见', tags: ['fluid'], ing: ['冬瓜 150g'], evidence: 'folklore', gdm: 'ok' },
  { id: 'vg-qiumai', name: '温拌秋葵', cat: 'veg', slots: ['lunch', 'dinner'], phases: [2, 3], why: '可溶性纤维，帮助排便', tags: ['fiber'], ing: ['秋葵 120g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'vg-ziganlan', name: '温拌紫甘蓝', cat: 'veg', slots: ['lunch', 'dinner'], phases: [3], why: '花青素与纤维，凉拌改温拌不刺激', tags: ['fiber'], ing: ['紫甘蓝 120g'], evidence: 'consensus', gdm: 'ok' },
  { id: 'vg-zhima', name: '麻酱拌菠菜', cat: 'veg', slots: ['lunch', 'dinner'], phases: [2, 3], why: '芝麻酱带钙，配焯水菠菜补铁', tags: ['calcium', 'iron'], ing: ['菠菜 150g', '芝麻酱 10g'], avoid: ['nuts'], evidence: 'consensus', gdm: 'ok' },

  // ---------- 汤水 ----------
  { id: 'sp-fanqiedan', name: '番茄蛋汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [1, 2, 3], why: '清淡汤水，餐餐有汤才够液体', tags: ['fluid'], ing: ['番茄 100g', '鸡蛋 1个'], avoid: ['egg'], evidence: 'guideline', gdm: 'ok' },
  { id: 'sp-sigua', name: '丝瓜蛋汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [1, 2], why: '清爽不油腻，第一周不喝浓汤', tags: ['fluid'], ing: ['丝瓜 120g', '鸡蛋 1个'], avoid: ['egg'], evidence: 'consensus', gdm: 'ok' },
  { id: 'sp-zicai', name: '紫菜虾皮汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [2, 3], why: '碘与钙，煮汤不用另加盐', tags: ['iodine', 'calcium'], ing: ['紫菜 5g', '虾皮 5g'], avoid: ['seafood'], evidence: 'guideline', gdm: 'ok', note: '虾皮紫菜自带咸味，不再加盐' },
  { id: 'sp-jiyu', name: '鲫鱼豆腐汤（撇油）', cat: 'soup', slots: ['lunch', 'dinner'], phases: [2, 3], why: '蛋白 + 钙的汤水；泌乳靠频繁吸吮，不靠浓汤', tags: ['protein', 'calcium', 'fluid'], ing: ['鲫鱼 120g', '北豆腐 100g'], avoid: ['seafood', 'soy'], evidence: 'guideline', gdm: 'ok', note: '撇去浮油再喝，浓白不等于有营养' },
  { id: 'sp-paigu', name: '山药排骨汤（撇油）', cat: 'soup', slots: ['lunch', 'dinner'], phases: [2, 3], why: '补蛋白与矿物质，汤肉同吃才有意义', tags: ['protein', 'fluid'], ing: ['排骨 100g', '山药 100g'], avoid: ['pork'], evidence: 'consensus', gdm: 'ok', note: '营养在肉里，汤只是补水' },
  { id: 'sp-lianou', name: '莲藕花生汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [2, 3], why: '素食日的汤水，花生提供植物蛋白', tags: ['protein', 'fluid'], ing: ['莲藕 100g', '花生 15g'], avoid: ['nuts'], evidence: 'folklore', gdm: 'ok' },
  { id: 'sp-niurou', name: '番茄牛肉汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [2, 3], why: '铁 + 维 C 同餐，吸收更好', tags: ['iron', 'fluid'], ing: ['牛肉 70g', '番茄 100g'], avoid: ['beef'], evidence: 'guideline', gdm: 'ok' },
  { id: 'sp-jitang', name: '菌菇鸡汤（撇油）', cat: 'soup', slots: ['lunch', 'dinner'], phases: [2, 3], why: '少盐提鲜靠菌菇，汤肉一起吃', tags: ['protein', 'fluid'], ing: ['鸡腿 100g', '香菇 50g'], avoid: ['chicken'], evidence: 'consensus', gdm: 'ok' },
  { id: 'sp-doufu', name: '蔬菜豆腐汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [1, 2, 3], why: '最轻的汤水，第一周也合适', tags: ['calcium', 'fluid'], ing: ['北豆腐 100g', '小白菜 80g'], avoid: ['soy'], evidence: 'consensus', gdm: 'ok' },
  { id: 'sp-yaxue', name: '鸭血豆腐汤', cat: 'soup', slots: ['lunch'], phases: [2], why: '鸭血含铁量高，换一种补铁方式', tags: ['iron', 'fluid'], ing: ['鸭血 100g', '北豆腐 80g'], avoid: ['soy'], evidence: 'consensus', gdm: 'ok', note: '来源须正规，彻底煮熟' },
  { id: 'sp-haidai', name: '海带排骨汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [2, 3], why: '碘是乳汁的必需成分，每周吃 1 次海带', tags: ['iodine', 'fluid'], ing: ['海带（干）10g', '排骨 80g'], avoid: ['pork'], evidence: 'guideline', gdm: 'ok', note: '甲状腺疾病者先问医生' },
  { id: 'sp-donggua', name: '冬瓜汤', cat: 'soup', slots: ['lunch', 'dinner'], phases: [1], why: '清淡利水，缓解早期水肿', tags: ['fluid'], ing: ['冬瓜 150g'], evidence: 'folklore', gdm: 'ok' },

  // ---------- 加餐 ----------
  { id: 'sn-niunai', name: '温牛奶', cat: 'drink', slots: ['snack_am', 'snack_night'], phases: [1, 2, 3], why: '每天奶类 300–500ml，钙的主要来源', tags: ['calcium'], ing: ['牛奶 250ml'], avoid: ['milk'], evidence: 'guideline', gdm: 'ok' },
  { id: 'sn-suannai', name: '无糖酸奶', cat: 'snack', slots: ['snack_pm'], phases: [2, 3], why: '换一种奶制品，含益生菌助排便', tags: ['calcium'], ing: ['酸奶 150ml'], avoid: ['milk'], evidence: 'guideline', gdm: 'ok' },
  { id: 'sn-pingguo', name: '苹果（温热）', cat: 'snack', slots: ['snack_am', 'snack_pm'], phases: [1, 2, 3], why: '每天水果 200–350g，温热吃更舒服', tags: ['fiber'], ing: ['苹果 200g'], evidence: 'guideline', gdm: 'limit' },
  { id: 'sn-xiangjiao', name: '香蕉', cat: 'snack', slots: ['snack_am'], phases: [2, 3], why: '钾与纤维，防便秘', tags: ['fiber'], ing: ['香蕉 120g'], evidence: 'guideline', gdm: 'limit' },
  { id: 'sn-jiangguo', name: '原味坚果（约 10g）', cat: 'snack', slots: ['snack_pm'], phases: [2, 3], why: '每天坚果 10g，选原味不加盐糖', tags: ['protein'], ing: ['核桃 5g', '杏仁 5g'], avoid: ['nuts'], evidence: 'guideline', gdm: 'ok' },
  { id: 'sn-hongzao', name: '红枣桂圆小米糕', cat: 'snack', slots: ['snack_pm'], phases: [2], why: '传统补气血点心，情绪价值高，但糖不少', tags: ['energy'], ing: ['红枣 15g', '桂圆 5g', '小米 30g'], evidence: 'folklore', gdm: 'limit', note: '无指南依据；含糖高，妊娠糖尿病不吃，每日不超过 1 小块' },
  { id: 'sn-yiner', name: '银耳莲子羹（少糖）', cat: 'snack', slots: ['snack_pm', 'snack_night'], phases: [2, 3], why: '汤水类加餐，帮助补液', tags: ['fluid'], ing: ['银耳（干）8g', '莲子 10g'], evidence: 'folklore', gdm: 'limit', note: '传统认为润燥；不加糖或少糖' },
  { id: 'sn-mugua', name: '木瓜炖奶', cat: 'snack', slots: ['snack_pm'], phases: [2, 3], why: '民间认为催乳，可作奶制品加餐；真正决定奶量的是吸吮频次', tags: ['calcium'], ing: ['木瓜 150g', '牛奶 200ml'], avoid: ['milk'], evidence: 'folklore', gdm: 'ok', note: '无指南依据支持"催乳"，别用它替代正餐' },
  { id: 'sn-doujiang', name: '无糖豆浆', cat: 'drink', slots: ['snack_am', 'snack_night'], phases: [1, 2, 3], why: '植物蛋白与水分，乳糖不耐时的替代', tags: ['protein', 'fluid'], ing: ['黄豆 25g'], avoid: ['soy'], evidence: 'consensus', gdm: 'ok' },
  { id: 'sn-quanmai', name: '全麦面包 + 花生酱', cat: 'snack', slots: ['snack_am'], phases: [3], why: '巩固期恢复常规加餐，选全谷物', tags: ['fiber'], ing: ['全麦面包 60g', '花生酱 10g'], avoid: ['gluten', 'nuts'], evidence: 'consensus', gdm: 'limit' },
  { id: 'sn-zishu', name: '蒸紫薯', cat: 'snack', slots: ['snack_pm'], phases: [3], why: '花青素 + 纤维，替代精制点心', tags: ['fiber'], ing: ['紫薯 150g'], evidence: 'consensus', gdm: 'limit' },
  { id: 'sn-lanmei', name: '蓝莓 / 草莓', cat: 'snack', slots: ['snack_pm'], phases: [2, 3], why: '低糖水果，控糖时更友好', tags: ['fiber'], ing: ['蓝莓 100g'], evidence: 'guideline', gdm: 'ok' },
];

export function allDishes(): Dish[] {
  return DISHES.concat(LIQUID, SEMI_LIQUID);
}

/** 禁忌与红线：不生成任何"月子水/醪糟"类含酒精菜品 */
export const MEAL_REDLINES: { id: string; title: string; body: string; evidence: 'guideline' | 'consensus' | 'folklore' }[] = [
  {
    id: 'mr-alcohol',
    title: '含酒精的一律不做：月子水、醪糟蛋、米酒鸡',
    body: '酒精可进入乳汁，煮沸也无法完全挥发。哺乳期忌烟酒是指南明确条文，本站不生成任何含酒精菜式，也不提供"煮久一点就行"这类说法。',
    evidence: 'guideline',
  },
  {
    id: 'mr-soup',
    title: '浓汤不催奶，浮油要撇',
    body: '汤里的主体是脂肪与水分，蛋白主要在肉里。奶量由"频繁有效吸吮 + 足量液体"决定。浓白汤既容易堵奶也容易长体重，喝汤请撇油、并连肉一起吃。',
    evidence: 'guideline',
  },
  {
    id: 'mr-csection',
    title: '剖宫产：先排气，再吃饭',
    body: '术后先流质、再半流质，排气后转普通饮食。术后 24 小时起应在医护指导下尽早下床活动，这比喝萝卜汤更能促排气。',
    evidence: 'consensus',
  },
  {
    id: 'mr-gdm',
    title: '有妊娠糖尿病史：主食粗细搭配、水果限量',
    body: '产后仍需复查血糖。主食全谷物占 1/3 以上，水果分次少量，加餐优先蛋白类；含糖点心（红枣桂圆糕、甜羹）不选。',
    evidence: 'guideline',
  },
  {
    id: 'mr-avoid',
    title: '忌口看过敏史，不看"老规矩"',
    body: '除过敏、宗教与基础病外，不需要"只能吃某几样"。产褥期应食物多样、不过量：每天 12 种以上食物，每周 25 种以上。',
    evidence: 'guideline',
  },
  {
    id: 'mr-iron',
    title: '猪肝补铁，但每周 1–2 次就够',
    body: '动物肝脏维生素 A 密度极高，过量无益。补铁主力应是红肉、动物血，配合维 C 丰富的蔬果同餐。',
    evidence: 'guideline',
  },
];

/** 产妇就医红线（与站点既有红线体系并列，不合并） */
export const MOTHER_RED_FLAGS: { id: string; label: string; action: '呼叫急救' | '立即就医' | '当日就诊' }[] = [
  { id: 'mrf-bleed', label: '产后大出血：1 小时浸透一片卫生巾且持续', action: '呼叫急救' },
  { id: 'mrf-fever', label: '发热 ≥38℃', action: '立即就医' },
  { id: 'mrf-wound', label: '伤口红肿、渗液、剧痛', action: '立即就医' },
  { id: 'mrf-leg', label: '单侧小腿肿痛（警惕血栓）', action: '立即就医' },
  { id: 'mrf-bp', label: '剧烈头痛 / 视物模糊 / 胸闷', action: '立即就医' },
  { id: 'mrf-mood', label: '持续情绪低落，或有伤害自己、伤害宝宝的念头', action: '立即就医' },
];

/** 每日结构目标（来自膳食指南口径，非自拟） */
export const DAILY_TARGET = {
  distinctFoods: 12,
  vegG: '300–500',
  fruitG: '200–350',
  animalG: '120–200',
  milkMl: '300–500',
  waterMl: '2100',
  saltG: '≤5',
  oilG: '25–30',
};
