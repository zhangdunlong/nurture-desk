/**
 * 链路层的边界：这些行为一旦破掉，同源部署（也就是现在的线上）会立刻坏，
 * 或者跨域部署会静默连不上后端。两种都很难从界面上看出来。
 */
import { describe, expect, it } from 'vitest';
import { apiUrl, demoteLane, laneNow, lanes, laneOf, splitOrigin } from './api';

/* 测试环境里没有 .env.production，VITE_API_LANES 是空的 —— 正好就是
   「网页和数据同源」这种部署，也是改造前线上一直在用的那种。 */
describe('同源部署：一行代码都不用改', () => {
  it('没有链路表时不产生跨域行为', () => {
    expect(lanes()).toEqual([]);
    expect(splitOrigin()).toBe(false);
  });

  it('apiUrl 原样返回相对路径', () => {
    expect(apiUrl('/api/state')).toBe('/api/state');
    expect(apiUrl('/api/auth/status')).toBe('/api/auth/status');
  });

  it('绝对地址不被二次拼接', () => {
    expect(apiUrl('https://example.com/api/x')).toBe('https://example.com/api/x');
    expect(apiUrl('http://127.0.0.1:8800/api/x')).toBe('http://127.0.0.1:8800/api/x');
  });

  it('没有链路可换时降级是空操作，不会把请求丢掉', () => {
    expect(demoteLane('https://a.example.com')).toBe(false);
    expect(laneOf('/api/state')).toBe('');
    expect(laneNow()).toBeNull();
  });
});
