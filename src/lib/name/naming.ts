/**
 * 取名参考 —— 只给「方向 + 候选字 + 可读性检查」，不评分、不判吉凶
 *
 * 为什么不给「打分」：
 * - 五格剖象（天格/人格/地格…）是 1918 年由日本传入的姓名学体系，与八字并非一套，
 *   且各家用字笔画口径（康熙笔画 / 现代规范笔画）不同，同一名字分数会互相冲突。
 * - 康熙笔画需逐字查《康熙字典》，本站没有可核验的字书数据，宁可不出，也不给错数。
 * 所以这里做三件能验证的事：五行方向、字义搭配、声调是否顺口。
 */

import { CANG_GAN, GAN, generates, WX_LIST, type BaziResult, type Wx } from './bazi';
import { charInfo, CHARS, NEUTRAL, type CharGender, type NameChar } from './chars';

export interface NameNeed {
  /** 建议优先补的五行（1–2 个） */
  wx: Wx[];
  /** 一句话说明为什么 */
  reason: string;
  /** 是否需要回避某五行 */
  avoid: Wx[];
}

/** 由四柱推出「补什么」：弱则生扶，强则克泄耗，中和则补最少 */
export function needOf(r: BaziResult): NameNeed {
  const me = r.dayMaster.wx;
  const shengMe = WX_LIST.filter(function (w) {
    return generates(w, me);
  })[0];
  const woSheng = WX_LIST.filter(function (w) {
    return generates(me, w);
  })[0];
  const counts = r.wuxing;
  const sorted = WX_LIST.slice().sort(function (a, b) {
    return counts[a] - counts[b] || WX_LIST.indexOf(a) - WX_LIST.indexOf(b);
  });

  /**
   * 补第二个五行时必须排除第一个。
   * 原先直接写 sorted[0] / sorted[1] 会撞车：偏强时「我生的」若正好也是全场最少的那个，
   * 就会给出 [金, 金] —— 界面按五行渲染分组键，重复键会让候选字分组渲染两遍。
   */
  function secondExcluding(used: Wx[]): Wx {
    const cand = sorted.filter(function (w) {
      return used.indexOf(w) < 0;
    });
    // 五行共五种、最多排除两种，cand 必非空；兜底只为满足类型
    return cand.length ? cand[0] : sorted[0];
  }

  if (r.strength.label === '偏弱') {
    return {
      wx: [shengMe, me],
      reason: '日主偏弱，按「弱宜生扶」的通行说法，优先用生我的' + shengMe + '与同我的' + me + '。',
      avoid: [],
    };
  }
  if (r.strength.label === '偏强') {
    const second = secondExcluding([woSheng, me]);
    return {
      wx: [woSheng, second],
      reason:
        '日主偏强，按「强宜克泄耗」的通行说法，优先用我生的' +
        woSheng +
        '，再参考全局偏少的' +
        second +
        '。',
      avoid: [me],
    };
  }
  return {
    wx: [sorted[0], sorted[1]],
    reason: '日主中和，按「补不足」的通行做法，优先用在四柱里最少的' + sorted[0] + '与' + sorted[1] + '。',
    avoid: [],
  };
}

export interface NameSuggestion {
  /** 姓 + 名 */
  full: string;
  /** 名（1–2 字） */
  given: string;
  chars: NameChar[];
  /** 三字全名的拼音与声调，例如 "zhang3 yu2 han2" */
  pinyin: string;
  /** 声调组合说明 */
  toneNote: string;
  /**
   * 名里两个字读音完全相同（如「雨宇」「梓涵」不算）。
   * 这类连读会被听成一个字，是少数能在本机确定判定的问题，所以单独标出来；
   * 方言、近音（z/zh、n/l）一律不猜。
   */
  sameSound: boolean;
}

/**
 * 性别：只影响「用字倾向」，不参与八字推算。
 *  - boy / girl → 滤掉明显偏另一侧的字（芷、婉、玥… / 铠、钧、岳…）
 *  - any        → 全用
 * 中性字（没标 g 的）两边都留，所以每个五行池两边都还剩得下 6 个以上。
 */
export type Gender = 'boy' | 'girl' | 'any';

function pickGender(list: NameChar[], gender: Gender): NameChar[] {
  if (gender === 'any') return list;
  const drop: CharGender = gender === 'boy' ? 'f' : 'm';
  const kept = list.filter(function (x) {
    return x.g !== drop;
  });
  // 万一某个五行池被滤空（改字库时容易发生），退回原池，别让候选区变成空白
  return kept.length >= 2 ? kept : list;
}

function poolOf(wx: Wx, gender: Gender): NameChar[] {
  return pickGender(CHARS[wx], gender);
}

/**
 * 给界面用的两个出口：让「取名方向」里的字库展示与「可念的组合」用同一套筛选，
 * 否则会出现「上面列着芷、下面候选里一个偏柔的字都没有」这种自相矛盾的画面。
 */
export function charsFor(wx: Wx, gender: Gender): NameChar[] {
  return poolOf(wx, gender);
}

export function neutralChars(gender: Gender): NameChar[] {
  return pickGender(NEUTRAL, gender);
}

/** 当前倾向的短标签，用在分组标题后面 */
export function genderTag(gender: Gender): string {
  return gender === 'boy' ? '男孩向' : gender === 'girl' ? '女孩向' : '';
}

/** 平（1、2 声）与仄（3、4 声） */
function isPing(t: number): boolean {
  return t === 1 || t === 2;
}

/** 环形左移；offset 超过长度时按周期折回，保证同一 offset 永远给同一批结果 */
function rotate<T>(list: T[], offset: number): T[] {
  if (!list.length) return list;
  const k = ((offset % list.length) + list.length) % list.length;
  return k === 0 ? list : list.slice(k).concat(list.slice(0, k));
}

/**
 * 生成候选名字：第一个字补 wx[0]，第二个字补 wx[1]（只有一个时用通用字）
 * 只做两项检查：两字声调不完全相同、尽量平仄交替。不做谐音与重名检查。
 *
 * 取字用「轮次」推进而不是把第一个字挖到底：原来内层循环会先用同一个首字凑满 limit，
 * 结果 6 条候选里 5 条同首字（如张铭沐/张铭沛/张铭沁…），没有比较价值。
 * 现在每一轮每个首字只出一组，先保证首字分散，再回头换第二个字。
 *
 * offset：候选字池整体轮换若干位。界面上的「换一批」就是把它 +1 —— 只换组合、
 * 不改补什么五行，所以换多少批都不会跳出同一个取字方向。
 */
export function suggestNames(
  surname: string,
  need: NameNeed,
  limit: number,
  gender: Gender = 'any',
  offset = 0
): NameSuggestion[] {
  const a = rotate(poolOf(need.wx[0], gender), offset);
  const b = rotate(
    need.wx.length > 1 ? poolOf(need.wx[1], gender) : pickGender(NEUTRAL, gender),
    offset * 3 + 1
  );
  const surnameTone = surnameToneOf(surname);
  const out: NameSuggestion[] = [];

  function build(c1: NameChar, c2: NameChar): NameSuggestion {
    const alternate = isPing(c1.tone) !== isPing(c2.tone);
    return {
      full: surname + c1.c + c2.c,
      given: c1.c + c2.c,
      chars: [c1, c2],
      pinyin: [c1, c2]
        .map(function (x) {
          return x.py + x.tone;
        })
        .join(' '),
      toneNote:
        (alternate ? '平仄交替' : '两字同为' + (isPing(c1.tone) ? '平声' : '仄声')) +
        '（' + c1.tone + '声 + ' + c2.tone + '声）',
      sameSound: c1.py === c2.py,
    };
  }

  function taken(c1: NameChar, c2: NameChar): boolean {
    const full = surname + c1.c + c2.c;
    return out.some(function (o) {
      return o.full === full;
    });
  }

  for (let round = 0; round < 4 && out.length < limit; round++) {
    for (let step = 0; step < a.length && out.length < limit; step++) {
      const c1 = a[step];
      // 姓与名首字同调时跳过，避免三字连读同调
      if (surnameTone && c1.tone === surnameTone && isPing(c1.tone) === isPing(surnameTone)) continue;
      // 该首字已经出过名字就进入下一轮，保证首字不重复
      const usedFirst = out.some(function (o) {
        return o.chars[0].c === c1.c;
      });
      if (usedFirst) continue;

      let picked = false;
      for (let t = 0; t < b.length && !picked; t++) {
        const c2 = b[(step * 5 + round * 7 + t) % b.length];
        if (c1.c === c2.c) continue;
        if (c1.tone === c2.tone) continue;
        const alternate = isPing(c1.tone) !== isPing(c2.tone);
        // 前两条允许同平同仄，之后只收平仄交替的
        if (!alternate && out.length >= 2) continue;
        out.push(build(c1, c2));
        picked = true;
      }
    }
  }

  /**
   * 兜底：字池按性别筛过之后会变小（例如「陈」+ 某五行只剩四五个首字可用），
   * 只靠上面那一轮会给出 4 条而不是 6 条。这里允许首字复用、只换第二个字，
   * 「两字不同调」仍然保留，避免候选区忽多忽少。
   */
  if (out.length < limit) {
    for (let i = 0; i < a.length && out.length < limit; i++) {
      const c1 = a[i];
      for (let t = 0; t < b.length && out.length < limit; t++) {
        const c2 = b[t];
        if (c1.c === c2.c || c1.tone === c2.tone) continue;
        if (taken(c1, c2)) continue;
        out.push(build(c1, c2));
      }
    }
  }

  return out;
}

/**
 * 单字名：姓 + 一个字。
 *
 * 为什么单独给一组：三个字念熟了很容易，两个字少了缓冲，姓与名的声调撞在一起
 * 会明显「别扭」（如 张-张 全一声）。这里优先给与姓不同调的字，池子不够时才放宽。
 */
export function suggestSingleNames(
  surname: string,
  need: NameNeed,
  limit: number,
  gender: Gender = 'any',
  offset = 0
): NameSuggestion[] {
  const pool = rotate(poolOf(need.wx[0], gender), offset);
  const surnameTone = surnameToneOf(surname);
  const out: NameSuggestion[] = [];

  function build(c: NameChar): NameSuggestion {
    return {
      full: surname + c.c,
      given: c.c,
      chars: [c],
      pinyin: c.py + c.tone,
      toneNote: surnameTone
        ? c.tone === surnameTone
          ? '与姓同调（' + c.tone + '声），连读较平'
          : '与姓不同调（' + surnameTone + '声 + ' + c.tone + '声）'
        : '单字名（' + c.tone + '声）',
      sameSound: false,
    };
  }

  // 第一轮只收与姓不同调的字；不够再放宽，宁可同调也不让这一组变空
  for (let i = 0; i < pool.length && out.length < limit; i++) {
    if (surnameTone && pool[i].tone === surnameTone) continue;
    out.push(build(pool[i]));
  }
  for (let i = 0; i < pool.length && out.length < limit; i++) {
    if (!surnameTone || pool[i].tone !== surnameTone) continue;
    out.push(build(pool[i]));
  }
  return out;
}

/** 含辈分字的组合：姓 + 辈分字 + 另一字，或姓 + 另一字 + 辈分字 */
export interface FixedSuggestion {
  full: string;
  /** 家里定的那个字 */
  fixed: string;
  /** 跟着补五行的那个字 */
  other: NameChar;
  /** 辈分字的位置：居中 / 居末 */
  position: 'mid' | 'end';
  /**
   * 与辈分字的声调关系。辈分字不在本机字库里时给 unknown ——
   * 这是一个诚实的缺口：我们不知道它读什么，就不能说「不同调」。
   */
  toneNote: string;
}

/**
 * 按辈分字生成组合。
 *
 * 辈分字（派语、字辈）是家里早定好的，不能改，所以这里反过来做：
 * 固定它，只给另一位置挑字。另一位置从「需补的五行池 + 中性字」里取，
 * 并尽量避开与辈分字同字、同音、同调（后两条只在字库认得该字时才算）。
 */
export function suggestWithFixed(
  surname: string,
  fixed: string,
  need: NameNeed,
  limit: number,
  gender: Gender = 'any'
): FixedSuggestion[] {
  const fixedChar = fixed ? fixed.slice(0, 1) : '';
  if (!fixedChar) return [];
  const info = charInfo(fixedChar);
  const pool: NameChar[] = [];
  const seen: Record<string, true> = {};
  need.wx
    .reduce(function (acc: NameChar[], w: Wx) {
      return acc.concat(poolOf(w, gender));
    }, [] as NameChar[])
    .concat(pickGender(NEUTRAL, gender))
    .forEach(function (c) {
      if (c.c === fixedChar || seen[c.c]) return;
      // 与辈分字同音（雨/宇）连读会被听成一个字，同调则更平
      if (info && c.py === info.py) return;
      seen[c.c] = true;
      pool.push(c);
    });

  const out: FixedSuggestion[] = [];
  const positions: ['mid' | 'end', string][] = [
    ['mid', '居中'],
    ['end', '居末'],
  ];
  positions.forEach(function (pos) {
    const picked: NameChar[] = [];
    // 先取与辈分字不同调的字，再放宽补满
    pool.forEach(function (c) {
      if (picked.length >= limit) return;
      if (info && c.tone === info.tone) return;
      picked.push(c);
    });
    pool.forEach(function (c) {
      if (picked.length >= limit) return;
      if (info && c.tone !== info.tone) return;
      picked.push(c);
    });
    picked.forEach(function (c) {
      const full = pos[0] === 'mid' ? surname + fixedChar + c.c : surname + c.c + fixedChar;
      out.push({
        full: full,
        fixed: fixedChar,
        other: c,
        position: pos[0],
        toneNote: info
          ? c.tone === info.tone
            ? '与辈分字同调（' + c.tone + ' 声）'
            : '与辈分字不同调（' + c.tone + ' 声 + ' + info.tone + ' 声）'
          : '辈分字不在字库内，声调未核对',
      });
    });
  });
  return out;
}

/** 姓的声调：只认常见单字姓的最后一位读音，识别不到返回 0 */
const SURNAME_TONE: Record<string, number> = {
  张: 1, 王: 2, 李: 3, 赵: 4, 刘: 2, 陈: 2, 杨: 2, 黄: 2, 周: 1, 吴: 2,
  徐: 2, 孙: 1, 胡: 2, 朱: 1, 高: 1, 林: 2, 何: 2, 郭: 1, 马: 3, 罗: 2,
  梁: 2, 宋: 4, 郑: 4, 谢: 4, 韩: 2, 唐: 2, 冯: 2, 于: 2, 董: 3, 萧: 1,
  程: 2, 曹: 2, 袁: 2, 邓: 4, 许: 3, 傅: 4, 沈: 3, 曾: 2, 彭: 2, 吕: 3,
  苏: 1, 卢: 2, 蒋: 3, 蔡: 4, 贾: 3, 丁: 1, 魏: 4, 薛: 1, 叶: 4, 阎: 2,
  余: 2, 潘: 1, 杜: 4, 戴: 4, 夏: 4, 钟: 1, 汪: 1, 田: 2, 任: 2, 姜: 1,
  范: 4, 方: 1, 石: 2, 姚: 2, 谭: 2, 廖: 4, 邹: 1, 熊: 2, 金: 1, 陆: 4,
  郝: 3, 孔: 3, 白: 2, 崔: 1, 康: 1, 毛: 2, 邱: 1, 秦: 2, 江: 1, 史: 3,
  顾: 4, 侯: 2, 邵: 4, 孟: 4, 龙: 2, 万: 4, 段: 4, 雷: 2, 钱: 2, 汤: 1,
  尹: 3, 黎: 2, 易: 4, 常: 2, 武: 3, 乔: 2, 贺: 4, 赖: 4, 龚: 1, 文: 2,
};

function surnameToneOf(surname: string): number {
  if (!surname) return 0;
  const last = surname.slice(surname.length - 1);
  return SURNAME_TONE[last] || 0;
}

/** 四柱里出现的地支 → 提示用（说明藏干怎么算的） */
export function monthMainQi(r: BaziResult): { gan: string; wxName: string } {
  const cang = CANG_GAN[r.pillars.month.zhi];
  return { gan: cang[0].gan, wxName: GAN[GAN.indexOf(cang[0].gan)] };
}
