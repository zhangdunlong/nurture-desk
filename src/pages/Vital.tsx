import { useState } from 'react';
import { addEvent, deleteEvent, eventsOf, updateProfile, useApp } from '../data/store';
import { SectionHead, Sheet, SourceChip, UndoBtn } from '../ui/components';
import { Icon } from '../ui/icons';
import { toastSaved } from '../ui/toast';
import { LineChart } from '../ui/Chart';
import { fmtCN } from '../lib/date';
import { gestationOf } from '../lib/derive';
import {
  gainReport,
  glucoseLine,
  ogttVerdict,
  plausible,
  rangeOf,
  toNum,
  vitalsOf,
} from '../lib/vitals';

/** 三种体征共用一套表单骨架：日期 + 一到三个数 */
export type Kind = 'weight' | 'bp' | 'glucose';

/** 产检节点 → 该节点当场能记下来的体征。OGTT 是唯一有明确三时点的检查。 */
export const NODE_VITAL: Record<string, Kind> = { ogtt: 'glucose' };

/** 查询串里的 ?vital= 只认这三种，别的值当没写，免得显出一个空白表单。 */
export function isKind(v: string): v is Kind {
  return v === 'weight' || v === 'bp' || v === 'glucose';
}

/* 页面上真正要表达的只有三件事：现在是多少、趋势往哪走、这次数有没有到切点。
   体重/血压/血糖原本只有图表没有入口，等于「只能看、不能记」——
   这次三块都补上录入，血糖按 OGTT 三个时点一次填完。 */

const KIND_LABEL: Record<Kind, string> = {
  weight: '体重',
  bp: '血压',
  glucose: '血糖',
};

export function VitalTab({ form, onForm }: { form: Kind | null; onForm: (k: Kind | null) => void }) {
  const s = useApp();
  const v = vitalsOf(eventsOf('metric'));

  const wRange = rangeOf(
    v.weight.map(function (r) {
      return r.value;
    }),
    { min: 55, max: 66 },
    [57.5, 64]
  );
  const bRange = rangeOf(
    v.bp.map(function (r) {
      return r.sys;
    }),
    { min: 90, max: 150 },
    [95, 139]
  );

  /* 血糖图只画空腹，因为 OGTT 的 1h / 2h 是两个不同的判定口径，
     混成一条线会比不出东西；三项的完整明细在下面的记录里。 */
  const fastings: number[] = [];
  v.glucose.forEach(function (r) {
    if (r.fasting !== null) fastings.push(r.fasting);
  });
  const gRange = rangeOf(fastings, { min: 3.5, max: 6.5 }, [3.9, 5.0]);

  const lastW = v.weight.length ? v.weight[v.weight.length - 1] : null;
  /* 增重只看最近一次记录那一刻的孕周，不按今天算——否则翻旧记录时会给出「今天」的结论 */
  const gain =
    lastW && s.profile.preWeightKg && s.profile.heightCm
      ? gainReport(
          s.profile.preWeightKg,
          s.profile.heightCm,
          lastW.value,
          Math.max(0, gestationOf(s.profile, lastW.at).weeks)
        )
      : null;
  const lastB = v.bp.length ? v.bp[v.bp.length - 1] : null;
  const lastG = fastings.length ? fastings[fastings.length - 1] : null;

  interface Row {
    id: string;
    at: string;
    kind: Kind;
    icon: string;
    title: string;
    badge?: string;
    badgeCls?: string;
  }
  const rows: Row[] = [];
  v.weight.forEach(function (r) {
    rows.push({ id: r.id, at: r.at, kind: 'weight', icon: 'scale', title: r.value + ' kg' });
  });
  v.bp.forEach(function (r) {
    rows.push({ id: r.id, at: r.at, kind: 'bp', icon: 'activity', title: r.sys + '/' + r.dia + ' mmHg' });
  });
  v.glucose.forEach(function (r) {
    const j = ogttVerdict(r);
    rows.push({
      id: r.id,
      at: r.at,
      kind: 'glucose',
      icon: 'drop',
      title: glucoseLine(r),
      badge: j.text,
      badgeCls: j.level === 'high' ? 'badge--warn' : j.level === 'ok' ? 'badge--ok' : 'badge--muted',
    });
  });
  /* 同一天记了几条时，后记的排前面——否则刚填的血糖会沉到列表最底下 */
  rows.reverse();
  rows.sort(function (a, b) {
    return a.at < b.at ? 1 : a.at > b.at ? -1 : 0;
  });

  function weekOf(ymd: string): string {
    const g = gestationOf(s.profile, ymd);
    if (!(g.weeks >= 0 && g.weeks < 45)) return '';
    return '孕 ' + g.weeks + ' 周 ' + g.dayInWeek + ' 天';
  }

  return (
    <div className="stack">
      <div className="section">
        <SectionHead
          title="体重"
          sub="单位 kg · 浅色带为示意参考区间"
          action="记一次"
          onAction={() => onForm('weight')}
        />
        <div className="card">
          {v.weight.length ? (
            <LineChart
              points={v.weight.map(function (r) {
                return { at: r.at, value: r.value };
              })}
              min={wRange.min}
              max={wRange.max}
              band={wRange.band}
              unit="kg"
            />
          ) : (
            <div className="empty empty--chart">还没有记录。下次称完顺手记一条，两条就能连成线。</div>
          )}
          <div className="kcard__foot">
            <span className="small muted">
              最近 {lastW ? lastW.value + ' kg · ' + fmtCN(lastW.at) : '—'}
            </span>
            <SourceChip sourceId="ACOG-210" label="参考区间" />
          </div>
          {gain ? (
            <div className="kcard__foot">
              <span className="small muted">{gain.short}</span>
              {gain.level === 'over' ? (
                <span className="badge badge--warn">超上限</span>
              ) : gain.level === 'under' ? (
                <span className="badge badge--warn">低于下限</span>
              ) : (
                <span className="badge badge--muted">BMI {gain.bmi.toFixed(1)}</span>
              )}
            </div>
          ) : (
            <div className="small muted mt2">
              在「记一次」里填孕前体重与身高，就能算出增重是否落在推荐区间。
            </div>
          )}
          {gain && gain.tip ? (
            <div className="note note--warn">
              <Icon name="alert" />
              <span>{gain.tip}</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="section">
        <SectionHead
          title="血压"
          sub="单位 mmHg · 红线 ≥140/90 需就诊"
          action="记一次"
          onAction={() => onForm('bp')}
        />
        <div className="card">
          {v.bp.length ? (
            <LineChart
              points={v.bp.map(function (r) {
                return { at: r.at, value: r.sys };
              })}
              min={bRange.min}
              max={bRange.max}
              band={bRange.band}
              goal={140}
            />
          ) : (
            <div className="empty empty--chart">还没有记录。图上画的是收缩压，完整读数写在下方的记录里。</div>
          )}
          <div className="kcard__foot">
            <span className="small muted">
              最近 {lastB ? lastB.sys + '/' + lastB.dia + ' mmHg · ' + fmtCN(lastB.at) : '—'}
            </span>
            <SourceChip sourceId="ACOG-210" label="阈值来源" />
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead
          title="血糖"
          sub="单位 mmol/L · OGTT 空腹 ≥5.1 需医生判读"
          action="记 OGTT"
          onAction={() => onForm('glucose')}
        />
        <div className="card">
          {fastings.length ? (
            <LineChart
              points={v.glucose
                .filter(function (r) {
                  return r.fasting !== null;
                })
                .map(function (r) {
                  return { at: r.at, value: r.fasting as number };
                })}
              min={gRange.min}
              max={gRange.max}
              band={gRange.band}
              goal={5.1}
              digits={1}
            />
          ) : (
            <div className="empty empty--chart">
              还没有血糖记录。产检抽完 OGTT，把空腹 / 1 小时 / 2 小时三个数一起填进来。
            </div>
          )}
          <div className="kcard__foot">
            <span className="small muted">
              最近空腹 {lastG !== null ? lastG + ' mmol/L' : '—'}
            </span>
            <SourceChip sourceId="WHO-GDM-2013" label="阈值来源" />
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="体征记录" sub={rows.length ? rows.length + ' 条 · 记错了点行尾撤销' : '还没有记录'} />
        <div className="card card--flush">
          {rows.length ? (
            <div className="rows">
              {rows.map(function (r) {
                const wk = weekOf(r.at);
                return (
                  <div className="row" key={r.id}>
                    <span className="row__icon">
                      <Icon name={r.icon} size={18} />
                    </span>
                    <span className="row__body">
                      <span className="row__title">
                        {r.title}
                        {r.badge ? <span className={'badge ' + (r.badgeCls || 'badge--muted')}>{r.badge}</span> : null}
                      </span>
                      <span className="row__sub">
                        {KIND_LABEL[r.kind]} · {fmtCN(r.at)}
                        {wk ? ' · ' + wk : ''}
                      </span>
                    </span>
                    <span className="row__trail">
                      <UndoBtn label={r.title} onUndo={function () { void deleteEvent(r.id); }} />
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty">暂无记录</div>
          )}
        </div>
      </div>

      <div className="note">
        <Icon name="info" />
        <span>
          参考区间仅作对照，解读以医生为准；本页不给出诊断结论。产检单上写多少就照抄多少，
          数值看着不像也不用改——先记下来，判断交给医生。
        </span>
      </div>

      <Sheet open={form !== null} title={form ? formTitle(form) : ''} onClose={() => onForm(null)}>
        {form ? <MetricForm kind={form} key={form} onDone={() => onForm(null)} /> : null}
      </Sheet>
    </div>
  );
}

function formTitle(kind: Kind): string {
  if (kind === 'bp') return '记一次血压';
  if (kind === 'glucose') return '记一次血糖（OGTT）';
  return '记一次体重';
}

export function MetricForm({ kind, onDone }: { kind: Kind; onDone: () => void }) {
  const s = useApp();
  const [date, setDate] = useState(s.realToday);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [c, setC] = useState('');
  /* 孕前体重与身高只在体重表单里填一次，之后每称一次都复用来算增重区间 */
  const [pre, setPre] = useState(s.profile.preWeightKg ? String(s.profile.preWeightKg) : '');
  const [ht, setHt] = useState(s.profile.heightCm ? String(s.profile.heightCm) : '');

  const na = toNum(a);
  const np = toNum(pre);
  const nh = toNum(ht);
  const nb = toNum(b);
  const nc = toNum(c);

  /* 只要求「有数」，不要求「数好看」：产检单上的值偶尔就是超出常见区间，
     拦下来只会逼用户去别处记。 */
  const canSave =
    kind === 'weight' ? na !== null : kind === 'bp' ? na !== null && nb !== null : na !== null || nb !== null || nc !== null;

  const warn = (function (): string {
    if (kind === 'weight') {
      if (na !== null && !plausible('weight', na)) return '这个数看着不像体重（常见 45–90 kg），确认不是少打或多打了一位。';
      if (np !== null && !plausible('preWeight', np)) return '孕前体重要用来算 BMI，常见 40–90 kg，现在这个数不会存进档案。';
      if (nh !== null && !plausible('height', nh)) return '身高常见 145–180 cm，现在这个数不会存进档案。';
      return '';
    }
    if (kind === 'bp') {
      return na !== null && nb !== null && na <= nb ? '收缩压通常高于舒张压，检查一下两个数是不是填反了。' : '';
    }
    const bad =
      (na !== null && !plausible('glucose', na)) ||
      (nb !== null && !plausible('glucose', nb)) ||
      (nc !== null && !plausible('glucose', nc));
    return bad ? '血糖常见 3.5–11 mmol/L，现在这个数超出范围，确认一下小数点。' : '';
  })();

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function save(): Promise<void> {
    if (!canSave || busy) return;
    setBusy(true);
    setErr('');
    try {
      let ev;
      if (kind === 'weight') {
        const patch: { preWeightKg?: number; heightCm?: number } = {};
        if (np !== null && plausible('preWeight', np)) patch.preWeightKg = np;
        if (nh !== null && plausible('height', nh)) patch.heightCm = nh;
        if (Object.keys(patch).length) await updateProfile(patch);
        ev = await addEvent('metric', { kind: 'weight', value: na }, date);
      } else if (kind === 'bp') {
        ev = await addEvent('metric', { kind: 'bp', sys: na, dia: nb }, date);
      } else {
        /* value 留给空腹：老图表、事件流都按 value 读，OGTT 另外两项走 f1h / f2h。 */
        const payload: Record<string, unknown> = { kind: 'glucose' };
        if (na !== null) payload.value = na;
        if (nb !== null) payload.f1h = nb;
        if (nc !== null) payload.f2h = nc;
        ev = await addEvent('metric', payload, date);
      }
      if (!ev.id) {
        setErr('当前账号是只读成员或尚未登录，记录没有保存。');
        return;
      }
      onDone();
      if (kind === 'weight') toastSaved('体重 · ' + na + ' kg', ev.id);
      else if (kind === 'bp') toastSaved('血压 · ' + na + '/' + nb + ' mmHg', ev.id);
      else toastSaved('血糖记录', ev.id);
    } catch (e) {
      void e;
      setErr('保存没有成功，输入还在，请再试一次。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="field">
        <label className="field__label" htmlFor="vital-date">
          记录日期（产检或测量那天）
        </label>
        <input
          id="vital-date"
          className="input"
          type="date"
          value={date}
          onChange={function (e) {
            setDate(e.target.value);
          }}
        />
      </div>

      {kind === 'weight' ? (
        <div className="field">
          <label className="field__label" htmlFor="vital-w">
            体重（kg）
          </label>
          <input
            id="vital-w"
            className="input input--num"
            inputMode="decimal"
            value={a}
            placeholder="如 62.4"
            onChange={function (e) {
              setA(e.target.value);
            }}
          />
        </div>
      ) : null}

      {kind === 'weight' ? (
        <>
          <div className="field">
            <div className="field__label">孕前体重（kg）· 填一次就行，用来算增重区间</div>
            <input
              className="input input--num"
              inputMode="decimal"
              aria-label="孕前体重"
              value={pre}
              placeholder="如 55.5"
              onChange={function (e) {
                setPre(e.target.value);
              }}
            />
          </div>
          <div className="field">
            <div className="field__label">身高（cm）</div>
            <input
              className="input input--num"
              inputMode="decimal"
              aria-label="身高"
              value={ht}
              placeholder="如 165"
              onChange={function (e) {
                setHt(e.target.value);
              }}
            />
          </div>
        </>
      ) : null}

      {kind === 'bp' ? (
        <div className="field">
          <div className="field__label">血压（mmHg）· 收缩压 / 舒张压</div>
          <div className="vital-grid">
            <input
              className="input input--num"
              inputMode="numeric"
              aria-label="收缩压"
              value={a}
              placeholder="118"
              onChange={function (e) {
                setA(e.target.value);
              }}
            />
            <input
              className="input input--num"
              inputMode="numeric"
              aria-label="舒张压"
              value={b}
              placeholder="76"
              onChange={function (e) {
                setB(e.target.value);
              }}
            />
          </div>
        </div>
      ) : null}

      {kind === 'glucose' ? (
        <div className="field">
          <div className="field__label">血糖（mmol/L）· 空腹 / 服糖后 1 小时 / 服糖后 2 小时</div>
          <div className="vital-grid vital-grid--3">
            <input
              className="input input--num"
              inputMode="decimal"
              aria-label="空腹血糖"
              value={a}
              placeholder="空腹"
              onChange={function (e) {
                setA(e.target.value);
              }}
            />
            <input
              className="input input--num"
              inputMode="decimal"
              aria-label="服糖后 1 小时血糖"
              value={b}
              placeholder="1 小时"
              onChange={function (e) {
                setB(e.target.value);
              }}
            />
            <input
              className="input input--num"
              inputMode="decimal"
              aria-label="服糖后 2 小时血糖"
              value={c}
              placeholder="2 小时"
              onChange={function (e) {
                setC(e.target.value);
              }}
            />
          </div>
        </div>
      ) : null}

      {warn ? (
        <div className="note note--warn">
          <Icon name="alert" />
          <span>{warn}</span>
        </div>
      ) : null}

      <div className="note">
        <Icon name="info" />
        <span>
          {kind === 'glucose'
            ? 'OGTT 一次抽三管血，三个数一起填最省事；只填空腹也存得下，空着的时点不会算成 0。'
            : kind === 'bp'
              ? '在家量静坐 5 分钟后再测；医院写「130/85」就填 130 和 85 两个数。'
              : '同一天多次称重只记一次就行，图上按日期连点。'}
        </span>
      </div>

      {err ? (
        <div className="note note--danger" role="alert">
          <Icon name="alert" />
          <span>{err}</span>
        </div>
      ) : null}
      <button className="btn btn--primary btn--block" type="button" disabled={!canSave || busy} onClick={save}>
        保存
      </button>
      <div className="note">
        <Icon name="shield" />
        <span>记录只存本机与你的家庭空间，不联网核对、不外发。</span>
      </div>
    </div>
  );
}
