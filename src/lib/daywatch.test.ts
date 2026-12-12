import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayRolled, watchDay } from './daywatch';

/* 这一组测的不是「今天怎么算」（那是 lib/date 的事），
   而是「什么时候该重算」—— 这次线上出问题的正是后者：
   页面从昨天开到现在，日期没人重新算过，故事页就接着给昨天那三篇。 */

describe('dayRolled', function () {
  it('同一天里跑一百次都不算翻页', function () {
    expect(dayRolled('2026-12-11', '2026-12-11')).toBe(false);
  });

  it('日期变了才算翻页', function () {
    expect(dayRolled('2026-12-11', '2026-12-12')).toBe(true);
    // 跨月、跨年同样成立
    expect(dayRolled('2026-12-31', '2027-01-01')).toBe(true);
  });

  it('算不出今天时不当作翻页', function () {
    // 宁可不动，也不要把 today 写成空串 —— 那会让整个页面按「无日期」渲染
    expect(dayRolled('2026-12-11', '')).toBe(false);
  });
});

describe('watchDay', function () {
  const handlers: Record<string, () => void> = {};

  function stubDom(): void {
    (globalThis as unknown as { document: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: function (n: string, f: () => void) {
        handlers[n] = f;
      },
      removeEventListener: function (n: string) {
        delete handlers[n];
      },
    };
    (globalThis as unknown as { window: unknown }).window = {
      addEventListener: function () {},
      removeEventListener: function () {},
    };
  }

  afterEach(function () {
    vi.useRealTimers();
    delete (globalThis as unknown as { document?: unknown }).document;
    delete (globalThis as unknown as { window?: unknown }).window;
    Object.keys(handlers).forEach(function (k) {
      delete handlers[k];
    });
  });

  it('同一天里回到前台不通知', function () {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 20, 0));
    stubDom();
    const got: string[] = [];
    watchDay(function (d) {
      got.push(d);
    });
    handlers.visibilitychange();
    expect(got.length).toBe(0);
  });

  it('过了零点之后回到前台，通知一次，且只报新日期', function () {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 23, 55));
    stubDom();
    const got: string[] = [];
    watchDay(function (d) {
      got.push(d);
    });
    vi.setSystemTime(new Date(2026, 11, 12, 0, 5));
    handlers.visibilitychange();
    expect(got).toEqual(['2026-12-12']);
    // 同一天里再查一次不能重复通知：每分钟一次轮询，重复通知就是每分钟全应用重渲染
    handlers.visibilitychange();
    expect(got).toEqual(['2026-12-12']);
  });

  it('一直不切后台也能靠轮询发现跨日', function () {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 23, 59));
    stubDom();
    const got: string[] = [];
    watchDay(function (d) {
      got.push(d);
    });
    vi.setSystemTime(new Date(2026, 11, 12, 0, 1));
    vi.advanceTimersByTime(60 * 1000);
    expect(got).toEqual(['2026-12-12']);
  });

  it('解绑之后不再通知（切页面/卸载时要能停掉）', function () {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 23, 59));
    stubDom();
    const got: string[] = [];
    const off = watchDay(function (d) {
      got.push(d);
    });
    expect(typeof handlers.visibilitychange).toBe('function');
    off();
    // 监听被摘掉（浏览器不会再调），轮询也停了 —— 两样都要断，只断一样都会漏
    expect(handlers.visibilitychange).toBeUndefined();
    vi.setSystemTime(new Date(2026, 11, 12, 0, 1));
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(got.length).toBe(0);
  });
});
