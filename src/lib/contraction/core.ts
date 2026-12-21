/**
 * 宫缩计时与记录口径（大圆一键开始 / 结束，与常见孕期 App 的「数宫缩」一致）。
 *
 * 交互：宫缩开始点一下「开始」，结束时再点同一个大圆「结束」；自动算出
 *   - 开始时间（HH:MM:SS）
 *   - 持续时间（mm:ss）
 *   - 间隔时间（mm:ss）：这一次开始时刻 − 上一次结束时刻
 * 记录仍写 contraction 事件：`at` = 开始时刻、`endAt` = 结束时刻、`payload.durationSec` 保持原口径；
 * 新增 payload 字段（gapSec / startClock / endClock / endMs）均可选，老数据只有 gapMin 也能显示。
 *
 * 间隔不足 1 分钟当作同一次或误点，不记间隔（沿用原口径，避免出现「间隔 0」）。
 */
import type { Ev } from '../../data/db';
import { hhmmOf } from '../date';

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

/** 本地时刻 HH:MM:SS */
export function localClock(ms: number): string {
  const d = new Date(ms);
  if (!isFinite(d.getTime())) return '';
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}

/** 时长 / 间隔显示：mm:ss；满 1 小时显示 h:mm:ss */
export function formatPadClock(sec: number): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? h + ':' + pad2(m) + ':' + pad2(r) : pad2(m) + ':' + pad2(r);
}

/** 距上一次结束的间隔秒数：不足 1 分钟或没有上一次时返回 null */
export function contractionGapSec(startMs: number, prevEndMs?: number | null): number | null {
  if (typeof prevEndMs !== 'number' || !isFinite(prevEndMs) || prevEndMs <= 0) return null;
  const gap = Math.floor((startMs - prevEndMs) / 1000);
  if (!isFinite(gap) || gap < 60) return null;
  return gap;
}

export interface ContractionPayload {
  durationSec: number;
  /** 兼容旧口径（整分钟）；只有间隔 ≥ 1 分钟时才有 */
  gapMin?: number;
  gapSec?: number;
  startClock: string;
  endClock: string;
  /** 结束时刻 epoch ms：下一次算间隔时用它，秒级精度 */
  endMs: number;
}

/** 结束一次宫缩时生成的 payload（时长至少记 1 秒） */
export function buildContractionPayload(startMs: number, endMs: number, prevEndMs?: number | null): ContractionPayload {
  const safeEnd = Math.max(startMs, endMs);
  const durationSec = Math.max(1, Math.floor((safeEnd - startMs) / 1000));
  const gapSec = contractionGapSec(startMs, prevEndMs);
  const out: ContractionPayload = {
    durationSec: durationSec,
    startClock: localClock(startMs),
    endClock: localClock(safeEnd),
    endMs: safeEnd,
  };
  if (gapSec !== null) {
    out.gapSec = gapSec;
    out.gapMin = Math.floor(gapSec / 60);
  }
  return out;
}

/** 备注文案：间隔 mm:ss（不足 1 分钟/没有间隔返回 undefined） */
export function contractionNote(gapSec?: number | null): string | undefined {
  if (typeof gapSec !== 'number' || !isFinite(gapSec) || gapSec < 60) return undefined;
  const s = Math.floor(gapSec);
  return '间隔 ' + Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒';
}

export interface ContractionView {
  id: string;
  at: string;
  startMs: number;
  endMs: number;
  /** 开始时刻 HH:MM:SS（老数据分钟精度，显示 HH:MM） */
  startClock: string;
  endClock: string;
  durSec: number;
  durText: string;
  gapSec: number | null;
  gapText: string;
}

interface ContractionLike {
  id?: string;
  at: string;
  endAt?: string;
  payload?: unknown;
  deletedAt?: string | null;
}

/** 把一条宫缩事件解析成列表要显示的字段；老数据尽量按原字段推，推不出的留空/0 */
export function parseContractionEvent(e: ContractionLike): ContractionView | null {
  if (!e || e.deletedAt) return null;
  const at = String(e.at || '');
  const payload = e.payload && typeof e.payload === 'object' ? (e.payload as Record<string, unknown>) : {};
  const startMs = new Date(at).getTime();
  if (!isFinite(startMs)) return null;
  const startClock =
    typeof payload.startClock === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(payload.startClock)
      ? payload.startClock
      : hhmmOf(at);
  const durRaw = Number(payload.durationSec);
  const endAtMs = e.endAt ? new Date(e.endAt).getTime() : NaN;
  const durSec =
    isFinite(durRaw) && durRaw > 0
      ? Math.floor(durRaw)
      : isFinite(endAtMs) && endAtMs >= startMs
        ? Math.floor((endAtMs - startMs) / 1000)
        : 0;
  const endMsRaw = Number(payload.endMs);
  const endMs = isFinite(endMsRaw) && endMsRaw > 0 ? endMsRaw : isFinite(endAtMs) ? endAtMs : startMs + durSec * 1000;
  const endClock =
    typeof payload.endClock === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(payload.endClock)
      ? payload.endClock
      : e.endAt
        ? !isNaN(endAtMs) && String(e.endAt).length >= 19
          ? localClock(endAtMs)
          : hhmmOf(e.endAt)
        : '';
  const gapSecRaw = Number(payload.gapSec);
  const gapMinRaw = Number(payload.gapMin);
  const gapSec =
    isFinite(gapSecRaw) && gapSecRaw >= 60
      ? Math.floor(gapSecRaw)
      : isFinite(gapMinRaw) && gapMinRaw >= 1
        ? Math.floor(gapMinRaw) * 60
        : null;
  return {
    id: String(e.id || at),
    at: at,
    startMs: startMs,
    endMs: endMs,
    startClock: startClock,
    endClock: endClock,
    durSec: durSec,
    durText: formatPadClock(durSec),
    gapSec: gapSec,
    gapText: gapSec === null ? '—' : formatPadClock(gapSec),
  };
}

/** 上一次宫缩结束时刻（epoch ms）：取已记录事件里开始最晚的一条 */
export function lastContractionEndMs(events: Array<Ev | ContractionLike>): number | null {
  const list = events || [];
  let bestStart = -Infinity;
  let end: number | null = null;
  for (let i = 0; i < list.length; i++) {
    const v = parseContractionEvent(list[i] as ContractionLike);
    if (!v) continue;
    if (v.startMs >= bestStart) {
      bestStart = v.startMs;
      end = v.endMs;
    }
  }
  return end;
}

/** 宫缩列表，最新在前 */
export function contractionViews(events: Array<Ev | ContractionLike>): ContractionView[] {
  const out: ContractionView[] = [];
  const list = events || [];
  for (let i = 0; i < list.length; i++) {
    const v = parseContractionEvent(list[i] as ContractionLike);
    if (v) out.push(v);
  }
  out.sort(function (a, b) {
    return b.startMs - a.startMs;
  });
  return out;
}
