/**
 * 宫缩的展示组件（纯 props）：
 * 大圆按钮（开始 / 结束）与历史列表三列「开始时间 / 持续时间 / 间隔时间」，
 * 与常见孕期 App「数宫缩」的记录视图一致。间隔不足 1 分钟显示「—」。
 */
import { formatPadClock, type ContractionView } from '../lib/contraction/core';

export function ContractionBigButton({
  running,
  elapsedSec,
  busy,
  onClick,
}: {
  running: boolean;
  elapsedSec: number;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={'fetal-big contraction-big' + (running ? ' fetal-big--on' : '')}
      data-contraction-big="1"
      data-contraction-state={running ? 'running' : 'idle'}
      aria-label={running ? '结束并记录' : '开始计时'}
      disabled={busy}
      onClick={onClick}
    >
      <span className="fetal-big__label">{running ? '结束' : '开始'}</span>
      <span className="fetal-big__sub">{running ? formatPadClock(elapsedSec) : '点一下开始计时'}</span>
    </button>
  );
}

export function ContractionHistory({ views }: { views: ContractionView[] }) {
  if (!views.length) {
    return <div className="empty">还没有宫缩记录。点「开始」，结束后再点「结束」保存一次。</div>;
  }
  return (
    <div className="card card--flush contraction-hist" data-contraction-history="1">
      <div className="fetal-hrow contraction-hrow contraction-hrow--head">
        <span>开始时间</span>
        <span>持续时间</span>
        <span>间隔时间</span>
      </div>
      {views.slice(0, 30).map(function (v) {
        return (
          <div className="fetal-hrow contraction-hrow" key={v.id} data-contraction-hrow={v.id}>
            <span className="fetal-hrow__time">{v.startClock || '—'}</span>
            <span className="fetal-hrow__eff">{v.durText}</span>
            <span className={'fetal-hrow__clk' + (v.gapSec !== null ? ' contraction-hrow__gap' : '')}>
              {v.gapText}
            </span>
          </div>
        );
      })}
      <div className="small muted contraction-hist__note">
        间隔 = 这一次开始 − 上一次结束；不足 1 分钟不记间隔。若宫缩规律且逐渐增强（未足月），或伴出血/流液，按就医红线处理。
      </div>
    </div>
  );
}
