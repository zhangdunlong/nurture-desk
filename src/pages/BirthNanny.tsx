import { useState } from 'react';
import { addEvent, eventsOf, useApp } from '../data/store';
import { BIRTH_TABS, Disclaimer, SectionHead, SubTabs, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import {
  GROUP_LABEL,
  focusRank,
  isFocused,
  NANNY_BOUNDARY,
  NANNY_CONTRACT,
  NANNY_FOCUS,
  NANNY_QUESTIONS,
  NANNY_REDFLAGS,
  NANNY_SCOPE,
  nannyStats,
  questionsOf,
  type NannyGroup,
} from '../lib/birth/nanny';

function lastIds(type: string): string[] {
  const rows = eventsOf(type);
  if (!rows.length) return [];
  const p = rows[rows.length - 1].payload as Record<string, unknown>;
  const ids = p.ids;
  return Array.isArray(ids) ? (ids as string[]) : [];
}

const GROUPS: NannyGroup[] = ['newborn', 'mom', 'coop'];

export function BirthNanny({ go }: { go: (p: string) => void }) {
  const s = useApp();
  const today = s.today;
  const [focus, setFocus] = useState('baby');
  const [openId, setOpenId] = useState('');

  const askedIds = lastIds('nanny_asked');
  const scopeIds = lastIds('nanny_scope');
  const st = nannyStats(askedIds);
  const focusRow = NANNY_FOCUS.filter(function (f) {
    return f.key === focus;
  })[0];

  function toggleAsked(id: string) {
    const next =
      askedIds.indexOf(id) >= 0
        ? askedIds.filter(function (x) {
            return x !== id;
          })
        : askedIds.concat([id]);
    void addEvent('nanny_asked', { ids: next }, today);
  }

  function toggleScope(id: string) {
    const next =
      scopeIds.indexOf(id) >= 0
        ? scopeIds.filter(function (x) {
            return x !== id;
          })
        : scopeIds.concat([id]);
    void addEvent('nanny_scope', { ids: next }, today);
  }

  return (
    <div className="page">
      <SubTabs items={BIRTH_TABS} label="分娩产褥导航" />
      <TopBar eyebrow="请月嫂" title="面试与签约" />

      <div className="note note--mild">
        <Icon name="info" />
        <span>{NANNY_BOUNDARY}</span>
      </div>

      <div className="card">
        <div className="kcard__title">你最需要她做哪一块</div>
        <div className="chips chips--wrap ny-focus">
          {NANNY_FOCUS.map(function (f) {
            return (
              <button
                key={f.key}
                type="button"
                className={'chip' + (focus === f.key ? ' chip--on' : '')}
                onClick={() => setFocus(f.key)}
              >
                {f.label}
              </button>
            );
          })}
        </div>
        {focusRow ? <p className="ny-hint">{focusRow.hint}</p> : null}
        <div className="ny-progress">
          <span>
            已问 {st.asked}/{st.total} 题
          </span>
          <span className="ny-progress__pct">{st.pct}%</span>
        </div>
        <div className="pp-bar">
          <i style={{ width: st.pct + '%' }} />
        </div>
      </div>

      {GROUPS.map(function (g) {
        // 当前诉求下的重点题排到本组前面——「按这个顺序追问」得在界面上兑现，
        // 否则「重点」只是个小徽标，人还是要一条条往下翻。
        const rows = questionsOf(g)
          .slice()
          .sort(function (a, b) {
            return focusRank(focus, a.id) - focusRank(focus, b.id);
          });
        return (
          <div className="section" key={g}>
            <SectionHead title={GROUP_LABEL[g]} sub={rows.length + ' 题'} />
            <div className="card card--flush">
              {rows.map(function (q, i) {
                const open = openId === q.id;
                const asked = askedIds.indexOf(q.id) >= 0;
                const hot = isFocused(focus, q.id);
                return (
                  <div className={'ny-q' + (open ? ' ny-q--open' : '')} key={q.id}>
                    <div className="ny-q__row">
                      <button
                        className={'ny-q__box' + (asked ? ' ny-q__box--on' : '')}
                        type="button"
                        aria-label={asked ? '标记为没问' : '标记为问过了'}
                        onClick={() => toggleAsked(q.id)}
                      >
                        {asked ? <Icon name="check" size={12} /> : null}
                      </button>
                      <button className="ny-q__main" type="button" onClick={() => setOpenId(open ? '' : q.id)}>
                        <span className="ny-q__no">{i + 1}</span>
                        <span className="ny-q__q">{q.q}</span>
                        {hot ? <span className="ny-q__badge">重点</span> : null}
                      </button>
                      <button
                        className="ny-q__more"
                        type="button"
                        aria-label="看怎么听"
                        onClick={() => setOpenId(open ? '' : q.id)}
                      >
                        <Icon name="chevron" size={16} />
                      </button>
                    </div>
                    {open ? (
                      <div className="ny-q__body">
                        <div className="ny-look">
                          <span className="ny-look__tag">听这些</span>
                          <span>{q.lookFor}</span>
                        </div>
                        <div className="ny-red">
                          <span className="ny-red__tag">红旗回答</span>
                          <span>{q.redFlag}</span>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      <div className="section">
        <SectionHead title="出现这些就别考虑了" sub="不是经验问题，是安全问题" />
        <div className="card">
          <div className="ny-flags">
            {NANNY_REDFLAGS.map(function (r, i) {
              return (
                <div className="ny-flag" key={i}>
                  <Icon name="alert" size={16} />
                  <div>
                    <div className="ny-flag__text">{r.text}</div>
                    <div className="ny-flag__why">{r.why}</div>
                  </div>
                </div>
              );
            })}
          </div>
          <button className="btn btn--ghost" type="button" onClick={() => go('/nb/red')}>
            <Icon name="shield" size={16} />
            <span>对照新生儿就医红线</span>
          </button>
        </div>
      </div>

      <div className="section">
        <SectionHead title="下单前逐项确认" sub={'已确认 ' + scopeIds.length + '/' + NANNY_SCOPE.length} />
        <div className="card card--flush">
          {NANNY_SCOPE.map(function (sc) {
            const on = scopeIds.indexOf(sc.id) >= 0;
            return (
              <button
                className={'ny-scope' + (on ? ' ny-scope--on' : '')}
                type="button"
                key={sc.id}
                onClick={() => toggleScope(sc.id)}
              >
                <span className="ny-q__box ny-scope__box">{on ? <Icon name="check" size={12} /> : null}</span>
                <span className="ny-scope__body">
                  <span className="ny-scope__label">{sc.label}</span>
                  <span className="ny-scope__note">{sc.note}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="合同里必须有这几条" sub="口头说好的一律不算" />
        <div className="card">
          <ul className="ny-list">
            {NANNY_CONTRACT.map(function (c, i) {
              return <li key={i}>{c}</li>;
            })}
          </ul>
        </div>
      </div>

      <div className="note">
        <Icon name="file" />
        <span>题库共 {NANNY_QUESTIONS.length} 题。面完把「问过了」勾上，下次换人面试直接看进度，不用重头问。</span>
      </div>

      <Disclaimer />
    </div>
  );
}
