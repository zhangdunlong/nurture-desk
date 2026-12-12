import { useState } from 'react';
import { Disclaimer, SectionHead, Sheet, SourceChip } from '../ui/components';
import { Icon } from '../ui/icons';
import { flagsOf, type RedFlagDomain, type RedFlagRule } from '../lib/redflags';

const TABS: [RedFlagDomain, string][] = [
  ['pregnancy', '孕期'],
  ['newborn', '新生儿'],
  ['infant', '婴儿'],
];

export function RedFlags({ go }: { go: (path: string) => void }) {
  const [tab, setTab] = useState<RedFlagDomain>('pregnancy');
  const [rule, setRule] = useState<RedFlagRule | null>(null);
  const rules = flagsOf(tab);

  return (
    <div className="page page--redflags">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">最高级别警示</div>
          <div className="topbar__title">就医红线</div>
        </div>
      </div>

      <div className="redcard">
        <div className="redcard__head">
          <Icon name="alert" />
          触发任一条：立即就医 / 呼叫急救
        </div>
        <div className="kcard__body">此处只给行动指引，不做自行处理建议。不要等待症状缓解，不要先在家观察。</div>
      </div>

      <div className="section">
        <div className="seg">
          {TABS.map(function (t) {
            return (
              <button
                type="button"
                key={t[0]}
                className={'seg__btn' + (tab === t[0] ? ' seg__btn--on' : '')}
                onClick={() => setTab(t[0])}
              >
                {t[1]}
              </button>
            );
          })}
        </div>
        <SectionHead title="危险信号" sub={`${rules.length} 条 · 点击看识别要点`} />
        <div className="card">
          {rules.map(function (r, i) {
            return (
              <button className="row" type="button" key={r.id} onClick={() => setRule(r)} style={{ width: '100%' }}>
                <span className="redcard__idx">{i + 1}</span>
                <span className="row__body">
                  <span className="row__title">{r.label}</span>
                  <span className="row__sub">{r.detail}</span>
                </span>
                <span className="row__trail">
                  <span className={'badge badge--' + (r.action === '呼叫急救' ? 'danger' : 'warn')}>{r.action}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="note mt4">
        <Icon name="info" />
        <span>
          急救电话 120；就诊时带孕产检资料 / 疫苗本 / 当前用药清单。来源与版本可在
          <button className="sec-action" type="button" onClick={() => go('/sources')} style={{ padding: '0 4px' }}>
            来源表
          </button>
          查看。
        </span>
      </div>

      <Disclaimer />

      <Sheet open={!!rule} title={rule ? rule.label : ''} onClose={() => setRule(null)}>
        {rule ? (
          <div className="stack">
            <div className="redcard">
              <div className="redcard__head">
                <Icon name="alert" />
                {rule.action}
              </div>
              <div className="kcard__body">{rule.detail}</div>
            </div>
            <div className="note note--danger">
              <Icon name="alert" />
              <span>不做自行处理：不喂药、不催吐、不热敷、不等待观察。立即前往急诊或拨打 120。</span>
            </div>
            {rule.sourceId ? (
              <div className="kcard__foot">
                <SourceChip sourceId={rule.sourceId} locator={rule.locator} reviewedAt="2026-12-06" />
              </div>
            ) : (
              <div className="note note--mild">
                <Icon name="info" />
                <span>共识级识别要点：没有单一指南原文可引，因此不挂来源。</span>
              </div>
            )}
            {rule.note ? <div className="small muted">{rule.note}</div> : null}
            <button className="btn btn--danger btn--block" type="button" onClick={() => setRule(null)}>
              我已了解，返回
            </button>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
