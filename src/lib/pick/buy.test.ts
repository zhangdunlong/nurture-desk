import { describe, it, expect } from 'vitest';
import type { Ev } from '../../data/db';
import { PICK_ITEMS } from '../../knowledge/picks';
import {
  PICK_CUSTOM_TYPE,
  buildCustomPayload,
  cleanText,
  newCustomId,
  parsePriceFen,
  pickSpend,
  readCustom,
  readPickPrice,
  readPrice,
} from './buy';

function ev(type: string, payload: Record<string, unknown>, extra?: Partial<Ev>): Ev {
  return {
    id: 'e1',
    type: type,
    at: '2026-12-17T10:00:00.000Z',
    payload: payload,
    source: 'manual',
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    deviceId: 'dev',
    ...(extra || {}),
  };
}

describe('选品价格解析', function () {
  it('常规金额转成分', function () {
    expect(parsePriceFen('128')).toBe(12800);
    expect(parsePriceFen('59.9')).toBe(5990);
    expect(parsePriceFen('1,280.50')).toBe(128050);
    expect(parsePriceFen('¥59')).toBe(5900);
    expect(parsePriceFen(' 99.99 ')).toBe(9999);
  });

  it('赠品可以记 0', function () {
    expect(parsePriceFen('0')).toBe(0);
    expect(parsePriceFen('0.00')).toBe(0);
    expect(parsePriceFen('¥0')).toBe(0);
  });

  it('全角数字也能认', function () {
    expect(parsePriceFen('１２８')).toBe(12800);
    expect(parsePriceFen('５９．９')).toBe(5990);
  });

  it('非法输入一律 null', function () {
    ['', '   ', 'abc', '-5', '12.345', '1.2.3', '1e3', '¥', '十万'].forEach(function (t) {
      expect(parsePriceFen(t)).toBeNull();
    });
  });

  it('超过上限（一百万元）拒绝', function () {
    expect(parsePriceFen('1000000')).toBe(100000000);
    expect(parsePriceFen('1000000.01')).toBeNull();
  });

  it('读库里的价格：缺失、负数、非数字当没记，0 保留', function () {
    expect(readPrice(undefined)).toBeNull();
    expect(readPrice(null)).toBeNull();
    expect(readPrice('')).toBeNull();
    expect(readPrice('  ')).toBeNull();
    expect(readPrice(-1)).toBeNull();
    expect(readPrice('abc')).toBeNull();
    expect(readPrice(0)).toBe(0);
    expect(readPrice(12850)).toBe(12850);
    expect(readPrice('12850')).toBe(12850);
  });
});

describe('自选采购条目', function () {
  it('正常事件读出完整字段', function () {
    const c = readCustom(
      ev(PICK_CUSTOM_TYPE, {
        cid: 'pc-1',
        name: '  婴儿  指甲剪 ',
        cat: 'wash',
        qty: '1 个',
        note: '药店买',
        bought: true,
        priceFen: 4590,
        buyNote: '满减后',
      })
    );
    expect(c).not.toBeNull();
    expect(c && c.name).toBe('婴儿 指甲剪');
    expect(c && c.cat).toBe('wash');
    expect(c && c.qty).toBe('1 个');
    expect(c && c.note).toBe('药店买');
    expect(c && c.bought).toBe(true);
    expect(c && c.priceFen).toBe(4590);
    expect(c && c.buyNote).toBe('满减后');
  });

  it('缺名字、已删除、类型不对都当没有', function () {
    expect(readCustom(ev(PICK_CUSTOM_TYPE, { name: '   ' }))).toBeNull();
    expect(readCustom(ev(PICK_CUSTOM_TYPE, { name: '帽子' }, { deletedAt: '2026-12-18T00:00:00.000Z' }))).toBeNull();
    expect(readCustom(ev('pick', { name: '帽子' }))).toBeNull();
    expect(readCustom(null)).toBeNull();
  });

  it('未知分类回落到待产住院，bought 只认布尔 true', function () {
    const c = readCustom(ev(PICK_CUSTOM_TYPE, { name: '帽子', cat: 'unknown', bought: 'yes', priceFen: 'oops' }));
    expect(c && c.cat).toBe('birth');
    expect(c && c.bought).toBe(false);
    expect(c && c.priceFen).toBeNull();
    expect(c && c.cid).toBe('e1');
  });

  it('草稿拼 payload：填价即已备，空字段不写进库', function () {
    const p = buildCustomPayload({ name: '  出院帽子 ', cat: 'cloth', qty: '', note: '  ', priceFen: 2990 });
    expect(p.name).toBe('出院帽子');
    expect(p.cat).toBe('cloth');
    expect(p.bought).toBe(true);
    expect(p.priceFen).toBe(2990);
    expect('qty' in p).toBe(false);
    expect('note' in p).toBe(false);
  });

  it('没填价就是待买；编辑时保留原已备状态，清空价格会删掉字段', function () {
    const created = buildCustomPayload({ name: '背奶冰包', cat: 'feed', qty: '1 个', note: '上班用', priceFen: null });
    expect(created.bought).toBe(false);
    expect('priceFen' in created).toBe(false);

    const edited = buildCustomPayload(
      { name: '背奶冰包', cat: 'feed', qty: '', note: '上班用', priceFen: null },
      { ...created, cid: 'pc-1', priceFen: 3000, buyNote: '旧备注', bought: true },
      true
    );
    expect(edited.bought).toBe(true);
    expect(edited.cid).toBe('pc-1');
    expect('priceFen' in edited).toBe(false);
    expect('qty' in edited).toBe(false);

    const edited2 = buildCustomPayload(
      { name: '背奶冰包', cat: 'feed', qty: '1 个', note: '上班用', priceFen: 4500 },
      { ...created },
      false
    );
    expect(edited2.bought).toBe(true);
    expect(edited2.priceFen).toBe(4500);
  });

  it('cid 每次生成都不一样', function () {
    const a = newCustomId();
    const b = newCustomId();
    expect(a.indexOf('pc-')).toBe(0);
    expect(a).not.toBe(b);
  });

  it('文本清理折叠空白并截断', function () {
    expect(cleanText('  a\n b  ', 10)).toBe('a b');
    expect(cleanText('1234567890', 4)).toBe('1234');
    expect(cleanText(undefined, 4)).toBe('');
  });
});

describe('花费汇总', function () {
  it('内置只算记了价的，自选只算已备且记了价的，0 元也算记了价', function () {
    const s = pickSpend(
      [
        { priceFen: 9900, buyNote: '' },
        { priceFen: null, buyNote: '' },
        { priceFen: 0, buyNote: '赠品' },
      ],
      [
        { ...(readCustom(ev(PICK_CUSTOM_TYPE, { name: 'A', bought: true, priceFen: 4590 })) as NonNullable<ReturnType<typeof readCustom>>) },
        { ...(readCustom(ev(PICK_CUSTOM_TYPE, { name: 'B', bought: true, priceFen: null })) as NonNullable<ReturnType<typeof readCustom>>) },
        { ...(readCustom(ev(PICK_CUSTOM_TYPE, { name: 'C', bought: false, priceFen: 3000 })) as NonNullable<ReturnType<typeof readCustom>>) },
      ]
    );
    expect(s.totalFen).toBe(14490);
    expect(s.priced).toBe(3);
  });

  it('一条都没记价时汇总为 0', function () {
    expect(pickSpend([], [])).toEqual({ totalFen: 0, priced: 0 });
    expect(pickSpend([null, undefined, { priceFen: null, buyNote: '' }], [])).toEqual({ totalFen: 0, priced: 0 });
  });
});

describe('事件上的价格读取', function () {
  it('旧 pick 事件没有价格字段时返回 null', function () {
    expect(readPickPrice(ev('pick', { itemId: PICK_ITEMS[0].id }))).toEqual({ priceFen: null, buyNote: '' });
  });

  it('新 pick 事件读出价格与备注', function () {
    expect(readPickPrice(ev('pick', { itemId: 'x', priceFen: 12850, buyNote: ' 2 包 ' }))).toEqual({
      priceFen: 12850,
      buyNote: '2 包',
    });
  });
});
