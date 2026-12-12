import { useEffect, useState } from 'react';
import { Disclaimer, EvidenceBadge, SectionHead, SourceChip } from '../ui/components';
import { Icon } from '../ui/icons';
import { KNOWLEDGE, type Domain, reviewDue } from '../knowledge/items';
import {
  accessOf,
  citeText,
  linkLabel,
  pendingCount,
  SOURCES,
  type Source,
} from '../knowledge/sources';
import { fmtDot } from '../lib/date';
import { copyToClipboard } from '../lib/clipboard';
import { useApp } from '../data/store';
import { param } from '../lib/url';

const DOMAINS: [Domain | 'all', string][] = [
  ['all', '全部'],
  ['pregnancy', '孕期'],
  ['newborn', '新生儿'],
  ['nutrition', '营养'],
  ['safety', '安全'],
];

export function Knowledge({ go, qs }: { go: (path: string) => void; qs: string }) {
  /* 深链：产检节点详情里的「相关资料」会带 ?k=<id> 进来。
     进来时要做的不是「滚动到那条」，而是先把筛选对齐 —— 目标条目可能属于孕期域、
     也可能是反误区条目，留在默认的「科普 + 全部」筛选下它根本不在列表里，
     滚动自然滚不到。所以先按目标条目自身的属性对齐筛选，再滚动。 */
  const focusId = param(qs, 'k');
  const focusItem = KNOWLEDGE.filter(function (k) {
    return k.id === focusId;
  })[0];
  const [domain, setDomain] = useState<Domain | 'all'>(focusItem ? focusItem.domain : 'all');
  const [kind, setKind] = useState<'fact' | 'myth'>(focusItem ? focusItem.kind : 'fact');
  const items = KNOWLEDGE.filter(function (k) {
    return k.kind === kind && (domain === 'all' || k.domain === domain);
  });
  const s = useApp();
  const stale = KNOWLEDGE.filter(function (k) {
    return reviewDue(k) < s.today;
  }).length;

  useEffect(
    function () {
      if (!focusId) return;
      const el = document.getElementById('kcard-' + focusId);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' });
    },
    [focusId],
  );

  return (
    <div className="page page--knowledge">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">可追溯 · 分级 · 年度复核</div>
          <div className="topbar__title">知识库</div>
        </div>
        <div className="topbar__actions">
          <button className="iconbtn" type="button" aria-label="就医红线" onClick={() => go('/redflags')}>
            <Icon name="alert" size={19} />
          </button>
        </div>
      </div>

      <div className="note note--danger" style={{ marginTop: 0 }}>
        <Icon name="alert" />
        <span>
          出现危险信号时，不做自行处理，按
          <button className="sec-action" type="button" onClick={() => go('/redflags')} style={{ padding: '0 4px' }}>
            就医红线
          </button>
          立即行动。
        </span>
      </div>

      <div className="section">
        <SectionHead title="证据等级" sub="文字 + 图标 + 颜色三通道，不靠颜色单独区分" />
        <div className="card">
          <div className="hstack">
            <EvidenceBadge evidence="guideline" />
            <span className="small muted">权威机构指南原文</span>
          </div>
          <div className="hstack mt2">
            <EvidenceBadge evidence="consensus" />
            <span className="small muted">专家共识，证据强度次之</span>
          </div>
          <div className="hstack mt2">
            <EvidenceBadge evidence="folklore" />
            <span className="small muted">民俗文化参考，非科学结论</span>
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead
          title="逐条知识"
          sub={`${KNOWLEDGE.length} 条 · 待复核 ${stale} 条 · 来源待核 ${pendingCount()} 项`}
          action="来源表"
          onAction={() => go('/sources')}
        />
        <div className="seg">
          <button type="button" className={'seg__btn' + (kind === 'fact' ? ' seg__btn--on' : '')} onClick={() => setKind('fact')}>
            科普条目
          </button>
          <button type="button" className={'seg__btn' + (kind === 'myth' ? ' seg__btn--on' : '')} onClick={() => setKind('myth')}>
            反误区
          </button>
        </div>
        <div className="chips mt2">
          {DOMAINS.map(function (d) {
            return (
              <button
                type="button"
                key={d[0]}
                className={'chip' + (domain === d[0] ? ' chip--on' : '')}
                onClick={() => setDomain(d[0])}
              >
                {d[1]}
              </button>
            );
          })}
        </div>
        {items.length ? (
          <div className="mt2">
            {items.map(function (k) {
              return (
                <div className={'kcard' + (focusId === k.id ? ' kcard--hit' : '')} key={k.id} id={'kcard-' + k.id}>
                  <div className="kcard__top">
                    <div className="kcard__title">{k.title}</div>
                    <EvidenceBadge evidence={k.evidence} />
                  </div>
                  <div className="kcard__body">{k.summary}</div>
                  {k.numbers ? (
                    <div className="kcard__nums">
                      {k.numbers.map(function (n) {
                        return (
                          <div className="kcard__num" key={n.label}>
                            <span>{n.label}</span>
                            <b>
                              {n.value} {n.unit || ''}
                            </b>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  {k.claim ? (
                    <div className="myth mt3">
                      <div className="myth__tag">流传说法（错）</div>
                      <div className="myth__wrong">{k.claim}</div>
                      <div className="myth__tag mt2" style={{ color: 'var(--ok)' }}>
                        正确做法
                      </div>
                      <div className="myth__right">{k.correct}</div>
                    </div>
                  ) : null}
                  <div className="kcard__foot">
                    <SourceChip sourceId={k.sourceId} locator={k.sourceLocator} reviewedAt={k.reviewedAt} />
                    <span className="small muted">核对 {fmtDot(k.reviewedAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty">该分类暂无条目。不确定的内容一律留空，不会用“大概/通常”填补。</div>
        )}
      </div>

      <Disclaimer />
    </div>
  );
}

export function SourcesPage() {
  const [copied, setCopied] = useState('');

  async function copyCite(src: Source) {
    const ok = await copyToClipboard(citeText(src));
    setCopied(src.id + '|' + (ok ? '引文已复制，可粘到知网、万方或图书馆检索' : '复制没成功，请手动抄下引文'));
  }

  return (
    <div className="page page--sources">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">每条知识都可点开来源</div>
          <div className="topbar__title">权威来源表</div>
        </div>
      </div>
      <div className="note">
        <Icon name="info" />
        <span>
          「待复核」表示链接或版本尚未二次确认，该来源暂不作为定稿引用；共 {pendingCount()} 项。本工具不引用无法追溯的资料。
        </span>
      </div>
      <div className="note note--mild">
        <Icon name="info" />
        <span>
          境外期刊（AAP、UpToDate 等）在境内网络通常打不开，这是网络问题、不是来源失效；
          每张卡片都能「复制引文」，粘到知网、万方或单位图书馆就能查到原文。
        </span>
      </div>
      <div className="section">
        {SOURCES.map(function (src) {
          const acc = accessOf(src);
          const tip = copied.indexOf(src.id + '|') === 0 ? copied.split('|')[1] : '';
          return (
            <div className="kcard" key={src.id}>
              <div className="kcard__top">
                <div className="kcard__title">{src.doc}</div>
                <span className={'badge badge--' + (src.status === 'verified' ? 'ok' : 'warn')}>
                  {src.status === 'verified' ? '已核对' : '待复核'}
                </span>
              </div>
              <div className="kcard__body">
                <p>{src.org}</p>
                <p>
                  {src.year}
                  {src.version ? ' · ' + src.version : ''}
                </p>
                {src.locator ? <p className="small muted">定位：{src.locator}</p> : null}
                {src.note ? <p className="small muted">{src.note}</p> : null}
                <p className="small muted">
                  链接：{linkLabel(src)}
                  {acc === 'blocked' && src.url ? '（用下面的「复制引文」去检索）' : ''}
                </p>
              </div>
              <div className="kcard__foot">
                <span className="small muted">核对 {fmtDot(src.checkedAt)}</span>
                <span className="btnrow">
                  <button className="btn btn--ghost btn--sm" type="button" onClick={() => void copyCite(src)}>
                    <Icon name="copy" size={14} /> 复制引文
                  </button>
                  {src.url ? (
                    <a className="btn btn--ghost btn--sm" href={src.url} target="_blank" rel="noreferrer">
                      原文 <Icon name="external" size={14} />
                    </a>
                  ) : (
                    <span className="small muted">无直达链接</span>
                  )}
                </span>
              </div>
              {tip ? <div className="sheet-hint">{tip}</div> : null}
            </div>
          );
        })}
      </div>
      <Disclaimer />
    </div>
  );
}
