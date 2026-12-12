import { useState } from 'react';
import { addEvent, birthOf, eventsOf, useApp } from '../data/store';
import { Disclaimer, NB_TABS, SectionHead, Sheet, SourceChip, SubTabs, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import { CARE_GUIDES, careProgress, cordStatus, guideOf, remainingSec, type CareKind } from '../lib/nb/care';
import { dayAge, dayKeyOf, nowISO } from '../lib/nb/core';

/** 秒数转人话：60 秒以上按分钟说，别让人自己换算 */
function fmtSec(sec: number): string {
  if (sec >= 60) return Math.round(sec / 60) + ' 分钟';
  return sec + ' 秒';
}

export function NbCare() {
  const s = useApp();
  const today = s.today;
  const birth = birthOf(s.profile);

  const [kind, setKind] = useState<CareKind>('cord');
  const [openId, setOpenId] = useState('cord-prepare');
  const [guide, setGuide] = useState(false);
  const [idx, setIdx] = useState(0);

  const g = guideOf(kind);

  /* 今日已完成哪些步骤（同一步重复做只算一次） */
  const doneIds: string[] = [];
  const rows = eventsOf('nb_care');
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i].payload as Record<string, unknown>;
    if (String(p.kind) !== kind) continue;
    if (dayKeyOf(rows[i].at) !== today) continue;
    const sid = String(p.stepId || '');
    if (sid && doneIds.indexOf(sid) < 0) doneIds.push(sid);
  }
  const prog = careProgress(kind, doneIds);
  const rest = remainingSec(kind, doneIds);

  /* 脐带脱落 */
  const offs = eventsOf('nb_cord_off');
  const fallenAt = offs.length ? offs[offs.length - 1].at : '';
  const da = birth ? dayAge(birth.bornAt, today) : 0;
  const cord = birth ? cordStatus(birth.bornAt, fallenAt, da) : null;

  function pick(k: CareKind) {
    setKind(k);
    setOpenId(guideOf(k).steps[0].id);
    setGuide(false);
  }

  function startGuide() {
    setIdx(prog.nextIndex >= prog.total ? 0 : prog.nextIndex);
    setGuide(true);
  }

  function markStep() {
    const cur = g.steps[idx];
    if (cur) void addEvent('nb_care', { kind: kind, stepId: cur.id }, nowISO());
  }

  function nextStep() {
    markStep();
    if (idx + 1 >= g.steps.length) {
      setGuide(false);
      setIdx(0);
      return;
    }
    setIdx(idx + 1);
  }

  const cur = g.steps[idx];

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow="新生儿护理" title={g.title} />

      {/* 与上方 SubTabs 同为 .chip，这里加独立类名便于区分与自动化断言 */}
      <div className="chips care-kinds">
        {CARE_GUIDES.map(function (c) {
          return (
            <button
              key={c.kind}
              type="button"
              className={'chip' + (kind === c.kind ? ' chip--on' : '')}
              onClick={() => pick(c.kind)}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      <div className="card">
        <div className="kcard__title">{g.sub}</div>
        <div className="tiles">
          <div className="tile">
            <div className="tile__label">频次</div>
            <div className="tile__value" style={{ fontSize: 13 }}>
              {g.rhythm}
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">用时</div>
            <div className="tile__value" style={{ fontSize: 13 }}>
              {g.duration}
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">今日已完成</div>
            <div className="tile__value">
              {prog.done}<span className="tile__unit">/{prog.total} 步</span>
            </div>
          </div>
        </div>
        <div className="kcard__foot">
          {g.sourceId ? (
            <SourceChip sourceId={g.sourceId} locator={g.locator} reviewedAt="2026-12-07" />
          ) : (
            <span className="badge badge--consensus">
              <Icon name="check" size={12} />共识级操作要点
            </span>
          )}
        </div>
      </div>

      {kind === 'cord' && cord ? (
        <div className="section">
          <SectionHead title="脐带掉了吗" sub={cord.note} />
          <div className="card">
            {cord.fallenAt ? (
              <div className="note">
                <Icon name="check" />
                <span>已记录脱落时间：{cord.fallenAt.slice(0, 10)}。脱落后继续消毒 2~3 天保持干燥。</span>
              </div>
            ) : (
              <button
                className="btn btn--ghost"
                type="button"
                onClick={() => void addEvent('nb_cord_off', {}, nowISO())}
              >
                <Icon name="check" size={16} />
                <span>今天掉了，记一下</span>
              </button>
            )}
            {cord.overdue && !cord.fallenAt ? (
              <div className="note note--mild">
                <Icon name="info" />
                <span>超过两周还没掉本身不算异常，但下次体检（满月或 42 天）时问一下医生更稳妥。</span>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="section">
        <SectionHead
          title={g.steps.length + ' 个步骤'}
          sub="点开看这一步容易错在哪"
          action={prog.done >= prog.total ? '再做一遍' : '逐步引导'}
          onAction={startGuide}
        />
        <div className="card card--flush">
          {g.steps.map(function (st, i) {
            const on = openId === st.id;
            const did = doneIds.indexOf(st.id) >= 0;
            return (
              <div className={'care-step' + (on ? ' care-step--open' : '')} key={st.id}>
                <button className="care-step__head" type="button" onClick={() => setOpenId(on ? '' : st.id)}>
                  <span className={'care-step__no' + (did ? ' care-step__no--done' : '')}>
                    {did ? <Icon name="check" size={13} /> : i + 1}
                  </span>
                  <span className="care-step__body">
                    <span className="care-step__title">{st.title}</span>
                    {st.sec ? <span className="care-step__meta">约 {fmtSec(st.sec)}</span> : null}
                  </span>
                  <Icon name="chevron" size={16} />
                </button>
                {on ? (
                  <div className="care-step__detail">
                    <p>{st.detail}</p>
                    {st.wrong ? (
                      <p className="care-step__wrong">
                        <Icon name="alert" size={14} />
                        <span>{st.wrong}</span>
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="做完之后" sub="这几条比步骤本身更容易被忘" />
        <div className="card">
          <ul className="care-list">
            {g.cautions.map(function (c, i) {
              return <li key={i}>{c}</li>;
            })}
          </ul>
        </div>
      </div>

      <div className="section">
        <SectionHead title="出现这些情况就别在家处理了" sub="按程度给了去向" />
        <div className="card">
          <div className="care-flags">
            {g.redFlags.map(function (r, i) {
              return (
                <div className="care-flag" key={i}>
                  <span className={'care-flag__tag care-flag__tag--' + (r.action === '立即就医' ? 'now' : r.action === '当日就医' ? 'today' : 'clinic')}>
                    {r.action}
                  </span>
                  <span className="care-flag__text">{r.text}</span>
                </div>
              );
            })}
          </div>
          {g.evidence === 'consensus' ? (
            <div className="note note--mild">
              <Icon name="info" />
              <span>共识级操作要点：抚触没有单一指南原文可引，这里只写各家做法一致的部分，不挂来源。</span>
            </div>
          ) : null}
        </div>
      </div>

      {g.dispute ? (
        <div className="note note--mild">
          <Icon name="info" />
          <span>{g.dispute}</span>
        </div>
      ) : null}

      <Disclaimer />

      <Sheet open={guide} title="逐步引导" onClose={() => setGuide(false)} tall>
        {cur ? (
          <div className="care-guide">
            <div className="care-bar">
              <i style={{ width: prog.pct + '%' }} />
            </div>
            <div className="care-guide__head">
              <span className="care-guide__no">{idx + 1}</span>
              <span className="care-guide__of">
                第 {idx + 1} / {g.steps.length} 步 · 预计还剩 {Math.max(0, Math.round(rest / 60))} 分钟
              </span>
            </div>
            <div className="care-guide__title">{cur.title}</div>
            <p className="care-guide__detail">{cur.detail}</p>
            {cur.wrong ? (
              <p className="care-step__wrong">
                <Icon name="alert" size={14} />
                <span>{cur.wrong}</span>
              </p>
            ) : null}
            <div className="care-guide__actions">
              <button
                className="btn btn--ghost"
                type="button"
                onClick={() => setIdx(idx > 0 ? idx - 1 : 0)}
                disabled={idx === 0}
              >
                上一步
              </button>
              <button className="btn" type="button" onClick={nextStep}>
                {idx + 1 >= g.steps.length ? '这一步做完了' : '做完了，下一步'}
              </button>
            </div>
            <div className="sheet-hint">做完的步骤当天会打勾，退出后还能接着做。</div>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
