import { useEffect, useState } from 'react';
import {
  clearRecent,
  recentFirstFor,
  recentIdsFor,
  resetLayout,
  setLayoutOrder,
  setLayoutRole,
  setLayoutVisible,
  setRecentFirst,
  useApp,
} from '../data/store';
import {
  LAYOUT_GROUPS,
  LAYOUT_MODULES,
  ROLE_KEYS,
  ROLE_TEMPLATES,
  moduleOf,
  type LayoutModule,
  type RoleKey,
} from '../lib/layout/core';
import { useLayout } from './layout-hook';
import { Sheet } from './components';
import { Icon } from './icons';
import { toast } from './toast';

type Scope = 'user' | 'family';

/**
 * 界面布局设置：角色模板 + 入口显隐/排序。
 *
 * 三层口径在界面上只暴露两层：个人（角色模板 + 逐项覆盖）与家庭（仅发起人，
 * 全家默认）。阶段默认不在这里改，由首页按当前阶段自动排序。
 * 就医红线、依据、权威来源、账号协作与底部 5 个 tab 显示为「固定」——不可隐藏。
 */
export function LayoutSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useApp();
  const view = useLayout();
  const [scope, setScope] = useState<Scope>('user');
  const [q, setQ] = useState('');
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const isOwner = Boolean(s.user && s.user.role === 'owner' && s.phase === 'user');
  const activeScope: Scope = isOwner ? scope : 'user';
  const recentIds = recentIdsFor(s);
  const recentOn = recentFirstFor(s);
  const recentLabels = recentIds.slice(0, 3).map(function (id) {
    const m = moduleOf(id);
    return m ? m.label : id;
  });

  // 关掉弹层就把搜索词清掉：下次打开不该还停在上次的筛选结果里
  useEffect(
    function () {
      if (!open) setQ('');
    },
    [open]
  );

  const query = q.trim().toLowerCase();
  const searching = query !== '';

  function matches(m: LayoutModule, groupTitle: string): boolean {
    if (!searching) return true;
    const hay = (m.label + ' ' + (m.homeLabel || '') + ' ' + groupTitle).toLowerCase();
    return hay.indexOf(query) >= 0;
  }

  function toggleFold(key: string) {
    setFolded(function (prev) {
      const next: Record<string, boolean> = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = true;
      return next;
    });
  }

  function setAllFolded(fold: boolean) {
    if (!fold) {
      setFolded({});
      return;
    }
    const next: Record<string, boolean> = {};
    LAYOUT_GROUPS.forEach(function (g) {
      next[g.key] = true;
    });
    setFolded(next);
  }

  const groupItems: Record<string, LayoutModule[]> = {};
  let hiddenCount = 0;
  let matchCount = 0;
  LAYOUT_GROUPS.forEach(function (g) {
    const list = LAYOUT_MODULES.filter(function (m) {
      return m.group === g.key && !m.locked;
    });
    groupItems[g.key] = list;
    list.forEach(function (m) {
      if (m.protected) return;
      if (!view.show(m.id)) hiddenCount += 1;
    });
  });
  const visibleGroups = LAYOUT_GROUPS.filter(function (g) {
    const list = groupItems[g.key] || [];
    if (!list.length) return false;
    if (!searching) return true;
    return list.some(function (m) {
      return matches(m, g.title);
    });
  });
  if (searching) {
    visibleGroups.forEach(function (g) {
      (groupItems[g.key] || []).forEach(function (m) {
        if (matches(m, g.title)) matchCount += 1;
      });
    });
  }
  const anyFolded = LAYOUT_GROUPS.some(function (g) {
    return Boolean(folded[g.key]) && (groupItems[g.key] || []).length > 0;
  });

  function pickRole(k: RoleKey) {
    void setLayoutRole(k);
    toast('已套用「' + ROLE_TEMPLATES[k].label + '」模板');
  }

  function toggle(id: string, checked: boolean) {
    void setLayoutVisible(id, checked, activeScope);
  }

  function move(group: LayoutModule[], id: string, dir: -1 | 1) {
    if (recentOn) return;
    const ids = view.arrange(group, true).map(function (m) {
      return m.id;
    });
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const next = ids.slice();
    next[i] = ids[j];
    next[j] = ids[i];
    void setLayoutOrder(next, activeScope);
  }

  function doReset() {
    void resetLayout(activeScope);
    toast(activeScope === 'family' ? '家庭布局已恢复默认' : '你的界面已恢复默认');
  }

  return (
    <Sheet open={open} title="界面与入口" onClose={onClose} tall>
      <div className="layout-set" data-layout-scope-now={activeScope}>
        <div className="layout-set__block">
          <div className="layout-set__label">角色模板</div>
          <div className="layout-set__desc">
            {ROLE_TEMPLATES[view.role].desc}（只改你自己的显示，随时可再逐项调整）
          </div>
          <div className="chips chips--wrap layout-set__roles">
            {ROLE_KEYS.map(function (k) {
              const on = view.role === k;
              return (
                <button
                  key={k}
                  type="button"
                  className={'chip' + (on ? ' chip--on' : '')}
                  aria-pressed={on}
                  data-role-tpl={k}
                  onClick={() => pickRole(k)}
                >
                  {ROLE_TEMPLATES[k].label}
                </button>
              );
            })}
          </div>
        </div>

        {isOwner ? (
          <div className="layout-set__block">
            <div className="layout-set__label">改动范围</div>
            <div className="seg layout-set__scope" role="group" aria-label="改动范围">
              <button
                type="button"
                className={'seg__btn' + (scope === 'user' ? ' seg__btn--on' : '')}
                aria-pressed={scope === 'user'}
                data-layout-scope="user"
                onClick={() => setScope('user')}
              >
                只改我自己
              </button>
              <button
                type="button"
                className={'seg__btn' + (scope === 'family' ? ' seg__btn--on' : '')}
                aria-pressed={scope === 'family'}
                data-layout-scope="family"
                onClick={() => setScope('family')}
              >
                整个家庭
              </button>
            </div>
            <div className="layout-set__desc">
              {scope === 'family'
                ? '家庭布局是全家默认；成员自己的开关仍优先于这里。'
                : '个人设置只影响这个账号；在成员端登录后同样生效。'}
            </div>
          </div>
        ) : (
          <div className="layout-set__desc">
            底栏 5 个频道（首页/记录/时间轴/知识/我的）固定；家庭布局由发起人统一设置，这里改的是你自己的显示。
          </div>
        )}

        <div className="layout-set__block" data-recent-block="1">
          <div className="layout-set__label">排序方式</div>
          <div className="layout-set__desc">
            最近使用优先：你最近打开过的入口自动排到首页和侧栏前面。记录只跟这个账号、这台设备走，家人各记各的，不会改到别人。
          </div>
          <label className="layout-recent-first">
            <input
              type="checkbox"
              data-recent-first="1"
              checked={recentOn}
              onChange={(e) => {
                const on = e.target.checked;
                void setRecentFirst(on);
                toast(on ? '已开启最近使用优先' : '已改回手动排序');
              }}
            />
            <span className="layout-recent-first__body">
              <span className="layout-recent-first__title">最近使用优先</span>
              <span className="layout-recent-first__sub">
                {recentOn ? '正在按最近使用排；关闭后可手动调整顺序。' : '默认关闭：按角色模板与手动顺序排。'}
              </span>
            </span>
          </label>
          <div className="layout-recent-first__meta" data-recent-count={recentIds.length}>
            <span>
              {recentIds.length
                ? '这台设备记了 ' + recentIds.length + ' 个：' + recentLabels.join('、') + (recentIds.length > 3 ? ' 等' : '')
                : '还没有使用记录，打开任意入口后自动记下'}
            </span>
            {recentIds.length ? (
              <button
                className="btn btn--sm"
                type="button"
                data-recent-clear="1"
                onClick={() => {
                  void clearRecent();
                  toast('已清除最近使用记录');
                }}
              >
                清除记录
              </button>
            ) : null}
          </div>
        </div>

        <div className="layout-set__tools" data-layout-tools="1">
          <div className="layout-search">
            <Icon name="search" size={16} />
            <input
              type="search"
              className="layout-search__input"
              placeholder="搜索入口，如「喂养」「故事」"
              aria-label="搜索入口"
              data-layout-search="1"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q ? (
              <button
                type="button"
                className="layout-search__clear"
                aria-label="清空搜索"
                data-layout-search-clear="1"
                onClick={() => setQ('')}
              >
                ×
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="btn btn--sm layout-set__fold"
            data-layout-fold-all={anyFolded ? '1' : '0'}
            disabled={searching}
            onClick={() => setAllFolded(!anyFolded)}
          >
            {anyFolded ? '全部展开' : '全部收起'}
          </button>
        </div>

        <div className="layout-set__bar">
          <span className="layout-set__count" data-layout-count={searching ? 'match' : 'hidden'}>
            {searching ? '匹配 ' + matchCount + ' 项' : '已隐藏 ' + hiddenCount + ' 项'}
          </span>
          <button className="btn btn--sm" type="button" data-layout-reset={activeScope} onClick={doReset}>
            恢复默认
          </button>
        </div>

        {visibleGroups.map(function (g) {
          const all = groupItems[g.key] || [];
          if (!all.length) return null;
          const configurableAll = view.arrange(
            all.filter(function (m) {
              return !m.protected;
            }),
            true
          );
          const lockedAll = all.filter(function (m) {
            return m.protected;
          });
          const configurable = configurableAll.filter(function (m) {
            return matches(m, g.title);
          });
          const locked = lockedAll.filter(function (m) {
            return matches(m, g.title);
          });
          // 搜索时总是展开命中的分组；手动折叠只在非搜索态生效
          const openGroup = searching || !folded[g.key];
          const hiddenHere = configurableAll.filter(function (m) {
            return !view.show(m.id);
          }).length;
          return (
            <div
              className={'layout-group' + (openGroup ? '' : ' layout-group--folded')}
              key={g.key}
              data-layout-group={g.key}
              data-layout-folded={openGroup ? '0' : '1'}
            >
              <button
                type="button"
                className="layout-group__head"
                data-layout-group-toggle={g.key}
                aria-expanded={openGroup}
                aria-label={(openGroup ? '收起' : '展开') + g.title + '分组'}
                onClick={() => {
                  if (!searching) toggleFold(g.key);
                }}
              >
                <span className="layout-group__title">{g.title}</span>
                <span className="layout-group__meta">
                  {configurableAll.length} 项{hiddenHere ? ' · 隐藏 ' + hiddenHere : ''}
                </span>
                <span className="layout-group__chev" aria-hidden="true">
                  <Icon name="chevron" size={14} />
                </span>
              </button>
              {openGroup ? (
                <div className="layout-group__body">
                  {configurable.map(function (m) {
                    const on = view.show(m.id);
                    const pos = configurableAll.indexOf(m);
                    return (
                      <div
                        className={'layout-row' + (on ? '' : ' layout-row--off')}
                        key={m.id}
                        data-layout-id={m.id}
                        data-layout-on={on ? '1' : '0'}
                      >
                        <label className="layout-row__main">
                          <input
                            type="checkbox"
                            checked={on}
                            data-layout-toggle={m.id}
                            onChange={(e) => toggle(m.id, e.target.checked)}
                          />
                          <span className="layout-row__text">
                            <span className="layout-row__title">{m.label}</span>
                            {m.homeLabel && m.homeLabel !== m.label ? (
                              <span className="layout-row__sub">首页入口：{m.homeLabel}</span>
                            ) : null}
                          </span>
                        </label>
                        <span className="layout-row__acts">
                          <button
                            type="button"
                            className="layout-row__btn"
                            data-move="up"
                            aria-label={'上移 ' + m.label}
                            disabled={recentOn || pos === 0}
                            onClick={() => move(configurableAll, m.id, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="layout-row__btn"
                            data-move="down"
                            aria-label={'下移 ' + m.label}
                            disabled={recentOn || pos === configurableAll.length - 1}
                            onClick={() => move(configurableAll, m.id, 1)}
                          >
                            ↓
                          </button>
                        </span>
                      </div>
                    );
                  })}
                  {locked.map(function (m) {
                    return (
                      <div className="layout-row layout-row--locked" key={m.id} data-layout-id={m.id}>
                        <span className="layout-row__main">
                          <span className="layout-row__text">
                            <span className="layout-row__title">{m.label}</span>
                            {m.homeLabel && m.homeLabel !== m.label ? (
                              <span className="layout-row__sub">首页入口：{m.homeLabel}</span>
                            ) : null}
                          </span>
                        </span>
                        <span className="badge badge--muted">固定</span>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}

        {searching && matchCount === 0 ? (
          <div className="layout-empty" data-layout-empty="1">
            没有找到和「{q.trim()}」有关的入口，换个词试试，或清空搜索。
          </div>
        ) : null}

        <div className="note">
          <Icon name="info" />
          <span>
            隐藏只是收起入口，网址直达和「全部功能」里仍然能进。就医红线、依据与来源、免责声明、
            账号与数据出口（备份 / 清空 / 回收站）固定保留，不能隐藏。
          </span>
        </div>
      </div>
    </Sheet>
  );
}

/** 首页「全部功能」兜底：入口被隐藏后，所有页面仍然能从这张表里找到 */
export function AllEntriesSheet({
  open,
  onClose,
  go,
}: {
  open: boolean;
  onClose: () => void;
  go: (path: string) => void;
}) {
  const view = useLayout();
  const s = useApp();
  const recentItems: LayoutModule[] = [];
  recentIdsFor(s).forEach(function (id) {
    const m = moduleOf(id);
    if (m) recentItems.push(m);
  });
  return (
    <Sheet open={open} title="全部功能" onClose={onClose} tall>
      <div className="layout-all" data-all-entries-sheet="1">
        {recentItems.length ? (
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
                    onClick={() => {
                      onClose();
                      go(m.path);
                    }}
                  >
                    <Icon name={m.icon} size={16} />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        {LAYOUT_GROUPS.map(function (g) {
          const list = LAYOUT_MODULES.filter(function (m) {
            return m.group === g.key;
          });
          if (!list.length) return null;
          return (
            <div className="layout-all__group" key={g.key}>
              <div className="layout-all__title">{g.title}</div>
              <div className="layout-all__grid">
                {list.map(function (m) {
                  const on = view.show(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={'layout-all__item' + (on ? '' : ' layout-all__item--off')}
                      data-all-id={m.id}
                      onClick={() => {
                        onClose();
                        go(m.path);
                      }}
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
      </div>
    </Sheet>
  );
}
