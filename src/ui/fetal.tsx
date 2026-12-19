/**
 * 胎动的展示组件（纯 props，不依赖快捷记录上下文）：
 * 快捷面板与记录页共用同一套「计时 / 有效次数 / 时段窗口 / 近 7 天趋势」。
 */
import { Icon } from './icons';
import { weekdayCN } from '../lib/date';
import {
  FETAL_PERIODS,
  FETAL_PERIOD_LABEL,
  FETAL_WINDOWS,
  FETAL_WINDOW_LABEL,
  fetalElapsedSec,
  fetalWindowReached,
  fetalWindowRemainSec,
  formatFetalClock,
  type FetalDraft,
  type FetalPeriod,
  type FetalSummary,
  type FetalWindowMin,
} from '../lib/fetal/core';

export function FetalMeta({ draft, now }: { draft: FetalDraft; now: number }) {
  const elapsed = fetalElapsedSec(draft, now);
  const remain = fetalWindowRemainSec(draft, now);
  const reached = fetalWindowReached(draft, now);
  return (
    <div className="fetal-meta" data-fetal-meta="1">
      <span className="fetal-meta__item">
        <Icon name="timer" size={14} />
        <span>
          已数 <b data-fetal-elapsed="1">{formatFetalClock(elapsed)}</b>
        </span>
      </span>
      <span className="fetal-meta__item">
        <Icon name="heart" size={14} />
        <span>
          有效约 <b data-fetal-effective="1">{draft.effective}</b> 次
        </span>
      </span>
      {remain !== null ? (
        <span
          className={'fetal-meta__win' + (reached ? ' fetal-meta__win--on' : '')}
          data-fetal-window-state={reached ? 'reached' : 'counting'}
        >
          {reached ? '已到 ' + FETAL_WINDOW_LABEL[draft.windowMin] + '窗口' : '窗口剩 ' + formatFetalClock(remain)}
        </span>
      ) : null}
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
