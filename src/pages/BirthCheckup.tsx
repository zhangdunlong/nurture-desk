import { useState } from 'react';
import { addEvent, eventsOf, useApp } from '../data/store';
import { BIRTH_TABS, Disclaimer, SectionHead, SourceChip, SubTabs, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import {
  CHECKUP_ITEMS,
  checkupStats,
  checkupWindow,
  groupsOf,
  HOSPITAL_BAG,
  itemsOf,
  LEVEL_NOTE,
  EPDS_NOTE,
  type CheckOwner,
} from '../lib/birth/checkup';

function lastIds(type: string): string[] {
  const rows = eventsOf(type);
  if (!rows.length) return [];
  const p = rows[rows.length - 1].payload as Record<string, unknown>;
  const ids = p.ids;
  return Array.isArray(ids) ? (ids as string[]) : [];
}

export function BirthCheckup() {
  const s = useApp();
  const today = s.today;
  const delivery = s.profile.birth;

  const [owner, setOwner] = useState<CheckOwner>('mom');
  const [openId, setOpenId] = useState('');

  const doneIds = lastIds('pp_check');
  const bagIds = lastIds('pp_bag');
  const stats = checkupStats(owner, doneIds);
  const win = delivery ? checkupWindow(delivery.at, today) : null;
  const groups = groupsOf(owner);

  function toggle(id: string) {
    const next =
      doneIds.indexOf(id) >= 0
        ? doneIds.filter(function (x) {
            return x !== id;
          })
        : doneIds.concat([id]);
    void addEvent('pp_check', { ids: next }, today);
  }

  function toggleBag(id: string) {
    const next =
      bagIds.indexOf(id) >= 0
        ? bagIds.filter(function (x) {
            return x !== id;
          })
        : bagIds.concat([id]);
    void addEvent('pp_bag', { ids: next }, today);
  }

  return (
    <div className="page">
      <SubTabs items={BIRTH_TABS} label="分娩产褥导航" />
      <TopBar eyebrow="产后 42 天" title="复查清单" />

      {/* 窗口卡：只在有分娩日期时出现，没有就引导去记录，绝不自己猜 */}
      {win ? (
        <div className={'pp-win pp-win--' + win.phase}>
          <div className="pp-win__num">
            {win.phase === 'due' ? '就是现在' : win.phase === 'before' ? win.daysLeft + ' 天' : '已过期'}
          </div>
          <div className="pp-win__note">{win.note}</div>
          <div className="pp-bar">
            <i style={{ width: Math.min(100, Math.round((win.day / 42) * 100)) + '%' }} />
          </div>
        </div>
      ) : (
        <div className="note">
          <Icon name="info" />
          <span>还没有分娩记录，算不出复查时间。去「分娩与产褥 · 今日」补一条分娩记录即可。</span>
        </div>
      )}

      <div className="chips pp-kinds">
        {(['mom', 'baby'] as CheckOwner[]).map(function (o) {
          const st = checkupStats(o, doneIds);
          return (
            <button
              key={o}
              type="button"
              className={'chip' + (owner === o ? ' chip--on' : '')}
              onClick={() => setOwner(o)}
            >
              {o === 'mom' ? '妈妈' : '宝宝'} {st.done}/{st.total}
            </button>
          );
        })}
      </div>

      <div className="note note--mild">
        <Icon name="info" />
        <span>
          「42 天复查」是产科与儿保的常规随访节点；基本公共卫生服务里另有一次「满月健康管理」（出生 28~30
          天）。两者不是同一件事，如果医院两边都约了，别当成重复检查推掉。
        </span>
      </div>

      {groups.map(function (g) {
        const rows = itemsOf(owner, g);
        const srcs: string[] = [];
        rows.forEach(function (r) {
          if (srcs.indexOf(r.sourceId) < 0) srcs.push(r.sourceId);
        });
        const gDone = rows.filter(function (r) {
          return doneIds.indexOf(r.id) >= 0;
        }).length;
        return (
          <div className="section" key={g}>
            <SectionHead title={g} sub={gDone + '/' + rows.length} />
            <div className="card card--flush">
              {rows.map(function (r) {
                const on = doneIds.indexOf(r.id) >= 0;
                const open = openId === r.id;
                return (
                  <div className={'pp-item' + (open ? ' pp-item--open' : '')} key={r.id}>
                    <div className="pp-item__row">
                      <button
                        className={'pp-item__box' + (on ? ' pp-item__box--on' : '')}
                        type="button"
                        aria-label={on ? '取消勾选' : '标记已完成'}
                        onClick={() => toggle(r.id)}
                      >
                        {on ? <Icon name="check" size={13} /> : null}
                      </button>
                      <button className="pp-item__main" type="button" onClick={() => setOpenId(open ? '' : r.id)}>
                        <span className="pp-item__label">{r.label}</span>
                        <span className={'pp-item__lv pp-item__lv--' + r.level}>
                          {r.level === 'must' ? '通常会做' : '按需选做'}
                        </span>
                      </button>
                      <button
                        className="pp-item__more"
                        type="button"
                        aria-label="为什么查"
                        onClick={() => setOpenId(open ? '' : r.id)}
                      >
                        <Icon name="chevron" size={16} />
                      </button>
                    </div>
                    {open ? <p className="pp-item__why">{r.why}</p> : null}
                  </div>
                );
              })}
              <div className="kcard__foot pp-foot">
                {srcs.map(function (id) {
                  return <SourceChip key={id} sourceId={id} reviewedAt="2026-12-07" />;
                })}
              </div>
            </div>
          </div>
        );
      })}

      <div className="note">
        <Icon name="info" />
        <span>
          已完成 {stats.done}/{stats.total}，其中必查项还剩 {stats.mustLeft} 项。{stats.mustLeft === 0 ? '必查的都勾完了。' : ''}
          「{LEVEL_NOTE.good}」。
        </span>
      </div>

      {owner === 'mom' ? (
        <div className="section">
          <SectionHead title="情绪筛查怎么理解" sub="这一项最容易被当成「矫情」" />
          <div className="card">
            <p className="pp-epds">{EPDS_NOTE}</p>
          </div>
        </div>
      ) : null}

      <div className="section">
        <SectionHead title="带去医院的东西" sub={'已备 ' + bagIds.length + '/' + HOSPITAL_BAG.length} />
        <div className="card card--flush">
          {HOSPITAL_BAG.map(function (b) {
            const on = bagIds.indexOf(b.id) >= 0;
            return (
              <button
                className={'pp-bag' + (on ? ' pp-bag--on' : '')}
                type="button"
                key={b.id}
                onClick={() => toggleBag(b.id)}
              >
                <span className="pp-item__box pp-bag__box">{on ? <Icon name="check" size={13} /> : null}</span>
                <span className="pp-bag__text">{b.text}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="note note--mild">
        <Icon name="info" />
        <span>
          清单里共 {CHECKUP_ITEMS.length} 项，全部来自已登记的产后照护与儿童保健来源。各医院实际项目会按设备与流程增减，以接诊医生的安排为准。
        </span>
      </div>

      <Disclaimer />
    </div>
  );
}
