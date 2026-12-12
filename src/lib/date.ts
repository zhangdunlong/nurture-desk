/**
 * 日期一律按「本地日历日」处理：字符串 YYYY-MM-DD + UTC 正午锚定。
 * 目的：跨时区/夏令时不会把 25w6d 算成 25w5d。
 */

export type YMD = string;

const DAY = 86400000;

export function parseYMD(ymd: YMD): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
}

export function toYMD(date: Date): YMD {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayYMD(): YMD {
  // 本地“今天” → 用本地年月日重新锚定到 UTC 正午
  const now = new Date();
  return toYMD(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 12)));
}

export function addDays(ymd: YMD, n: number): YMD {
  return toYMD(new Date(parseYMD(ymd).getTime() + n * DAY));
}

/** 加 n 个自然月；目标月没有该日时取当月最后一天（1月31日 +1 月 = 2月28/29日） */
export function addMonths(ymd: YMD, n: number): YMD {
  const d = parseYMD(ymd);
  const day = d.getUTCDate();
  const anchor = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, 12));
  const y = anchor.getUTCFullYear();
  const m = anchor.getUTCMonth();
  const lastDay = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate();
  return toYMD(new Date(Date.UTC(y, m, Math.min(day, lastDay), 12)));
}

/** b - a，单位天（整数） */
export function diffDays(a: YMD, b: YMD): number {
  return Math.round((parseYMD(b).getTime() - parseYMD(a).getTime()) / DAY);
}

const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

export function weekdayCN(ymd: YMD): string {
  return '周' + WEEK_CN[parseYMD(ymd).getUTCDay()];
}

/** 2026-12-06 → 12月6日 周日 */
export function fmtCN(ymd: YMD, withWeek = true): string {
  const d = parseYMD(ymd);
  const base = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
  return withWeek ? `${base} ${weekdayCN(ymd)}` : base;
}

/** 2026-12-06 → 2026.12.06 */
export function fmtDot(ymd: YMD): string {
  return ymd.replace(/-/g, '.');
}

export function isYMD(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseYMD(s).getTime());
}

/**
 * 事件的 `at` 有两种写法：按天记的写 `2026-12-06`，按分钟记的写 `2026-12-06T09:30`
 * （喂养、体温、宫缩都是这种）。直接把它丢给 `parseYMD` / `fmtCN` 会炸在日期上——
 * `split('-')` 拿到 `'06T09:30'`，`Number()` 得 NaN，界面就显示成「12月1日」。
 * 所以凡是「事件的时间」都要先过这一层。
 */
export function ymdOf(at: string): YMD {
  const s = String(at || '').slice(0, 10);
  return isYMD(s) ? s : '1970-01-01';
}

/** 事件带时间时返回 `09:30`；只有日期时返回空串（不编造 00:00） */
export function hhmmOf(at: string): string {
  const s = String(at || '');
  const i = s.indexOf('T');
  if (i < 0) return '';
  const t = s.slice(i + 1, i + 6);
  return /^\d{2}:\d{2}$/.test(t) ? t : '';
}

/**
 * 「某个时刻」的本地 ISO，**分钟精度**：2026-12-10T13:05。
 *
 * 不要用 `toISOString()`：那是 UTC，东八区存进去 13:05 会写成 `05:05Z`，
 * 而上面对 `at` 的解析一律按字符串直读（`hhmmOf` 就截 T 后面五个字符），
 * 界面于是显示成「05:05」——跟墙上的钟差 8 小时。
 *
 * 传 `when` 可以取任意时刻（宫缩的开始时刻要用它），格式与「现在」完全一致。
 */
export function nowISO(when?: number | Date): string {
  const d = when === undefined ? new Date() : new Date(when);
  const p = function (n: number) {
    return n < 10 ? '0' + n : String(n);
  };
  return (
    d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes())
  );
}

/** 距今天的人话：今天 / 3 天后 / 12 天前 */
export function relDays(target: YMD, today: YMD = todayYMD()): string {
  const n = diffDays(today, target);
  if (n === 0) return '今天';
  if (n === 1) return '明天';
  if (n === 2) return '后天';
  return n > 0 ? `${n} 天后` : `${-n} 天前`;
}
