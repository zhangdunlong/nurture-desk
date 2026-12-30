/**
 * 故事模块的骨架：分龄、每日轮换、朗读时长估算。
 *
 * 为什么「每天不一样」要用日期算而不是随机：
 *  - 随机抽会导致连续两天抽到同一篇（实测 45 篇的池子里，随机连续重复的概率约 2%，
 *    但用户记住的恰恰是那一次「怎么又是这个」）。
 *  - 日期取模是确定的：同一台手机、同一台电脑、今天和明天，看到的顺序一致；
 *    不需要任何存储，换设备也不会乱。池子轮完一圈自动从头开始，正好是「复习」。
 *
 * 分龄口径与全站一致：以出生记录为准；没有出生记录就按孕周算，孕 28 周前后分两段。
 * 不猜「可能已经生了」，猜错比不猜更糟（与 lib/home/phase.ts 同一原则）。
 */
import { diffDays } from '../date';

/**
 * 分段。前七段是年龄，最后一段 LONG 是按篇幅分的层，不是年龄：
 * 三岁以后的孩子能听完五到七分钟的长篇，但每天睡前不一定有那个时间，
 * 所以它不进每日轮换（stageOf 永不返回 LONG），只在「全部故事」里按需自取。
 */
export type StoryStage = 'P0' | 'P1' | 'B0' | 'B6' | 'Y1' | 'Y2' | 'Y3' | 'LONG';

export type StoryTag = '入睡' | '安抚' | '认知' | '习惯' | '勇气' | '自然' | '亲情';

/** 标签的展示顺序：先情绪、再场景、最后品质。筛选 chips 按这个顺序排，不按字典序。 */
export const STORY_TAGS: StoryTag[] = ['入睡', '安抚', '亲情', '自然', '认知', '习惯', '勇气'];

/**
 * 来源标注（与标签、年龄段正交的第三个筛选维度）。
 *
 * 数据里唯一的来源字段仍是每篇的 from（自由文本，写明具体出处或底本）；
 * origin 不另存一份，避免同一件事写两遍后对不上 —— 由 originOf 从 from 推出来。
 * 口径只有两条：from 以「原创」开头算原创，其余（民间故事、寓言、童话、公版改写）都算改编。
 * 这样以后补写新篇只要照旧填 from，不用记得再改一个字段。
 */
export type StoryOrigin = '原创' | '改编';

export const STORY_ORIGINS: StoryOrigin[] = ['原创', '改编'];

export function originOf(from: string): StoryOrigin {
  return String(from || '').trim().slice(0, 2) === '原创' ? '原创' : '改编';
}

export interface Story {
  id: string;
  title: string;
  stage: StoryStage;
  tags: StoryTag[];
  /** 分段正文：一段 1–3 句（对话体最多 4 个句末标点）、不超过 60 字。
   *  分段是为了「念一段、看一眼孩子」，而不是一口气念完。 */
  paras: string[];
  /** 这一篇具体的念法：一句照着就能做的动作（指、停、重复、放轻）。
   *  与 STORY_STAGES 的 note 分工不同 —— note 是整段的通例，tip 是这一篇的。 */
  tip?: string;
  /** 胎教方向：一句话写这一篇在练什么（节奏 / 低频 / 熟悉爸爸的声音）。
   *  只有胎教两段（P0 / P1）有，来自 tales/taijiao.ts，与 tip 一样按 id 挂上。 */
  direction?: string;
  /** 妈妈想对你说：念完补一句对宝宝说的话。同样只有胎教两段有。 */
  toBaby?: string;
  /** 讲完可以跟孩子说的话或提问（2 岁以上才有） */
  ask?: string[];
  /** 出处：原创 / 公有领域改编 */
  from: string;
}

export const STORY_STAGES: { key: StoryStage; name: string; range: string; note: string }[] = [
  {
    key: 'P0',
    name: '胎教 · 初听',
    range: '孕 20–27 周',
    note: '胎儿这时开始能听到妈妈体内的低频声。句子要短、要有重复，念的时候慢一点，不用讲道理。',
  },
  {
    key: 'P1',
    name: '胎教 · 熟悉',
    range: '孕 28 周–出生',
    note: '听觉已经接近新生儿。可以让爸爸来念——爸爸的声音频率更低，隔着肚皮更容易传进去。',
  },
  {
    key: 'B0',
    name: '0–6 月',
    range: '听觉期',
    note: '听不懂词，但对节奏、拟声、上扬的语调有反应。念的时候把拟声词念得夸张一点。',
  },
  {
    key: 'B6',
    name: '6–12 月',
    range: '听懂词',
    note: '开始把词和东西对上。念到「勺子」「鞋子」时，指一指真实的那一个。',
  },
  {
    key: 'Y1',
    name: '1–2 岁',
    range: '单词句',
    note: '喜欢重复的结构。同一篇连讲一周也不会腻，重复正是他们学语言的方式。',
  },
  {
    key: 'Y2',
    name: '2–3 岁',
    range: '短句',
    note: '开始能接住「然后呢」。讲完停一下，等他补充，比直接翻页有用。',
  },
  {
    key: 'Y3',
    name: '3–6 岁',
    range: '完整故事',
    note: '能理解因果和反转。讲完可以问一个「为什么」，答案不重要，愿意想才重要。',
  },
  {
    key: 'LONG',
    name: '长篇',
    range: '3 岁以上 · 5–7 分钟',
    note: '时间宽裕的晚上再讲。中间可以停，不必一次讲完；孩子问「然后呢」，就说明还能往下走。',
  },
];

export function stageName(key: StoryStage): string {
  const hit = STORY_STAGES.filter(function (s) {
    return s.key === key;
  })[0];
  return hit ? hit.name : key;
}

export function stageRange(key: StoryStage): string {
  const hit = STORY_STAGES.filter(function (s) {
    return s.key === key;
  })[0];
  return hit ? hit.range : '';
}

export function stageNote(key: StoryStage): string {
  const hit = STORY_STAGES.filter(function (s) {
    return s.key === key;
  })[0];
  return hit ? hit.note : '';
}

function isYMD(s?: string | null): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '').slice(0, 10));
}

/**
 * 当前该讲哪一段。
 * bornAt 必须是真实出生日（没有就传空），weeks 是当前孕周。
 * 出生日还没到（预览日期被挪回孕期）时按孕期处理，不出现「月龄 -3」这种数。
 */
export function stageOf(input: { bornAt?: string; weeks?: number; today: string }): StoryStage {
  const bornAt = String(input.bornAt || '').slice(0, 10);
  if (isYMD(bornAt) && isYMD(input.today)) {
    const days = diffDays(bornAt, input.today);
    if (days >= 0) {
      if (days < 183) return 'B0';
      if (days < 365) return 'B6';
      if (days < 730) return 'Y1';
      if (days < 1095) return 'Y2';
      return 'Y3';
    }
  }
  const weeks = typeof input.weeks === 'number' ? input.weeks : 0;
  return weeks >= 28 ? 'P1' : 'P0';
}

/** 固定纪元的天序号：用它取模，跨设备、跨时区都得到同一个顺序 */
const EPOCH = '2024-01-01';

export function dayNumber(ymd: string): number {
  if (!isYMD(ymd)) return 0;
  return diffDays(EPOCH, ymd.slice(0, 10));
}

/**
 * 自然周序号：按 7 天取整。EPOCH（2024-01-01）恰好是周一，
 * 所以这就是周一起算的自然周，不需要再算星期几。
 */
export function weekNumber(ymd: string): number {
  return Math.floor(dayNumber(ymd) / 7);
}

/**
 * 本周固定篇：同一篇连念 7 天，周一换。
 *
 * 为什么只有胎教段要这个，而别的段不要：胎教唯一有证据的收益来自「同一段声音
 * 反复暴露」—— DeCasper & Spence 1986 是孕最后 6 周每天读同一段；Partanen 2013
 * 是听得越多出生后反应越强。每日轮换（dailyPicks）恰好是反方向：今天这三篇明天
 * 那三篇，一篇最多隔几天念一次，等于每次都是新的。
 *
 * 池子必须小，转完一圈才回头。12 篇韵文一轮 12 周，一篇念满 7 天；
 * 从 132 篇里抽一篇「一周念一次」，念完就再也不会碰上了，那不叫重复。
 */
export function weeklyPick<T extends { id: string }>(pool: T[], ymd: string): T | undefined {
  const n = pool.length;
  if (!n) return undefined;
  const w = weekNumber(ymd);
  return pool[((w % n) + n) % n];
}

/**
 * 一批几篇固定，一天看一批。
 *
 * 为什么不是每天往后滑一格：滑动窗口下「今天 [0,1,2]、明天 [1,2,3]」，
 * 三篇里有两篇和昨天重复，用户的感受是「怎么还是这些」。按整批轮换，
 * 今天的这一批和昨天那一批完全不重合，池子转完一圈才回头。
 * 池子不能整除时最后一批会绕回去补足（7 篇分 3 批 = 3+3+1），不重复同一批内部的两篇。
 */
export function batchCount(poolSize: number, count: number): number {
  if (poolSize <= 0 || count <= 0) return 0;
  return Math.max(1, Math.ceil(poolSize / count));
}

/**
 * 今日可讲的若干篇。offset 用于「换一批」，只在当天视图里生效，不落库。
 * 同一阶段池子小于 count 时按池子大小去重（不会把同一篇列两遍）。
 *
 * 起始下标不是 b*count，而是在 [0, n-count] 上均分：
 * 池子能整除时（6 篇分 2 批）两批完全不重合；不能整除时（7 篇分 3 批）
 * 相邻两批只重叠 1 篇。直接用 b*count 的话，7 篇的第 3 批会绕回开头，
 * 和次日的第 1 批重叠 2 篇 —— 七分之三的池子里有一大半是旧的。
 */
export function dailyPicks<T extends { id: string }>(pool: T[], ymd: string, count: number, offset: number): T[] {
  const n = pool.length;
  if (!n || count <= 0) return [];
  const want = Math.min(count, n);
  const batches = batchCount(n, count);
  const b = (((dayNumber(ymd) + offset) % batches) + batches) % batches;
  const start = batches > 1 ? Math.round((b * (n - want)) / (batches - 1)) : 0;
  const out: T[] = [];
  const seen: Record<string, true> = {};
  for (let i = 0; i < want; i++) {
    const item = pool[(start + i) % n];
    if (seen[item.id]) continue;
    seen[item.id] = true;
    out.push(item);
  }
  return out;
}

/**
 * 朗读时长：给孩子念比默读慢得多，按 200 字/分钟折算，向上取整。
 * 为什么不是四舍五入：314 字四舍五入成「1 分钟」，家长会以为讲一篇很快，
 * 实际念下来接近两分钟；宁可说得长一点，不要说到做不到。
 */
export function readingMinutes(paras: string[]): number {
  const chars = charCount(paras);
  return Math.max(1, Math.ceil(chars / 200));
}

/** 正文总字数，用于详情页标注 */
export function charCount(paras: string[]): number {
  let chars = 0;
  paras.forEach(function (p) {
    chars += p.replace(/\s/g, '').length;
  });
  return chars;
}
