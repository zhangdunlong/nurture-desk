/**
 * 故事库的聚合入口。
 *
 * 为什么按段落拆文件而不是一篇一个文件：改写时按段看整段的口径（字数、句长、
 * 有没有提问）比按篇看更有用；一篇一个文件会在 55 个文件里翻不到「这一段整体偏短」。
 * 顺序即上一篇/下一篇的顺序，排的时候把同一段里语气相近的放相邻。
 */
import type { Story, StoryStage } from '../core';
import { P0 } from './p0';
import { P0RHYME } from './p0-rhyme';
import { P1 } from './p1';
import { P1RHYME } from './p1-rhyme';
import { B0 } from './b0';
import { B6 } from './b6';
import { Y1 } from './y1';
import { Y2 } from './y2';
import { Y3 } from './y3';
import { LONG } from './long';
import { TIPS } from './tips';
import { TAIJIAO } from './taijiao';

/* P0RHYME / P1RHYME 排在各自散文段之后：韵文是「反复听同一段」用的，和散文
   轮换着念效果最好，放在段尾不会打乱原来按语气相近排的相邻顺序。 */
const RAW: Story[] = [...P0, ...P0RHYME, ...P1, ...P1RHYME, ...B0, ...B6, ...Y1, ...Y2, ...Y3, ...LONG];

/* 念法表与胎教两栏目都按 id 挂到篇上。缺了不出错，详情页就不会多出那一行 ——
   单测里另有断言要求「一篇都不许漏」，所以这里不做兜底文案。 */
export const STORIES: Story[] = RAW.map(function (s) {
  const tip = TIPS[s.id];
  const tj = TAIJIAO[s.id];
  const out: Story = Object.assign({}, s);
  if (tip) out.tip = tip;
  if (tj) {
    out.direction = tj.direction;
    out.toBaby = tj.toBaby;
  }
  return out;
});

/** 某一段的全部故事，保持文件里的顺序 */
export function storiesOf(stage: StoryStage): Story[] {
  return STORIES.filter(function (s) {
    return s.stage === stage;
  });
}

export function storyById(id: string): Story | undefined {
  return STORIES.filter(function (s) {
    return s.id === id;
  })[0];
}

/**
 * 胎教「本周固定篇」的池子：只用韵文，两段各用自己那一档。
 *
 * 为什么按段分池而不是两段共用一池：
 *  - P0 段（孕 20–27 周）用 P0 韵文 12 篇，一轮 12 周，刚好覆盖这一段并留出余量；
 *  - P1 段（孕 28 周–出生）用 P1 韵文 10 篇（古诗、对韵、原创童谣），一轮 10 周，
 *    和 28 周到出生的 12 周对得上，而且 P1 的韵文更长、更接近新生儿能听懂的语调。
 *  - 两池合起来是 22 篇，一轮 22 周 —— 孕晚期根本轮不完一圈，等于「一周换一篇」，
 *    退化成每日轮换，违背「同一段反复听」的初衷。池子小是故意的。
 */
/* 韵文 id 索引：从 STORIES 里取而不是直接返回原数组，是因为念法、胎教方向是挂在
   STORIES 上的，直接返回原始数组详情页会少几行。 */
function idsOf(list: Story[]): Record<string, true> {
  const out: Record<string, true> = {};
  list.forEach(function (s) {
    out[s.id] = true;
  });
  return out;
}
const P0_RHYME_IDS = idsOf(P0RHYME);
const P1_RHYME_IDS = idsOf(P1RHYME);

export function weeklyPoolOf(stage: StoryStage): Story[] {
  if (stage === 'P0') {
    return STORIES.filter(function (s) {
      return !!P0_RHYME_IDS[s.id];
    });
  }
  if (stage === 'P1') {
    return STORIES.filter(function (s) {
      return !!P1_RHYME_IDS[s.id];
    });
  }
  return [];
}
