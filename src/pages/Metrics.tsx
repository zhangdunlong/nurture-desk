/**
 * 指标参考页（/metrics）。
 *
 * 入口有两类：
 *  - 产检时间轴节点详情 →「指标参考」（带 ?node=nt，自动定位并高亮相关项）
 *  - 侧栏「安全与支持」→ 直接浏览
 *
 * 排版取向：一行一个判读区间，参考值用等宽数字右对齐。产检当天是拿报告单逐项对，
 * 不是读文章，所以「项目 / 参考值 / 异常含义」必须一眼能横向对上。
 */
import { useEffect, useState } from 'react';
import { METRICS, METRIC_GROUPS, METRICS_CHECKED_AT, metricsOfNode, type MetricGroup, type MetricRef } from '../lib/metrics';
import { nodeName } from '../lib/schedule';
import { eventsOf } from '../data/store';
import { fmtCN } from '../lib/date';
import { glucoseLine, ogttVerdict, vitalsOf, type Vitals } from '../lib/vitals';
import { Disclaimer, SectionHead, SourceChip, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import { param } from '../lib/url';

export function Metrics({ qs, go }: { qs: string; go: (p: string) => void }) {
  const focusNode = param(qs, 'node');
  const [group, setGroup] = useState<MetricGroup | 'all'>('all');

  /* 带 node 进来时：不改用户的筛选偏好，只做「定位 + 高亮」。
     自动把分组切过去会让「清除定位」后回不到全览，反而多一步。 */
  const hitIds = focusNode
    ? metricsOfNode(focusNode).map(function (m) {
        return m.id;
      })
    : [];

  useEffect(
    function () {
      if (!focusNode) return;
      const el = document.querySelector('.metric--hit');
      if (!el || !el.scrollIntoView) return;
      /* 只在目标不在首屏时才滚：无条件 scrollIntoView 会把页头与上面那条
         「已定位到 X」一起顶出屏幕，用户落进来只看到半张卡片，反而不知道自己
         为什么到了这里。目标本来就在首屏时，保持原位更清楚。 */
      const top = el.getBoundingClientRect().top;
      if (top > window.innerHeight * 0.62) el.scrollIntoView({ block: 'center' });
    },
    [focusNode],
  );

  const list = METRICS.filter(function (m) {
    return group === 'all' || m.group === group;
  });

  /* 参考值旁边直接放「我自己记的那个数」：拿着报告单对表的人，
     下一步就是把数存进体征，这两个动作不该在两个页面之间来回跑。 */
  const mine = vitalsOf(eventsOf('metric'));

  return (
    <div className="page page--metrics">
      <TopBar eyebrow="孕期关键指标 · 逐条挂依据" title="指标参考" />

      <div className="note" style={{ marginTop: 0 }}>
        <Icon name="info" />
        <span>
          这里的数字用于读懂报告单，不用于自我诊断。不同医院的参考区间与判读方式可能不同，
          以出具报告医院的区间为准；出现异常值请交给产科医生判读。
        </span>
      </div>

      {focusNode ? (
        <div className="focusbar">
          <span>
            已定位到「{nodeName(focusNode)}」
            {hitIds.length ? ' 相关的 ' + hitIds.length + ' 项指标' : '，这次检查没有独立数值指标'}
          </span>
        </div>
      ) : null}

      {/* 分类芯片换行排布：360px 下 7 项放不下一行，横滚会把最后一项切掉半个字，
          看不出还能滑。指标页是「查报告单」的场景，必须一眼看到全部分类。 */}
      <div className="chips chips--wrap" style={{ marginTop: 10 }}>
        {METRIC_GROUPS.map(function (g) {
          return (
            <button
              key={g[0]}
              type="button"
              className={'chip' + (group === g[0] ? ' chip--on' : '')}
              onClick={function () {
                setGroup(g[0]);
              }}
            >
              {g[1]}
            </button>
          );
        })}
      </div>

      <div className="section">
        <SectionHead
          title={group === 'all' ? '全部指标' : '按分组'}
          sub={list.length + ' 项 · 共 ' + METRICS.length + ' 项'}
        />
        <div className="metrics">
          {list.map(function (m) {
            return <MetricCard key={m.id} m={m} hit={hitIds.indexOf(m.id) >= 0} mine={mine} go={go} />;
          })}
        </div>
      </div>

      <div className="note">
        <Icon name="alert" />
        <span>
          指标参考不能替代就诊：血压 ≥160/110、胎动明显减少、持续头痛或视物模糊、阴道流血流水，
          出现任一条直接去医院，不要先查表。
        </span>
      </div>

      <Disclaimer />
    </div>
  );
}

function MetricCard({ m, hit, mine, go }: { m: MetricRef; hit: boolean; mine: Vitals; go: (p: string) => void }) {

  return (
    <article className={'metric' + (hit ? ' metric--hit' : '')} id={'metric-' + m.id}>
      <div className="metric__top">
        <div className="metric__name">
          {m.name}
          {m.from ? <span className="metric__from">{m.from}</span> : null}
        </div>
        {m.value ? (
          <div className="metric__value">
            {m.value}
            {m.unit ? <span className="metric__unit">{m.unit}</span> : null}
          </div>
        ) : null}
      </div>

      <p className="metric__head">{m.headline}</p>

      {m.rows ? (
        <div className="mrows">
          {m.rows.map(function (r) {
            return (
              <div className="mrow" key={r.label}>
                <span className="mrow__label">{r.label}</span>
                <span className="mrow__value">
                  {r.value}
                  {r.unit ? <em className="mrow__unit">{r.unit}</em> : null}
                </span>
                {r.note ? <span className="mrow__note">{r.note}</span> : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {m.high ? (
        <div className="mflag mflag--high">
          <span className="mflag__tag">偏高</span>
          <span>{m.high}</span>
        </div>
      ) : null}
      {m.low ? (
        <div className="mflag mflag--low">
          <span className="mflag__tag">偏低</span>
          <span>{m.low}</span>
        </div>
      ) : null}
      {m.note ? <p className="metric__note">{m.note}</p> : null}

      {mineOf(m, mine, go)}

      <div className="metric__foot">
        <span className="metric__nodes">在：{m.nodes.map(nodeName).join(' / ')}</span>
        <SourceChip sourceId={m.sourceId} reviewedAt={METRICS_CHECKED_AT} />
      </div>
    </article>
  );
}

/** 参考表下面那一块「我自己记的数」。只对能自己录的三项出现，别的指标没有一说。 */
function mineOf(m: MetricRef, v: Vitals, go: (p: string) => void) {
  if (m.id === 'm-ogtt') {
    const r = v.glucose.length ? v.glucose[v.glucose.length - 1] : null;
    const j = r ? ogttVerdict(r) : null;
    return (
      <MyBox
        label={r ? '我的记录 · ' + fmtCN(r.at) : '我的记录'}
        value={r ? glucoseLine(r) : '还没有血糖记录'}
        badge={j && j.level !== 'na' ? j.text : undefined}
        badgeCls={j && j.level === 'high' ? 'badge--warn' : 'badge--ok'}
        action={r ? '再记一次' : '去记录'}
        onAction={function () {
          go('/log?vital=glucose');
        }}
      />
    );
  }
  if (m.id === 'm-weight') {
    const r = v.weight.length ? v.weight[v.weight.length - 1] : null;
    return (
      <MyBox
        label={r ? '我的记录 · ' + fmtCN(r.at) : '我的记录'}
        value={r ? r.value + ' kg' : '还没有体重记录'}
        action={r ? '再记一次' : '去记录'}
        onAction={function () {
          go('/log?vital=weight');
        }}
      />
    );
  }
  if (m.id === 'm-bp') {
    const r = v.bp.length ? v.bp[v.bp.length - 1] : null;
    /* 就医线是 140/90，到达才提示——不给「正常 / 不正常」这种自诊断口径 */
    const reached = r ? r.sys >= 140 || r.dia >= 90 : false;
    return (
      <MyBox
        label={r ? '我的记录 · ' + fmtCN(r.at) : '我的记录'}
        value={r ? r.sys + '/' + r.dia + ' mmHg' : '还没有血压记录'}
        badge={r ? (reached ? '已达 ≥140/90' : '未达就诊线') : undefined}
        badgeCls={reached ? 'badge--warn' : 'badge--ok'}
        action={r ? '再记一次' : '去记录'}
        onAction={function () {
          go('/log?vital=bp');
        }}
      />
    );
  }
  return null;
}

function MyBox({
  label,
  value,
  badge,
  badgeCls,
  action,
  onAction,
}: {
  label: string;
  value: string;
  badge?: string;
  badgeCls?: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="metric__mine">
      <div className="metric__mine-top">
        <span className="metric__mine-label">{label}</span>
        <button className="btn btn--ghost" type="button" onClick={onAction}>
          {action}
        </button>
      </div>
      <div className="metric__mine-val">
        {value}
        {badge ? <span className={'badge ' + (badgeCls || 'badge--muted')}>{badge}</span> : null}
      </div>
    </div>
  );
}
