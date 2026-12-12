import { describe, expect, it } from 'vitest';
import {
  FEE_CATEGORIES,
  FEE_MAX_FEN,
  FEE_PAYS,
  feeByNode,
  feeOfEvent,
  fmtMoney,
  fmtYuan,
  isInsured,
  insuredOf,
  monthOf,
  parseFen,
  recent,
  summarize,
  type FeeRec,
} from './fee';
import type { Ev } from '../data/db';

function rec(over: Partial<FeeRec>): FeeRec {
  return {
    id: 'x',
    at: '2026-12-01',
    nodeId: '',
    item: '彩超',
    amountFen: 10000,
    category: '检查费',
    pay: '微信',
    note: '',
    insFen: 0,
    ...over,
  };
}

function ev(over: Partial<Ev>): Ev {
  /* Ev 的 source/createdAt/updatedAt/deviceId 是必填的。这里把它们补全，
     再叠测试想改的字段 —— 直接 Partial<Ev> 展开会把没写的可选项变成
     undefined，和必填字段的联合类型对不上。 */
  return {
    id: 'e1',
    type: 'check_fee',
    at: '2026-12-01',
    payload: { item: '彩超', amountFen: 28000, category: '检查费', pay: '医保统筹' },
    source: 'manual',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deviceId: 'dev',
    ...over,
  } as Ev;
}

describe('金额解析', function () {
  it('整数、一位小数、两位小数都对得上', function () {
    expect(parseFen('280')).toBe(28000);
    expect(parseFen('280.5')).toBe(28050);
    expect(parseFen('280.05')).toBe(28005);
    expect(parseFen('0.01')).toBe(1);
  });

  /* 粘贴过来的金额常带这些东西。少剥一种，用户就会看到「金额填得不对」却不知道自己错在哪 */
  it('容忍货币符号、千分位、空格和全角数字', function () {
    expect(parseFen('¥1,280.50')).toBe(128050);
    expect(parseFen(' 280 元 ')).toBeNull(); // 「元」不剥，宁可报错也别猜
    expect(parseFen('２８０')).toBe(28000);
    expect(parseFen('1，280')).toBe(128000);
  });

  it('空、非数字、负数、零、超过上限都不接受', function () {
    expect(parseFen('')).toBeNull();
    expect(parseFen('abc')).toBeNull();
    expect(parseFen('-10')).toBeNull();
    expect(parseFen('0')).toBeNull();
    expect(parseFen('1.234')).toBeNull(); // 三位小数：多半是多打了，不截断
    expect(parseFen('10000001')).toBeNull();
    expect(parseFen(String(FEE_MAX_FEN / 100))).toBe(FEE_MAX_FEN);
  });

  /* 浮点陷阱：0.07 元在 JS 里是 0.07000000000000001，
     直接 *100 再取整会得到 7，但用 toFixed 之类再转又可能变 6。这条把它钉住。 */
  it('分不做浮点截断', function () {
    expect(parseFen('0.07')).toBe(7);
    expect(parseFen('29.9')).toBe(2990);
    expect(parseFen('1234.56')).toBe(123456);
  });
});

describe('金额显示', function () {
  it('整数不带小数、有角分补两位、带千分位', function () {
    expect(fmtYuan(28000)).toBe('280');
    expect(fmtYuan(28050)).toBe('280.50');
    expect(fmtYuan(128050)).toBe('1,280.50');
    expect(fmtYuan(1234567)).toBe('12,345.67');
    expect(fmtMoney(28000)).toBe('¥280');
  });

  it('解析和显示能来回对上', function () {
    const list = [1, 7, 99, 100, 2990, 28050, 128050, 999999];
    list.forEach(function (fen) {
      expect(parseFen(fmtYuan(fen))).toBe(fen);
    });
  });
});

describe('事件转花费', function () {
  it('正常一条能转出来', function () {
    const f = feeOfEvent(ev({}));
    expect(f).not.toBeNull();
    expect(f && f.amountFen).toBe(28000);
    expect(f && f.item).toBe('彩超');
  });

  it('缺项目名、金额非法、已删除都不算数', function () {
    expect(feeOfEvent(ev({ payload: { amountFen: 100 } }))).toBeNull();
    expect(feeOfEvent(ev({ payload: { item: '挂号', amountFen: 0 } }))).toBeNull();
    expect(feeOfEvent(ev({ payload: { item: '挂号', amountFen: 'abc' } }))).toBeNull();
    expect(feeOfEvent(ev({ deletedAt: '2026-12-02T00:00:00Z' }))).toBeNull();
    expect(feeOfEvent(ev({ type: 'metric' }))).toBeNull();
  });

  it('at 只取日期部分，备注从事件上取', function () {
    const f = feeOfEvent(ev({ at: '2026-12-03T10:20:30.000Z', note: '含一次加急' }));
    expect(f && f.at).toBe('2026-12-03');
    expect(f && f.note).toBe('含一次加急');
  });
});

describe('汇总', function () {
  const list = [
    rec({ id: 'a', at: '2026-11-20', amountFen: 48000, category: '检查费', pay: '医保统筹' }),
    rec({ id: 'b', at: '2026-12-01', amountFen: 18000, category: '检查费', pay: '微信' }),
    rec({ id: 'c', at: '2026-12-01', amountFen: 2000, category: '交通', pay: '支付宝' }),
    rec({ id: 'd', at: '2026-12-08', amountFen: 30000, category: '药品耗材', pay: '医保个账' }),
  ];

  it('总额、笔数、平均都对', function () {
    const s = summarize(list);
    expect(s.total).toBe(48000 + 18000 + 2000 + 30000);
    expect(s.count).toBe(4);
    expect(s.avg).toBe(Math.round(98000 / 4));
  });

  /* 「医保统筹」和「商业保险」不是当场从兜里出的，自付要单独算。
     个账算自付 —— 那还是自己的钱，只是渠道不同。 */
  it('医保统筹不算自付，个账算自付', function () {
    const s = summarize(list);
    expect(s.insured).toBe(48000);
    expect(s.selfPay).toBe(98000 - 48000);
    expect(isInsured('医保统筹')).toBe(true);
    expect(isInsured('商业保险')).toBe(true);
    expect(isInsured('医保个账')).toBe(false);
  });

  it('按类别降序、按月份升序', function () {
    const s = summarize(list);
    expect(
      s.byCategory.map(function (b) {
        return b.key + ':' + b.total;
      })
    ).toEqual(['检查费:66000', '药品耗材:30000', '交通:2000']);
    expect(
      s.byMonth.map(function (b) {
        return b.key + ':' + b.total;
      })
    ).toEqual(['2026-11:48000', '2026-12:50000']);
  });

  it('最贵的一笔能挑出来', function () {
    expect(summarize(list).max && summarize(list).max!.id).toBe('a');
  });

  it('空列表不炸，也不给出 NaN', function () {
    const s = summarize([]);
    expect(s.total).toBe(0);
    expect(s.avg).toBe(0);
    expect(s.selfPay).toBe(0);
    expect(s.max).toBeNull();
    expect(s.byCategory).toEqual([]);
  });

  /* 金额一样时必须有稳定的次序，否则同一份数据两次渲染顺序不同，列表会「跳」 */
  it('金额相同的类别按名字排，顺序稳定', function () {
    const s = summarize([
      rec({ id: 'p', category: '交通', amountFen: 5000 }),
      rec({ id: 'q', category: '检查费', amountFen: 5000 }),
    ]);
    expect(
      s.byCategory.map(function (b) {
        return b.key;
      })
    ).toEqual(['交通', '检查费']);
  });
});

describe('按节点归集与最近几条', function () {
  it('没有关联节点的账不进按节点归集', function () {
    const by = feeByNode([
      rec({ id: 'a', nodeId: 'nt', amountFen: 1000 }),
      rec({ id: 'b', nodeId: '', amountFen: 9999 }),
      rec({ id: 'c', nodeId: 'nt', amountFen: 2000 }),
    ]);
    expect(Object.keys(by)).toEqual(['nt']);
    expect(by['nt'].total).toBe(3000);
    expect(by['nt'].count).toBe(2);
  });

  it('最近几条按日期倒序，同一天后记的在前', function () {
    const out = recent(
      [
        rec({ id: 'a', at: '2026-12-01' }),
        rec({ id: 'b', at: '2026-12-03' }),
        rec({ id: 'z', at: '2026-12-03' }),
      ],
      2
    );
    expect(out.map(function (f) { return f.id; })).toEqual(['z', 'b']);
  });

  it('月份取前 7 位', function () {
    expect(monthOf('2026-12-08')).toBe('2026-12');
    expect(monthOf('')).toBe('');
  });
});

/**
 * 一张单子统筹出一部分、自己出一部分是常态（医保结算单本来就是这么开的）。
 * 以前只能整笔挂在某个渠道上，于是「自己付」要么多算要么少算 ——
 * 这组断言钉住的就是「全额照记、其中多少不算自付」这个口径。
 */
describe('混合支付（一笔里含医保统筹）', function () {
  /* 仿真样本 633.61：统筹 310.40 + 个账 3.16 + 现金 320.05 */
  const mix = rec({ id: 'm', amountFen: 63361, insFen: 31040, pay: '现金', category: '药品耗材' });

  it('统筹额只在 insFen 里，全额仍然是 633.61', function () {
    expect(mix.amountFen).toBe(63361);
    expect(insuredOf(mix)).toBe(31040);
  });

  it('pay 本身就是医保统筹时，整笔都不算自付（旧数据走这条）', function () {
    expect(insuredOf(rec({ amountFen: 41000, pay: '医保统筹', insFen: 0 }))).toBe(41000);
    /* 老记录没有 insFen 字段，读到是 undefined，也必须算出整笔统筹 */
    expect(insuredOf(rec({ amountFen: 46500, pay: '医保统筹', insFen: undefined as unknown as number }))).toBe(46500);
  });

  it('统筹额超过总额时夹住，不让自付变成负数', function () {
    expect(insuredOf(rec({ amountFen: 2000, insFen: 3000, pay: '现金' }))).toBe(2000);
  });

  it('汇总：总额不变、自付减掉统筹、两个数加起来还是全额', function () {
    const s = summarize([mix]);
    expect(s.total).toBe(63361);
    expect(s.insured).toBe(31040);
    expect(s.selfPay).toBe(32321);
    expect(s.insured + s.selfPay).toBe(s.total);
  });

  it('支付方式按「钱从哪出」拆成两截记', function () {
    /* 整笔挂在「现金」上会让支付方式图说「现金 ¥633」，可当日钱包里只出去了 323 */
    const s = summarize([mix]);
    const byPay: Record<string, number> = {};
    s.byPay.forEach(function (b) {
      byPay[b.key] = b.total;
    });
    expect(byPay['医保统筹']).toBe(31040);
    expect(byPay['现金']).toBe(32321);
    expect(byPay['现金'] + byPay['医保统筹']).toBe(63361);
  });

  it('纯自费的账不会被算出任何统筹', function () {
    expect(insuredOf(rec({ amountFen: 18000, insFen: 0, pay: '微信' }))).toBe(0);
  });

  it('事件里的 insFen 被读到，脏值一律按 0', function () {
    expect(feeOfEvent(ev({ payload: { item: '彩超', amountFen: 28000, insFen: 20000, pay: '现金' } }))!.insFen).toBe(20000);
    expect(feeOfEvent(ev({ payload: { item: '彩超', amountFen: 28000, insFen: 'abc' } }))!.insFen).toBe(0);
    expect(feeOfEvent(ev({ payload: { item: '彩超', amountFen: 28000, insFen: 99999 } }))!.insFen).toBe(28000);
    expect(feeOfEvent(ev({ payload: { item: '彩超', amountFen: 28000 } }))!.insFen).toBe(0);
  });
});

describe('枚举', function () {
  it('类别与支付方式不重复，且都含「其他」兜底', function () {
    expect(new Set(FEE_CATEGORIES).size).toBe(FEE_CATEGORIES.length);
    expect(new Set(FEE_PAYS).size).toBe(FEE_PAYS.length);
    expect(FEE_CATEGORIES.indexOf('其他') >= 0).toBe(true);
    expect(FEE_PAYS.indexOf('其他') >= 0).toBe(true);
  });
});
