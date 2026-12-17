import { useMemo } from 'react';
import { useApp } from '../data/store';
import { resolveView, type LayoutView } from '../lib/layout/core';
import { stageFor } from '../lib/layout/stage';

/**
 * 当前生效的入口布局（侧栏 / 首页入口网格 / 配置页共用）。
 * 阶段由 profile + 今天/预览日期算，角色与显隐来自 store.ui 的当前用户范围。
 */
export function useLayout(): LayoutView {
  const s = useApp();
  const stage = stageFor(s.profile, s.today, s.realToday, s.previewDate);
  const username = s.user ? s.user.username : '';
  return useMemo(
    function () {
      return resolveView({ stage: stage, ui: s.ui, username: username });
    },
    [stage, s.ui, username]
  );
}
