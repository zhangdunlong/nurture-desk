import { fmtDot } from '../lib/date';

export interface ChartPoint {
  at: string;
  value: number;
}

/** 手写 SVG 折线图：无图表库、无 Canvas 缩放问题，WebView 83 可直接渲染。 */
export function LineChart({
  points,
  min,
  max,
  band,
  unit,
  goal,
  digits,
}: {
  points: ChartPoint[];
  min: number;
  max: number;
  band?: [number, number];
  unit?: string;
  goal?: number;
  /** 纵轴刻度小数位。血糖这类 3.6–6.4 的区间取 0 位会变成 4/5/6，看不出差别。 */
  digits?: number;
}) {
  const W = 320;
  const H = 132;
  const L = 30;
  const R = 8;
  const T = 10;
  const B = 24;
  const span = max - min || 1;

  function yOf(v: number): number {
    return T + (1 - (v - min) / span) * (H - T - B);
  }
  function xOf(i: number): number {
    if (points.length <= 1) return L;
    return L + (i / (points.length - 1)) * (W - L - R);
  }

  const line = points
    .map(function (p, i) {
      return (i === 0 ? 'M' : 'L') + xOf(i).toFixed(1) + ' ' + yOf(p.value).toFixed(1);
    })
    .join(' ');

  const first = points.length ? points[0].at : '';
  const last = points.length ? points[points.length - 1].at : '';
  const bandTop = band ? yOf(band[1]) : 0;
  const bandBottom = band ? yOf(band[0]) : 0;

  return (
    <svg
      className="chart"
      viewBox={'0 0 ' + W + ' ' + H}
      role="img"
      aria-label={'趋势图' + (unit ? '，单位 ' + unit : '')}
    >
      <defs>
        <linearGradient id="gArea" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#e8734a" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#e8734a" stopOpacity="0" />
        </linearGradient>
      </defs>
      {band ? (
        <rect
          className="chart__band"
          x={L}
          y={bandTop}
          width={W - L - R}
          height={Math.max(0, bandBottom - bandTop)}
          rx="4"
        />
      ) : null}
      {[0, 0.5, 1].map(function (t) {
        const v = min + span * t;
        const y = yOf(v);
        return (
          <g key={t}>
            <line className="chart__grid" x1={L} y1={y} x2={W - R} y2={y} />
            <text className="chart__tick" x={2} y={y + 3}>
              {v.toFixed(digits === undefined ? 0 : digits)}
            </text>
          </g>
        );
      })}
      {goal !== undefined ? (
        <line
          x1={L}
          y1={yOf(goal)}
          x2={W - R}
          y2={yOf(goal)}
          stroke="#a85a1f"
          strokeWidth="1"
          strokeDasharray="4 3"
        />
      ) : null}
      <path className="chart__line" d={line} />
      {points.map(function (p, i) {
        return <circle key={i} className="chart__dot" cx={xOf(i)} cy={yOf(p.value)} r={i === points.length - 1 ? 4 : 2.6} />;
      })}
      {first ? <text className="chart__tick" x={L} y={H - 5}>{fmtDot(first).slice(5)}</text> : null}
      {/* 只有一个点时首尾是同一天，两个标签会并排印两遍同一个日期 */}
      {last && last !== first ? (
        <text className="chart__tick" x={W - R} y={H - 5} textAnchor="end">
          {fmtDot(last).slice(5)}
        </text>
      ) : null}
    </svg>
  );
}
