/**
 * 把解析出来的语音意图写进记录库。
 *
 * 写库口径与快捷面板完全一致：能复用的 build 函数（喂养 / 胎动 / 宫缩）一律复用，
 * 字段名、note、endAt 与面板里手点保存的结果一模一样，时间轴和统计不会看出差别。
 *
 * 这里不碰界面状态：开始 / 结束计时这类「动作」以 status='started' 或 clear 标记返回，
 * 由调用方去改快捷记录的草稿（q.patchDraft），保证语音和面板共用同一份计时。
 */
import { addEvent, eventsOf } from '../../data/store';
import { nowISO } from '../date';
import { buildFeedPayload, sleepMinutes } from '../quick-record/core';
import { FETAL_DEFAULT_WINDOW, buildFetalPayload, fetalPeriodOf, type FetalDraft } from '../fetal/core';
import { buildContractionPayload, contractionNote, lastContractionEndMs } from '../contraction/core';
import type { SleepKind } from '../nb/core';
import type { VoiceIntent, VoiceIntentKind } from './parse';

export interface VoiceApplyCtx {
  /** 保存时刻（ms） */
  nowMs: number;
  /** 真实今天 YYYY-MM-DD：体重 / 血压与 MetricForm 一样按天记 */
  today: string;
  /** 正在计时的宫缩开始时刻（ms），没有为 null */
  contractionStartMs: number | null;
  /** 正在计时的睡眠开始时刻（ISO），没有为 null */
  sleepStartAt: string | null;
  /** 正在计时的睡眠类型 */
  sleepKind?: SleepKind;
}

export type VoiceApplyOutcome =
  | {
      status: 'saved';
      kind: VoiceIntentKind;
      label: string;
      evId: string;
      /** 这条记录结束了宫缩计时：调用方清掉草稿里的 contraction */
      clearContraction?: boolean;
      /** 这条记录结束了睡眠计时：调用方清掉草稿里的 sleep */
      clearSleep?: boolean;
    }
  | { status: 'started'; kind: 'contraction' | 'sleep'; label: string; sleepKind?: SleepKind }
  | { status: 'error'; kind: VoiceIntentKind; label: string; error: string };

const READONLY = '当前账号是只读成员或尚未登录，记录没有保存。';
const FAILED = '保存没有成功，记录还在，请再试一次。';

function clockText(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒';
}

/** 执行一条意图。不抛异常：失败一律折成 status='error'，带人话原因。 */
export async function applyVoiceIntent(intent: VoiceIntent, ctx: VoiceApplyCtx): Promise<VoiceApplyOutcome> {
  const nowMs = ctx.nowMs;
  const at = nowISO(nowMs);
  try {
    switch (intent.kind) {
      case 'feed': {
        const built = buildFeedPayload({
          method: intent.method,
          leftMin: intent.leftMin,
          rightMin: intent.rightMin,
          volumeMl: intent.volumeMl,
          latch: 'good',
          cues: [],
          burped: false,
        });
        if (!built.ok) return { status: 'error', kind: 'feed', label: intent.label, error: built.err };
        const ev = await addEvent('nb_feed', built.data.payload, at, built.data.note);
        if (!ev.id) return { status: 'error', kind: 'feed', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'feed', label: built.data.label, evId: ev.id };
      }

      case 'diaper': {
        if (intent.diaper === 'stool' && !intent.color) {
          return {
            status: 'error',
            kind: 'diaper',
            label: intent.label,
            error: '大便颜色没说，这条请到「尿便」面板里选一下颜色再记。',
          };
        }
        const payload =
          intent.diaper === 'urine' ? { kind: 'urine', wet: true } : { kind: 'stool', wet: false, stoolColor: intent.color };
        const ev = await addEvent('nb_diaper', payload, at);
        if (!ev.id) return { status: 'error', kind: 'diaper', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'diaper', label: intent.label, evId: ev.id };
      }

      case 'sleep': {
        const action = intent.action;
        if (action === 'start') {
          if (ctx.sleepStartAt) {
            return { status: 'error', kind: 'sleep', label: intent.label, error: '已经有一段睡眠在计时了，先结束它再开始新的。' };
          }
          return {
            status: 'started',
            kind: 'sleep',
            sleepKind: intent.sleepKind,
            label: (intent.sleepKind === 'night' ? '夜间睡眠' : '小睡') + ' · 开始计时',
          };
        }
        if (action === 'stop') {
          if (!ctx.sleepStartAt) {
            return { status: 'error', kind: 'sleep', label: intent.label, error: '现在没有在计时的睡眠；如果已经睡完了，请说「睡了半小时」这样补记。' };
          }
          const startAt = ctx.sleepStartAt;
          const endAt = at;
          const kind: SleepKind = ctx.sleepKind || intent.sleepKind;
          const min = Math.max(1, sleepMinutes(startAt, endAt));
          const ev = await addEvent('nb_sleep', { kind: kind, min: min }, startAt, undefined, endAt);
          if (!ev.id) return { status: 'error', kind: 'sleep', label: intent.label, error: READONLY };
          return {
            status: 'saved',
            kind: 'sleep',
            label: '睡眠 · ' + (kind === 'night' ? '夜间' : '小睡') + ' ' + min + ' 分钟',
            evId: ev.id,
            clearSleep: true,
          };
        }
        const min = Math.max(1, Math.round(intent.min));
        const startMs = nowMs - min * 60000;
        const ev = await addEvent('nb_sleep', { kind: intent.sleepKind, min: min }, nowISO(startMs), undefined, at);
        if (!ev.id) return { status: 'error', kind: 'sleep', label: intent.label, error: READONLY };
        return {
          status: 'saved',
          kind: 'sleep',
          label: '睡眠 · ' + (intent.sleepKind === 'night' ? '夜间' : '小睡') + ' ' + min + ' 分钟',
          evId: ev.id,
        };
      }

      case 'temp': {
        const ev = await addEvent('birth_vital', { tempC: intent.tempC }, at);
        if (!ev.id) return { status: 'error', kind: 'temp', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'temp', label: '体温 · ' + intent.tempC + '℃', evId: ev.id };
      }

      case 'weight': {
        const ev = await addEvent('metric', { kind: 'weight', value: intent.kg }, ctx.today);
        if (!ev.id) return { status: 'error', kind: 'weight', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'weight', label: '体重 · ' + intent.kg + ' kg', evId: ev.id };
      }

      case 'bp': {
        const ev = await addEvent('metric', { kind: 'bp', sys: intent.sys, dia: intent.dia }, ctx.today);
        if (!ev.id) return { status: 'error', kind: 'bp', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'bp', label: '血压 · ' + intent.sys + '/' + intent.dia + ' mmHg', evId: ev.id };
      }

      case 'babyWeight': {
        const ev = await addEvent('nb_weight', { grams: intent.grams, device: 'home' }, at);
        if (!ev.id) return { status: 'error', kind: 'babyWeight', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'babyWeight', label: '宝宝体重 · ' + intent.grams + ' g', evId: ev.id };
      }

      case 'fetal': {
        const n = Math.max(1, Math.round(intent.count));
        const draft: FetalDraft = {
          count: n,
          effective: n,
          startAt: nowMs,
          lastAt: nowMs,
          period: fetalPeriodOf(nowMs),
          windowMin: FETAL_DEFAULT_WINDOW,
        };
        const payload = buildFetalPayload(draft, nowMs);
        const ev = await addEvent('fetal_movement', payload, at);
        if (!ev.id) return { status: 'error', kind: 'fetal', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'fetal', label: '胎动 · ' + n + ' 次', evId: ev.id };
      }

      case 'contraction': {
        const running = ctx.contractionStartMs;
        const wantStop = intent.action === 'stop' || (intent.action === 'toggle' && running !== null);
        const wantStart = intent.action === 'start' || (intent.action === 'toggle' && running === null);
        if (wantStart && !wantStop) {
          if (running !== null) {
            return { status: 'error', kind: 'contraction', label: intent.label, error: '已经在计宫缩了，说「宫缩结束」来收尾。' };
          }
          return { status: 'started', kind: 'contraction', label: '宫缩 · 开始计时' };
        }
        if (running === null) {
          return { status: 'error', kind: 'contraction', label: intent.label, error: '现在没有在计时的宫缩，说「宫缩开始」来开始计时。' };
        }
        const startMs = running;
        const endMs = Math.max(startMs, nowMs);
        const payload = buildContractionPayload(startMs, endMs, lastContractionEndMs(eventsOf('contraction')));
        const ev = await addEvent(
          'contraction',
          payload as unknown as Record<string, unknown>,
          nowISO(startMs),
          contractionNote(payload.gapSec),
          nowISO(endMs)
        );
        if (!ev.id) return { status: 'error', kind: 'contraction', label: intent.label, error: READONLY };
        return {
          status: 'saved',
          kind: 'contraction',
          label: '宫缩 · ' + clockText(payload.durationSec),
          evId: ev.id,
          clearContraction: true,
        };
      }

      case 'mood': {
        const ev = await addEvent('birth_mood', { level: intent.level }, at);
        if (!ev.id) return { status: 'error', kind: 'mood', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'mood', label: intent.label, evId: ev.id };
      }

      case 'lochia': {
        const ev = await addEvent('birth_lochia', { color: intent.color, amount: intent.amount }, at);
        if (!ev.id) return { status: 'error', kind: 'lochia', label: intent.label, error: READONLY };
        return { status: 'saved', kind: 'lochia', label: intent.label, evId: ev.id };
      }
    }
  } catch (e) {
    return { status: 'error', kind: intent.kind, label: intent.label, error: FAILED };
  }
}
