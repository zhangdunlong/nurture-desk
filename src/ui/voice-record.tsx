/**
 * 语音记录入口与面板：
 *  - VoiceRecordButton：首页 / 记录页快捷记录区下面的整行入口；
 *  - VoiceRecordSheet：点麦克风说一句（或直接打字）→ 解析成一条或多条记录 → 核对勾选 → 保存。
 *
 * 两条收尾路径：
 *  - 说话识别完：解析出的每一条都能直接保存 → 自动落库、收起面板并跳到时间轴（只开始计时则回首页）；
 *    只要有一条需要人工补全（没听懂、大便没说颜色、当前阶段用不到）→ 不自动保存，停在面板里
 *    把预览和原因摆出来，由用户改字或去对应面板补。
 *  - 直接打字：仍按「先出预览、再点保存」，避免打字过程中的半句话被当成记录写进去。
 * 保存仍走快捷面板同一套 addEvent / build 函数，只读成员和游客同样会看到「没有保存」的说明。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuickRecord } from './quick-record';
import { Sheet } from './components';
import { Icon } from './icons';
import { toast, toastSaved } from './toast';
import { nowISO } from '../lib/date';
import { SLEEP_LABEL } from '../lib/nb/core';
import type { HomePhaseKind } from '../lib/home/phase';
import { intentAllowed, parseVoiceText, type VoiceIntent } from '../lib/voice-record/parse';
import { canAutoCommit, pathAfterVoiceSave } from '../lib/voice-record/flow';
import { applyVoiceIntent, type VoiceApplyCtx, type VoiceApplyOutcome } from '../lib/voice-record/apply';
import {
  NO_SPEECH_MSG,
  openMicSettings,
  speechStatus,
  startSpeech,
  warmupSpeech,
  type SpeechHandle,
  type SpeechStatus,
} from '../data/speech';

interface VoiceRow {
  i: number;
  intent: VoiceIntent;
  label: string;
  /** 非空表示这条现在不能保存，文字说明原因 */
  blocked: string;
}

export function VoiceRecordButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="voice-entry" type="button" data-voice-entry="1" onClick={() => setOpen(true)}>
        <span className="voice-entry__ico">
          <Icon name="mic" size={18} />
        </span>
        <span className="voice-entry__copy">
          <b>语音记一条</b>
          <small>腾不出手时说一句：「左边喂了十分钟，换了尿布」</small>
        </span>
        <Icon name="chevron" size={16} />
      </button>
      <VoiceRecordSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

const EXAMPLES =
  '可以这样说：「左边喂了十分钟，右边八分钟」「瓶喂九十毫升」「尿了」「拉了金黄大便」「睡了半小时」「宝宝醒了」「体温 36 度 8」「宝宝体重三千二百克」「体重六十公斤」「血压 120 比 80」「胎动三次」「宫缩开始」「宫缩结束」「恶露淡粉色，量少」「心情不错」。';

/** 解析结果 → 预览行（哪些能存、哪些要先补信息）。纯函数：手打字与刚识别完的自动保存共用同一套口径。 */
function buildVoiceRows(
  parsed: ReturnType<typeof parseVoiceText>,
  phaseKind: HomePhaseKind,
  sleepRunning: boolean,
  contractionRunning: boolean
): VoiceRow[] {
  const out: VoiceRow[] = [];
  for (let i = 0; i < parsed.intents.length; i++) {
    const intent = parsed.intents[i];
    let label = intent.label;
    let blocked = '';
    if (!intentAllowed(intent.kind, phaseKind)) {
      blocked = '当前阶段用不到这一条，不会保存。';
    } else if (intent.kind === 'sleep') {
      if (intent.action === 'start' && sleepRunning) blocked = '已经有一段睡眠在计时了，先结束它再开始新的。';
      if (intent.action === 'stop' && !sleepRunning) blocked = '现在没有在计时的睡眠；睡完了可以补记时长，如「睡了半小时」。';
      if (intent.action === 'stop' && sleepRunning) label = '睡醒了 · 结束正在计时的睡眠';
      if (intent.action === 'start') label = SLEEP_LABEL[intent.sleepKind] + ' · 开始计时';
    } else if (intent.kind === 'contraction') {
      if (intent.action === 'start' && contractionRunning) blocked = '已经在计宫缩了，说「宫缩结束」来收尾。';
      if (intent.action === 'stop' && !contractionRunning) blocked = '现在没有在计时的宫缩，说「宫缩开始」来开始计时。';
      if (intent.action === 'toggle') {
        label = contractionRunning ? '宫缩 · 结束并保存这次计时' : '宫缩 · 开始计时';
      }
      if (intent.action === 'stop' && contractionRunning) label = '宫缩 · 结束并保存这次计时';
    } else if (intent.kind === 'diaper' && intent.diaper === 'stool' && !intent.color) {
      blocked = '大便颜色没说，这条请到「尿便」面板里选颜色再记。';
    }
    out.push({ i: i, intent: intent, label: label, blocked: blocked });
  }
  return out;
}

function VoiceRecordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const q = useQuickRecord();
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState<SpeechStatus | null>(null);
  const [needSettings, setNeedSettings] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Record<number, { label: string; evId: string }>>({});
  const [skip, setSkip] = useState<Record<number, boolean>>({});
  const handleRef = useRef<SpeechHandle | null>(null);
  const aliveRef = useRef(true);

  const stopHandle = useCallback(function (mode: 'stop' | 'cancel') {
    const h = handleRef.current;
    handleRef.current = null;
    if (!h) return;
    if (mode === 'stop') void h.stop();
    else void h.cancel();
  }, []);

  useEffect(
    function () {
      aliveRef.current = true;
      return function () {
        aliveRef.current = false;
        stopHandle('cancel');
      };
    },
    [stopHandle]
  );

  useEffect(
    function () {
      if (open) {
        setText('');
        setErr('');
        setDone({});
        setSkip({});
        setBusy(false);
        setListening(false);
        setPreparing(false);
        setStatus(null);
        setNeedSettings(false);
        let alive = true;
        function refresh() {
          speechStatus().then(function (s) {
            if (!alive) return;
            setStatus(s);
            // 去系统设置里把麦克风打开后回来：旧的权限提示要自动消失
            if (s.permission === 'granted') setNeedSettings(false);
          });
        }
        refresh();
        // Android：面板一打开就预热离线模型，点麦克风时不用等解包
        warmupSpeech();
        function onVisible() {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') refresh();
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
        return function () {
          alive = false;
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
          stopHandle('cancel');
        };
      }
      stopHandle('cancel');
      setListening(false);
      setPreparing(false);
    },
    [open, stopHandle]
  );

  const parsed = useMemo(function () {
    return parseVoiceText(text);
  }, [text]);

  const rows = useMemo<VoiceRow[]>(
    function () {
      return buildVoiceRows(
        parsed,
        q.phaseKind,
        Boolean(q.draft.sleep && q.draft.sleep.startAt),
        typeof q.draft.contraction === 'number'
      );
    },
    [parsed, q.phaseKind, q.draft.sleep, q.draft.contraction]
  );

  const pickable = rows.filter(function (r) {
    return !r.blocked && !skip[r.i] && !done[r.i];
  });

  async function toggleListen() {
    if (listening) {
      stopHandle('stop');
      setListening(false);
      return;
    }
    if (preparing) return;
    setErr('');
    if (status && status.engine === 'none') {
      setErr(NO_SPEECH_MSG);
      return;
    }
    if (status && status.permission === 'blocked') {
      setNeedSettings(true);
      return;
    }
    let failed = false;
    setPreparing(true);
    try {
      const h = await startSpeech({
        onPartial: function (t) {
          if (!aliveRef.current) return;
          setText(t);
          setDone({});
          setSkip({});
        },
        onResult: function (t) {
          failed = true;
          if (!aliveRef.current) return;
          setListening(false);
          setText(t);
          setDone({});
          setSkip({});
          handleRef.current = null;
          // 识别完直接走自动记录 + 自动跳转；有需要人工补全的行时会停在面板里不落库
          if (t.trim()) void commit(t, true);
        },
        onError: function (m) {
          failed = true;
          if (!aliveRef.current) return;
          setListening(false);
          handleRef.current = null;
          if (m) setErr(m);
        },
        onEnd: function () {
          if (!aliveRef.current) return;
          setListening(false);
          if (handleRef.current) handleRef.current = null;
        },
      });
      if (!aliveRef.current) {
        void h.cancel();
        return;
      }
      if (failed) {
        void h.cancel();
        return;
      }
      handleRef.current = h;
      setNeedSettings(false);
      setListening(true);
    } catch (e) {
      const code =
        e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string'
          ? (e as { code: string }).code
          : '';
      const m =
        e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string'
          ? (e as { message: string }).message
          : '';
      if (code === 'permission_denied' || code === 'permission_blocked') {
        // 权限被拒：不显示一段报错文字就完了，直接给「去系统设置开启麦克风」的入口
        setNeedSettings(true);
        speechStatus().then(function (s) {
          if (aliveRef.current) setStatus(s);
        });
      } else {
        setErr(m || '语音识别启动失败，请直接打字或用输入法语音输入。');
      }
      setListening(false);
    } finally {
      if (aliveRef.current) setPreparing(false);
    }
  }

  /**
   * 保存一句话解析出的记录。
   *  - auto=true（识别结果刚回来）：用最新文本重新解析，能全部直接落库才保存；有一行需要人工补全
   *    就什么都不写，留在面板里让用户看到预览与原因；
   *  - auto=false（手点保存）：跳过用户取消勾选的、已保存的行。
   * 收尾时收起面板，并按结果跳转：有记录落库 → 时间轴看刚记的那几条；只开始计时 → 首页（计时条在首页）。
   */
  async function commit(sourceText: string, auto: boolean) {
    if (busy) return;
    const src = sourceText.trim();
    if (!src) return;
    const curRows = buildVoiceRows(
      parseVoiceText(src),
      q.phaseKind,
      Boolean(q.draft.sleep && q.draft.sleep.startAt),
      typeof q.draft.contraction === 'number'
    );
    if (!curRows.length) return;
    if (auto && !canAutoCommit(curRows)) return;
    const todo = curRows.filter(function (r) {
      return !r.blocked && (auto ? true : !skip[r.i] && !done[r.i]);
    });
    if (!todo.length) return;
    setBusy(true);
    setErr('');
    const ctx: VoiceApplyCtx = {
      nowMs: Date.now(),
      today: q.todayDate,
      contractionStartMs: typeof q.draft.contraction === 'number' ? q.draft.contraction : null,
      sleepStartAt: q.draft.sleep && q.draft.sleep.startAt ? q.draft.sleep.startAt : null,
      sleepKind: q.draft.sleep ? q.draft.sleep.kind : undefined,
    };
    const nextDone: Record<number, { label: string; evId: string }> = auto ? {} : Object.assign({}, done);
    const errs: string[] = [];
    const savedMsgs: Array<{ label: string; evId: string }> = [];
    for (let k = 0; k < todo.length; k++) {
      const r = todo[k];
      let out: VoiceApplyOutcome;
      try {
        out = await applyVoiceIntent(r.intent, ctx);
      } catch (e) {
        out = { status: 'error', kind: r.intent.kind, label: r.label, error: '保存没有成功，请再试一次。' };
      }
      if (out.status === 'saved') {
        nextDone[r.i] = { label: out.label, evId: out.evId };
        savedMsgs.push({ label: out.label, evId: out.evId });
        if (out.clearContraction) {
          q.patchDraft({ contraction: null });
          ctx.contractionStartMs = null;
        }
        if (out.clearSleep) {
          q.patchDraft({ sleep: null });
          ctx.sleepStartAt = null;
        }
      } else if (out.status === 'started') {
        nextDone[r.i] = { label: out.label, evId: '' };
        savedMsgs.push({ label: out.label, evId: '' });
        if (out.kind === 'contraction') {
          q.patchDraft({ contraction: ctx.nowMs });
          ctx.contractionStartMs = ctx.nowMs;
        } else {
          const kind = out.sleepKind || 'nap';
          q.patchDraft({ sleep: { startAt: nowISO(ctx.nowMs), kind: kind } });
          ctx.sleepStartAt = nowISO(ctx.nowMs);
          ctx.sleepKind = kind;
        }
      } else {
        errs.push(out.error);
      }
    }
    if (!aliveRef.current) return;
    setDone(nextDone);
    setBusy(false);
    if (errs.length) {
      setErr(errs.join(' '));
      return;
    }
    const labels = savedMsgs.map(function (m) {
      return m.label;
    });
    const allDone = curRows.every(function (r) {
      return Boolean(r.blocked) || auto || Boolean(skip[r.i]) || Boolean(nextDone[r.i]);
    });
    if (!allDone) return;
    stopHandle('cancel');
    onClose();
    if (savedMsgs.length === 1 && savedMsgs[0].evId) {
      toastSaved(savedMsgs[0].label, savedMsgs[0].evId);
    } else if (savedMsgs.length === 1) {
      toast(savedMsgs[0].label + '，可以在首页提示条里继续或结束');
    } else if (labels.length) {
      toast('已记录 ' + labels.length + ' 条：' + labels.join('、'));
    }
    q.go(
      pathAfterVoiceSave(
        savedMsgs.some(function (m) {
          return Boolean(m.evId);
        })
      )
    );
  }

  function save() {
    if (busy || !pickable.length) return Promise.resolve();
    return commit(text, false);
  }

  function onTextChange(v: string) {
    setText(v);
    setDone({});
    setSkip({});
    setErr('');
  }

  function close() {
    stopHandle('cancel');
    setListening(false);
    onClose();
  }

  const canSave = pickable.length > 0;

  return (
    <Sheet open={open} title="语音记一条" onClose={close} tall>
      <div className="voice-panel" data-voice-panel="1">
        {status && status.engine === 'none' ? (
          <div className="note voice-noengine" data-voice-noengine="1" role="status">
            <Icon name="info" />
            <span>{NO_SPEECH_MSG}</span>
          </div>
        ) : (
          <button
            className={'voice-mic' + (listening ? ' voice-mic--on' : '') + (preparing ? ' voice-mic--busy' : '')}
            type="button"
            data-voice-mic="1"
            aria-pressed={listening}
            aria-busy={preparing}
            onClick={toggleListen}
          >
            <span className="voice-mic__ico">
              <Icon name="mic" size={26} />
            </span>
            <span className="voice-mic__text">
              {listening ? '正在听… 说完点一下' : preparing ? '正在准备语音…' : '点一下，开始说'}
            </span>
          </button>
        )}

        {needSettings || (status && status.permission === 'blocked') ? (
          <div className="note note--warn voice-perm" data-voice-perm="1">
            <Icon name="alert" />
            <div className="voice-perm__body">
              <span>
                没有麦克风权限，语音记录用不了。可以再点一次麦克风重新授权；如果不再弹授权框，就点下面的按钮去系统设置，在「应用权限」里把麦克风设为允许，再回来。
              </span>
              <button
                type="button"
                className="btn btn--ghost voice-perm__btn"
                data-voice-settings="1"
                onClick={() => {
                  void openMicSettings();
                }}
              >
                去系统设置开启麦克风
              </button>
            </div>
          </div>
        ) : null}

        {!listening && !preparing && !(status && status.engine === 'none') ? (
          <div className="small muted voice-auto-hint" data-voice-auto-hint="1">
            说完会自动记下来并跳到时间轴；有听不准的会留在这里让你核对。
          </div>
        ) : null}
        {listening ? (
          <div className="voice-live small muted" role="status">
            说完可以点上面的按钮收尾，也可以停一下等它自己结束。
          </div>
        ) : null}
        {preparing && status && status.shell === 'android' ? (
          <div className="voice-live small muted" role="status" data-voice-preparing="1">
            第一次用会先在这台手机上准备离线语音，等一两秒就好。
          </div>
        ) : null}

        <div className="field">
          <label className="field__label" htmlFor="voice-text">
            听到的话（可以直接改字）
          </label>
          <textarea
            id="voice-text"
            className="input voice-text"
            rows={3}
            value={text}
            placeholder="例：左边喂了十分钟，右边八分钟，换了尿布"
            onChange={(e) => onTextChange(e.target.value)}
          />
        </div>

        <div className="voice-examples small muted">{EXAMPLES}</div>

        {text.trim() && !rows.length ? (
          <div className="note note--warn" data-voice-empty="1">
            <Icon name="info" />
            <span>没听懂这句话。换一种说法，或者直接点下面的快捷记录面板。</span>
          </div>
        ) : null}

        {rows.length ? (
          <div className="voice-list" data-voice-list="1">
            {rows.map(function (r) {
              const isDone = Boolean(done[r.i]);
              const off = Boolean(r.blocked) || Boolean(skip[r.i]);
              return (
                <label
                  key={r.i}
                  className={'voice-row' + (off ? ' voice-row--off' : '') + (isDone ? ' voice-row--done' : '')}
                  data-voice-row={r.intent.kind}
                >
                  <input
                    type="checkbox"
                    checked={!off}
                    disabled={Boolean(r.blocked) || busy || isDone}
                    onChange={() =>
                      setSkip(function (cur) {
                        const next = Object.assign({}, cur);
                        if (next[r.i]) delete next[r.i];
                        else next[r.i] = true;
                        return next;
                      })
                    }
                  />
                  <span className="voice-row__body">
                    <b>{isDone ? done[r.i].label + ' · 已保存' : r.label}</b>
                    {r.blocked ? <small>{r.blocked}</small> : null}
                  </span>
                  {isDone ? (
                    <span className="voice-row__ok" aria-hidden="true">
                      <Icon name="check" size={16} />
                    </span>
                  ) : null}
                </label>
              );
            })}
          </div>
        ) : null}

        {err ? (
          <div className="note note--danger" role="alert" data-voice-err="1">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}

        <button
          className="btn btn--primary btn--block voice-save"
          type="button"
          data-voice-save="1"
          disabled={!canSave || busy}
          onClick={() => {
            void save();
          }}
        >
          {busy ? '保存中…' : canSave ? '保存这 ' + pickable.length + ' 条' : '先说一句，或在下面打字'}
        </button>

        <div className="small muted">
          {status && status.engine === 'android-offline'
            ? '语音在这台手机上离线转成文字，不联网、不保存录音；保存前请核对上面每一条，不对就取消勾选或改字。'
            : status && status.shell === 'web'
              ? '识别在浏览器里完成，本应用不保存录音；保存前请核对上面每一条，不对就取消勾选或改字。'
              : '录音只交给系统语音识别转成文字，本应用不保存录音；保存前请核对上面每一条，不对就取消勾选或改字。'}
        </div>
      </div>
    </Sheet>
  );
}
