import { useState } from 'react';
import { recentFirstFor, recentIdsFor, useApp } from '../data/store';
import { LAYOUT_GROUPS, LAYOUT_MODULES, moduleOf, type LayoutModule } from '../lib/layout/core';
import { applyRecent } from '../lib/layout/recent';
import { Icon } from '../ui/icons';
import { TopBar } from '../ui/components';
import { useLayout } from '../ui/layout-hook';

/**
 * 功能中心（/func）：底栏「功能」的落地页，也是全部入口的兜底页。
 *
 * 为什么单独做一页而不是继续只靠首页的「全部功能」弹层：
 *  - 底栏默认四格后，「功能」是主栏目之一，得有可停留、可搜索、可回看的完整页面；
 *  - 隐藏某些入口不影响这里：被收起的入口仍列出来（虚线标「已隐藏」），随时能点回去；
 *  - 分组顺序、组内顺序、显隐都读同一份布局视图，和侧栏 / 配置页始终同口径。
 */
export function FuncCenter({ go }: { go: (path: string) => void }) {
  const view = useLayout();
  const s = useApp();
  const [q, setQ] = useState('');
  const recentIds = recentIdsFor(s);
  const recentOn = recentFirstFor(s);
  const query = q.trim().toLowerCase();
  const searching = query !== '';

  const recentItems: LayoutModule[] = [];
  recentIds.forEach(function (id) {
    const m = moduleOf(id);
    if (m) recentItems.push(m);
  });

  function matches(m: LayoutModule, groupTitle: string): boolean {
    if (!searching) return true;
    const hay = (m.label + ' ' + (m.homeLabel || '') + ' ' + groupTitle).toLowerCase();
    return hay.indexOf(query) >= 0;
  }

  let matchCount = 0;
  const groups = view.groupOrder
    .map(function (gk) {
      return LAYOUT_GROUPS.filter(function (g) {
        return g.key === gk;
      })[0];
    })
    .filter(function (g): g is { key: typeof view.groupOrder[number]; title: string } {
      return Boolean(g);
    })
    .map(function (g) {
      const list = LAYOUT_MODULES.filter(function (m) {
        return m.group === g.key;
      });
      const arranged = applyRecent(view.arrange(list, true), recentIds, recentOn && !searching);
      const hit = arranged.filter(function (m) {
        return matches(m, g.title);
      });
      matchCount += hit.length;
      return { key: g.key, title: g.title, items: hit };
    })
    .filter(function (g) {
      return g.items.length > 0;
    });

  return (
    <div className="page page--func" data-func-center="1">
      <TopBar eyebrow="全部入口" title="功能中心" />
      <div className="func-head">
        <div className="func-head__text">
          全部工具与阶段模块按分组列在这里；被收起的入口仍可从这里进入。想换底部导航的内容和位置，去
          <button type="button" className="func-head__link" data-func-to-me="1" onClick={() => go('/me')}>
            我的 → 界面与入口
          </button>
          里配置。
        </div>
        <div className="layout-search func-head__search">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="layout-search__input"
            placeholder="搜索功能，如「喂养」「故事」「产检」"
            aria-label="搜索功能"
            data-func-search="1"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q ? (
            <button
              type="button"
              className="layout-search__clear"
              aria-label="清空搜索"
              data-func-search-clear="1"
              onClick={() => setQ('')}
            >
              ×
            </button>
          ) : null}
        </div>
        <div className="func-head__count" data-func-count={searching ? 'match' : 'all'}>
          {searching ? '匹配 ' + matchCount + ' 项' : '共 ' + LAYOUT_MODULES.length + ' 项'}
        </div>
      </div>

      <div className="layout-all func-all">
        {!searching && recentItems.length ? (
          <div className="layout-all__group layout-all__group--recent" data-recent-group="1">
            <div className="layout-all__title">最近使用</div>
            <div className="layout-all__grid">
              {recentItems.map(function (m) {
                return (
                  <button
                    key={'recent-' + m.id}
                    type="button"
                    className="layout-recent__item"
                    data-recent-id={m.id}
                    onClick={() => go(m.path)}
                  >
                    <Icon name={m.icon} size={16} />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {groups.map(function (g) {
          return (
            <div className="layout-all__group" key={g.key} data-all-group={g.key}>
              <div className="layout-all__title">{g.title}</div>
              <div className="layout-all__grid">
                {g.items.map(function (m) {
                  const on = view.show(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={'layout-all__item' + (on ? '' : ' layout-all__item--off')}
                      data-all-id={m.id}
                      onClick={() => go(m.path)}
                    >
                      <Icon name={m.icon} size={16} />
                      <span>{m.label}</span>
                      {on ? null : <span className="layout-all__tag">已隐藏</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {searching && matchCount === 0 ? (
          <div className="layout-empty" data-func-empty="1">
            没有找到和「{q.trim()}」有关的功能，换个词试试，或清空搜索。
          </div>
        ) : null}
      </div>
    </div>
  );
}
