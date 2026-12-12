import { describe, expect, it } from 'vitest';
import { guessCategory, normPay, parseFeeTable, parseYMDCell, sumImport } from './feeimport';

/* 脱敏后的仿真片段，仍是 Excel 复制出来的 TSV 形态：
   日期/孕期/医院 只在一次就诊的第一行写，后面几行空着；
   项目名里保留全角加号和未闭合括号。医院、日期、金额都是虚构的。 */
const TSV_SPLIT = [
  '日期\t孕期\t医院\t项目\t统筹\t个账\t现金\t总计',
  '2026/2/4\t5\t示例医院\t挂号费\t12.00\t8.00\t0.00\t20.00',
  '\t5\t示例医院\t抽血检验（三项）\t90.12\t75.20\t0.00\t165.32',
  '\t5\t示例医院\t挂号（复诊）\t6.30\t4.20\t0.00\t10.50',
  '2026/2/5\t5+1\t示例医院\t药品甲+药品乙\t310.40\t3.16\t320.05\t633.61',
  '2026/3/12\t10+2\t示例社区医院\t建档（血常规+血糖+甲状腺等\t410.00\t0.00\t0.00\t410.00',
  '2026/4/2\t13+1\t示例妇幼\t早筛＋血型抗体\t170.50\t100.30\t30.25\t301.05',
].join('\n');

const CSV_PLAIN = [
  '日期,项目,金额,类别,支付方式,备注',
  '2026-07-04,挂号费,25.00,挂号诊疗,医保统筹,',
  '2026-07-05,彩超（NT）,280.5,检查费,微信,三楼',
].join('\n');

describe('日期单元格', function () {
  it('认斜杠、横杠、点、年月日和只有月日', function () {
    expect(parseYMDCell('2026/7/4', 2026)).toBe('2026-07-04');
    expect(parseYMDCell('2026-07-04', 2026)).toBe('2026-07-04');
    expect(parseYMDCell('2026.7.4', 2026)).toBe('2026-07-04');
    expect(parseYMDCell('2026年7月4日', 2026)).toBe('2026-07-04');
    expect(parseYMDCell('7/4', 2026)).toBe('2026-07-04');
  });

  it('认 Excel 的日期序列号', function () {
    /* 46207 是表里 2026/7/4 那格的序列号。用 UTC 基准算，否则东八区会退成 7/3。 */
    expect(parseYMDCell('46207', 2026)).toBe('2026-07-04');
    expect(parseYMDCell('46208', 2026)).toBe('2026-07-05');
  });

  it('认不出来就返回空，不硬解释', function () {
    expect(parseYMDCell('', 2026)).toBe('');
    expect(parseYMDCell('待定', 2026)).toBe('');
    /* 三位数多半是「序号」列串过来的。当成 1900 年的日期会凭空造出一条假记录 */
    expect(parseYMDCell('12', 2026)).toBe('');
    expect(parseYMDCell('2026/13/1', 2026)).toBe('');
  });
});

describe('支付方式与类别', function () {
  it('表里写的支付方式对到固定枚举上，不新造词', function () {
    expect(normPay('医保统筹')).toBe('医保统筹');
    expect(normPay('微信支付')).toBe('微信');
    expect(normPay('花呗')).toBe('支付宝');
    expect(normPay('医保卡余额')).toBe('医保个账');
    expect(normPay('刷卡')).toBe('银行卡');
    expect(normPay('自费')).toBe('现金');
    expect(normPay('')).toBe('');
  });

  it('没有类别列时按项目名猜，越具体的越优先', function () {
    expect(guessCategory('挂号费')).toBe('挂号诊疗');
    expect(guessCategory('挂号（第二天）')).toBe('挂号诊疗');
    /* 一行里同时有检查和药：账单的主项是检查，不能落到药品里去 */
    expect(guessCategory('B超+止吐药')).toBe('检查费');
    expect(guessCategory('B超+黄体酮+滋阴育胎丸')).toBe('检查费');
    expect(guessCategory('黄体酮+滋阴育胎丸')).toBe('药品耗材');
    expect(guessCategory('抽血验HCG 孕酮 雌激素')).toBe('化验费');
    expect(guessCategory('空腹血糖+VD检查')).toBe('化验费');
    expect(guessCategory('大排畸+无创+SMA+尿常规')).toBe('检查费');
    expect(guessCategory('建档（空腹血糖+甲状腺+血常规等')).toBe('检查费');
    expect(guessCategory('NT预约')).toBe('检查费');
  });
});

describe('三列拆分的表（统筹 / 个账 / 现金 + 总计）', function () {
  const r = parseFeeTable(TSV_SPLIT, 2026);

  it('没有报错，六行全部读进来', function () {
    expect(r.error).toBe('');
    expect(r.skipped).toEqual([]);
    expect(r.rows.length).toBe(6);
    expect(r.split).toBe(true);
  });

  it('合计与表里的总计逐笔对得上', function () {
    /* 20 + 165.32 + 10.50 + 633.61 + 410 + 301.05 = 1540.48 */
    expect(sumImport(r.rows).total).toBe(154048);
    /* 统筹 12 + 90.12 + 6.30 + 310.40 + 410 + 170.50 = 999.32 */
    expect(sumImport(r.rows).ins).toBe(99932);
    /* 自付 8 + 75.20 + 4.20 + (3.16+320.05) + 0 + (100.30+30.25) = 541.16 */
    expect(sumImport(r.rows).self).toBe(54116);
  });

  it('日期只在第一次就诊那一行，后面几行要继承它', function () {
    expect(r.rows[0].at).toBe('2026-02-04');
    expect(r.rows[1].at).toBe('2026-02-04');
    expect(r.rows[2].at).toBe('2026-02-04');
    expect(r.rows[3].at).toBe('2026-02-05');
  });

  it('统筹那截单独记进 insFen，全额仍然记完整', function () {
    /* 挂号费 20 元：统筹 12、个账 8。全额 20，其中 12 不算自己付 */
    expect(r.rows[0].amountFen).toBe(2000);
    expect(r.rows[0].insFen).toBe(1200);
    expect(r.rows[0].pay).toBe('医保个账');
    /* 633.61 那张：统筹 310.40、个账 3.16、现金 320.05 */
    expect(r.rows[3].amountFen).toBe(63361);
    expect(r.rows[3].insFen).toBe(31040);
    expect(r.rows[3].pay).toBe('现金');
  });

  it('整笔都是统筹的那种，支付方式就是医保统筹', function () {
    expect(r.rows[4].pay).toBe('医保统筹');
    expect(r.rows[4].insFen).toBe(41000);
  });

  it('个账与现金同时出现时，只把「另一条腿」写进备注', function () {
    /* 明细行前面已经写了支付方式（这条是「现金」），备注只补个账那 3.16。
       两个都再念一遍会被 ellipsis 截成「个账 3.16 + 现...」，等于没写。 */
    expect(r.rows[3].note).toBe('示例医院 · 另含个账 3.16');
  });

  it('医院列带进备注，项目名原文照抄', function () {
    expect(r.rows[0].note).toBe('示例医院');
    /* 全角加号和括号没闭合都保持原样 —— 改写项目名会让用户认不出这是自己那张单子 */
    expect(r.rows[5].item).toBe('早筛＋血型抗体');
    expect(r.rows[4].item).toBe('建档（血常规+血糖+甲状腺等');
  });

  it('认出哪些列传给界面显示', function () {
    expect(r.cols).toContain('日期');
    expect(r.cols).toContain('项目');
    expect(r.cols).toContain('统筹');
    expect(r.cols).toContain('总计');
  });
});

describe('普通的 CSV（单一金额 + 单一支付方式）', function () {
  const r = parseFeeTable(CSV_PLAIN, 2026);

  it('逗号分隔也能读', function () {
    expect(r.error).toBe('');
    expect(r.rows.length).toBe(2);
    expect(r.split).toBe(false);
  });

  it('金额和支付方式按原样对到枚举', function () {
    expect(r.rows[0].amountFen).toBe(2500);
    expect(r.rows[0].pay).toBe('医保统筹');
    /* 这张表没有「统筹」列，而支付方式写的就是医保统筹 —— 整笔都不算自付，
       由 `pay` 一个字段说清就够了，不需要再标一个 insFen */
    expect(r.rows[0].insFen).toBe(0);
    expect(sumImport(r.rows).ins).toBe(2500);
    expect(r.rows[1].amountFen).toBe(28050);
    expect(r.rows[1].pay).toBe('微信');
    expect(r.rows[1].insFen).toBe(0);
    expect(r.rows[1].note).toBe('三楼');
    expect(r.rows[1].category).toBe('检查费');
  });
});

describe('脏数据不静默吞掉', function () {
  it('没有表头就报错，而不是把第一行当数据', function () {
    const r = parseFeeTable('2026/7/4\t挂号费\t25.00', 2026);
    expect(r.error).not.toBe('');
    expect(r.rows.length).toBe(0);
  });

  it('金额读不出来的行进 skipped，并说清是哪一行', function () {
    const r = parseFeeTable('日期\t项目\t金额\n2026/7/4\t挂号费\t待定', 2026);
    expect(r.rows.length).toBe(0);
    expect(r.skipped.length).toBe(1);
    expect(r.skipped[0].line).toBe(2);
    expect(r.skipped[0].reason).toContain('待定');
  });

  it('第一条就没日期、上面也没得继承 → 跳过，不猜成今天', function () {
    const r = parseFeeTable('日期\t项目\t金额\n\t挂号费\t25.00', 2026);
    expect(r.rows.length).toBe(0);
    expect(r.skipped.length).toBe(1);
    expect(r.skipped[0].reason).toContain('日期');
  });

  it('表格尾部只剩序号的空行安静跳过，不算漏行', function () {
    const r = parseFeeTable('日期\t项目\t金额\n2026/7/4\t挂号费\t25\n27\t\t', 2026);
    expect(r.rows.length).toBe(1);
    expect(r.skipped.length).toBe(0);
  });

  it('三段加起来大于总计（漏行）时夹住统筹额，别让自付变成负数', function () {
    const r = parseFeeTable('日期\t项目\t统筹\t个账\t现金\t总计\n2026/7/4\t挂号费\t30\t0\t0\t20', 2026);
    expect(r.rows[0].amountFen).toBe(2000);
    expect(r.rows[0].insFen).toBe(2000);
  });

  it('空文本给出「还没粘内容」，不是「格式不对」', function () {
    expect(parseFeeTable('', 2026).error).toContain('还没粘');
    expect(parseFeeTable('   \n  ', 2026).error).toContain('还没粘');
  });
});
