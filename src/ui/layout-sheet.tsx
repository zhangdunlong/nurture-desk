import { useEffect, useRef, useState } from 'react';
import {
  clearRecent,
  recentFirstFor,
  recentIdsFor,
  resetLayout,
  resetNav,
  setLayoutGroupOrder,
  setLayoutOrder,
  setLayoutRole,
  setLayoutVisible,
  setNav,
  setRecentFirst,
  useApp,
} from '../data/store';
import {
  LAYOUT_GROUPS,
  LAYOUT_MODULES,
  NAV_CATALOG,
  NAV_DEFAULT,
  NAV_MAX,
  NAV_MIN,
  ROLE_KEYS,
  ROLE_TEMPLATES,
  cleanNav,
  moduleOf,
  navItemOf,
  userKeyOf,
  type LayoutGroup,
  type LayoutModule,
  type RoleKey,
} from '../lib/layout/core';
import { useLayout } from './layout-hook';
import { Sheet } from './components';
import { Icon } from './icons';
import { toast } from './toast';
import { useSortableDrag, type SortableDragView } from './use-sortable-drag';

type Scope = 'user' | 'family';

/**
 * 界面布局设置：底栏槽位 + 角色模板 + 入口显隐/排序。
 *
 * 三层口径在界面上只暴露两层：个人（角色模板 + 逐项覆盖）与家庭（仅发起人，
 * 全家默认）。阶段默认不在这里改，由首页按当前阶段自动排序。
 * 就医红线、依据、权威来源、账号协作显示为「固定」——不可隐藏；
 * 底部导航是独立的槽位配置（2–5 个候选，默认四格 首页·记录·功能·我的）。
 */
export function LayoutSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useApp();
  const view = useLayout();
  const [scope, setScope] = useState<Scope>('user');
  const [q, setQ] = useState('');
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [dragView, setDragView] = useState<SortableDragView | null>(null);
  const isOwner = Boolean(s.user && s.user.role === 'owner' && s.phase === 'user');
  const activeScope: Scope = isOwner ? scope : 'user';
  /* 底部导航编辑：家庭范围改家庭默认槽位，个人范围看生效值（个人 > 家庭 > 默认四格） */
  const ownScope = s.ui.users[userKeyOf(s.user ? s.user.username : '')];
  const ownNav = ownScope ? cleanNav(ownScope.nav) : undefined;
  const familyNav = cleanNav(s.ui.family.nav);
  const navList = activeScope === 'family' ? familyNav || NAV_DEFAULT.slice() : view.nav;
  const navExplicit = activeScope === 'family' ? Boolean(familyNav) : Boolean(ownNav);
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
  /* 分组按生效顺序排：工作台固定最前（配置页没有可配置项，自然不渲染），其余 9 组跟随个人/家庭配置 */
  const orderedGroups = view.groupOrder
    .map(function (key) {
      return LAYOUT_GROUPS.filter(function (g) {
        return g.key === key;
      })[0];
    })
    .filter(function (g): g is { key: LayoutGroup; title: string } {
      return Boolean(g);
    });
  const visibleGroups = orderedGroups.filter(function (g) {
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
    const m = moduleOf(id);
    toast((checked ? '已显示「' : '已隐藏「') + (m ? m.label : id) + '」');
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
    const m = moduleOf(id);
    toast('已把「' + (m ? m.label : id) + '」' + (dir === -1 ? '上移一位' : '下移一位'));
  }

  function doReset() {
    void resetLayout(activeScope);
    toast(activeScope === 'family' ? '家庭布局已恢复默认' : '你的界面已恢复默认');
  }

  function canRemoveNav(id: string): boolean {
    if (navList.length <= NAV_MIN) return false;
    if (id === 'func' || id === 'me') {
      const other = id === 'func' ? 'me' : 'func';
      if (navList.indexOf(other) < 0) return false;
    }
    return true;
  }

  let navTip = '至少 2 格、最多 ' + NAV_MAX + ' 格；「功能」与「我的」至少留一个，保证设置入口还在。';
  if (navList.length >= NAV_MAX) navTip = '已经选满 ' + NAV_MAX + ' 格：先移除一个，再添加新的入口。';
  else if (navList.length <= NAV_MIN) navTip = '至少保留 2 格；「功能」与「我的」至少留一个。';

  function toggleNav(id: string) {
    const on = navList.indexOf(id) >= 0;
    const next = navList.slice();
    if (on) {
      if (!canRemoveNav(id)) {
        toast(navList.length <= NAV_MIN ? '底栏至少保留 2 格' : '「功能」与「我的」至少留一个');
        return;
      }
      next.splice(next.indexOf(id), 1);
    } else {
      if (navList.length >= NAV_MAX) {
        toast('底栏最多 ' + NAV_MAX + ' 格，先移除一个');
        return;
      }
      next.push(id);
    }
    void setNav(next, activeScope);
    const it = navItemOf(id);
    toast(on ? '已从底栏移除「' + (it ? it.label : id) + '」' : '已把「' + (it ? it.label : id) + '」加到第 ' + next.length + ' 格');
  }

  function moveNav(id: string, dir: -1 | 1) {
    const i = navList.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= navList.length) return;
    const next = navList.slice();
    next[i] = navList[j];
    next[j] = id;
    void setNav(next, activeScope);
    const it = navItemOf(id);
    toast('已把「' + (it ? it.label : id) + '」移到第 ' + (j + 1) + ' 格');
  }

  function doResetNav() {
    if (!navExplicit) return;
    void resetNav(activeScope);
    toast(activeScope === 'family' ? '家庭底部导航已恢复默认四格' : '你的底部导航已恢复默认四格');
  }

  /* 长按拖动：分组重排 & 组内入口重排（松手才写库并弹提示） */
  useSortableDrag({
    rootRef: rootRef,
    open: open,
    enabled: !searching,
    rowsEnabled: !recentOn,
    onView: setDragView,
    onDrop: function (d) {
      const next = d.others.slice();
      next.splice(d.dropIndex, 0, d.id);
      if (d.kind === 'nav') {
        void setNav(next, activeScope);
        const it = navItemOf(d.id);
        toast('已把「' + (it ? it.label : d.id) + '」移到第 ' + (d.dropIndex + 1) + ' 格');
        return;
      }
      if (d.kind === 'group') {
        void setLayoutGroupOrder(next as LayoutGroup[], activeScope);
        const meta = LAYOUT_GROUPS.filter(function (x) {
          return x.key === d.id;
        })[0];
        toast('已把「' + (meta ? meta.title : d.id) + '」移到第 ' + (d.dropIndex + 1) + ' 位');
        return;
      }
      void setLayoutOrder(next, activeScope);
      const m = moduleOf(d.id);
      toast('已把「' + (m ? m.label : d.id) + '」移到第 ' + (d.dropIndex + 1) + ' 位');
    },
  });

  return (
    <Sheet open={open} title="界面与入口" onClose={onClose} tall>
      <div
        className={'layout-set' + (dragView && dragView.active ? ' layout-set--dragging' : '')}
        data-layout-scope-now={activeScope}
        data-drag-kind={dragView && dragView.active ? dragView.kind : ''}
        data-drag-id={dragView && dragView.active ? dragView.id : ''}
        data-drag-drop={dragView && dragView.active ? String(dragView.dropIndex) : ''}
        ref={rootRef}
      >
        <div className="layout-set__block layout-nav" data-nav-block="1">
          <div className="layout-set__label">底部导航</div>
          <div className="layout-set__desc">
            默认四格：首页 · 记录 · 功能 · 我的。可从下面 14 个候选里选 2–5 个（主栏目 + 阶段工具），
            按槽位顺序排在底栏；点一次添加或移除，↑↓ 或长按左侧 ⋮⋮ 拖动调整第几格。
          </div>
          <div
            className="nav-preview"
            data-nav-preview={navList.join(',')}
            data-nav-custom={navExplicit ? '1' : '0'}
            aria-hidden="true"
          >
            {navList.map(function (id, i) {
              const it = navItemOf(id);
              if (!it) return null;
              return (
                <div className="nav-preview__slot" key={id} data-nav-preview-id={id}>
                  <span className="nav-preview__idx">{i + 1}</span>
                  <Icon name={it.icon} size={18} />
                  <span className="nav-preview__label">{it.label}</span>
                </div>
              );
            })}
          </div>
          <div className="layout-nav__bar">
            <span className="layout-nav__count" data-nav-count={navList.length}>
              已选 {navList.length} / {NAV_MAX} 格{navExplicit ? ' · 已自定义' : ' · 默认四格'}
            </span>
            <button
              className="btn btn--sm"
              type="button"
              data-nav-reset={activeScope}
              disabled={!navExplicit}
              onClick={doResetNav}
            >
              恢复默认四格
            </button>
          </div>
          <div className="layout-nav__slots" data-nav-slots="1">
            {navList.map(function (id, i) {
              const it = navItemOf(id);
              if (!it) return null;
              const dv = dragView;
              const navSelf = Boolean(dv && dv.active && dv.kind === 'nav' && dv.id === id);
              const navDropBefore = Boolean(dv && dv.active && dv.kind === 'nav' && dv.dropIndex >= 0 && dv.beforeKey === id);
              const navDropAfter = Boolean(dv && dv.active && dv.kind === 'nav' && dv.dropIndex >= 0 && dv.afterKey === id);
              const navArmed = Boolean(dv && !dv.active && dv.kind === 'nav' && dv.id === id);
              return (
                <div
                  className={
                    'nav-slot' +
                    (navSelf ? ' nav-slot--dragging' : '') +
                    (navDropBefore ? ' nav-slot--drop-before' : '') +
                    (navDropAfter ? ' nav-slot--drop-after' : '')
                  }
                  key={id}
                  data-nav-slot={id}
                >
                  <span
                    className={'nav-slot__grip' + (navArmed ? ' nav-slot__grip--armed' : '')}
                    data-drag-handle="nav"
                    data-drag-id={id}
                    aria-hidden="true"
                    title="长按拖动调整第几格"
                  >
                    ⋮⋮
                  </span>
                  <span className="nav-slot__pos">{i + 1}</span>
                  <span className="nav-slot__main">
                    <Icon name={it.icon} size={17} />
                    <span className="nav-slot__text">
                      <span className="nav-slot__title">{it.label}</span>
                      <span className="nav-slot__sub">{it.desc}</span>
                    </span>
                  </span>
                  <span className="nav-slot__acts">
                    <button
                      type="button"
                      className="nav-slot__btn"
                      data-nav-move="up"
                      data-nav-id={id}
                      aria-label={it.label + ' 上移一位'}
                      disabled={i === 0}
                      onClick={() => moveNav(id, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="nav-slot__btn"
                      data-nav-move="down"
                      data-nav-id={id}
                      aria-label={it.label + ' 下移一位'}
                      disabled={i === navList.length - 1}
                      onClick={() => moveNav(id, 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="nav-slot__btn nav-slot__remove"
                      data-nav-remove={id}
                      aria-label={'从底栏移除 ' + it.label}
                      disabled={!canRemoveNav(id)}
                      onClick={() => toggleNav(id)}
                    >
                      ×
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
          <div className="nav-cat">
            <div className="nav-cat__sec">
              <div className="nav-cat__title">主栏目</div>
              <div className="nav-cat__grid">
                {NAV_CATALOG.filter(function (n) {
                  return n.kind === 'main';
                }).map(function (n) {
                  const on = navList.indexOf(n.id) >= 0;
                  const dis = on ? !canRemoveNav(n.id) : navList.length >= NAV_MAX;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      className={'nav-cat__item' + (on ? ' nav-cat__item--on' : '')}
                      data-nav-toggle={n.id}
                      aria-pressed={on}
                      disabled={dis}
                      title={n.desc}
                      onClick={() => toggleNav(n.id)}
                    >
                      <Icon name={on ? 'check' : n.icon} size={15} />
                      <span>{n.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="nav-cat__sec">
              <div className="nav-cat__title">阶段工具</div>
              <div className="nav-cat__grid">
                {NAV_CATALOG.filter(function (n) {
                  return n.kind === 'stage';
                }).map(function (n) {
                  const on = navList.indexOf(n.id) >= 0;
                  const dis = on ? !canRemoveNav(n.id) : navList.length >= NAV_MAX;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      className={'nav-cat__item' + (on ? ' nav-cat__item--on' : '')}
                      data-nav-toggle={n.id}
                      aria-pressed={on}
                      disabled={dis}
                      title={n.desc}
                      onClick={() => toggleNav(n.id)}
                    >
                      <Icon name={on ? 'check' : n.icon} size={15} />
                      <span>{n.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="layout-drag-tip nav-tip" data-nav-tip={navList.length >= NAV_MAX ? 'max' : navList.length <= NAV_MIN ? 'min' : 'ok'}>
            {navTip}
          </div>
        </div>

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
            底栏内容与槽位可在上面「底部导航」里按自己的习惯选 2–5 格；家庭布局由发起人统一设置，这里改的是你自己的显示。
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

        <div className="layout-drag-tip" data-drag-tip="1">
          {searching
            ? '搜索状态下暂不支持拖动；清空搜索后可长按拖动排序。'
            : recentOn
              ? '长按分组左侧或标题可拖动调整大分类顺序；「最近使用优先」开启时组内入口按最近使用排，关掉后可拖动入口。'
              : '长按分组标题（或左侧 ⋮⋮）拖动可调整大分类顺序；长按入口左侧 ⋮⋮ 拖动可调整组内顺序，松手即保存并提示。'}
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
          const dv = dragView;
          const cardDrag = dv && dv.active && dv.kind === 'group' ? dv : null;
          const groupDragSelf = Boolean(cardDrag && cardDrag.id === g.key);
          const groupDropBefore = Boolean(cardDrag && cardDrag.dropIndex >= 0 && cardDrag.beforeKey === g.key);
          const groupDropAfter = Boolean(cardDrag && cardDrag.dropIndex >= 0 && cardDrag.afterKey === g.key);
          const groupArmed = Boolean(dv && !dv.active && dv.kind === 'group' && dv.id === g.key);
          return (
            <div
              className={
                'layout-group' +
                (openGroup ? '' : ' layout-group--folded') +
                (groupDragSelf ? ' layout-group--dragging' : '') +
                (groupDropBefore ? ' layout-group--drop-before' : '') +
                (groupDropAfter ? ' layout-group--drop-after' : '')
              }
              key={g.key}
              data-layout-group={g.key}
              data-layout-folded={openGroup ? '0' : '1'}
            >
              <div className="layout-group__bar">
                <span
                  className={'layout-group__grip' + (groupArmed ? ' layout-group__grip--armed' : '')}
                  data-drag-handle="group"
                  data-drag-id={g.key}
                  aria-hidden="true"
                  title="长按拖动调整分组顺序"
                >
                  ⋮⋮
                </span>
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
              </div>
              {openGroup ? (
                <div className="layout-group__body">
                  {configurable.map(function (m) {
                    const on = view.show(m.id);
                    const pos = configurableAll.indexOf(m);
                    const rowDrag = dv && dv.active && dv.kind === 'row' && dv.group === g.key ? dv : null;
                    const rowDragSelf = Boolean(rowDrag && rowDrag.id === m.id);
                    const rowDropBefore = Boolean(rowDrag && rowDrag.dropIndex >= 0 && rowDrag.beforeKey === m.id);
                    const rowDropAfter = Boolean(rowDrag && rowDrag.dropIndex >= 0 && rowDrag.afterKey === m.id);
                    const rowArmed = Boolean(dv && !dv.active && dv.kind === 'row' && dv.id === m.id);
                    return (
                      <div
                        className={
                          'layout-row' +
                          (on ? '' : ' layout-row--off') +
                          (rowDragSelf ? ' layout-row--dragging' : '') +
                          (rowDropBefore ? ' layout-row--drop-before' : '') +
                          (rowDropAfter ? ' layout-row--drop-after' : '')
                        }
                        key={m.id}
                        data-layout-id={m.id}
                        data-layout-on={on ? '1' : '0'}
                      >
                        <span
                          className={
                            'layout-row__grip' +
                            (recentOn ? ' layout-row__grip--off' : '') +
                            (rowArmed ? ' layout-row__grip--armed' : '')
                          }
                          data-drag-handle="row"
                          data-drag-id={m.id}
                          data-drag-group={g.key}
                          aria-hidden="true"
                          title={recentOn ? '关闭「最近使用优先」后可手动拖动排序' : '长按拖动调整顺序'}
                        >
                          ⋮⋮
                        </span>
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
            隐藏只是收起入口，网址直达和「功能中心」里仍然能进。就医红线、依据与来源、免责声明、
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
        {view.groupOrder.map(function (gk) {
          const g = LAYOUT_GROUPS.filter(function (x) {
            return x.key === gk;
          })[0];
          if (!g) return null;
          const list = LAYOUT_MODULES.filter(function (m) {
            return m.group === g.key;
          });
          if (!list.length) return null;
          return (
            <div className="layout-all__group" key={g.key} data-all-group={g.key}>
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
