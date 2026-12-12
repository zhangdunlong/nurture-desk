/**
 * 故事库的聚合入口。
 *
 * 为什么按段落拆文件而不是一篇一个文件：改写时按段看整段的口径（字数、句长、
 * 有没有提问）比按篇看更有用；一篇一个文件会在 55 个文件里翻不到「这一段整体偏短」。
 * 顺序即上一篇/下一篇的顺序，排的时候把同一段里语气相近的放相邻。
 */
import type { Story, StoryStage } from '../core';
import { P0 } from './p0';
import { P1 } from './p1';
import { B0 } from './b0';
import { B6 } from './b6';
import { Y1 } from './y1';
import { Y2 } from './y2';
import { Y3 } from './y3';
import { LONG } from './long';
import { TIPS } from './tips';

const RAW: Story[] = [...P0, ...P1, ...B0, ...B6, ...Y1, ...Y2, ...Y3, ...LONG];

/* 念法表按 id 挂到篇上。缺了不出错，详情页就不会多出那一行 ——
   单测里另有断言要求「一篇都不许漏」，所以这里不做兜底文案。 */
export const STORIES: Story[] = RAW.map(function (s) {
  const tip = TIPS[s.id];
  return tip ? Object.assign({}, s, { tip: tip }) : s;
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
