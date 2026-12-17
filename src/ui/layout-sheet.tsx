import { useState } from 'react';
import {
  resetLayout,
  setLayoutOrder,
  setLayoutRole,
  setLayoutVisible,
  useApp,
} from '../data/store';
import {
  LAYOUT_GROUPS,
  LAYOUT_MODULES,
  ROLE_KEYS,
  ROLE_TEMPLATES,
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
  const isOwner = Boolean(s.user && s.user.role === 'owner' && s.phase === 'user');
  const activeScope: Scope = isOwner ? scope : 'user';

  function pickRole(k: RoleKey) {
    void setLayoutRole(k);
    toast('已套用「' + ROLE_TEMPLATES[k].label + '」模板');
  }

  function toggle(id: string, checked: boolean) {
    void setLayoutVisible(id, checked, activeScope);
  }

  function move(group: LayoutModule[], id: string, dir: -1 | 1) {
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

        <div className="layout-set__bar">
          <span className="layout-set__count">
            已隐藏 {LAYOUT_MODULES.filter(function (m) { return !m.locked && !m.protected && !view.show(m.id); }).length} 项
          </span>
          <button className="btn btn--sm" type="button" data-layout-reset={activeScope} onClick={doReset}>
            恢复默认
          </button>
        </div>

        {LAYOUT_GROUPS.map(function (g) {
          const all = LAYOUT_MODULES.filter(function (m) {
            return m.group === g.key && !m.locked;
          });
          if (!all.length) return null;
          const configurable = view.arrange(
            all.filter(function (m) {
              return !m.protected;
            }),
            true
          );
          const locked = all.filter(function (m) {
            return m.protected;
          });
          return (
            <div className="layout-group" key={g.key} data-layout-group={g.key}>
              <div className="layout-group__title">{g.title}</div>
              {configurable.map(function (m, i) {
                const on = view.show(m.id);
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
                        disabled={i === 0}
                        onClick={() => move(configurable, m.id, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="layout-row__btn"
                        data-move="down"
                        aria-label={'下移 ' + m.label}
                        disabled={i === configurable.length - 1}
                        onClick={() => move(configurable, m.id, 1)}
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
          );
        })}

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
  return (
    <Sheet open={open} title="全部功能" onClose={onClose} tall>
      <div className="layout-all" data-all-entries-sheet="1">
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
