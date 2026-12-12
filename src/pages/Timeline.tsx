import { useState } from 'react';
import { addEvent, belongsToActiveBaby, deleteEvent, useApp } from '../data/store';
import { Disclaimer, SectionHead, Sheet, UndoBtn } from '../ui/components';
import { Icon } from '../ui/icons';
import { fmtCN, hhmmOf, relDays, ymdOf } from '../lib/date';
import { gestationOf } from '../lib/derive';
import { eventTitle } from '../lib/eventTitle';
import { TrashSheet } from './Trash';

const FILTERS: [string, string][] = [
  ['all', '全部'],
  ['todo', '待办'],
  ['metric', '体征'],
  ['fetal_movement', '胎动'],
  ['contraction', '宫缩'],
  ['medication', '用药'],
  ['node_done', '产检'],
  ['check_appt', '预约'],
];

export function Timeline() {
  const s = useApp();
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [trash, setTrash] = useState(false);
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState(s.today);
  const g = gestationOf(s.profile, s.today);

  const all = s.events
    .filter(function (e) {
      /* 多宝时时间轴只列当前宝宝的：两个孩子的喂养记录混在一条时间流里，
         又都没有署名说明是谁，读起来就是「半小时喂了两次」 */
      return !e.deletedAt && belongsToActiveBaby(e) && (filter === 'all' || e.type === filter);
    })
    .slice()
    .sort(function (a, b) {
      return a.at < b.at ? 1 : a.at > b.at ? -1 : 0;
    });

  return (
    <div className="page page--timeline">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">
            孕 {g.weeks} 周 {g.dayInWeek} 天（{g.monthLabel}）· 统一事件流
          </div>
          <div className="topbar__title">时间轴</div>
        </div>
        <div className="topbar__actions">
          {/* 撤销点错了才需要这里；放一个图标而不是文字，避免和「添加待办」抢注意力 */}
          <button className="iconbtn" type="button" aria-label="回收站" data-trash-open="1" onClick={() => setTrash(true)}>
            <Icon name="trash" size={20} />
          </button>
          <button className="iconbtn" type="button" aria-label="添加待办" onClick={() => setOpen(true)}>
            <Icon name="plus" size={20} />
          </button>
        </div>
      </div>

      {/* 8 个筛选项在 360px 下换成两行，不做横滚：横滚右侧会切掉半个芯片，
          且没有滑动指示，看着像渲染坏了。 */}
      <div className="chips chips--wrap">
        {FILTERS.map(function (f) {
          return (
            <button
              key={f[0]}
              type="button"
              className={'chip' + (filter === f[0] ? ' chip--on' : '')}
              onClick={() => setFilter(f[0])}
            >
              {f[1]}
            </button>
          );
        })}
      </div>

      <div className="section">
        <SectionHead title="事件" sub={all.length ? `${all.length} 条 · 记错了点行尾撤销` : '还没有记录'} />
        <div className="card card--flush">
          {all.length ? (
            <div className="tl">
              {all.slice(0, 80).map(function (e) {
                const name = eventTitle(e);
                return (
                  <div className="tl__item" key={e.id}>
                    <span className="tl__rail" />
                    <span className={'tl__dot ' + (e.type === 'node_done' ? 'tl__dot--done' : 'tl__dot--active')} />
                    <div className="tl__body">
                      <div className="tl__head">
                        <span className="tl__name">{name}</span>
                      </div>
                      <div className="tl__when">
                        {fmtCN(ymdOf(e.at))}
                        {hhmmOf(e.at) ? ' ' + hhmmOf(e.at) : ''} · {relDays(ymdOf(e.at), s.today)} ·{' '}
                        {e.source === 'seed' ? '演示数据' : '本人录入'}
                      </div>
                    </div>
                    <UndoBtn label={name} onUndo={() => void deleteEvent(e.id)} />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty">这个筛选下还没有记录。</div>
          )}
        </div>
      </div>

      <Disclaimer />

      <TrashSheet open={trash} onClose={() => setTrash(false)} />

      <Sheet open={open} title="添加待办" onClose={() => setOpen(false)}>
        <div className="stack">
          <div className="field">
            <label className="field__label" htmlFor="todo-title">要做什么</label>
            <input id="todo-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：预约小排畸超声" />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="todo-date">日期</label>
            <input id="todo-date" className="input" type="date" value={when} onChange={(e) => setWhen(e.target.value)} />
          </div>
          <button
            className="btn btn--primary btn--block"
            type="button"
            disabled={!title.trim()}
            onClick={async () => {
              await addEvent('todo', { title: title.trim() }, when);
              setTitle('');
              setOpen(false);
            }}
          >
            保存
          </button>
        </div>
      </Sheet>
    </div>
  );
}
