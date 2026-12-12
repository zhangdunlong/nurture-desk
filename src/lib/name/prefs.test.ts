import { describe, expect, it } from 'vitest';
import {
  cleanGen,
  cleanPicks,
  cleanSurname,
  EMPTY,
  hasContent,
  MAX_PICKS,
  readPrefs,
  resolvePrefs,
  togglePick,
} from './prefs';

describe('清洗用户输入', () => {
  it('姓氏只留汉字，最多两个字', function () {
    expect(cleanSurname(' 张 ')).toBe('张');
    expect(cleanSurname('欧阳')).toBe('欧阳');
    expect(cleanSurname('欧阳娜娜')).toBe('欧阳');
    expect(cleanSurname('zhang')).toBe('');
    expect(cleanSurname('张·')).toBe('张');
    expect(cleanSurname(undefined)).toBe('');
  });

  it('辈分字只取一个汉字，贴多个字不会混进去', function () {
    expect(cleanGen('思')).toBe('思');
    expect(cleanGen('思远')).toBe('思');
    expect(cleanGen(' ')).toBe('');
    expect(cleanGen(42)).toBe('');
  });

  it('备选名字去重、去空、按上限截断', function () {
    expect(cleanPicks(['雨涵', '雨涵', '', ' 木 ', 'x'])).toEqual(['雨涵', '木']);
    const many = [];
    for (let i = 0; i < MAX_PICKS + 5; i++) many.push('安' + String.fromCharCode(0x4e00 + i));
    expect(cleanPicks(many).length).toBe(MAX_PICKS);
    expect(cleanPicks('雨涵')).toEqual([]);
    expect(cleanPicks(null)).toEqual([]);
  });
});

describe('读档案里的那份偏好', () => {
  it('不是对象就是「没写过」', function () {
    expect(readPrefs(null)).toBe(null);
    expect(readPrefs(undefined)).toBe(null);
    expect(readPrefs('张')).toBe(null);
    expect(readPrefs([1, 2])).toBe(null);
  });

  it('残缺 / 越界的数据被归一成可用值', function () {
    const p = readPrefs({ surname: '张张张三', gender: '别的', gen: '思远', picks: ['雨涵', 3, '雨涵'] });
    expect(p).not.toBe(null);
    expect(p!.surname).toBe('张张');
    expect(p!.gender).toBe('any');
    expect(p!.gen).toBe('思');
    expect(p!.picks).toEqual(['雨涵']);
  });

  it('hasContent 只认内容，不认时间戳', function () {
    expect(hasContent(EMPTY)).toBe(false);
    expect(hasContent(Object.assign({}, EMPTY, { at: '2026-12-12T00:00:00Z' }))).toBe(false);
    expect(hasContent(Object.assign({}, EMPTY, { surname: '张' }))).toBe(true);
    expect(hasContent(Object.assign({}, EMPTY, { picks: ['安'] }))).toBe(true);
  });
});

describe('档案与本机旧值谁说了算', () => {
  it('档案里有时间戳就只认档案 —— 哪怕三样都是空的', function () {
    /* 这是「清空后又从本机旧值长回来」的防线：
       用户主动清掉姓氏，档案记下了空值 + 时间戳，本机镜像不该再把它顶回来。 */
    const r = resolvePrefs({ surname: '', gender: 'any', gen: '', picks: [], at: '2026-12-12T10:00:00Z' }, { surname: '张' });
    expect(r.prefs.surname).toBe('');
    expect(r.migrated).toBe(false);
  });

  it('档案里有内容但没时间戳（旧版本 / 备份带来的）也照用', function () {
    const r = resolvePrefs({ surname: '李' }, { surname: '张' });
    expect(r.prefs.surname).toBe('李');
    expect(r.migrated).toBe(false);
  });

  it('档案里什么都没有时退回本机旧值，并标记要迁移', function () {
    const r = resolvePrefs(undefined, { surname: '张', gender: 'girl' });
    expect(r.prefs.surname).toBe('张');
    expect(r.prefs.gender).toBe('girl');
    expect(r.migrated).toBe(true);
  });

  it('两边都没有就是一个干净的空偏好，不需要迁移', function () {
    const r = resolvePrefs(null, null);
    expect(r.prefs).toEqual(EMPTY);
    expect(r.migrated).toBe(false);
  });
});

describe('备选清单', () => {
  it('点一次加入，再点一次取消', function () {
    const a = togglePick([], '雨涵');
    expect(a).toEqual(['雨涵']);
    expect(togglePick(a, '雨涵')).toEqual([]);
  });

  it('按加入顺序保留，到上限后不再增加', function () {
    let list: string[] = [];
    for (let i = 0; i < MAX_PICKS + 3; i++) list = togglePick(list, '字' + i);
    expect(list.length).toBe(MAX_PICKS);
    expect(list[0]).toBe('字0');
    /* 上限满了仍允许取消，否则用户会被卡死 */
    expect(togglePick(list, '字0').length).toBe(MAX_PICKS - 1);
  });
});
