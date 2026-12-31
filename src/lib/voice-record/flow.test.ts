import { describe, expect, it } from 'vitest';
import { canAutoCommit, pathAfterVoiceSave } from './flow';

describe('语音识别后自动记录与自动跳转', function () {
  it('解析出至少一条且都能直接保存时自动落库', function () {
    expect(canAutoCommit([{ blocked: '' }, { blocked: '' }])).toBe(true);
  });

  it('没解析出记录时不自动保存（留给用户改字）', function () {
    expect(canAutoCommit([])).toBe(false);
  });

  it('只要有一行需要人工补全（没颜色 / 当前阶段用不到）就不自动保存', function () {
    expect(canAutoCommit([{ blocked: '' }, { blocked: '大便颜色没说' }])).toBe(false);
    expect(canAutoCommit([{ blocked: '当前阶段用不到这一条' }])).toBe(false);
  });

  it('有记录落库跳到时间轴，只开始计时则回首页', function () {
    expect(pathAfterVoiceSave(true)).toBe('/timeline');
    expect(pathAfterVoiceSave(false)).toBe('/');
  });
});
