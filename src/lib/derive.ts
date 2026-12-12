import { fromEDD, fromLMP, fromUltrasound, type Gestation } from './gestation';
import { scheduleNodes, nextNode, type ScheduledNode } from './schedule';
import type { Profile } from '../data/db';

export function gestationOf(p: Profile, today: string): Gestation {
  if (p.eddSource === 'edd' && p.customEdd) return fromEDD(p.customEdd, today);
  if (p.eddSource === 'us' && p.usDate && typeof p.usWeeks === 'number' && typeof p.usDays === 'number') {
    return fromUltrasound(p.usDate, p.usWeeks, p.usDays, today);
  }
  return fromLMP(p.lmp, today);
}

export function roadmapOf(p: Profile, today: string, doneIds: string[]): ScheduledNode[] {
  const g = gestationOf(p, today);
  return scheduleNodes(g.edd, today, doneIds);
}

export function nextOf(nodes: ScheduledNode[]): ScheduledNode | undefined {
  return nextNode(nodes);
}
