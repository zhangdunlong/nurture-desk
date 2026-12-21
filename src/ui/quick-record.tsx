/**
 * 首页 / 时间轴共用的「快捷记录」：
 * 四格入口、右侧（桌面）/底部（手机）记录面板、继续入口与未完成草稿隔离。
 *
 *  - 面板统一复用项目的 Sheet / Toast / addEvent / 校验；
 *  - 草稿按「账号 + 当前宝宝 + 阶段」存，切身份 / 换宝宝 / 换阶段互不相见；
 *  - 计时不靠后台 setInterval 累加，而是存真实开始时刻，展示时按 Date.now() 算，
 *    收起再打开、切后台回来都能接着算；切换范围时副作用自动清理 interval。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { activeBabyOf, addEvent, eventsOf, useApp } from '../data/store';
import { homePhaseOfProfile, type HomePhaseKind } from '../lib/home/phase';
import { nowISO } from '../lib/date';
import { LOCHIA_AMOUNT_LABEL, LOCHIA_LABEL, MOOD_LABEL, type LochiaAmount, type LochiaColor, type MoodLevel } from '../lib/birth/core';
import { SLEEP_LABEL, type SleepKind } from '../lib/nb/core';
import { toNum } from '../lib/vitals';
import {
  QUICK_META,
  QUICK_SETS,
  STOOL_COLORS,
  buildFeedPayload,
  elapsedSeconds,
  formatClock,
  parseSleepRange,
  quickScopeKey,
  sleepMinutes,
  type FeedMethodInput,
  type QuickDraft,
  type QuickKind,
} from '../lib/quick-record/core';
import {
  buildFetalPayload,
  emptyFetalDraft,
  fetalElapsedSec,
  fetalSessionAtMs,
  formatFetalClock,
  normalizeFetalDraft,
  setFetalPeriod,
  setFetalWindow,
  startFetalDraft,
  tapFetalDraft,
  untapFetalDraft,
  type FetalDraft,
  type FetalPeriod,
  type FetalWindowMin,
} from '../lib/fetal/core';
import { buildContractionPayload, contractionNote, lastContractionEndMs } from '../lib/contraction/core';
import { Icon } from './icons';
import { Sheet } from './components';
import { toastSaved } from './toast';
import { MetricForm } from '../pages/Vital';
import { FetalBigButton, FetalMeta, FetalOptions } from './fetal';
import { ContractionBigButton } from './contraction';

interface QuickCtxValue {
  phaseKind: HomePhaseKind;
  /** 真实今天（不是预览日期），补记 / 表单默认日期都以它为准 */
  todayDate: string;
  openKind: QuickKind | null;
  draft: QuickDraft;
  now: number;
  open: (kind: QuickKind) => void;
  close: () => void;
  patchDraft: (patch: Partial<QuickDraft>) => void;
  /** 胎动本轮按最新草稿函数式更新（连点不丢次数） */
  patchFetal: (updater: (d: FetalDraft) => FetalDraft) => void;
  go: (path: string) => void;
}

const FALLBACK: QuickCtxValue = {
  phaseKind: 'pregnancy',
  todayDate: '',
  openKind: null,
  draft: {},
  now: 0,
  open: function () {},
  close: function () {},
  patchDraft: function () {},
  patchFetal: function () {},
  go: function () {},
};

const QuickCtx = createContext<QuickCtxValue>(FALLBACK);

export function useQuickRecord(): QuickCtxValue {
  return useContext(QuickCtx);
}

export function QuickRecordProvider({ children, go }: { children: ReactNode; go: (path: string) => void }) {
  const s = useApp();
  const ph = homePhaseOfProfile(s.profile, s.today, s.realToday, s.previewDate);
  const baby = activeBabyOf(s.profile);
  const username = s.user ? s.user.username : '';
  const scopeKey = quickScopeKey(username, baby ? baby.id : '', ph.kind);

  const [openKind, setOpenKind] = useState<QuickKind | null>(null);
  const [drafts, setDrafts] = useState<Record<string, QuickDraft>>(function () {
    const stored = readStoredFetal(scopeKey);
    return stored ? { [scopeKey]: { fetal: stored } } : {};
  });
  const [now, setNow] = useState(function () {
    return Date.now();
  });
  const scopeRef = useRef(scopeKey);

  const draft = drafts[scopeKey] || {};

  /* 切账号 / 切换宝宝 / 阶段变化：立即收起当前面板，旧草稿留在它自己的 key 下，
     新范围看不到也不会继承；胎动草稿从本机续接自己那一份，计时 interval 由下面依赖 scopeKey 的 effect 清理。 */
  useEffect(
    function () {
      if (scopeRef.current === scopeKey) return;
      scopeRef.current = scopeKey;
      setOpenKind(null);
      setNow(Date.now());
      const stored = readStoredFetal(scopeKey);
      if (stored) {
        setDrafts(function (prev) {
          const cur = prev[scopeKey];
          if (cur && cur.fetal) return prev;
          return { ...prev, [scopeKey]: { ...(cur || {}), fetal: stored } };
        });
      }
    },
    [scopeKey]
  );

  const running =
    typeof draft.contraction === 'number' ||
    Boolean(draft.sleep && draft.sleep.startAt) ||
    Boolean(draft.fetal && draft.fetal.startAt);
  useEffect(
    function () {
      if (!running) return;
      setNow(Date.now());
      const t = window.setInterval(function () {
        setNow(Date.now());
      }, 500);
      return function () {
        window.clearInterval(t);
      };
    },
    [running, scopeKey]
  );

  const patchDraft = useCallback(
    function (patch: Partial<QuickDraft>) {
      const key = scopeKey;
      if ('fetal' in patch) writeStoredFetal(key, (patch.fetal as FetalDraft | null) || null);
      setDrafts(function (prev) {
        const cur = prev[key] || {};
        return { ...prev, [key]: { ...cur, ...patch } };
      });
    },
    [scopeKey]
  );

  const patchFetal = useCallback(
    function (updater: (d: FetalDraft) => FetalDraft) {
      const key = scopeKey;
      setDrafts(function (prev) {
        const cur = prev[key] || {};
        const base = cur.fetal || emptyFetalDraft(Date.now());
        const next = updater(base);
        /* 已经点「开始」但还没点第一下的 0 次草稿也要落本机：收起 / 刷新后能接着数 */
        writeStoredFetal(key, next.count > 0 || next.startAt !== null ? next : null);
        return { ...prev, [key]: { ...cur, fetal: next } };
      });
    },
    [scopeKey]
  );

  const open = useCallback(function (kind: QuickKind) {
    setNow(Date.now());
    setOpenKind(kind);
  }, []);

  const close = useCallback(function () {
    setOpenKind(null);
  }, []);

  const value = useMemo<QuickCtxValue>(
    function () {
      return {
        phaseKind: ph.kind,
        todayDate: s.realToday,
        openKind: openKind,
        draft: draft,
        now: now,
        open: open,
        close: close,
        patchDraft: patchDraft,
        patchFetal: patchFetal,
        go: go,
      };
    },
    [ph.kind, s.realToday, openKind, draft, now, open, close, patchDraft, patchFetal, go]
  );

  return <QuickCtx.Provider value={value}>{children}</QuickCtx.Provider>;
}

/* 胎动草稿只在本机按「账号 + 宝宝 + 阶段」保存：数到一半刷新 / 从记录页回来还能接着数。
   其它草稿（宫缩 / 睡眠）仍只在内存里；保存成功或减到 0 即清掉本机这份。 */
const FETAL_STORE_PREFIX = 'nd_fetal_draft_';

function readStoredFetal(scope: string): FetalDraft | null {
  try {
    const raw = window.localStorage.getItem(FETAL_STORE_PREFIX + scope);
    if (!raw) return null;
    return normalizeFetalDraft(JSON.parse(raw));
  } catch (e) {
    return null;
  }
}

function writeStoredFetal(scope: string, d: FetalDraft | null): void {
  try {
    if (d && (d.count > 0 || d.startAt !== null)) window.localStorage.setItem(FETAL_STORE_PREFIX + scope, JSON.stringify(d));
    else window.localStorage.removeItem(FETAL_STORE_PREFIX + scope);
  } catch (e) {
    /* 隐私模式或本机存储满时忽略；内存里的草稿照常保留 */
  }
}

/** 面板统一提交：防连点 + 失败保留输入并展示重试提示。 */
function useCommit() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const lock = useRef(false);
  const commit = useCallback(async function (fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr('保存没有成功，记录还在，请再试一次。');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  return { busy: busy, err: err, setErr: setErr, commit: commit };
}

/**
 * 胎动会话：快捷面板与记录页共用同一套计数 / 计时 / 保存逻辑，
 * 草稿进 QuickRecordProvider（按范围隔离 + 本机续接），保存仍走 addEvent + toastSaved。
 */
export interface FetalSessionApi {
  draft: FetalDraft;
  now: number;
  count: number;
  effective: number;
  busy: boolean;
  err: string;
  /** 已点大圆「开始」（0 次也算已开始） */
  started: boolean;
  start: () => void;
  cancel: () => void;
  tap: () => void;
  untap: () => void;
  choosePeriod: (p: FetalPeriod) => void;
  chooseWindow: (w: FetalWindowMin) => void;
  save: () => Promise<void>;
}

export function useFetalSession(opts?: { closeOnSave?: boolean }): FetalSessionApi {
  const q = useQuickRecord();
  const closeOnSave = !opts || opts.closeOnSave !== false;
  const nowMs = q.now || Date.now();
  const d = q.draft.fetal || emptyFetalDraft(nowMs);
  const count = clampFetalCountSafe(d.count);
  const effective = Math.min(count, clampFetalCountSafe(d.effective));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const lock = useRef(false);

  const start = useCallback(function () {
    q.patchFetal(function (cur) {
      return startFetalDraft(cur, Date.now());
    });
  }, [q]);

  const cancel = useCallback(function () {
    q.patchDraft({ fetal: null });
  }, [q]);

  const tap = useCallback(function () {
    q.patchFetal(function (cur) {
      return tapFetalDraft(cur, Date.now());
    });
  }, [q]);

  const untap = useCallback(function () {
    q.patchFetal(function (cur) {
      return untapFetalDraft(cur);
    });
  }, [q]);

  const choosePeriod = useCallback(
    function (p: FetalPeriod) {
      q.patchFetal(function (cur) {
        return setFetalPeriod(cur, p);
      });
    },
    [q]
  );

  const chooseWindow = useCallback(
    function (w: FetalWindowMin) {
      q.patchFetal(function (cur) {
        return setFetalWindow(cur, w);
      });
    },
    [q]
  );

  const save = useCallback(
    async function () {
      if (lock.current || busy) return;
      const live = q.draft.fetal;
      const liveCount = clampFetalCountSafe(live ? live.count : 0);
      if (!live || liveCount <= 0) return;
      lock.current = true;
      setBusy(true);
      setErr('');
      const atMs = Date.now();
      const snap: FetalDraft = {
        ...live,
        count: liveCount,
        effective: Math.max(1, Math.min(liveCount, clampFetalCountSafe(live.effective) || 1)),
      };
      const payload = buildFetalPayload(snap, atMs);
      const startMs = fetalSessionAtMs(snap, atMs);
      /* at 记本轮第一次点击时刻、endAt 记保存时刻（仅当数了至少 1 秒）；
         老记录只有 at，但 eventTitle 只认 payload.count，向后兼容。 */
      const at = nowISO(startMs);
      const endAt = atMs - startMs >= 1000 ? nowISO(atMs) : undefined;
      try {
        const ev = await addEvent('fetal_movement', payload, at, undefined, endAt);
        if (!ev.id) {
          setErr('当前账号是只读成员或尚未登录，记录没有保存。');
          return;
        }
        q.patchDraft({ fetal: null });
        if (closeOnSave) q.close();
        toastSaved('胎动 · ' + liveCount + ' 次', ev.id);
      } catch (e) {
        setErr('保存没有成功，记录还在，请再试一次。');
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [q, busy, closeOnSave]
  );

  return {
    draft: d,
    now: nowMs,
    count: count,
    effective: effective,
    busy: busy,
    err: err,
    started: d.startAt !== null,
    start: start,
    cancel: cancel,
    tap: tap,
    untap: untap,
    choosePeriod: choosePeriod,
    chooseWindow: chooseWindow,
    save: save,
  };
}

function clampFetalCountSafe(n: number): number {
  const v = Math.floor(Number(n) || 0);
  return v < 0 ? 0 : v > 9999 ? 9999 : v;
}

/* ============================ 四格入口 ============================ */

export function QuickBar() {
  const q = useQuickRecord();
  const kinds = QUICK_SETS[q.phaseKind] || QUICK_SETS.pregnancy;
  return (
    <div className="quick-actions" data-quick-bar={q.phaseKind}>
      {kinds.map(function (k) {
        const m = QUICK_META[k];
        return (
          <button
            key={k}
            type="button"
            className="quick-action"
            data-quick={k}
            aria-label={m.title}
            onClick={() => q.open(k)}
          >
            <span className={'quick-action__ico quick-tone--' + (m.tone || 'orange')}>
              <Icon name={m.icon} size={20} />
            </span>
            <span className="quick-action__label">{m.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** 收起面板后留在原页的继续入口：真实开始时刻恢复计时 / 保留胎动本轮计数。 */
export function QuickResume() {
  const q = useQuickRecord();
  const d = q.draft;
  const chips: ReactNode[] = [];
  if (typeof d.contraction === 'number') {
    chips.push(
      <button
        key="contraction"
        type="button"
        className="qresume"
        data-quick-resume="contraction"
        onClick={() => q.open('contraction')}
      >
        <Icon name="timer" size={16} />
        <span>
          继续宫缩计时 ·{' '}
          <span data-resume-elapsed="contraction">{formatClock(elapsedSeconds(d.contraction, q.now))}</span>
        </span>
      </button>
    );
  }
  if (d.fetal && (d.fetal.count > 0 || d.fetal.startAt !== null)) {
    chips.push(
      <button
        key="fetal"
        type="button"
        className="qresume"
        data-quick-resume="fetal"
        onClick={() => q.open('fetal')}
      >
        <Icon name="heart" size={16} />
        <span>
          继续胎动计数 · <span data-resume-fetal>{d.fetal.count}</span> 次 ·{' '}
          <span data-resume-fetal-elapsed>{formatFetalClock(fetalElapsedSec(d.fetal, q.now))}</span>
        </span>
      </button>
    );
  }
  if (d.sleep && d.sleep.startAt) {
    chips.push(
      <button
        key="sleep"
        type="button"
        className="qresume"
        data-quick-resume="sleep"
        onClick={() => q.open('sleep')}
      >
        <Icon name="moon" size={16} />
        <span>
          继续睡眠计时 ·{' '}
          <span data-resume-elapsed="sleep">
            {formatClock(elapsedSeconds(new Date(d.sleep.startAt).getTime(), q.now))}
          </span>
        </span>
      </button>
    );
  }
  if (!chips.length) return null;
  return (
    <div className="qresume-row" data-quick-resume-row="1">
      {chips}
    </div>
  );
}

/* ============================ 面板宿主 ============================ */

export function QuickRecordHost() {
  const q = useQuickRecord();
  const kind = q.openKind;
  const meta = kind ? QUICK_META[kind] : null;
  return (
    <Sheet open={kind !== null} title={meta ? meta.title : ''} onClose={q.close}>
      {kind && meta ? (
        <div className="quick-panel" data-quick-panel={kind}>
          <div className="quick-panel__intro small muted">{meta.intro}</div>
          {kind === 'fetal' ? <FetalPanel /> : null}
          {kind === 'contraction' ? <ContractionPanel /> : null}
          {kind === 'weight' ? <WeightPanel /> : null}
          {kind === 'bp' ? <BpPanel /> : null}
          {kind === 'lochia' ? <LochiaPanel /> : null}
          {kind === 'temp' ? <TempPanel /> : null}
          {kind === 'mood' ? <MoodPanel /> : null}
          {kind === 'feed' ? <FeedPanel /> : null}
          {kind === 'sleep' ? <SleepPanel /> : null}
          {kind === 'diaper' ? <DiaperPanel /> : null}
          {kind === 'babyWeight' ? <BabyWeightPanel /> : null}
        </div>
      ) : null}
    </Sheet>
  );
}

/* ============================ 孕期 ============================ */

function FetalPanel() {
  const f = useFetalSession({ closeOnSave: true });

  /* 大圆：未开始点「开始」开始 1 小时倒计时；计时中点「停止」结束本轮（有次数就保存，0 次则取消） */
  function bigClick() {
    if (f.busy) return;
    if (!f.started) {
      f.start();
      return;
    }
    if (f.count > 0) void f.save();
    else f.cancel();
  }

  return (
    <div className="quick-form" data-fetal-panel="1">
      <div className="fetal-hint small muted">
        每天早、中、晚各数 1 小时：点「开始」计时，宝宝动一下点一下「记一次」；连续动作 5 分钟内按 1 次「胎动次数（有效）」估算。
      </div>
      <FetalBigButton draft={f.draft} now={f.now} busy={f.busy} onClick={bigClick} />
      <FetalMeta draft={f.draft} now={f.now} />
      <div className="quick-counter">
        <button
          className="btn btn--soft quick-counter__minus"
          type="button"
          aria-label="减少一次"
          disabled={f.count <= 0 || f.busy}
          onClick={f.untap}
        >
          −
        </button>
        <button className="btn btn--primary quick-counter__plus" type="button" disabled={f.busy} onClick={f.tap}>
          <Icon name="plus" size={17} /> 记一次
        </button>
      </div>
      <button
        className="btn btn--primary btn--block quick-save"
        type="button"
        disabled={f.count <= 0 || f.busy}
        onClick={() => {
          void f.save();
        }}
      >
        {f.busy ? '保存中…' : f.err ? '重试保存' : '保存本轮'}
      </button>
      {f.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{f.err}</span>
        </div>
      ) : null}
      <FetalOptions draft={f.draft} onPeriod={f.choosePeriod} onWindow={f.chooseWindow} disabled={f.busy} />
      <div className="small muted">
        连续动作间隔约 5 分钟内按 1 次估算「有效约」，仅供参考；具体数法（1 小时 / 2 小时 / 10 次等）以产检医院要求为准。
      </div>
      <div className="note note--danger">
        <Icon name="alert" />
        <span>胎动较平日明显减少或长时间无胎动，立即就医，不用甜食或活动“刺激”后继续观察。</span>
      </div>
      <div className="small muted">
        收起面板会保留本轮计数与计时（本机可续接）；保存后可在提示条撤销，也可在时间轴左滑撤销；漏保存的轮次可在记录页补记。
      </div>
    </div>
  );
}

function ContractionPanel() {
  const q = useQuickRecord();
  const startAt = typeof q.draft.contraction === 'number' ? q.draft.contraction : null;
  const c = useCommit();
  const [pending, setPending] = useState<{
    startMs: number;
    endMs: number;
    dur: number;
    payload: ReturnType<typeof buildContractionPayload>;
    note?: string;
  } | null>(null);

  useEffect(
    function () {
      if (startAt === null) setPending(null);
    },
    [startAt]
  );

  const elapsed = startAt ? elapsedSeconds(startAt, q.now) : 0;
  const shown = pending ? pending.dur : elapsed;

  function start() {
    if (c.busy) return;
    setPending(null);
    c.setErr('');
    q.patchDraft({ contraction: Date.now() });
  }

  function cancel() {
    if (c.busy) return;
    setPending(null);
    c.setErr('');
    q.patchDraft({ contraction: null });
  }

  /* 开始 / 结束点同一个大圆：结束时自动算时长与距上一次结束的间隔（不足 1 分钟不记间隔） */
  function finish() {
    if (startAt === null || c.busy) return;
    const snap =
      pending ||
      (function () {
        const endMs = Date.now();
        const payload = buildContractionPayload(startAt, endMs, lastContractionEndMs(eventsOf('contraction')));
        return {
          startMs: startAt,
          endMs: Math.max(startAt, endMs),
          dur: payload.durationSec,
          payload: payload,
          note: contractionNote(payload.gapSec),
        };
      })();
    c.commit(async function () {
      setPending(snap);
      const ev = await addEvent(
        'contraction',
        snap.payload as unknown as Record<string, unknown>,
        nowISO(snap.startMs),
        snap.note,
        nowISO(snap.endMs)
      );
      if (!ev.id) {
        c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
        return;
      }
      setPending(null);
      q.patchDraft({ contraction: null });
      q.close();
      toastSaved('宫缩 · ' + Math.floor(snap.dur / 60) + ' 分 ' + (snap.dur % 60) + ' 秒', ev.id);
    });
  }

  return (
    <div className="quick-form" data-contraction-panel="1">
      <div className="fetal-hint small muted">
        宫缩开始点「开始」计时，结束时再点同一个大圆；自动记录开始时间、持续时间与距上一次结束的间隔。
      </div>
      <div className="quick-count quick-count--timer" aria-live="polite">
        <span data-contraction-elapsed="1">{formatClock(shown)}</span>
      </div>
      <ContractionBigButton
        running={startAt !== null}
        elapsedSec={elapsed}
        busy={c.busy}
        onClick={startAt === null ? start : finish}
      />
      {startAt === null ? null : (
        <div className="quick-form__pair">
          <button className="btn btn--primary" type="button" disabled={c.busy} onClick={finish}>
            {c.busy ? '保存中…' : c.err ? '重试保存' : '结束并记录'}
          </button>
          <button className="btn btn--soft" type="button" disabled={c.busy} onClick={cancel}>
            取消本次计时
          </button>
        </div>
      )}
      {c.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{c.err}</span>
        </div>
      ) : null}
      <div className="note">
        <Icon name="clock" />
        <span>若宫缩规律且逐渐增强（未足月），或伴出血/流液，按就医红线处理。</span>
      </div>
      <div className="small muted">开始计时后才会计时；收起后计时继续，点击页面上方提示可返回。</div>
    </div>
  );
}

function WeightPanel() {
  const q = useQuickRecord();
  return (
    <div className="quick-form">
      <MetricForm kind="weight" onDone={q.close} />
    </div>
  );
}

function BpPanel() {
  const q = useQuickRecord();
  return (
    <div className="quick-form">
      <MetricForm kind="bp" onDone={q.close} />
    </div>
  );
}

/* ============================ 产褥期 ============================ */

function LochiaPanel() {
  const q = useQuickRecord();
  const [color, setColor] = useState<LochiaColor>('red');
  const [amount, setAmount] = useState<LochiaAmount>('normal');
  const c = useCommit();
  const colors: LochiaColor[] = ['red', 'brown', 'pink', 'white'];
  const amounts: LochiaAmount[] = ['spot', 'normal', 'heavy', 'soaked'];
  return (
    <div className="quick-form">
      <div className="field">
        <div className="field__label">颜色</div>
        <div className="chips chips--wrap">
          {colors.map(function (v) {
            return (
              <button
                key={v}
                type="button"
                className={'chip' + (color === v ? ' chip--on' : '')}
                aria-pressed={color === v}
                onClick={() => setColor(v)}
              >
                {LOCHIA_LABEL[v]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="field">
        <div className="field__label">量</div>
        <div className="chips chips--wrap">
          {amounts.map(function (v) {
            return (
              <button
                key={v}
                type="button"
                className={'chip' + (amount === v ? ' chip--on' : '')}
                aria-pressed={amount === v}
                onClick={() => setAmount(v)}
              >
                {LOCHIA_AMOUNT_LABEL[v]}
              </button>
            );
          })}
        </div>
      </div>
      <button
        className="btn btn--primary btn--block quick-save"
        type="button"
        disabled={c.busy}
        onClick={() =>
          c.commit(async function () {
            const ev = await addEvent('birth_lochia', { color: color, amount: amount }, nowISO());
            if (!ev.id) {
              c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
              return;
            }
            q.close();
            toastSaved('恶露 · ' + LOCHIA_LABEL[color] + ' · ' + LOCHIA_AMOUNT_LABEL[amount].split('（')[0], ev.id);
          })
        }
      >
        {c.busy ? '保存中…' : c.err ? '重试保存' : '保存恶露记录'}
      </button>
      {c.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{c.err}</span>
        </div>
      ) : null}
      {amount === 'soaked' ? (
        <div className="note note--danger">
          <Icon name="alert" />
          <span>出血量突然增多（短时间浸透卫生巾/大血块）立即就医。</span>
        </div>
      ) : null}
    </div>
  );
}

function TempPanel() {
  const q = useQuickRecord();
  const [temp, setTemp] = useState('');
  const c = useCommit();
  const na = toNum(temp);
  const invalid = temp.trim() !== '' && (na === null || na < 34 || na > 43);
  return (
    <div className="quick-form">
      <div className="field">
        <label className="field__label" htmlFor="quick-temp">
          体温（℃）
        </label>
        <input
          id="quick-temp"
          className="input input--num"
          inputMode="decimal"
          value={temp}
          placeholder="如 37.2"
          aria-label="体温"
          onChange={(e) => setTemp(e.target.value)}
        />
      </div>
      {invalid ? <div className="note note--warn">请输入 34–43℃ 之间的体温（腋温）。</div> : null}
      {na !== null && na >= 38 && na <= 43 ? (
        <div className="note note--danger">
          <Icon name="alert" />
          <span>体温 ≥38℃ 按产后发热处理，立即就医，不要只靠退烧药观察。</span>
        </div>
      ) : null}
      <button
        className="btn btn--primary btn--block quick-save"
        type="button"
        disabled={c.busy || na === null || na < 34 || na > 43}
        onClick={() =>
          c.commit(async function () {
            const ev = await addEvent('birth_vital', { tempC: na }, nowISO());
            if (!ev.id) {
              c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
              return;
            }
            q.close();
            toastSaved('体温 · ' + na + '℃', ev.id);
          })
        }
      >
        {c.busy ? '保存中…' : c.err ? '重试保存' : '保存体温'}
      </button>
      {c.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{c.err}</span>
        </div>
      ) : null}
    </div>
  );
}

function MoodPanel() {
  const q = useQuickRecord();
  const [mood, setMood] = useState<MoodLevel>(3);
  const c = useCommit();
  const levels: MoodLevel[] = [1, 2, 3, 4, 5];
  return (
    <div className="quick-form">
      <div className="field">
        <div className="field__label">今天的心情</div>
        <div className="chips chips--wrap">
          {levels.map(function (m) {
            return (
              <button
                key={m}
                type="button"
                className={'chip' + (mood === m ? ' chip--on' : '')}
                aria-pressed={mood === m}
                onClick={() => setMood(m)}
              >
                {MOOD_LABEL[m]}
              </button>
            );
          })}
        </div>
      </div>
      <button
        className="btn btn--primary btn--block quick-save"
        type="button"
        disabled={c.busy}
        onClick={() =>
          c.commit(async function () {
            const ev = await addEvent('birth_mood', { level: mood }, nowISO());
            if (!ev.id) {
              c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
              return;
            }
            q.close();
            toastSaved('心情 · ' + MOOD_LABEL[mood], ev.id);
          })
        }
      >
        {c.busy ? '保存中…' : c.err ? '重试保存' : '保存心情'}
      </button>
      {c.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{c.err}</span>
        </div>
      ) : null}
      {mood <= 2 ? (
        <div className="note note--warn">
          <Icon name="info" />
          <span>持续低落、对什么都没兴趣，或有伤害自己/宝宝的念头，请立即告诉家人并就医。</span>
        </div>
      ) : null}
      <div className="small muted">只做情绪记录，不替代量表或专业评估。</div>
    </div>
  );
}

/* ============================ 宝宝（产褥期 / 婴儿期） ============================ */

const FEED_CUES = ['张嘴觅食', '吃手', '扭动烦躁', '哭闹', '清醒安静'];

function FeedPanel() {
  const q = useQuickRecord();
  const [method, setMethod] = useState<FeedMethodInput>('breast');
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [volume, setVolume] = useState('');
  const [latch, setLatch] = useState<'good' | 'fair' | 'poor'>('good');
  const [cues, setCues] = useState<string[]>([]);
  const [burped, setBurped] = useState(false);
  const c = useCommit();

  function save() {
    const built = buildFeedPayload({
      method: method,
      leftMin: Number(left) || 0,
      rightMin: Number(right) || 0,
      volumeMl: Number(volume) || 0,
      latch: latch,
      cues: cues,
      burped: burped,
    });
    if (!built.ok) {
      c.setErr(built.err);
      return;
    }
    c.commit(async function () {
      const ev = await addEvent('nb_feed', built.data.payload, nowISO(), built.data.note);
      if (!ev.id) {
        c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
        return;
      }
      q.close();
      toastSaved('喂养 · ' + built.data.label, ev.id);
    });
  }

  return (
    <div className="quick-form">
      <div className="field">
        <div className="field__label">方式</div>
        <div className="seg">
          {(
            [
              ['breast', '亲喂'],
              ['bottle', '瓶喂'],
              ['mixed', '混合'],
            ] as [FeedMethodInput, string][]
          ).map(function (x) {
            return (
              <button
                key={x[0]}
                type="button"
                className={'seg__btn' + (method === x[0] ? ' seg__btn--on' : '')}
                aria-pressed={method === x[0]}
                onClick={() => setMethod(x[0])}
              >
                {x[1]}
              </button>
            );
          })}
        </div>
      </div>
      {method !== 'bottle' ? (
        <div className="field">
          <div className="field__label">亲喂左右侧（分钟）</div>
          <div className="quick-form__pair quick-form__pair--inputs">
            <input
              className="input input--num"
              inputMode="numeric"
              aria-label="左侧分钟"
              placeholder="左 分钟"
              value={left}
              onChange={(e) => setLeft(e.target.value)}
            />
            <input
              className="input input--num"
              inputMode="numeric"
              aria-label="右侧分钟"
              placeholder="右 分钟"
              value={right}
              onChange={(e) => setRight(e.target.value)}
            />
          </div>
        </div>
      ) : null}
      {method !== 'breast' ? (
        <div className="field">
          <label className="field__label" htmlFor="quick-feed-volume">
            瓶喂量（ml）{method === 'mixed' ? ' · 可留空' : ''}
          </label>
          <input
            id="quick-feed-volume"
            className="input input--num"
            inputMode="numeric"
            placeholder="如 80"
            value={volume}
            onChange={(e) => setVolume(e.target.value)}
          />
        </div>
      ) : null}
      <div className="field">
        <div className="field__label">含接</div>
        <div className="seg">
          {(
            [
              ['good', '良好'],
              ['fair', '一般'],
              ['poor', '欠佳'],
            ] as ['good' | 'fair' | 'poor', string][]
          ).map(function (x) {
            return (
              <button
                key={x[0]}
                type="button"
                className={'seg__btn' + (latch === x[0] ? ' seg__btn--on' : '')}
                aria-pressed={latch === x[0]}
                onClick={() => setLatch(x[0])}
              >
                {x[1]}
              </button>
            );
          })}
        </div>
        {latch === 'poor' ? <div className="small muted mt2">含接欠佳时可寻求哺乳指导，持续疼痛或破损请就医评估。</div> : null}
      </div>
      <div className="field">
        <div className="field__label">饥饿信号（可多选）</div>
        <div className="chips chips--wrap">
          {FEED_CUES.map(function (cue) {
            const on = cues.indexOf(cue) >= 0;
            return (
              <button
                key={cue}
                type="button"
                className={'chip' + (on ? ' chip--on' : '')}
                aria-pressed={on}
                onClick={() =>
                  setCues(function (cur) {
                    return cur.indexOf(cue) >= 0
                      ? cur.filter(function (x) {
                          return x !== cue;
                        })
                      : cur.concat([cue]);
                  })
                }
              >
                {cue}
              </button>
            );
          })}
        </div>
      </div>
      <label className="nb-check-line quick-check">
        <input type="checkbox" checked={burped} onChange={(e) => setBurped(e.target.checked)} />
        <span>已拍嗝</span>
      </label>
      <button
        className="btn btn--primary btn--block quick-save"
        type="button"
        disabled={c.busy}
        onClick={save}
      >
        {c.busy ? '保存中…' : c.err ? '重试保存' : '保存这一餐'}
      </button>
      {c.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{c.err}</span>
        </div>
      ) : null}
      <div className="note">
        <Icon name="info" />
        <span>按需喂养；亲喂以有效吸吮为准。需要左右侧实时计时可去「喂养」页。</span>
      </div>
      <button
        className="btn btn--ghost btn--block"
        type="button"
        onClick={() => {
          q.close();
          q.go('/nb/feed');
        }}
      >
        去喂养页计时
      </button>
    </div>
  );
}

function SleepPanel() {
  const q = useQuickRecord();
  const running = q.draft.sleep && q.draft.sleep.startAt ? q.draft.sleep : null;
  const [kind, setKind] = useState<SleepKind>(running ? running.kind : 'nap');
  const [manual, setManual] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const c = useCommit();

  const elapsed = running
    ? elapsedSeconds(new Date(running.startAt).getTime(), q.now)
    : 0;

  function start() {
    if (c.busy) return;
    c.setErr('');
    q.patchDraft({ sleep: { startAt: nowISO(), kind: kind } });
  }

  function cancel() {
    if (c.busy) return;
    c.setErr('');
    q.patchDraft({ sleep: null });
  }

  function finish() {
    if (!running || c.busy) return;
    const startAt = running.startAt;
    const endAt = nowISO();
    /* 计时起止只精确到分钟：同一分钟内结束会算出 0，按下「结束并保存」至少记 1 分钟 */
    const min = Math.max(1, sleepMinutes(startAt, endAt));
    c.commit(async function () {
      const ev = await addEvent('nb_sleep', { kind: running.kind, min: min }, startAt, undefined, endAt);
      if (!ev.id) {
        c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
        return;
      }
      q.patchDraft({ sleep: null });
      q.close();
      toastSaved('睡眠 · ' + SLEEP_LABEL[running.kind] + ' ' + min + ' 分钟', ev.id);
    });
  }

  function saveManual() {
    const r = parseSleepRange(from, to, q.todayDate);
    if (!r.ok) {
      c.setErr(r.err);
      return;
    }
    c.commit(async function () {
      const ev = await addEvent('nb_sleep', { kind: kind, min: r.min }, r.at, undefined, r.endAt);
      if (!ev.id) {
        c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
        return;
      }
      q.close();
      toastSaved('睡眠 · ' + SLEEP_LABEL[kind] + ' ' + r.min + ' 分钟', ev.id);
    });
  }

  return (
    <div className="quick-form">
      {running ? (
        <>
          <div className="quick-count quick-count--timer" aria-live="polite">
            <span data-sleep-elapsed="1">{formatClock(elapsed)}</span>
          </div>
          <div className="small muted quick-center">正在记录 {SLEEP_LABEL[running.kind]} · 醒来点「结束并保存」</div>
          <div className="quick-form__pair">
            <button className="btn btn--primary" type="button" disabled={c.busy} onClick={finish}>
              {c.busy ? '保存中…' : c.err ? '重试保存' : '结束并保存'}
            </button>
            <button className="btn btn--soft" type="button" disabled={c.busy} onClick={cancel}>
              取消计时
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="field">
            <div className="field__label">类型</div>
            <div className="seg">
              {(['nap', 'night'] as SleepKind[]).map(function (k) {
                return (
                  <button
                    key={k}
                    type="button"
                    className={'seg__btn' + (kind === k ? ' seg__btn--on' : '')}
                    aria-pressed={kind === k}
                    onClick={() => setKind(k)}
                  >
                    {SLEEP_LABEL[k]}
                  </button>
                );
              })}
            </div>
          </div>
          <button className="btn btn--primary btn--block quick-save" type="button" disabled={c.busy} onClick={start}>
            开始计时
          </button>
          <button
            className="btn btn--ghost btn--block"
            type="button"
            aria-expanded={manual}
            onClick={() => setManual(!manual)}
          >
            {manual ? '收起补记' : '睡完了才想起来？补记一段'}
          </button>
          {manual ? (
            <div className="quick-manual">
              <div className="quick-form__pair quick-form__pair--inputs">
                <div className="field">
                  <label className="field__label" htmlFor="quick-sleep-from">
                    开始
                  </label>
                  <input
                    id="quick-sleep-from"
                    className="input"
                    type="time"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="quick-sleep-to">
                    结束
                  </label>
                  <input
                    id="quick-sleep-to"
                    className="input"
                    type="time"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </div>
              </div>
              <button className="btn btn--soft btn--block" type="button" disabled={c.busy} onClick={saveManual}>
                {c.err ? '重试保存补记' : '保存补记'}
              </button>
            </div>
          ) : null}
        </>
      )}
      {c.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{c.err}</span>
        </div>
      ) : null}
      <div className="small muted">收起面板后计时继续，点击页面上方提示可返回；补记只记真实今天的时段。</div>
    </div>
  );
}

function DiaperPanel() {
  const q = useQuickRecord();
  const [kind, setKind] = useState<'urine' | 'stool'>('urine');
  const [color, setColor] = useState('meconium');
  const c = useCommit();
  const colorLabel = STOOL_COLORS.filter(function (x) {
    return x.key === color;
  })[0];
  return (
    <div className="quick-form">
      <div className="field">
        <div className="field__label">尿还是便</div>
        <div className="seg">
          <button
            type="button"
            className={'seg__btn' + (kind === 'urine' ? ' seg__btn--on' : '')}
            aria-pressed={kind === 'urine'}
            onClick={() => setKind('urine')}
          >
            小便
          </button>
          <button
            type="button"
            className={'seg__btn' + (kind === 'stool' ? ' seg__btn--on' : '')}
            aria-pressed={kind === 'stool'}
            onClick={() => setKind('stool')}
          >
            大便
          </button>
        </div>
      </div>
      {kind === 'stool' ? (
        <div className="field">
          <div className="field__label">颜色</div>
          <div className="nb-swatches">
            {STOOL_COLORS.map(function (x) {
              return (
                <button
                  key={x.key}
                  type="button"
                  className={'nb-swatch' + (color === x.key ? ' nb-swatch--on' : '')}
                  aria-pressed={color === x.key}
                  onClick={() => setColor(x.key)}
                >
                  <span className={'nb-swatch__dot ' + x.cls} />
                  <span className="nb-swatch__label">{x.label}</span>
                </button>
              );
            })}
          </div>
          {color === 'pale' ? (
            <div className="note note--danger">
              <Icon name="alert" />
              <span>灰白陶土色大便需当日就诊，排除胆道问题。</span>
            </div>
          ) : null}
          {color === 'bloody' ? (
            <div className="note note--danger">
              <Icon name="alert" />
              <span>大便带血需立即就医。</span>
            </div>
          ) : null}
        </div>
      ) : null}
      <button
        className="btn btn--primary btn--block quick-save"
        type="button"
        disabled={c.busy}
        onClick={() =>
          c.commit(async function () {
            const payload =
              kind === 'urine' ? { kind: 'urine', wet: true } : { kind: 'stool', wet: false, stoolColor: color };
            const ev = await addEvent('nb_diaper', payload, nowISO());
            if (!ev.id) {
              c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
              return;
            }
            q.close();
            toastSaved('尿便 · ' + (kind === 'urine' ? '小便' : colorLabel ? colorLabel.label : color), ev.id);
          })
        }
      >
        {c.busy ? '保存中…' : c.err ? '重试保存' : '保存'}
      </button>
      {c.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{c.err}</span>
        </div>
      ) : null}
      <div className="small muted">小便记湿尿布一次；大便一并记录颜色，异常颜色会提示就医红线。</div>
    </div>
  );
}

function BabyWeightPanel() {
  const q = useQuickRecord();
  const [w, setW] = useState('');
  const c = useCommit();
  const na = toNum(w);
  const valid = na !== null && na >= 500 && na <= 20000;
  return (
    <div className="quick-form">
      <div className="field">
        <label className="field__label" htmlFor="quick-baby-weight">
          宝宝体重（g）
        </label>
        <input
          id="quick-baby-weight"
          className="input input--num"
          inputMode="numeric"
          placeholder="如 3020"
          value={w}
          onChange={(e) => setW(e.target.value)}
        />
      </div>
      {w.trim() !== '' && !valid ? (
        <div className="note note--warn">请输入 500–20000 g 之间的体重。</div>
      ) : null}
      <button
        className="btn btn--primary btn--block quick-save"
        type="button"
        disabled={c.busy || !valid}
        onClick={() =>
          c.commit(async function () {
            const grams = Math.round(na as number);
            const ev = await addEvent('nb_weight', { grams: grams, device: 'home' }, nowISO());
            if (!ev.id) {
              c.setErr('当前账号是只读成员或尚未登录，记录没有保存。');
              return;
            }
            q.close();
            toastSaved('宝宝体重 · ' + grams + ' g', ev.id);
          })
        }
      >
        {c.busy ? '保存中…' : c.err ? '重试保存' : '保存'}
      </button>
      {c.err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{c.err}</span>
        </div>
      ) : null}
      <div className="note">
        <Icon name="info" />
        <span>同一台秤、同一时间称更准；这里只记宝宝体重，和妈妈的体重记录分开。</span>
      </div>
    </div>
  );
}
