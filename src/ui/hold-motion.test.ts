import { describe, expect, it } from 'vitest';
import { holdDone, holdProgress } from './hold-motion';

describe('holdProgress', function () {
  it('刚开始是 0，按满是 1', function () {
    expect(holdProgress(0, 800)).toBe(0);
    expect(holdProgress(800, 800)).toBe(1);
    expect(holdProgress(1200, 800)).toBe(1);
  });

  it('中途线性推进', function () {
    expect(holdProgress(200, 800)).toBe(0.25);
    expect(holdProgress(400, 800)).toBe(0.5);
  });

  it('负数与 NaN 不跑成负进度', function () {
    expect(holdProgress(-50, 800)).toBe(0);
    expect(holdProgress(Number.NaN, 800)).toBe(0);
  });

  it('holdMs 配成 0 或负数时视为立刻完成，而不是永远按不满', function () {
    expect(holdProgress(0, 0)).toBe(1);
    expect(holdProgress(0, -1)).toBe(1);
  });
});

describe('holdDone', function () {
  it('差 1 毫秒都不算按满', function () {
    expect(holdDone(799, 800)).toBe(false);
    expect(holdDone(800, 800)).toBe(true);
  });
});
