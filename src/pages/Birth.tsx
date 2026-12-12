import { useMemo, useState } from 'react';
import { addEvent, eventsOf, updateProfile, useApp } from '../data/store';
import {
  BIRTH_TABS,
  Disclaimer,
  EvidenceBadge,
  SectionHead,
  Sheet,
  SourceChip,
  SubTabs,
  TopBar,
} from '../ui/components';
import { Icon } from '../ui/icons';
import { Stepper } from '../ui/stepper';
import { fmtDot } from '../lib/date';
import {
  BIRTH_FACTS,
  BIRTH_MYTHS,
  BIRTH_SIGNALS,
  CHECK_ITEMS,
  DELIVERY_LABEL,
  LABOR_SIGNALS,
  LOCHIA_AMOUNT_LABEL,
  LOCHIA_LABEL,
  MOOD_LABEL,
  PERINEUM_LABEL,
  PUERPERIUM_DAYS,
  STAGE_HINT,
  birthReminders,
  daysToPuerperiumEnd,
  evalBirthFlags,
  lochiaStage,
  lochiaTrend,
  postpartumDay,
  type DeliveryMode,
  type LochiaAmount,
  type LochiaColor,
  type MoodLevel,
} from '../lib/birth/core';

/* ---------------- 数据派生 ---------------- */

function useBirth() {
  const s = useApp();
  const delivery = s.profile.birth;

  const lochias = useMemo(function () {
    return eventsOf('birth_lochia').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return { id: e.id, at: e.at, color: (p.color || 'red') as LochiaColor, amount: (p.amount || 'normal') as LochiaAmount };
    });
  }, [s.events]);

  const vitals = useMemo(function () {
    return eventsOf('birth_vital').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return { id: e.id, at: e.at, tempC: Number(p.tempC) || 0 };
    });
  }, [s.events]);

  const moods = useMemo(function () {
    return eventsOf('birth_mood').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return { id: e.id, at: e.at, level: (Number(p.level) || 3) as MoodLevel };
    });
  }, [s.events]);

  const signals = useMemo(function () {
    return eventsOf('birth_signal').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return { id: e.id, at: e.at, ids: (p.ids as string[]) || [] };
    });
  }, [s.events]);

  const checks = useMemo(function () {
    return eventsOf('birth_check').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return { id: e.id, at: e.at, keys: (p.keys as string[]) || [] };
    });
  }, [s.events]);

  return { s: s, delivery: delivery, lochias: lochias, vitals: vitals, moods: moods, signals: signals, checks: checks };
}

function todayOf(items: { at: string }[], today: string): boolean {
  return items.slice().reverse().filter(function (x) {
    return x.at.slice(0, 10) === today;
  }).length > 0;
}

function lastOf<T extends { at: string }>(items: T[], today: string): T | null {
  const rows = items.filter(function (x) {
    return x.at.slice(0, 10) === today;
  });
  return rows.length ? rows[rows.length - 1] : null;
}

/* ---------------- 分娩记录表单 ---------------- */

function BirthForm({ onDone }: { onDone: () => void }) {
  const s = useApp();
  const cur = s.profile.birth;
  const [at, setAt] = useState(cur ? cur.at : s.today + 'T' + new Date().toTimeString().slice(0, 5));
  const [mode, setMode] = useState<DeliveryMode>(cur ? cur.mode : 'vaginal');
  const [weight, setWeight] = useState(cur && cur.babyWeightG ? String(cur.babyWeightG) : '');
  const [weeks, setWeeks] = useState(cur && typeof cur.gaWeeks === 'number' ? String(cur.gaWeeks) : '');
  const [loss, setLoss] = useState(cur && typeof cur.bloodLossMl === 'number' ? String(cur.bloodLossMl) : '');
  const [peri, setPeri] = useState(cur && cur.perineum ? cur.perineum : 'none');

  function save(): void {
    const w = Number(weight) || 0;
    const wk = Number(weeks);
    void updateProfile({
      birth: {
        at: at,
        mode: mode,
        babyWeightG: w || undefined,
        gaWeeks: isFinite(wk) && wk > 0 ? wk : undefined,
        gaDays: 0,
        bloodLossMl: Number(loss) || undefined,
        perineum: mode === 'vaginal' || mode === 'assisted' ? (peri as 'none' | 'grade1' | 'grade2' | 'episiotomy') : undefined,
      },
      // 同步给新生儿模块，避免出生信息二次录入
      nbBirth: {
        bornAt: at,
        birthWeightG: w,
        deliveryMode: mode === 'csection' ? 'csection' : 'vaginal',
        gestWeeks: isFinite(wk) && wk > 0 ? wk : undefined,
      },
    });
    onDone();
  }

  return (
    <div className="stack">
      <div className="field">
        <label className="field__label" htmlFor="birth-at">分娩时刻（产褥天数与喂养计时都从这里算）</label>
        <input id="birth-at" className="input" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
      </div>
      <div className="field">
        <div className="field__label">分娩方式</div>
        <div className="seg">
          <button type="button" className={'seg__btn' + (mode === 'vaginal' ? ' seg__btn--on' : '')} onClick={() => setMode('vaginal')}>
            顺产
          </button>
          <button type="button" className={'seg__btn' + (mode === 'csection' ? ' seg__btn--on' : '')} onClick={() => setMode('csection')}>
            剖宫产
          </button>
          <button type="button" className={'seg__btn' + (mode === 'assisted' ? ' seg__btn--on' : '')} onClick={() => setMode('assisted')}>
            产钳/吸引
          </button>
        </div>
      </div>
      {mode !== 'csection' ? (
        <div className="field">
          <div className="field__label">会阴情况（按出院记录填写）</div>
          <div className="chips chips--wrap">
            {(['none', 'grade1', 'grade2', 'episiotomy'] as const).map(function (k) {
              return (
                <button key={k} type="button" className={'chip' + (peri === k ? ' chip--on' : '')} onClick={() => setPeri(k)}>
                  {PERINEUM_LABEL[k]}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <div className="field">
        <div className="field__label">出生体重（g）</div>
        {/* 步长 50 而不是 100：3300 和 3350 都常见，跳到 100 会一步跨过去 */}
        <Stepper
          value={weight}
          onChange={setWeight}
          label="出生体重"
          unit="克"
          start={3300}
          step={50}
          min={500}
          max={6000}
          hint="如 3300"
        />
      </div>
      <div className="field">
        <div className="field__label">分娩孕周（周，按出院记录）</div>
        <Stepper
          value={weeks}
          onChange={setWeeks}
          label="分娩孕周"
          unit="周"
          start={39}
          step={1}
          min={20}
          max={45}
          hint="如 39"
        />
      </div>
      <div className="field">
        <div className="field__label">产房记录出血量（ml，可选）</div>
        <input className="input input--num" inputMode="numeric" value={loss} onChange={(e) => setLoss(e.target.value)} placeholder="如 200" />
      </div>
      <div className="note">
        <Icon name="info" />
        <span>这里只做记录。出血量、裂伤程度以产房与出院记录为准，不要凭感觉修改。</span>
      </div>
      <button className="btn btn--primary btn--block" type="button" onClick={save}>
        保存分娩记录
      </button>
    </div>
  );
}

/* ---------------- 今日 ---------------- */

export function BirthToday({ go }: { go: (p: string) => void }) {
  const n = useBirth();
  const [open, setOpen] = useState(false);
  const delivery = n.delivery;

  if (!delivery) {
    return (
      <div className="page">
        <SubTabs items={BIRTH_TABS} label="分娩产褥导航" />
        <TopBar eyebrow="分娩与产褥 · 0–42 天" title="先记录分娩" />
        <div className="card">
          <SectionHead title="1 分钟录入" sub="产褥天数、恢复清单与所有提醒都从这里算" />
          <BirthForm onDone={() => setOpen(false)} />
        </div>
        <div className="card mt3">
          <SectionHead title="还没生？先看入院信号" sub="孕晚期随时可能用上" />
          <button className="btn btn--ghost btn--block" type="button" onClick={() => go('/birth/signals')}>
            <Icon name="alert" size={16} /> 打开入院信号卡
          </button>
        </div>
        <Disclaimer />
      </div>
    );
  }

  const today = n.s.today;
  const day = postpartumDay(delivery.at, today);
  const left = daysToPuerperiumEnd(delivery.at, today);
  const stage = lochiaStage(day);
  const lastLochia = lastOf(n.lochias, today);
  const lastVital = lastOf(n.vitals, today);
  const lastMood = lastOf(n.moods, today);
  const todaySignals = lastOf(n.signals, today);
  const todayCheck = lastOf(n.checks, today);
  const doneKeys = todayCheck ? todayCheck.keys : [];
  const trend = lochiaTrend(n.lochias);
  const flags = evalBirthFlags({
    deliveryAt: delivery.at,
    mode: delivery.mode,
    amount: lastLochia ? lastLochia.amount : undefined,
    tempC: lastVital ? lastVital.tempC : undefined,
    mood: lastMood ? lastMood.level : undefined,
    signals: todaySignals ? todaySignals.ids : [],
  });
  const rm = birthReminders({
    day: day,
    mode: delivery.mode,
    peeDone: doneKeys.indexOf('pee') >= 0,
    woundChecked: doneKeys.indexOf('wound') >= 0,
    moodLogged: todayOf(n.moods, today),
    tempLogged: todayOf(n.vitals, today),
  });
  const pct = Math.min(100, Math.round(((day + 1) / PUERPERIUM_DAYS) * 100));

  return (
    <div className="page">
      <SubTabs items={BIRTH_TABS} label="分娩产褥导航" />
      <TopBar eyebrow={'分娩与产褥 · ' + DELIVERY_LABEL[delivery.mode]} title={'产后第 ' + (day + 1) + ' 天'} action="改记录" icon="settings" onAction={() => setOpen(true)} />

      {flags.level >= 2 ? (
        <div className="redbanner">
          <Icon name="alert" />
          <span>
            需要处理 {flags.hits.length} 条：{flags.hits[0].label}
            {flags.hits.length > 1 ? ' 等' : ''}
          </span>
        </div>
      ) : null}

      <div className="card birth-hero">
        <div className="birth-hero__top">
          <div>
            <div className="birth-hero__num">{day}</div>
            <div className="birth-hero__unit">天 / 共 {PUERPERIUM_DAYS} 天</div>
          </div>
          <div className="birth-hero__side">
            <div className="birth-hero__label">距产褥期结束</div>
            <div className="birth-hero__val">{left >= 0 ? left + ' 天' : '已结束'}</div>
          </div>
        </div>
        <div className="birth-hero__bar">
          <div className="birth-hero__fill" style={{ width: pct + '%' }} />
        </div>
        <div className="birth-hero__meta">
          <span>分娩 {fmtDot(delivery.at.slice(0, 10))}</span>
          {delivery.babyWeightG ? <span>出生 {delivery.babyWeightG} g</span> : null}
          {typeof delivery.gaWeeks === 'number' ? <span>孕 {delivery.gaWeeks} 周</span> : null}
          {delivery.mode !== 'csection' && delivery.perineum ? <span>{PERINEUM_LABEL[delivery.perineum]}</span> : null}
        </div>
      </div>

      <div className="section">
        <div className="tiles">
          <div className="tile">
            <div className="tile__label">今日恶露</div>
            <div className="tile__value" style={{ fontSize: 16 }}>
              {lastLochia ? LOCHIA_LABEL[lastLochia.color] : '未记录'}
            </div>
            <div className="tile__sub">{lastLochia ? LOCHIA_AMOUNT_LABEL[lastLochia.amount].split('（')[0] : STAGE_HINT[stage].slice(0, 8) + '…'}</div>
          </div>
          <div className="tile">
            <div className="tile__label">体温</div>
            <div className="tile__value">
              {lastVital ? lastVital.tempC : '—'}
              <span className="tile__unit">℃</span>
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">情绪</div>
            <div className="tile__value" style={{ fontSize: 16 }}>
              {lastMood ? MOOD_LABEL[lastMood.level] : '未记录'}
            </div>
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="今日待办" sub="按产褥天数自动出现" />
        <div className="card card--flush">
          {rm.map(function (r) {
            return (
              <div className="row" key={r.id}>
                <span className="row__icon">
                  <Icon name={r.done ? 'check' : r.level === 'due' ? 'bell' : 'clock'} size={18} />
                </span>
                <span className="row__body">
                  <span className="row__title">
                    {r.label}
                    {r.done ? <span className="badge badge--ok">已完成</span> : null}
                  </span>
                  <span className="row__sub">{r.sub}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="今天恢复得怎样" sub="点一下勾选，进度只存本机" action="去记录" onAction={() => go('/birth/log')} />
        <div className="card">
          <div className="birth-checks">
            {CHECK_ITEMS.map(function (c) {
              const on = doneKeys.indexOf(c.key) >= 0;
              return (
                <button
                  key={c.key}
                  type="button"
                  className={'birth-check' + (on ? ' birth-check--on' : '')}
                  onClick={() => {
                    const next = on
                      ? doneKeys.filter(function (k) {
                          return k !== c.key;
                        })
                      : doneKeys.concat([c.key]);
                    void addEvent('birth_check', { keys: next }, today);
                  }}
                >
                  <span className="birth-check__box">{on ? <Icon name="check" size={13} /> : null}</span>
                  <span className="birth-check__text">
                    <span className="birth-check__label">{c.label}</span>
                    <span className="birth-check__why">{c.why}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="kcard__foot">
            <SourceChip sourceId="WHO-PNC-2022" locator="Postnatal care contact schedule" reviewedAt="2026-12-06" />
          </div>
        </div>
      </div>

      {trend.worse ? (
        <div className="note note--danger">
          <Icon name="alert" />
          <span>{trend.note}</span>
        </div>
      ) : null}

      <div className="section">
        <SectionHead title="恶露怎么走" sub={STAGE_HINT[stage]} action="打卡" onAction={() => go('/birth/log')} />
        <div className="card">
          <div className="birth-lochia">
            {(['red', 'brown', 'pink', 'white'] as LochiaColor[]).map(function (c) {
              return (
                <span className={'birth-lochia__dot birth-lochia__dot--' + c} key={c}>
                  <i />
                  <span>{LOCHIA_LABEL[c]}</span>
                </span>
              );
            })}
          </div>
          <div className="note">
            <Icon name="info" />
            <span>看趋势而不是看单日：颜色由深转浅、量逐渐减少是正常方向；突然变深变多、有臭味或伴发热要当天联系产科。</span>
          </div>
        </div>
      </div>

      <Disclaimer />

      <Sheet open={open} title="分娩记录" onClose={() => setOpen(false)}>
        <BirthForm onDone={() => setOpen(false)} />
      </Sheet>
    </div>
  );
}

/* ---------------- 记录 ---------------- */

export function BirthLog() {
  const n = useBirth();
  const delivery = n.delivery;
  const today = n.s.today;
  const [color, setColor] = useState<LochiaColor>('red');
  const [amount, setAmount] = useState<LochiaAmount>('normal');
  const [temp, setTemp] = useState('');
  const [mood, setMood] = useState<MoodLevel>(3);
  const [picked, setPicked] = useState<string[]>([]);
  const [saved, setSaved] = useState('');

  if (!delivery) {
    return (
      <div className="page">
        <SubTabs items={BIRTH_TABS} label="分娩产褥导航" />
        <TopBar eyebrow="分娩与产褥 · 0–42 天" title="先记录分娩" />
        <div className="card">
          <BirthForm onDone={() => setSaved('')} />
        </div>
        <Disclaimer />
      </div>
    );
  }

  const day = postpartumDay(delivery.at, today);
  const flags = evalBirthFlags({
    deliveryAt: delivery.at,
    mode: delivery.mode,
    amount: amount,
    tempC: Number(temp) || undefined,
    mood: mood,
    signals: picked,
  });

  return (
    <div className="page">
      <SubTabs items={BIRTH_TABS} label="分娩产褥导航" />
      <TopBar eyebrow={'产后第 ' + (day + 1) + ' 天'} title="今天的记录" />

      {flags.level >= 2 ? (
        <div className="card birth-flag">
          <div className="birth-flag__title">
            <Icon name="alert" />
            <span>以下情况不要在家等</span>
          </div>
          {flags.hits.map(function (h) {
            return (
              <div className="birth-flag__item" key={h.id}>
                <span className="birth-flag__label">{h.label}</span>
                <span className="birth-flag__act">{h.action}</span>
                <span className="birth-flag__why">{h.why}</span>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="section">
        <SectionHead title="恶露" sub={STAGE_HINT[lochiaStage(day)]} />
        <div className="card">
          <div className="field__label">颜色</div>
          <div className="chips chips--wrap">
            {(['red', 'brown', 'pink', 'white'] as LochiaColor[]).map(function (c) {
              return (
                <button key={c} type="button" className={'chip' + (color === c ? ' chip--on' : '')} onClick={() => setColor(c)}>
                  {LOCHIA_LABEL[c]}
                </button>
              );
            })}
          </div>
          <div className="field__label mt3">量</div>
          <div className="chips chips--wrap">
            {(['spot', 'normal', 'heavy', 'soaked'] as LochiaAmount[]).map(function (a) {
              return (
                <button key={a} type="button" className={'chip' + (amount === a ? ' chip--on' : '')} onClick={() => setAmount(a)}>
                  {LOCHIA_AMOUNT_LABEL[a]}
                </button>
              );
            })}
          </div>
          <button
            className="btn btn--primary btn--block mt3"
            type="button"
            onClick={() => {
              void addEvent('birth_lochia', { color: color, amount: amount }, today);
              setSaved('已记录恶露');
            }}
          >
            保存恶露记录
          </button>
        </div>
      </div>

      <div className="section">
        <SectionHead title="体温与情绪" sub="发热是感染最早的信号之一" />
        <div className="card">
          <div className="field">
            <div className="field__label">体温（℃）</div>
            <input className="input input--num" inputMode="decimal" value={temp} onChange={(e) => setTemp(e.target.value)} placeholder="如 37.2" />
          </div>
          <div className="field__label mt3">今天的心情</div>
          <div className="chips chips--wrap">
            {([1, 2, 3, 4, 5] as MoodLevel[]).map(function (m) {
              return (
                <button key={m} type="button" className={'chip' + (mood === m ? ' chip--on' : '')} onClick={() => setMood(m)}>
                  {MOOD_LABEL[m]}
                </button>
              );
            })}
          </div>
          <button
            className="btn btn--primary btn--block mt3"
            type="button"
            onClick={() => {
              if (Number(temp)) void addEvent('birth_vital', { tempC: Number(temp) }, today);
              void addEvent('birth_mood', { level: mood }, today);
              setSaved('已记录体温与情绪');
            }}
          >
            保存体征
          </button>
        </div>
      </div>

      <div className="section">
        <SectionHead title="有没有这些情况" sub="勾选即给去向建议，可多选" />
        <div className="card">
          <div className="chips chips--wrap">
            {BIRTH_SIGNALS.map(function (s2) {
              const on = picked.indexOf(s2.id) >= 0;
              return (
                <button
                  key={s2.id}
                  type="button"
                  className={'chip' + (on ? ' chip--on' : '')}
                  onClick={() => setPicked(on ? picked.filter(function (x) { return x !== s2.id; }) : picked.concat([s2.id]))}
                >
                  {s2.label}
                </button>
              );
            })}
          </div>
          <button
            className="btn btn--ghost btn--block mt3"
            type="button"
            onClick={() => {
              void addEvent('birth_signal', { ids: picked }, today);
              setSaved('已保存今日异常勾选');
            }}
          >
            保存勾选
          </button>
        </div>
      </div>

      {saved ? (
        <div className="note">
          <Icon name="check" />
          <span>{saved}</span>
        </div>
      ) : null}

      <Disclaimer />
    </div>
  );
}

/* ---------------- 入院信号 ---------------- */

export function BirthSignals() {
  return (
    <div className="page">
      <SubTabs items={BIRTH_TABS} label="分娩产褥导航" />
      <TopBar eyebrow="孕晚期 · 随时可能用上" title="什么时候去医院" />

      <div className="note">
        <Icon name="info" />
        <span>这些是「该动身」的判断，不是诊断。已破水或出血多时不要在家等规律宫缩，直接去医院。</span>
      </div>

      {LABOR_SIGNALS.map(function (s2) {
        return (
          <div className="card mt3" key={s2.id}>
            <div className="kcard__top">
              <div className="kcard__title">{s2.label}</div>
              <EvidenceBadge evidence={s2.evidence} />
            </div>
            <div className="kcard__body">{s2.detail}</div>
          </div>
        );
      })}

      <div className="card mt3">
        <div className="kcard__top">
          <div className="kcard__title">待产包与证件</div>
        </div>
        <div className="kcard__body">
          身份证、母子健康手册、产检本、医保卡、入院押金方式、换洗衣物与拖鞋、充电器与充电宝、水杯与吸管、一次性护理垫。
          以建档医院给的清单为准，不用照搬网络版本。
        </div>
        <div className="kcard__foot">
          <SourceChip sourceId="WHO-PNC-2022" locator="Intrapartum and immediate postnatal care" reviewedAt="2026-12-06" />
        </div>
      </div>

      <Disclaimer />
    </div>
  );
}

/* ---------------- 依据与红线 ---------------- */

export function BirthKnow() {
  return (
    <div className="page">
      <SubTabs items={BIRTH_TABS} label="分娩产褥导航" />
      <TopBar eyebrow="依据与红线" title="为什么这么做" />

      <div className="section">
        <SectionHead title="就医红线" sub="出现任意一条，按动作执行" />
        <div className="card card--flush">
          {BIRTH_SIGNALS.map(function (s2) {
            return (
              <div className="row" key={s2.id}>
                <span className="row__icon">
                  <Icon name="alert" size={18} />
                </span>
                <span className="row__body">
                  <span className="row__title">
                    {s2.label}
                    <span className={'badge ' + (s2.level === 3 ? 'badge--danger' : 'badge--warn')}>{s2.action}</span>
                  </span>
                  <span className="row__sub">{s2.why}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="为什么这样做" sub="每条带证据等级与来源" />
        {BIRTH_FACTS.map(function (f) {
          return (
            <div className="card mt3" key={f.id}>
              <div className="kcard__top">
                <div className="kcard__title">{f.q}</div>
                <EvidenceBadge evidence={f.evidence} />
              </div>
              <div className="kcard__body">{f.a}</div>
              <div className="note">
                <Icon name="info" />
                <span>{f.why}</span>
              </div>
              <div className="kcard__foot">
                <SourceChip sourceId={f.sourceId} locator={f.locator} reviewedAt="2026-12-06" />
              </div>
            </div>
          );
        })}
      </div>

      <div className="section">
        <SectionHead title="误区 vs 事实" sub={'月子里最常见的 ' + BIRTH_MYTHS.length + ' 个说法'} />
        {BIRTH_MYTHS.map(function (m) {
          return (
            <div className="card mt3" key={m.id}>
              <div className="kcard__top">
                <div className="kcard__title">说法：{m.myth}</div>
                <EvidenceBadge evidence={m.evidence} />
              </div>
              <div className="kcard__body">事实：{m.fact}</div>
              {m.sourceId ? (
                <div className="kcard__foot">
                  <SourceChip sourceId={m.sourceId} locator={m.locator} reviewedAt="2026-12-06" />
                </div>
              ) : (
                <div className="nm-notes">这一条属于生活常识层面的判断，没有单一指南原文可引。</div>
              )}
            </div>
          );
        })}
      </div>

      <Disclaimer />
    </div>
  );
}
