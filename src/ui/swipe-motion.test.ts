import { describe, expect, it } from 'vitest';
import { releaseOpens, rubberAt, springAt, SPRING_CLOSE, SPRING_OPEN, VELOCITY_LEAD_MS } from './swipe-motion';

describe('springAt', () => {
  it('t=0 在起点，之后收敛到 1', () => {
    expect(springAt(0, SPRING_OPEN)).toBe(0);
    expect(springAt(-0.1, SPRING_OPEN)).toBe(0);
    expect(springAt(2, SPRING_OPEN)).toBeCloseTo(1, 2);
    expect(springAt(2, SPRING_CLOSE)).toBeCloseTo(1, 2);
  });

  it('回位（damping 0.80）会过冲再回来', () => {
    let peak = 0;
    for (let t = 0.05; t < 0.7; t += 0.005) peak = Math.max(peak, springAt(t, SPRING_CLOSE));
    expect(peak).toBeGreaterThan(1.01);
    expect(peak).toBeLessThan(1.08);
  });

  it('拉开（damping 0.86）过冲更小、收得更稳', () => {
    let peakOpen = 0;
    let peakClose = 0;
    for (let t = 0.05; t < 0.7; t += 0.005) {
      peakOpen = Math.max(peakOpen, springAt(t, SPRING_OPEN));
      peakClose = Math.max(peakClose, springAt(t, SPRING_CLOSE));
    }
    expect(peakOpen).toBeGreaterThan(1);
    expect(peakOpen).toBeLessThan(peakClose);
  });

  it('0.4 秒内基本到位（不至于拖着半秒像卡住）', () => {
    expect(springAt(0.4, SPRING_OPEN)).toBeGreaterThan(0.93);
    expect(springAt(0.4, SPRING_CLOSE)).toBeGreaterThan(0.95);
  });
});

describe('rubberAt', () => {
  it('在 0..open 里 1:1 跟手', () => {
    expect(rubberAt(0, 102)).toBe(0);
    expect(rubberAt(60, 102)).toBe(60);
    expect(rubberAt(102, 102)).toBe(102);
  });

  it('超出 open 只跟一半（越拉越沉）', () => {
    expect(rubberAt(200, 102)).toBe(151);
    expect(rubberAt(102 + 40, 102)).toBe(122);
  });

  it('往回推只剩 0.15（推不远，一松手就弹回来）', () => {
    expect(rubberAt(-100, 102)).toBe(-15);
    expect(rubberAt(-1, 102)).toBeCloseTo(-0.15, 5);
  });
});

describe('releaseOpens', () => {
  it('慢慢拖过一半就开，没过一半就合上', () => {
    expect(releaseOpens(60, 0, 102)).toBe(true);
    expect(releaseOpens(40, 0, 102)).toBe(false);
    expect(releaseOpens(51, 0, 102)).toBe(false);
    expect(releaseOpens(52, 0, 102)).toBe(true);
    expect(releaseOpens(102, 0, 102)).toBe(true);
  });

  it('只拖一小段但甩得快也开（速度投影 120ms）', () => {
    expect(VELOCITY_LEAD_MS).toBe(120);
    expect(releaseOpens(20, 0.5, 102)).toBe(true); // 20 + 60 > 51
    expect(releaseOpens(20, 0.2, 102)).toBe(false); // 20 + 24 < 51
  });

  it('开着往回甩会合上', () => {
    expect(releaseOpens(80, -0.4, 102)).toBe(false); // 80 - 48 < 51
  });

  it('宽度为 0 时永远合上（动作层没渲染出来的退化情况）', () => {
    expect(releaseOpens(10, 1, 0)).toBe(false);
  });
});
