import { describe, expect, it } from 'vitest';
import { hhmmOf, nowISO, ymdOf } from './date';

/**
 * 记录时刻（宫缩、胎动、喂养、体温都用它）。
 *
 * 这组测试盯的是一件很容易悄悄坏掉的事：`at` 里写的是**本机墙上的时间**，
 * 不是 UTC。写成 UTC 不会报错，只会在界面上把 13:05 显示成 05:05，
 * 而且跨零点时还会把记录挪到前一天——测出来才发现。
 */
describe('记录时刻：本地 ISO，分钟精度', function () {
  it('写出来的格式能被 hhmmOf / ymdOf 直接读回', function () {
    const at = nowISO(new Date(2026, 11, 10, 13, 5));
    expect(at).toBe('2026-12-10T13:05');
    expect(hhmmOf(at)).toBe('13:05');
    expect(ymdOf(at)).toBe('2026-12-10');
  });

  it('按本机时间写，不按 UTC（东八区的 13:05 不该变成 05:05）', function () {
    const d = new Date(2026, 11, 10, 13, 5);
    const at = nowISO(d);
    /* 用本地经纬度无关的写法校验：把 at 当成「本地时间」重新解析，
       应该回到同一个时刻。若写成了 UTC（带 Z 或差 8 小时），这里会错开。 */
    expect(new Date(at).getTime()).toBe(d.getTime());
    expect(at.indexOf('Z')).toBe(-1);
  });

  it('不写秒：一天几十条记录，秒位只是噪声', function () {
    const at = nowISO(new Date(2026, 11, 10, 9, 31, 47));
    expect(at).toBe('2026-12-10T09:31');
    expect(at.length).toBe(16);
  });

  it('跨零点取的是当地日期，不会跟着 UTC 挪到前一天', function () {
    const at = nowISO(new Date(2026, 11, 10, 0, 20));
    expect(ymdOf(at)).toBe('2026-12-10');
    expect(hhmmOf(at)).toBe('00:20');
  });

  it('只有日期的事件不会凭空多出 00:00', function () {
    expect(hhmmOf('2026-12-10')).toBe('');
    expect(ymdOf('2026-12-10')).toBe('2026-12-10');
  });

  it('可以取任意时刻（宫缩的开始时刻要用它）', function () {
    const start = new Date(2026, 11, 10, 9, 31).getTime();
    expect(nowISO(start)).toBe('2026-12-10T09:31');
  });
});
