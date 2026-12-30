import { useState } from 'react';
import { addEvent, belongsToActiveBaby, deleteEvent, useApp } from '../data/store';
import { Disclaimer, SectionHead, Sheet, UndoBtn } from '../ui/components';
import { Icon } from '../ui/icons';
import { SwipeRow } from '../ui/swipe-row';
import { QuickBar, QuickResume } from '../ui/quick-record';
import { VoiceRecordButton } from '../ui/voice-record';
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
  /* 哪一行正划开着（一次只开一行：开新的时把上一行合上） */
  const [swiped, setSwiped] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState(s.today);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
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

  /* 按日期分组回看：同一天的记录归到同一组，组头写清日期、相对天数和条数。 */
  const groups: { date: string; items: typeof all }[] = [];
  const shown = all.slice(0, 80);
  shown.forEach(function (e) {
    const d = ymdOf(e.at);
    const last = groups[groups.length - 1];
    if (last && last.date === d) last.items.push(e);
    else groups.push({ date: d, items: [e] });
  });

  async function saveTodo() {
    if (busy || !title.trim()) return;
    setBusy(true);
    setErr('');
    try {
      const ev = await addEvent('todo', { title: title.trim() }, when || s.today);
      if (!ev.id) {
        setErr('当前账号是只读成员或尚未登录，待办没有保存。');
        return;
      }
      setTitle('');
      setOpen(false);
    } catch (e) {
      void e;
      setErr('保存没有成功，内容还在，请再试一次。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page page--timeline">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">
            孕 {g.weeks} 周 {g.dayInWeek} 天（{g.monthLabel}）· 统一事件流
          </div>
          <h1 className="topbar__title">记录</h1>
        </div>
        <div className="topbar__actions">
          {/* 撤销点错了才需要这里；放一个图标而不是文字，避免和「添加待办」抢注意力 */}
          <button className="iconbtn" type="button" aria-label="回收站" data-trash-open="1" onClick={() => setTrash(true)}>
            <Icon name="trash" size={20} />
          </button>
          <button
            className="btn btn--soft tl-add"
            type="button"
            aria-label="添加待办"
            data-tl-todo-add="1"
            onClick={() => setOpen(true)}
          >
            <Icon name="plus" size={16} /> 添加待办
          </button>
        </div>
      </div>

      {/* 快捷记录：与首页同一套面板与草稿；收起后下面按日期回看 */}
      <section className="home-quick tl-quick" aria-label="快捷记录" data-tl-quick="1">
        <div className="home-box__head">
          <h2>快捷记录</h2>
          <span className="small muted">点一下直接记，保存后可在下方回看</span>
        </div>
        <QuickBar />
        <QuickResume />
        <VoiceRecordButton />
      </section>

      {/* 8 个筛选项在 360px 下换成两行，不做横滚：横滚右侧会切掉半个芯片，
          且没有滑动指示，看着像渲染坏了。 */}
      <div className="chips chips--wrap">
        {FILTERS.map(function (f) {
          return (
            <button
              key={f[0]}
              type="button"
              className={'chip' + (filter === f[0] ? ' chip--on' : '')}
              onClick={() => {
                setFilter(f[0]);
                /* 切筛选会把行整个换掉：不顺手清掉的话，切回来时同一 id 的行
                   会带着「开着」的状态重新挂载，一进来就是划开的 */
                setSwiped(null);
              }}
            >
              {f[1]}
            </button>
          );
        })}
      </div>

      <div className="section">
        <SectionHead title="事件" sub={all.length ? `${all.length} 条 · 记错了左滑撤销` : '还没有记录'} />
        {groups.length ? (
          groups.map(function (grp) {
            return (
              <div className="tl-group" key={grp.date} data-tl-date={grp.date}>
                <div className="tl-group__date">
                  <span>{fmtCN(grp.date)}</span>
                  <small>
                    {relDays(grp.date, s.today)} · {grp.items.length} 条
                  </small>
                </div>
                <div className="card card--flush">
                  <div className="tl">
                    {grp.items.map(function (e) {
                      const name = eventTitle(e);
                      /* 撤销是两段式（第一下只亮成「确认撤销」），划开后才够得着；
                         行尾不再常驻按钮，名字和日期不再被挤窄 */
                      return (
                        <SwipeRow
                          key={e.id}
                          className="tl__item"
                          open={swiped === e.id}
                          onOpenChange={function (next) {
                            setSwiped(next ? e.id : null);
                          }}
                          actions={
                            <UndoBtn
                              className="swipe__act"
                              label={name}
                              onUndo={function () {
                                setSwiped(null);
                                void deleteEvent(e.id);
                              }}
                            />
                          }
                        >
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
                        </SwipeRow>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })
        ) : (
          <div className="card card--flush">
            <div className="empty">这个筛选下还没有记录。</div>
          </div>
        )}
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
          {err ? (
            <div className="note note--danger" role="alert">
              <Icon name="alert" />
              <span>{err}</span>
            </div>
          ) : null}
          <button
            className="btn btn--primary btn--block"
            type="button"
            disabled={!title.trim() || busy}
            onClick={saveTodo}
          >
            保存
          </button>
        </div>
      </Sheet>
    </div>
  );
}
