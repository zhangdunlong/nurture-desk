import { useEffect, useState } from 'react';
import { addEvent, deleteEvent } from '../data/store';
import { Disclaimer, NB_TABS, SectionHead, Sheet, SubTabs, TopBar, UndoBtn } from '../ui/components';
import { Icon } from '../ui/icons';
import { useNb } from './Nb';
import { dayKeyOf, fmtMin, nowISO, sleepStats, SLEEP_LABEL, timeOf, type SleepKind } from '../lib/nb/core';

/**
 * 睡眠记录：喂、睡、尿布是新生儿期最常记的三件事，前两件此前缺了睡眠。
 *
 * 两个入口：
 *  - 计时器：睡前点「开始睡」，醒来点「结束并保存」。夜里单手操作，按钮做大。
 *  - 补记：已经睡完了才想起来，填起止时间。只补今天的，跨天补记交给时间轴。
 *
 * 时长统一算成分钟写进 payload（`min`），列表和 eventTitle 都读它，
 * 不从 at/endAt 重算——两处各算一次，迟早会一处改了口径另一处没改。
 */
export function NbSleep() {
  const n = useNb();
  const today = n.s.today;
  const [kind, setKind] = useState<SleepKind>('nap');
  const [running, setRunning] = useState(false);
  const [startAt, setStartAt] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [from, setFrom] = useState('20:00');
  const [to, setTo] = useState('21:00');
  const [err, setErr] = useState('');

  useEffect(
    function () {
      if (!running) return;
      const t = window.setInterval(function () {
        setElapsed(function (v) {
          return v + 1;
        });
      }, 1000);
      return function () {
        window.clearInterval(t);
      };
    },
    [running]
  );

  const st = sleepStats(n.sleeps, today);
  const rows = n.sleeps
    .filter(function (s) {
      return dayKeyOf(s.at) === today;
    })
    .slice()
    .sort(function (a, b) {
      return a.at < b.at ? -1 : 1;
    });

  function start() {
    setRunning(true);
    setStartAt(nowISO());
    setElapsed(0);
  }

  async function finish() {
    const endAt = nowISO();
    const min = Math.max(1, Math.round((new Date(endAt).getTime() - new Date(startAt).getTime()) / 60000));
    setRunning(false);
    await addEvent('nb_sleep', { kind: kind, min: min }, startAt || nowISO(), undefined, endAt);
    setElapsed(0);
  }

  async function saveManual() {
    setErr('');
    if (!/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) {
      setErr('请填完整的起止时间');
      return;
    }
    if (to <= from) {
      setErr('结束时间要晚于开始时间');
      return;
    }
    const a = today + 'T' + from;
    const b = today + 'T' + to;
    const min = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
    await addEvent('nb_sleep', { kind: kind, min: min }, a, undefined, b);
    setSheet(false);
  }

  function fmtClock(sec: number): string {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const p = function (x: number) {
      return x < 10 ? '0' + x : String(x);
    };
    return h > 0 ? p(h) + ':' + p(m) + ':' + p(s) : p(m) + ':' + p(s);
  }

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿护理导航" />
      <TopBar eyebrow="新生儿护理" title="睡眠记录" />

      <div className="section">
        <SectionHead title="记一段睡眠" sub="开始/结束各点一下，不用掐表" />
        <div className="card nb-timer">
          <div className="nb-timer__sides">
            {(['nap', 'night'] as SleepKind[]).map(function (k) {
              return (
                <button
                  key={k}
                  className={'nb-timer__side' + (kind === k ? ' nb-timer__side--on' : '')}
                  type="button"
                  onClick={() => setKind(k)}
                >
                  <span>{SLEEP_LABEL[k]}</span>
                  <em>{k === 'nap' ? '白天' : '晚上'}</em>
                </button>
              );
            })}
          </div>
          <div className="nb-timer__clock">{fmtClock(elapsed)}</div>
          <div className="nb-timer__hint">
            {running ? '正在记录 ' + SLEEP_LABEL[kind] + ' · 醒来后点「结束」' : '宝宝睡着时点「开始睡」，醒了再点结束'}
          </div>
          <div className="nb-timer__btns">
            {!running ? (
              <button className="btn btn--primary btn--block" type="button" onClick={start}>
                开始睡
              </button>
            ) : (
              <button className="btn btn--primary btn--block" type="button" onClick={() => void finish()}>
                结束并保存
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="section">
        <button className="sec-action" type="button" onClick={() => setSheet(true)}>
          睡完了才想起来？补记一段
        </button>
      </div>

      <div className="section">
        <SectionHead title="今日汇总" sub="按入睡那天归属，不切半夜" />
        <div className="tiles">
          <div className="tile">
            <div className="tile__label">总睡眠</div>
            {/* 只报「几时」会把零头抹掉：2 小时 55 分显示成 2 时，
                而父母问医生时最想说的恰恰是「一天能睡多久」这个零头。 */}
            <div className="tile__value" data-sleep-total="1">
              {st.totalMin >= 60 ? (
                <>
                  {Math.floor(st.totalMin / 60)}
                  <span className="tile__unit">时</span>
                  {st.totalMin % 60 ? (
                    <>
                      {st.totalMin % 60}
                      <span className="tile__unit">分</span>
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  {st.totalMin}
                  <span className="tile__unit">分</span>
                </>
              )}
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">小睡</div>
            <div className="tile__value">
              {st.napMin}
              <span className="tile__unit">分</span>
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">夜间</div>
            <div className="tile__value">
              {st.nightMin}
              <span className="tile__unit">分</span>
            </div>
          </div>
        </div>
        <div className="note">
          <Icon name="info" />
          <span>
            {st.sessions
              ? '已记 ' + st.sessions + ' 段，最长一段 ' + fmtMin(st.longestMin) + '。' + (st.sinceWakeMin >= 0 ? '距上次醒来 ' + fmtMin(st.sinceWakeMin) + '。' : '')
              : '还没有记录。新生儿一天睡 14–17 小时是常见范围，但每个孩子不一样。'}
          </span>
        </div>
      </div>

      <div className="section">
        <SectionHead title="今天的每一段" sub={rows.length ? '记错了点行尾撤销' : undefined} />
        <div className="rows meal-rows">
          {rows.length ? (
            rows
              .slice()
              .reverse()
              .map(function (s) {
                const min = s.endAt ? Math.max(0, Math.round((new Date(s.endAt).getTime() - new Date(s.at).getTime()) / 60000)) : 0;
                return (
                  <div className="row" key={s.id} data-sleep-row="1">
                    <span className="row__body">
                      <span className="row__title">{SLEEP_LABEL[(s.kind as SleepKind) || 'nap']}</span>
                      <span className="row__sub">
                        {timeOf(s.at)}
                        {s.endAt ? ' – ' + timeOf(s.endAt) + ' · ' + fmtMin(min) : ' · 还在睡'}
                      </span>
                    </span>
                    <span className="row__trail">
                      <UndoBtn
                        label={'睡眠 ' + timeOf(s.at)}
                        onUndo={function () {
                          void deleteEvent(s.id);
                        }}
                      />
                    </span>
                  </div>
                );
              })
          ) : (
            <div className="empty">今天还没有记录</div>
          )}
        </div>
      </div>

      <Disclaimer />

      <Sheet open={sheet} title="补记一段睡眠" onClose={() => setSheet(false)}>
        <div className="stack">
          <div className="field">
            <div className="field__label">类型</div>
            <div className="seg">
              {(['nap', 'night'] as SleepKind[]).map(function (k) {
                return (
                  <button key={k} type="button" className={'seg__btn' + (kind === k ? ' seg__btn--on' : '')} onClick={() => setKind(k)}>
                    {SLEEP_LABEL[k]}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="field">
            <div className="field__label">开始</div>
            <input className="input" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="field">
            <div className="field__label">结束</div>
            <input className="input" type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          {err ? <div className="note note--danger">{err}</div> : null}
          <button className="btn btn--primary btn--block" type="button" onClick={() => void saveManual()}>
            保存这一段
          </button>
        </div>
      </Sheet>
    </div>
  );
}
