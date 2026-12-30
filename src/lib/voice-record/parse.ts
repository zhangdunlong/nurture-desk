/**
 * 语音记录的文字解析：把一句话（语音识别结果，或手动敲的字）翻成一条或多条可保存的记录。
 *
 * 为什么解析要单独做成纯函数：
 *  - 语音识别本身不稳定：同音字、断句、数字写成汉字还是阿拉伯数字都可能出现；
 *  - 真正写库走的仍是快捷面板那套 addEvent / buildFeedPayload，
 *    所以这里只负责「听懂」，不碰 store —— 听错了最多是预览里显示错，不会写脏数据。
 *
 * 三条口径：
 *  1. 一句话可以有多件事（「左边喂了十分钟，换尿布」→ 喂奶 + 尿便两条），各自独立确认；
 *  2. 听不懂的部分不猜：宁可返回空让用户改字，也不要保存一条错的记录；
 *  3. 数字同时认阿拉伯数字与中文数字（十、十五、三十六、三十六点八、半个钟头）。
 */
import type { HomePhaseKind } from '../home/phase';
import {
  LOCHIA_AMOUNT_LABEL,
  LOCHIA_LABEL,
  MOOD_LABEL,
  type LochiaAmount,
  type LochiaColor,
  type MoodLevel,
} from '../birth/core';
import type { SleepKind } from '../nb/core';

export type VoiceIntentKind =
  | 'feed'
  | 'diaper'
  | 'sleep'
  | 'temp'
  | 'weight'
  | 'bp'
  | 'babyWeight'
  | 'fetal'
  | 'contraction'
  | 'mood'
  | 'lochia';

export type VoiceIntent =
  | {
      kind: 'feed';
      method: 'breast' | 'bottle' | 'mixed';
      leftMin: number;
      rightMin: number;
      volumeMl: number;
      label: string;
    }
  | { kind: 'diaper'; diaper: 'urine' | 'stool'; color: string; label: string }
  | { kind: 'sleep'; action: 'start' | 'stop' | 'record'; min: number; sleepKind: SleepKind; label: string }
  | { kind: 'temp'; tempC: number; label: string }
  | { kind: 'weight'; kg: number; label: string }
  | { kind: 'bp'; sys: number; dia: number; label: string }
  | { kind: 'babyWeight'; grams: number; label: string }
  | { kind: 'fetal'; count: number; label: string }
  | { kind: 'contraction'; action: 'start' | 'stop' | 'toggle'; label: string }
  | { kind: 'mood'; level: MoodLevel; label: string }
  | { kind: 'lochia'; color: LochiaColor; amount: LochiaAmount; label: string };

/** 各阶段首页快捷记录里有哪些项；语音解析出的类型不在当前阶段里时，界面会说明而不是硬存 */
export const PHASE_INTENTS: Record<HomePhaseKind, VoiceIntentKind[]> = {
  pregnancy: ['fetal', 'contraction', 'weight', 'bp'],
  postpartum: ['feed', 'sleep', 'diaper', 'babyWeight', 'lochia', 'temp', 'mood', 'weight', 'bp'],
  infant: ['feed', 'sleep', 'diaper', 'babyWeight', 'weight', 'bp', 'temp', 'mood'],
};

export function intentAllowed(kind: VoiceIntentKind, phase: HomePhaseKind): boolean {
  return PHASE_INTENTS[phase].indexOf(kind) >= 0;
}

/* ------------------------------------------------------------------ *
 *  数字：中文数字 → 阿拉伯数字
 * ------------------------------------------------------------------ */

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function cnSection(s: string): number | null {
  let total = 0;
  let num = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (ch in CN_DIGITS) {
      num = CN_DIGITS[ch];
      continue;
    }
    const unit = ch === '十' ? 10 : ch === '百' ? 100 : ch === '千' ? 1000 : 0;
    if (!unit) return null;
    if (num < 0) num = 1;
    total += num * unit;
    num = -1;
  }
  if (num >= 0) total += num;
  return total;
}

/** 中文整数或阿拉伯数字 → number；认不出返回 null。小数只认「点」后面的单个位（见 tempOf） */
export function cnToNumber(raw: string): number | null {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === '半') return 0.5;
  const n = cnSection(s);
  return n === null ? null : n;
}

const CN_RUN = /[零〇一二两三四五六七八九十百千]+/g;
/* 只在「数字带单位」时替换，避免把「一般」「一起」「一直」里的「一」也换成 1 */
const NUM_UNIT_NEXT = /^[分钟时个次下回毫升公千克斤刻天周月岁小]/;
const NUM_UNIT_PREV = /[度点第]/;

/** 把一句里带单位的中文整数换成阿拉伯数字（「十分钟」→「10分钟」，「三十七度五」→「37度5」） */
export function normalizeNumbers(text: string): string {
  return text.replace(CN_RUN, function (m: string, offset: number, whole: string) {
    const n = cnToNumber(m);
    if (n === null) return m;
    const next = whole.charAt(offset + m.length);
    const prev = offset > 0 ? whole.charAt(offset - 1) : '';
    if (/[十百千]/.test(m) || NUM_UNIT_NEXT.test(next) || (prev !== '' && NUM_UNIT_PREV.test(prev))) {
      return String(n);
    }
    return m;
  });
}

/** 归一化：去空白、全角数字转半角、中文数字转阿拉伯数字 */
export function normalizeVoiceText(raw: string): string {
  let t = String(raw == null ? '' : raw);
  t = t.replace(/[\uff10-\uff19]/g, function (c) {
    return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
  });
  t = t.replace(/[\s\u3000]+/g, '');
  t = normalizeNumbers(t);
  return t;
}

/* ------------------------------------------------------------------ *
 *  各条解析
 * ------------------------------------------------------------------ */

function clampRound(n: number, lo: number, hi: number): number | null {
  if (!isFinite(n) || n < lo || n > hi) return null;
  return Math.round(n);
}

const STOOL_COLOR_WORDS: [RegExp, string][] = [
  [/墨绿|胎便/, 'meconium'],
  [/黄绿|过渡/, 'transitional'],
  [/带血|有血|血丝|血便/, 'bloody'],
  [/灰白|陶土/, 'pale'],
  [/金黄|黄色|黄的/, 'yellow'],
  [/绿色|绿的/, 'green'],
];

function feedOf(t: string): VoiceIntent | null {
  const hasWord = /喂|吃|喝|奶|毫升|ml|母乳|亲喂|瓶喂|奶粉/.test(t);
  const hasSideMin = /左[^，。；]*?\d+分/.test(t) || /右[^，。；]*?\d+分/.test(t);
  if (!hasWord && !hasSideMin) return null;
  if (/奶瓶|瓶喂|奶粉|毫升|ml/.test(t) === false && /左|右/.test(t) === false && !/\d/.test(t)) return null;

  const leftM = t.match(/左(?:边|侧|乳)?[^0-9]{0,6}(\d+(?:\.\d+)?)\s*(?:分钟|分|min)?/);
  const rightM = t.match(/右(?:边|侧|乳)?[^0-9]{0,6}(\d+(?:\.\d+)?)\s*(?:分钟|分|min)?/);
  let left = leftM ? Math.round(Number(leftM[1])) : 0;
  let right = rightM ? Math.round(Number(rightM[1])) : 0;

  const volM = t.match(/(\d+(?:\.\d+)?)\s*(?:毫升|ml|毫)/);
  let vol = volM ? Math.round(Number(volM[1])) : 0;
  if (!vol && /奶瓶|瓶喂|奶粉/.test(t)) {
    const bare = t.match(/(?:奶瓶|瓶喂|奶粉)[^0-9]{0,4}(\d+(?:\.\d+)?)/);
    if (bare) vol = Math.round(Number(bare[1]));
  }

  /* 没写左右、只说了分钟数（「喂了十五分钟」）：记在左侧，和面板里只填一边时同口径 */
  if (!left && !right && !vol) {
    const anyMin = t.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分)/);
    if (anyMin) left = Math.round(Number(anyMin[1]));
  }
  if (left > 600 || right > 600 || vol > 1000) return null;
  if (!left && !right && !vol) return null;

  const method: 'breast' | 'bottle' | 'mixed' = vol > 0 && (left > 0 || right > 0) ? 'mixed' : vol > 0 ? 'bottle' : 'breast';
  let label = '';
  if (method === 'breast') label = '亲喂 · 左 ' + left + ' / 右 ' + right + ' 分';
  else if (method === 'mixed') label = '混合 · 左 ' + left + ' / 右 ' + right + ' 分 + ' + vol + ' ml';
  else label = '瓶喂 · ' + vol + ' ml';
  return { kind: 'feed', method: method, leftMin: left, rightMin: right, volumeMl: vol, label: label };
}

function diaperOf(t: string): VoiceIntent | null {
  if (!/尿|便|拉|臭臭|粑粑|湿了/.test(t)) return null;
  /* 「拉」单字才算大便，避免「拉链」之类；「拉了」「拉屎」都算 */
  const stool = /大便|便便|臭臭|粑粑|拉屎|拉了|拉肚子|有便/.test(t);
  const urine = /小便|尿|湿了|尿布/.test(t);
  if (!stool && !urine) return null;
  if (stool && !urine) {
    let color = '';
    for (let i = 0; i < STOOL_COLOR_WORDS.length; i++) {
      if (STOOL_COLOR_WORDS[i][0].test(t)) {
        color = STOOL_COLOR_WORDS[i][1];
        break;
      }
    }
    const colorName: Record<string, string> = {
      meconium: '墨绿',
      transitional: '黄绿',
      yellow: '金黄',
      green: '绿色',
      pale: '灰白',
      bloody: '带血',
    };
    const label = color ? '大便 · ' + colorName[color] : '大便 · 颜色没说（下面选一下）';
    return { kind: 'diaper', diaper: 'stool', color: color, label: label };
  }
  return { kind: 'diaper', diaper: 'urine', color: '', label: '小便 · 湿尿布一次' };
}

function sleepOf(t: string): VoiceIntent | null {
  if (!/睡|醒/.test(t)) return null;
  const kind: SleepKind = /晚上|夜里|夜间|夜/.test(t) ? 'night' : 'nap';
  if (/醒了|睡醒|醒来|起床|不睡|睡饱了/.test(t)) {
    return { kind: 'sleep', action: 'stop', min: 0, sleepKind: kind, label: '睡醒了 · 结束睡眠计时' };
  }
  const hourM = t.match(/(\d+(?:\.\d+)?)\s*(?:个?小时|钟头)/) || t.match(/半个?(?:小时|钟头)/);
  const minM = t.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分)/) || t.match(/(\d+)?\s*刻钟/);
  if (hourM) {
    const min = hourM[0].indexOf('半') >= 0 ? 30 : Math.round(Number(hourM[1]) * 60);
    if (min > 0 && min <= 1440) {
      return {
        kind: 'sleep',
        action: 'record',
        min: min,
        sleepKind: kind,
        label: (kind === 'night' ? '夜间睡眠' : '小睡') + ' · 补记 ' + min + ' 分钟',
      };
    }
    return null;
  }
  if (minM) {
    const min = /刻钟/.test(minM[0])
      ? Math.round((minM[1] ? Number(minM[1]) : 1) * 15)
      : Math.round(Number(minM[1]));
    if (min > 0 && min <= 1440) {
      return {
        kind: 'sleep',
        action: 'record',
        min: min,
        sleepKind: kind,
        label: (kind === 'night' ? '夜间睡眠' : '小睡') + ' · 补记 ' + min + ' 分钟',
      };
    }
    return null;
  }
  return { kind: 'sleep', action: 'start', min: 0, sleepKind: kind, label: (kind === 'night' ? '夜间睡眠' : '小睡') + ' · 开始计时' };
}

function tempOf(t: string): VoiceIntent | null {
  if (!/体温|温度|发烧|度数/.test(t)) return null;
  /* 36.8 度 / 36 度 8 / 36 点 8 三种写法都认 */
  let v = NaN;
  const dot = t.match(/(\d+)\s*(?:度|点)\s*([0-9])/);
  if (dot) {
    v = Number(dot[1]) + Number(dot[2]) / 10;
  } else {
    const plain = t.match(/(\d+(?:\.\d+)?)\s*度?/);
    if (plain) v = Number(plain[1]);
  }
  if (!isFinite(v)) return null;
  const fixed = Math.round(v * 10) / 10;
  if (fixed < 34 || fixed > 43) return null;
  return { kind: 'temp', tempC: fixed, label: '体温 · ' + fixed + '℃' };
}

function weightOf(t: string): VoiceIntent | null {
  if (!/体重|称重|称了|多重/.test(t)) return null;
  const m = t.match(/(\d+(?:\.\d+)?)\s*(公斤|千克|kg|斤|克)?/);
  if (!m) return null;
  const num = Number(m[1]);
  const unit = m[2] || '公斤';
  const kg = unit === '斤' ? num / 2 : unit === '克' ? num / 1000 : num;
  if (!isFinite(kg)) return null;
  const baby = /宝宝|娃|孩子|儿子|女儿|婴儿|小朋友/.test(t);
  if (baby) {
    const grams = clampRound(kg * 1000, 500, 20000);
    if (grams === null) return null;
    return { kind: 'babyWeight', grams: grams, label: '宝宝体重 · ' + grams + ' g' };
  }
  const v = Math.round(kg * 10) / 10;
  if (v < 25 || v > 200) return null;
  return { kind: 'weight', kg: v, label: '体重 · ' + v + ' kg' };
}

function bpOf(t: string): VoiceIntent | null {
  if (!/血压/.test(t)) return null;
  const m = t.match(/(\d{2,3})[^0-9]{0,4}(\d{2,3})/);
  if (!m) return null;
  const sys = Number(m[1]);
  const dia = Number(m[2]);
  if (sys < 60 || sys > 260 || dia < 30 || dia > 180 || dia >= sys) return null;
  return { kind: 'bp', sys: sys, dia: dia, label: '血压 · ' + sys + '/' + dia + ' mmHg' };
}

function fetalOf(t: string): VoiceIntent | null {
  if (!/胎动/.test(t)) return null;
  const m = t.match(/(\d+)\s*(?:次|下|回)/) || t.match(/动了\s*(\d+)/);
  const count = m ? Math.round(Number(m[1])) : 1;
  if (!(count >= 1) || count > 999) return null;
  return { kind: 'fetal', count: count, label: '胎动 · 记 ' + count + ' 次' };
}

function contractionOf(t: string): VoiceIntent | null {
  if (!/宫缩/.test(t)) return null;
  if (/结束|停了|没了|过去|完了|不疼了/.test(t)) {
    return { kind: 'contraction', action: 'stop', label: '宫缩 · 结束并保存这次计时' };
  }
  if (/开始|来了|又来了|又紧/.test(t)) {
    return { kind: 'contraction', action: 'start', label: '宫缩 · 开始计时' };
  }
  return { kind: 'contraction', action: 'toggle', label: '宫缩 · 开始或结束这一次' };
}

const MOOD_WORDS: [RegExp, MoodLevel][] = [
  [/很差|糟透|非常差|特别差|很糟/, 1],
  [/低落|不好|难过|想哭|很烦|焦虑|崩溃|郁闷/, 2],
  [/一般|平平|还行吧/, 3],
  [/不错|还好|挺好|还可以|蛮好/, 4],
  [/很好|特别好|开心|高兴|超好|棒/, 5],
];

function moodOf(t: string): VoiceIntent | null {
  if (!/心情|情绪/.test(t)) return null;
  const num = t.match(/心情[^0-9]{0,3}([1-5])/);
  if (num) {
    const lv = Number(num[1]) as MoodLevel;
    return { kind: 'mood', level: lv, label: '心情 · ' + MOOD_LABEL[lv] };
  }
  for (let i = 0; i < MOOD_WORDS.length; i++) {
    if (MOOD_WORDS[i][0].test(t)) {
      return { kind: 'mood', level: MOOD_WORDS[i][1], label: '心情 · ' + MOOD_LABEL[MOOD_WORDS[i][1]] };
    }
  }
  return null;
}

function lochiaOf(t: string): VoiceIntent | null {
  if (!/恶露/.test(t)) return null;
  let color: LochiaColor = 'red';
  if (/褐色|暗褐|棕色/.test(t)) color = 'brown';
  else if (/粉色|淡粉|粉红|浆液/.test(t)) color = 'pink';
  else if (/黄白|白色|白的/.test(t)) color = 'white';
  else if (/鲜红|暗红|红色/.test(t)) color = 'red';
  let amount: LochiaAmount = 'normal';
  if (/很多|浸透|湿透|大量/.test(t)) amount = 'soaked';
  else if (/偏多|比较多|多/.test(t)) amount = 'heavy';
  else if (/少量|很少|量少|点点|护垫|偏少/.test(t)) amount = 'spot';
  return { kind: 'lochia', color: color, amount: amount, label: '恶露 · ' + LOCHIA_LABEL[color] + ' · ' + LOCHIA_AMOUNT_LABEL[amount].split('（')[0] };
}

/* ------------------------------------------------------------------ *
 *  入口
 * ------------------------------------------------------------------ */

export interface VoiceParseResult {
  /** 归一化之后的文字（界面回显用） */
  text: string;
  intents: VoiceIntent[];
}

/**
 * 把一句话翻成记录。各条互不排斥：一句话里提到几件事就返回几条，
 * 顺序固定（喂养 → 尿便 → 睡眠 → 体温 → 体重 → 血压 → 胎动 → 宫缩 → 心情 → 恶露）。
 */
export function parseVoiceText(raw: string): VoiceParseResult {
  const text = normalizeVoiceText(raw);
  if (!text) return { text: '', intents: [] };
  const out: VoiceIntent[] = [];
  const feed = feedOf(text);
  if (feed) out.push(feed);
  const diaper = diaperOf(text);
  if (diaper) out.push(diaper);
  const sleep = sleepOf(text);
  if (sleep) out.push(sleep);
  const temp = tempOf(text);
  if (temp) out.push(temp);
  const weight = weightOf(text);
  if (weight) out.push(weight);
  const bp = bpOf(text);
  if (bp) out.push(bp);
  const fetal = fetalOf(text);
  if (fetal) out.push(fetal);
  const contraction = contractionOf(text);
  if (contraction) out.push(contraction);
  const mood = moodOf(text);
  if (mood) out.push(mood);
  const lochia = lochiaOf(text);
  if (lochia) out.push(lochia);
  return { text: text, intents: out };
}
