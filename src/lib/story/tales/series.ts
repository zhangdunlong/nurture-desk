/**
 * 原创系列分组（静态清单，不新增数据库字段）。
 *
 * 2026-12 首批 12 篇 P1 原创按每三篇一组接入，四组依次是：
 * 榛子镇夜班车 → 楼上和楼下 → 海边的小铺子 → 在等你的日子里。
 * 「全部故事」在 P1 下展示这四组，点进去按组内顺序读；组末预告下一组。
 * 旧 ID、次序与深链都不变，这里只是额外的分组视图。
 */
import type { StoryStage } from '../core';

export interface StorySeries {
  key: string;
  title: string;
  stage: StoryStage;
  /** 组内顺序即阅读顺序 */
  ids: string[];
}

export const STORY_SERIES: StorySeries[] = [
  {
    key: 'night-bus',
    title: '榛子镇夜班车',
    stage: 'P1',
    ids: ['p1-night-stop', 'p1-puddle-ferry', 'p1-quiet-bell'],
  },
  {
    key: 'up-down',
    title: '楼上和楼下',
    stage: 'P1',
    ids: ['p1-flour-map', 'p1-upstairs-piano', 'p1-unclaimed-scarf'],
  },
  {
    key: 'seaside',
    title: '海边的小铺子',
    stage: 'P1',
    ids: ['p1-shell-repair', 'p1-blue-postcard', 'p1-beach-seat'],
  },
  {
    key: 'waiting',
    title: '在等你的日子里',
    stage: 'P1',
    ids: ['p1-tiny-shelf', 'p1-slow-elevator', 'p1-goodnight-rehearsal'],
  },
];

export function seriesOfStage(stage: StoryStage): StorySeries[] {
  return STORY_SERIES.filter(function (s) {
    return s.stage === stage;
  });
}

export function seriesByKey(key: string): StorySeries | undefined {
  return STORY_SERIES.filter(function (s) {
    return s.key === key;
  })[0];
}

/** 下一组（按静态清单顺序，不跨分段）；没有返回 undefined */
export function nextSeriesOf(key: string): StorySeries | undefined {
  const idx = STORY_SERIES.map(function (s) {
    return s.key;
  }).indexOf(key);
  if (idx < 0 || idx >= STORY_SERIES.length - 1) return undefined;
  return STORY_SERIES[idx + 1];
}
