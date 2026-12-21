/**
 * 胎动的展示组件（纯 props，不依赖快捷记录上下文）：
 * 快捷面板与记录页共用同一套「大圆开始/停止 · 剩余时间倒计时 · 实际点击 vs 胎动次数 ·
 * 时段窗口 · 近 7 天趋势 · 按天按轮的历史与 12 小时胎动数估算」。
 *
 * 口径：不设任何绝对次数门槛、不做“异常”判定；12 小时胎动数与预测胎动只是常见公式的
 * 参考估算，界面注明以产检医院要求为准。
 */
import { fmtCN, weekdayCN } from '../lib/date';
import {
  FETAL_PERIODS,
  FETAL_PERIOD_LABEL,
  FETAL_WINDOWS,
  FETAL_WINDOW_LABEL,
  fetalElapsedSec,
  fetalWindowReached,
  fetalWindowRemainSec,
  formatFetalClock,
  formatFetalRemain,
  type FetalDayReport,
  type FetalDraft,
  type FetalPeriod,
  type FetalSummary,
  type FetalWindowMin,
} from '../lib/fetal/core';

/** 大圆按钮：未开始显示「开始」；计时中显示「停止」，副文案是剩余时间 */
export function FetalBigButton({
  draft,
  now,
  busy,
  onClick,
}: {
  draft: FetalDraft;
  now: number;
  busy?: boolean;
  onClick: () => void;
}) {
  const started = draft.startAt !== null;
  const remain = fetalWindowRemainSec(draft, now);
  const reached = fetalWindowReached(draft, now);
  const elapsed = fetalElapsedSec(draft, now);
  const face = remain === null ? formatFetalClock(elapsed) : formatFetalRemain(remain);
  return (
    <button
      type="button"
      className={
        'fetal-big' +
        (started ? ' fetal-big--on' : '') +
        (started && remain !== null && reached ? ' fetal-big--done' : '')
      }
      data-fetal-big="1"
      data-fetal-state={started ? 'counting' : 'idle'}
      aria-label={started ? '停止并记录本轮' : '开始数胎动'}
      disabled={busy}
      onClick={onClick}
    >
      <span className="fetal-big__label">{started ? '停止' : '开始'}</span>
      <span className="fetal-big__sub">
        {started ? (remain === null ? '不限时 · ' + face : reached ? '已到 ' + FETAL_WINDOW_LABEL[draft.windowMin] : '剩余 ' + face) : '点一下开始计时'}
      </span>
    </button>
  );
}

/** 两列主数据（实际点击 / 胎动次数）+ 剩余时间倒计时 + 已数与时段 */
export function FetalMeta({ draft, now }: { draft: FetalDraft; now: number }) {
  const elapsed = fetalElapsedSec(draft, now);
  const remain = fetalWindowRemainSec(draft, now);
  const reached = fetalWindowReached(draft, now);
  const started = draft.startAt !== null;
  const remainText = remain === null ? '不限时' : formatFetalRemain(remain);
  return (
    <div className="fetal-meta" data-fetal-meta="1">
      <div className="fetal-meta__cells">
        <div className="fetal-meta__cell">
          <span className="fetal-meta__k">实际点击</span>
          <span className="fetal-meta__v">
            <b data-fetal-count={draft.count} data-fetal-clicks={draft.count}>
              {draft.count}
            </b>
            <small>次</small>
          </span>
        </div>
        <div className="fetal-meta__cell">
          <span className="fetal-meta__k">
            胎动次数<small>（有效）</small>
          </span>
          <span className="fetal-meta__v fetal-meta__v--eff">
            <b data-fetal-effective={draft.effective}>{draft.effective}</b>
            <small>次</small>
          </span>
        </div>
        <div className="fetal-meta__cell">
          <span className="fetal-meta__k">剩余时间</span>
          <span
            className={
              'fetal-meta__v' +
              (reached ? ' fetal-meta__v--done' : '') +
              (draft.windowMin > 0 ? '' : ' fetal-meta__v--free')
            }
            data-fetal-remain={remainText}
            data-fetal-window-state={draft.windowMin > 0 ? (started ? (reached ? 'reached' : 'counting') : 'idle') : 'free'}
          >
            <b>{remainText}</b>
          </span>
        </div>
      </div>
      <div className="fetal-meta__foot small muted">
        已数 <b data-fetal-elapsed="1">{formatFetalClock(elapsed)}</b> · 本轮时段 {FETAL_PERIOD_LABEL[draft.period]}
        {draft.effective < draft.count ? ' · 连续动作合并后有效约 ' + draft.effective + ' 次' : ''}
      </div>
    </div>
  );
}

export function FetalOptions({
  draft,
  onPeriod,
  onWindow,
  disabled,
}: {
  draft: FetalDraft;
  onPeriod: (p: FetalPeriod) => void;
  onWindow: (w: FetalWindowMin) => void;
  disabled?: boolean;
}) {
  return (
    <div className="fetal-opts" data-fetal-options="1">
      <div className="fetal-opt">
        <span className="fetal-opt__label">时段</span>
        <div className="chips chips--wrap fetal-opt__chips" role="group" aria-label="本轮时段">
          {FETAL_PERIODS.map(function (p) {
            const on = draft.period === p;
            return (
              <button
                key={p}
                type="button"
                className={'chip' + (on ? ' chip--on' : '')}
                data-fetal-period-btn={p}
                aria-pressed={on}
                disabled={disabled}
                onClick={() => onPeriod(p)}
              >
                {FETAL_PERIOD_LABEL[p]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="fetal-opt">
        <span className="fetal-opt__label">计时窗口</span>
        <div className="chips chips--wrap fetal-opt__chips" role="group" aria-label="本轮计时窗口">
          {FETAL_WINDOWS.map(function (w) {
            const on = draft.windowMin === w;
            return (
              <button
                key={w}
                type="button"
                className={'chip' + (on ? ' chip--on' : '')}
                data-fetal-window-btn={String(w)}
                aria-pressed={on}
                disabled={disabled}
                onClick={() => onWindow(w)}
              >
                {FETAL_WINDOW_LABEL[w]}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function FetalTrend({ summary }: { summary: FetalSummary }) {
  const max = Math.max(1, summary.maxDayTotal);
  const desc = summary.days
    .map(function (d) {
      const day = d.date === summary.today ? '今天' : d.date.slice(5);
      return day + ' ' + d.total + ' 次';
    })
    .join('，');
  return (
    <div className="card fetal-trend" data-fetal-trend="1">
      <div className="fetal-trend__head">
        <span className="fetal-trend__today">
          今天已记 <b>{summary.todaySessions}</b> 轮 · <b>{summary.todayTotal}</b> 次
        </span>
        {summary.baselineAvgTotal !== null ? (
          <span className="fetal-trend__base">
            近 7 天有记录的 <b>{summary.pastDays}</b> 天日均 <b>{summary.baselineAvgTotal}</b> 次
          </span>
        ) : (
          <span className="fetal-trend__base muted">记几天后显示你自己平日的基线</span>
        )}
      </div>
      <div className="fetal-bars" role="img" aria-label={'近 7 天每日胎动次数：' + desc}>
        {summary.days.map(function (d) {
          const isToday = d.date === summary.today;
          const pct = d.total > 0 ? Math.max(8, Math.round((d.total / max) * 100)) : 0;
          return (
            <div
              key={d.date}
              className={'fetal-bar' + (isToday ? ' fetal-bar--today' : '')}
              data-fetal-day={d.date}
              data-fetal-total={d.total}
            >
              <span className="fetal-bar__num">{d.total > 0 ? d.total : ''}</span>
              <span className="fetal-bar__track">
                {d.total > 0 ? <span className="fetal-bar__fill" style={{ height: pct + '%' }} /> : null}
              </span>
              <span className="fetal-bar__day">{isToday ? '今天' : weekdayCN(d.date).replace('周', '')}</span>
            </div>
          );
        })}
      </div>
      <div className="small muted fetal-trend__note">
        柱高按你自己近 7 天里最高的一天归一；只和自己平日比，不套统一门槛。感觉明显减少或长时间无胎动，按上方红线当日就诊。
      </div>
    </div>
  );
}

/** 按天分组的轮次历史：开始时间 / 胎动次数（有效）/ 实际点击，并按天给出 12 小时与预测胎动估算 */
export function FetalHistory({ reports, today }: { reports: FetalDayReport[]; today?: string }) {
  if (!reports.length) {
    return <div className="empty">还没有胎动记录。数完一轮点「保存本轮」，会按日期列在这里。</div>;
  }
  return (
    <div className="fetal-hist" data-fetal-history="1">
      {reports.map(function (day) {
        const label = today && day.date === today ? '今天' : '';
        return (
          <div className="card fetal-day" key={day.date} data-fetal-dayreport={day.date}>
            <div className="fetal-day__head">
              <span className="fetal-day__date">
                {fmtCN(day.date)}
                {label ? '（' + label + '）' : ''}
              </span>
              <span className="fetal-day__stats">
                <span className="fetal-day__stat" data-fetal-est12h={day.estimated12h}>
                  12 小时胎动数 <b>{day.estimated12h}</b>
                </span>
                <span className="fetal-day__stat" data-fetal-predict12h={day.predicted12h}>
                  预测胎动 <b>{day.predicted12h}</b>
                </span>
              </span>
            </div>
            <div className="fetal-hrow fetal-hrow--head">
              <span>开始时间</span>
              <span>胎动次数</span>
              <span>实际点击</span>
            </div>
            {day.rows.map(function (r) {
              return (
                <div className="fetal-hrow" key={r.id} data-fetal-hrow={r.id}>
                  <span className="fetal-hrow__time">
                    {r.hm || '—'}
                    {r.backfill ? <small className="fetal-hrow__tag">补记</small> : null}
                  </span>
                  <span className="fetal-hrow__eff">{r.effective}</span>
                  <span className="fetal-hrow__clk">{r.clicks}</span>
                </div>
              );
            })}
            <div className="fetal-day__note small muted">
              12 小时胎动数 =（早 + 中 + 晚各时段最好的一轮）× 4；预测胎动 = 当日有效次数和 ÷ 轮数 × 12。
            </div>
          </div>
        );
      })}
      <div className="small muted fetal-hist__note">
        以上为常见数胎动公式的参考估算，不设合格线；具体数法（1 小时 / 2 小时 / 10 次等）以产检医院要求为准。
      </div>
    </div>
  );
}
