import { describe, expect, it } from 'vitest';
import type { Ev } from '../data/db';
import { TRASH_DAYS, TRASH_MAX, addTombstone, deletedDaysAgo, recentTrash, removeTombstone, splitTrash } from './trash';

function ev(id: string, deletedAt?: string, at = '2026-12-01'): Ev {
  return {
    id: id,
    type: 'metric',
    at: at,
    payload: { kind: 'weight', value: 60 },
    source: 'manual',
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: deletedAt || '2026-12-01T09:00:00.000Z',
    deviceId: '本机',
    deletedAt: deletedAt,
  };
}

describe('回收站：墓碑怎么存', () => {
  it('活着的进 events、删掉的进 trash，两边不重叠', function () {
    const split = splitTrash([ev('a'), ev('b', '2026-12-09T10:00:00.000Z'), ev('c')]);
    expect(split.events.map((e) => e.id)).toEqual(['a', 'c']);
    expect(split.trash.map((e) => e.id)).toEqual(['b']);
  });

  it('墓碑按删除时间倒序：最近删的排最前', function () {
    const split = splitTrash([
      ev('old', '2026-12-01T10:00:00.000Z'),
      ev('new', '2026-12-09T10:00:00.000Z'),
      ev('mid', '2026-12-05T10:00:00.000Z'),
    ]);
    expect(split.trash.map((e) => e.id)).toEqual(['new', 'mid', 'old']);
  });

  it('没有 id 的脏行直接丢掉', function () {
    const broken = { ...ev(''), id: '' };
    const split = splitTrash([broken, ev('ok')]);
    expect(split.events.map((e) => e.id)).toEqual(['ok']);
    expect(split.trash.length).toBe(0);
  });

  it('同一个 id 只留一条，且是最新的那条', function () {
    const t = addTombstone(addTombstone([], ev('x', '2026-12-01T10:00:00.000Z')), ev('x', '2026-12-02T10:00:00.000Z'));
    expect(t.length).toBe(1);
    expect(t[0].deletedAt).toBe('2026-12-02T10:00:00.000Z');
  });

  it('新删的排在最前', function () {
    const t = addTombstone([ev('a', '2026-12-01T10:00:00.000Z')], ev('b', '2026-12-09T10:00:00.000Z'));
    expect(t.map((e) => e.id)).toEqual(['b', 'a']);
  });

  it('超过上限就截断，不会无限涨', function () {
    let t: Ev[] = [];
    for (let i = 0; i < TRASH_MAX + 20; i++) {
      t = addTombstone(t, ev('e' + i, '2026-12-09T10:' + String(i).padStart(2, '0') + ':00.000Z'));
    }
    expect(t.length).toBe(TRASH_MAX);
  });

  it('恢复后从墓碑里消失', function () {
    const t = removeTombstone([ev('a', '2026-12-01T10:00:00.000Z'), ev('b', '2026-12-01T10:00:00.000Z')], 'a');
    expect(t.map((e) => e.id)).toEqual(['b']);
  });
});

describe('回收站：30 天窗口', () => {
  it('按自然日算：今天删的 0 天，昨天 1 天', function () {
    expect(deletedDaysAgo(ev('x', '2026-12-10T23:30:00.000Z'), '2026-12-10')).toBe(0);
    expect(deletedDaysAgo(ev('x', '2026-12-09T00:10:00.000Z'), '2026-12-10')).toBe(1);
  });

  it('删除时间晚于「今天」（本机时钟往回拨）不算负数', function () {
    expect(deletedDaysAgo(ev('x', '2026-12-20T10:00:00.000Z'), '2026-12-10')).toBe(0);
  });

  it('窗口内留下、窗口外过滤掉', function () {
    const rows = [
      ev('today', '2026-12-10T10:00:00.000Z'),
      ev('edge', '2026-11-10T10:00:00.000Z'), // 正好 30 天
      ev('gone', '2026-11-09T10:00:00.000Z'), // 31 天
    ];
    expect(recentTrash(rows, '2026-12-10').map((e) => e.id)).toEqual(['today', 'edge']);
  });

  it('默认窗口就是 30 天', function () {
    expect(TRASH_DAYS).toBe(30);
  });

  it('没有 deletedAt 的行不进列表', function () {
    expect(recentTrash([ev('live')], '2026-12-10')).toEqual([]);
  });
});
