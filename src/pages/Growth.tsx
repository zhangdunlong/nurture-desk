import { useMemo, useState } from 'react';
import { activeBabyOf, addEvent, birthOf, eventsOf, useApp } from '../data/store';
import { Disclaimer, GROWTH_TABS, SectionHead, Sheet, SourceChip, SubTabs, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import { LineChart } from '../ui/Chart';
import { addMonths, diffDays, fmtCN, fmtDot, relDays } from '../lib/date';
import { gestationOf } from '../lib/derive';
import { ageLabel, correctedMonths, monthAgeOf, nextStageDate, pickStage } from '../lib/growth/core';
import { STAGES, stageOf } from '../lib/growth/stages';
import {
  DIMS,
  checkpointFor,
  correctedHint,
  gradeOf,
  nextCheckpoint,
  warningsFor,
  type Dim,
} from '../lib/growth/milestones';
import {
  CHOKING_RISK,
  EATING_RULES,
  FOOD_BOTTOM_LINES,
  FOOD_STAGES,
  foodStageFor,
} from '../lib/growth/food';
import { OPTIONAL_VACCINES, OVERDUE_NOTE, scheduleOf, vacStats, type VacRow } from '../lib/growth/vaccine';
import {
  CURVE_RULES,
  INDICATORS,
  PERCENTILE_NOTE,
  judge,
  measureCadence,
  pointsOf,
  trendOf,
  type Indicator,
  type Measure,
} from '../lib/growth/trend';

/* ---------------- 公共：出生信息 ---------------- */

/**
 * 出生信息统一入口。三种状态：
 * 1) 已登记真实出生日期 → 正常使用，可写；
 * 2) 没登记，但正在用预览日期且已到预产期 → 预演：把预产期当出生日，只读（不写任何记录）；
 * 3) 都没有 → 引导去新生儿登记。
 */
function useBirth() {
  const s = useApp();
  const nb = birthOf(s.profile);
  const bornAt = (nb && nb.bornAt) || (s.profile.birth && s.profile.birth.at) || '';
  const gestWeeks = (nb && nb.gestWeeks) || (s.profile.birth && s.profile.birth.gaWeeks) || undefined;

  if (/^\d{4}-\d{2}-\d{2}/.test(bornAt)) {
    return { bornAt: bornAt, gestWeeks: gestWeeks, today: s.today, demo: false, edd: '' };
  }

  // 预演只对「已在预览某一天、且这一天不早于预产期」生效，避免孕期随便看就出现月龄
  const hasLmp = /^\d{4}-\d{2}-\d{2}/.test(s.profile.lmp || '');
  const edd = hasLmp ? gestationOf(s.profile, s.realToday).edd : '';
  const demo = Boolean(edd && s.previewDate && diffDays(edd, s.previewDate) >= 0);

  return { bornAt: demo ? edd : '', gestWeeks: gestWeeks, today: s.today, demo: demo, edd: edd };
}

/** 预演横幅：说清楚「这不是你的真实数据」 */
function DemoNote({ edd }: { edd: string }) {
  return (
    <div className="note note--warn">
      <Icon name="alert" />
      <span>
        <b>预演，不是真实记录。</b>
        还没有登记出生日期，这一页按预产期 {fmtDot(edd)} 当作出生日来展示内容；保存按钮已关闭，不会写入任何数据。登记真实出生日期后自动切回。
      </span>
    </div>
  );
}

/** 没登记出生日期时的统一引导：不重复做一份登记，指回已有入口 */
function NoBirth({ go }: { go: (p: string) => void }) {
  return (
    <div className="page">
      <SubTabs items={GROWTH_TABS} label="成长导航" />
      <TopBar eyebrow="婴儿喂养与成长 · 0–3 岁" title="先登记出生日期" />
      <div className="card">
        <div className="empty">这个模块的每一条推荐都按宝宝月龄给，所以先要知道他哪一天出生。</div>
        <button className="btn btn--block" type="button" onClick={() => go('/nb')}>
          去「新生儿」登记出生信息
        </button>
        <div className="note">
          <Icon name="info" />
          <span>登记一次，全站共用：新生儿喂养、成长曲线、疫苗排期都读同一条记录。</span>
        </div>
        <div className="note">
          <Icon name="calendar" />
          <span>
            现在就想看内容？先点右上角「预览」把日期调到预产期之后，这一页会按预产期当作出生日预演一遍，只读、不写记录，不需要先填一个假出生日期。
          </span>
        </div>
      </div>
      <Disclaimer />
    </div>
  );
}

/* ---------------- 1. 本阶段 ---------------- */

export function GrowthToday({ go }: { go: (p: string) => void }) {
  const b = useBirth();
  if (!/^\d{4}-\d{2}-\d{2}/.test(b.bornAt)) return <NoBirth go={go} />;

  const pick = pickStage(b.bornAt, b.today);
  const age = pick.age;
  const cm = correctedMonths(age.months, b.gestWeeks);

  if (pick.kind === 'newborn') {
    return (
      <div className="page">
        <SubTabs items={GROWTH_TABS} label="成长导航" />
        <TopBar eyebrow="婴儿喂养与成长 · 0–3 岁" title={'出生 ' + age.totalDays + ' 天'} />
        {b.demo ? <DemoNote edd={b.edd} /> : null}
        <div className="card">
          <div className="empty">产后 42 天以内，重点是喂养量与黄疸，这部分在「新生儿」里已经做细了。</div>
          <button className="btn btn--block" type="button" onClick={() => go('/nb')}>
            打开新生儿模块
          </button>
        </div>
        <div className="note">
          <Icon name="info" />
          <span>满 42 天后回到这里，会按月龄给阶段任务、辅食与疫苗排期。</span>
        </div>
        <Disclaimer />
      </div>
    );
  }

  if (pick.kind === 'over') {
    return (
      <div className="page">
        <SubTabs items={GROWTH_TABS} label="成长导航" />
        <TopBar eyebrow="婴儿喂养与成长 · 0–3 岁" title={age.months + ' 月龄'} />
        {b.demo ? <DemoNote edd={b.edd} /> : null}
        <div className="card">
          <div className="empty">这个模块只覆盖到 3 岁。3 岁以后看幼儿园体检与儿保安排就行。</div>
        </div>
        <div className="note">
          <Icon name="info" />
          <span>已记录的成长数据还在「生长」里，随时能回看。</span>
        </div>
        <Disclaimer />
      </div>
    );
  }

  const stage = stageOf(pick.stage!);
  const next = nextStageDate(b.bornAt, pick.stage!);
  const stageIdx = STAGES.map(function (s) {
    return s.key;
  }).indexOf(stage.key);

  return (
    <div className="page">
      <SubTabs items={GROWTH_TABS} label="成长导航" />
      <TopBar
        eyebrow={'婴儿喂养与成长 · ' + stage.name}
        title={ageLabel(age)}
        action="记录生长"
        icon="scale"
        onAction={() => go('/growth/chart')}
      />

      {b.demo ? <DemoNote edd={b.edd} /> : null}
      <div className="card gr-hero">
        <div className="gr-hero__phase">{stage.name}</div>
        <div className="gr-hero__line">{stage.headline}</div>
        <div className="gr-hero__meta">
          <span>{fmtDot(b.today)}</span>
          <span>
            第 {stageIdx + 1} / {STAGES.length} 段
          </span>
          {cm !== age.months ? <span>矫正月龄 {cm} 月</span> : null}
        </div>
      </div>

      {next ? (
        <div className="note">
          <Icon name="calendar" />
          <span>
            {fmtCN(next)} 进入下一阶段（{STAGES[stageIdx + 1] ? STAGES[stageIdx + 1].name : ''}），
            「提前准备」里那几件可以现在慢慢备。
          </span>
        </div>
      ) : null}

      <div className="section">
        <SectionHead title="这一段最要紧的" sub="按先后顺序，不多给" />
        <div className="card card--flush">
          {stage.focus.map(function (f, i) {
            return (
              <div className="gr-line" key={'f' + i}>
                <span className="gr-line__no">{i + 1}</span>
                <span className="gr-line__body">
                  <span className="gr-line__text">{f.text}</span>
                  {f.evidence ? (
                    <span className="gr-line__badges">
                      <span className={'badge badge--' + f.evidence}>
                        [{f.evidence === 'guideline' ? '指南推荐' : f.evidence === 'consensus' ? '专家共识' : '民俗参考'}]
                      </span>
                      {f.sourceId ? <SourceChip sourceId={f.sourceId} reviewedAt="2026-12-06" label="出处" /> : null}
                    </span>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="护理与养育" sub="这些都是今晚能改的" />
        <div className="card">
          <ul className="gr-ul">
            {stage.care.map(function (c, i) {
              return <li key={'c' + i}>{c.text}</li>;
            })}
          </ul>
        </div>
      </div>

      <div className="section">
        <SectionHead title="提前准备" sub="不用买齐，备未来 1–2 个月的就够" />
        <div className="card">
          <ul className="gr-ul">
            {stage.prepare.map(function (p, i) {
              return <li key={'p' + i}>{p.text}</li>;
            })}
          </ul>
        </div>
      </div>

      <div className="note note--mild">
        <Icon name="heart" />
        <span>{stage.mom}</span>
      </div>

      <div className="section">
        <SectionHead title="这一段要立刻去的情况" sub="先说动作，再解释" />
        <div className="redcard">
          <div className="redcard__head">
            <Icon name="alert" />
            就医红线
          </div>
          <div className="redcard__list">
            {stage.red.map(function (r, i) {
              return (
                <div className="redcard__item" key={'r' + i}>
                  <span className="redcard__idx">{i + 1}</span>
                  <span>{r.text}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="再往下看" />
        <div className="tiles">
          <button className="tile tile--btn" type="button" onClick={() => go('/growth/chart')}>
            <div className="tile__label">生长趋势</div>
            <div className="tile__value" style={{ fontSize: 15 }}>
              记体重·身长·头围
            </div>
          </button>
          <button className="tile tile--btn" type="button" onClick={() => go('/growth/milestone')}>
            <div className="tile__label">发育标志</div>
            <div className="tile__value" style={{ fontSize: 15 }}>
              {(() => {
                const cp = checkpointFor(cm);
                return cp ? cp.month + ' 月龄五项' : '3 月龄后再看';
              })()}
            </div>
          </button>
          <button className="tile tile--btn" type="button" onClick={() => go('/growth/food')}>
            <div className="tile__label">辅食</div>
            <div className="tile__value" style={{ fontSize: 15 }}>
              {(() => {
                const f = foodStageFor(age.months);
                return f ? f.name : '6 月龄起';
              })()}
            </div>
          </button>
        </div>
      </div>

      <Disclaimer />
    </div>
  );
}

/* ---------------- 2. 生长 ---------------- */

function useMeasures(): Measure[] {
  const s = useApp();
  /* 生长记录按当前宝宝过滤（事件页内切宝宝不重建组件）：依赖里必须带 activeId */
  const ab = activeBabyOf(s.profile);
  const activeId = ab ? ab.id : '';
  return useMemo(
    function () {
      const rows = eventsOf('growth_measure');
      const map: Record<string, Measure> = {};
      const order: string[] = [];
      for (let i = 0; i < rows.length; i++) {
        const e = rows[i];
        const p = e.payload as Record<string, unknown>;
        const day = e.at.slice(0, 10);
        const prev = map[day];
        const merged: Measure = {
          id: e.id,
          date: day,
          weightKg: typeof p.weightKg === 'number' ? p.weightKg : prev ? prev.weightKg : undefined,
          lengthCm: typeof p.lengthCm === 'number' ? p.lengthCm : prev ? prev.lengthCm : undefined,
          headCm: typeof p.headCm === 'number' ? p.headCm : prev ? prev.headCm : undefined,
        };
        if (!prev) order.push(day);
        map[day] = merged;
      }
      return order.map(function (d) {
        return map[d];
      });
    },
    [s.events, activeId]
  );
}

function rangeOf(points: { value: number }[], key: Indicator): { min: number; max: number } {
  if (!points.length) return key === 'weight' ? { min: 0, max: 10 } : { min: 40, max: 90 };
  let lo = points[0].value;
  let hi = points[0].value;
  for (let i = 1; i < points.length; i++) {
    if (points[i].value < lo) lo = points[i].value;
    if (points[i].value > hi) hi = points[i].value;
  }
  const pad = Math.max((hi - lo) * 0.25, key === 'weight' ? 0.4 : 2);
  return { min: Math.max(0, Math.floor((lo - pad) * 10) / 10), max: Math.ceil((hi + pad) * 10) / 10 };
}

const LEVEL_CLASS: Record<string, string> = { ok: 'note--mild', watch: 'note--warn', see: 'note--danger' };

export function GrowthChart({ go }: { go: (p: string) => void }) {
  const b = useBirth();
  const list = useMeasures();
  const [key, setKey] = useState<Indicator>('weight');
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(b.today);
  const [w, setW] = useState('');
  const [l, setL] = useState('');
  const [h, setH] = useState('');

  if (!/^\d{4}-\d{2}-\d{2}/.test(b.bornAt)) return <NoBirth go={go} />;

  const age = monthAgeOf(b.bornAt, b.today);
  const points = pointsOf(list, key);
  const trend = trendOf(points, b.today);
  const j = judge(key, trend);
  const unit = INDICATORS.filter(function (x) {
    return x.key === key;
  })[0].unit;
  const range = rangeOf(points, key);

  function save(): void {
    const payload: Record<string, unknown> = {};
    if (w.trim()) payload.weightKg = Number(w);
    if (l.trim()) payload.lengthCm = Number(l);
    if (h.trim()) payload.headCm = Number(h);
    if (!payload.weightKg && !payload.lengthCm && !payload.headCm) return;
    if (b.demo) return; // 预演不写盘
    void addEvent('growth_measure', payload, date, '家庭测量');
    setW('');
    setL('');
    setH('');
    setOpen(false);
  }

  return (
    <div className="page">
      <SubTabs items={GROWTH_TABS} label="成长导航" />
      <TopBar
        eyebrow={'生长趋势 · ' + ageLabel(age)}
        title={INDICATORS.filter(function (x) {
          return x.key === key;
        })[0].label}
        action={b.demo ? undefined : '记一次'}
        icon="plus"
        onAction={() => setOpen(true)}
      />

      {b.demo ? <DemoNote edd={b.edd} /> : null}

      <div className="chips">
        {INDICATORS.map(function (it) {
          return (
            <button
              key={it.key}
              type="button"
              className={'chip' + (key === it.key ? ' chip--on' : '')}
              onClick={() => setKey(it.key)}
            >
              {it.label}
            </button>
          );
        })}
      </div>

      <div className="card">
        {points.length >= 2 ? (
          <LineChart
            points={points.map(function (p) {
              return { at: p.date, value: p.value };
            })}
            min={range.min}
            max={range.max}
            unit={unit}
          />
        ) : (
          <div className="empty">
            {points.length === 1
              ? '只有 1 次记录，单点看不出趋势。下次量完再记一条，两条就能连线。'
              : '还没有记录。量完顺手记一次，这里会自动连成线。'}
          </div>
        )}
        <div className="gr-stat">
          <div>
            <div className="gr-stat__label">最近一次</div>
            <div className="gr-stat__value">
              {trend.latest ? trend.latest.value + ' ' + unit : '—'}
              {trend.latest ? <em>{fmtDot(trend.latest.date)}</em> : null}
            </div>
          </div>
          <div>
            <div className="gr-stat__label">比上次</div>
            <div className="gr-stat__value">
              {trend.delta === null ? '—' : (trend.delta > 0 ? '+' : '') + trend.delta.toFixed(key === 'weight' ? 2 : 1) + ' ' + unit}
              {trend.gapDays !== null ? <em>相隔 {trend.gapDays} 天</em> : null}
            </div>
          </div>
          <div>
            <div className="gr-stat__label">月均</div>
            <div className="gr-stat__value">
              {trend.perMonth === null ? '—' : (trend.perMonth > 0 ? '+' : '') + trend.perMonth.toFixed(key === 'weight' ? 2 : 1)}
              <em>{unit}/月</em>
            </div>
          </div>
        </div>
      </div>

      <div className={'note ' + (LEVEL_CLASS[j.level] || '')}>
        <Icon name={j.level === 'ok' ? 'check' : 'alert'} />
        <span>
          <b>{j.title}</b>
          <br />
          {j.detail}
        </span>
      </div>

      <div className="note">
        <Icon name="info" />
        <span>{measureCadence(age.months)}</span>
      </div>

      <div className="section">
        <SectionHead title="怎么读这条线" sub="比数字更重要的是斜率" />
        <div className="card">
          <ul className="gr-ul">
            {CURVE_RULES.map(function (r, i) {
              return <li key={i}>{r}</li>;
            })}
          </ul>
        </div>
      </div>

      <div className="note note--warn">
        <Icon name="alert" />
        <span>{PERCENTILE_NOTE}</span>
      </div>

      {list.length ? (
        <div className="section">
          <SectionHead title="测量记录" sub={list.length + ' 次'} />
          <div className="card card--flush">
            {list
              .slice()
              .reverse()
              .map(function (m) {
                return (
                  <div className="row" key={m.id}>
                    <span className="row__icon">
                      <Icon name="scale" size={18} />
                    </span>
                    <span className="row__body">
                      <span className="row__title">{fmtCN(m.date)}</span>
                      <span className="row__sub">
                        {[
                          m.weightKg ? '体重 ' + m.weightKg + ' kg' : '',
                          m.lengthCm ? '身长 ' + m.lengthCm + ' cm' : '',
                          m.headCm ? '头围 ' + m.headCm + ' cm' : '',
                        ]
                          .filter(function (s) {
                            return s;
                          })
                          .join(' · ')}
                      </span>
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
      ) : null}

      <Sheet open={open} title="记一次测量" onClose={() => setOpen(false)}>
        <div className="stack">
          <div className="field">
            <div className="field__label">测量日期</div>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <div className="field__label">体重（kg）· 同一台秤、同一时间、脱到只剩内衣</div>
            <input
              className="input input--num"
              inputMode="decimal"
              value={w}
              onChange={(e) => setW(e.target.value)}
              placeholder="如 7.8"
            />
          </div>
          <div className="field">
            <div className="field__label">身长（cm）· 躺量到 2 岁，之后站着量身高</div>
            <input
              className="input input--num"
              inputMode="decimal"
              value={l}
              onChange={(e) => setL(e.target.value)}
              placeholder="如 68.5"
            />
          </div>
          <div className="field">
            <div className="field__label">头围（cm）· 眉上绕一圈，取最大值</div>
            <input
              className="input input--num"
              inputMode="decimal"
              value={h}
              onChange={(e) => setH(e.target.value)}
              placeholder="如 43"
            />
          </div>
          <div className="note">
            <Icon name="info" />
            <span>三项能填几项填几项，留空的不会影响另外两项的趋势。</span>
          </div>
          <button className="btn btn--block" type="button" onClick={save}>
            保存这一次
          </button>
        </div>
      </Sheet>

      <Disclaimer />
    </div>
  );
}

/* ---------------- 3. 发育 ---------------- */

interface MileRecord {
  checkpoint: number;
  miss: Dim[];
  regressed: boolean;
}

function useMile(): Record<number, MileRecord> {
  const s = useApp();
  const ab = activeBabyOf(s.profile);
  const activeId = ab ? ab.id : '';
  return useMemo(
    function () {
      const rows = eventsOf('growth_mile');
      const map: Record<number, MileRecord> = {};
      for (let i = 0; i < rows.length; i++) {
        const p = rows[i].payload as Record<string, unknown>;
        const cp = Number(p.checkpoint);
        if (!cp) continue;
        map[cp] = {
          checkpoint: cp,
          miss: ((p.miss as Dim[]) || []).slice(),
          regressed: Boolean(p.regressed),
        };
      }
      return map;
    },
    [s.events, activeId]
  );
}

export function GrowthMile({ go }: { go: (p: string) => void }) {
  const b = useBirth();
  const recs = useMile();
  const [draft, setDraft] = useState<MileRecord | null>(null);

  if (!/^\d{4}-\d{2}-\d{2}/.test(b.bornAt)) return <NoBirth go={go} />;

  const age = monthAgeOf(b.bornAt, b.today);
  const cm = correctedMonths(age.months, b.gestWeeks);
  const cp = checkpointFor(cm);
  const nextCp = nextCheckpoint(cm);
  const hint = correctedHint(age.months, b.gestWeeks);

  if (!cp) {
    const ready = addMonths(b.bornAt.slice(0, 10), 3);
    return (
      <div className="page">
        <SubTabs items={GROWTH_TABS} label="成长导航" />
        <TopBar eyebrow="发育标志 · 五维度自查" title="3 月龄前不用对表" />
        {b.demo ? <DemoNote edd={b.edd} /> : null}
        <div className="card">
          <div className="empty">
            3 个月前的动作差异太大，对表只会白担心。{ready ? '从 ' + fmtDot(ready) + ' 起，' : ''}每个月龄有一组五项可以自查。
          </div>
        </div>
        <div className="note">
          <Icon name="info" />
          <span>这三个月真正有用的是：清醒时多趴、面对面多说话、夜里睡够。</span>
        </div>
        <Disclaimer />
      </div>
    );
  }

  const cur: MileRecord = draft && draft.checkpoint === cp.month ? draft : recs[cp.month] || { checkpoint: cp.month, miss: [], regressed: false };
  const missed = cur.miss.length;
  const grade = gradeOf(missed, cur.regressed);
  const saved = Boolean(recs[cp.month]);

  function toggle(dim: Dim): void {
    // 用 updater 读上一帧的 draft：同一帧连点两次也不会互相覆盖
    setDraft(function (prev) {
      const base = prev && prev.checkpoint === cp!.month ? prev : cur;
      const has = base.miss.indexOf(dim) >= 0;
      const nextMiss = has
        ? base.miss.filter(function (d) {
            return d !== dim;
          })
        : base.miss.concat([dim]);
      return { checkpoint: cp!.month, miss: nextMiss, regressed: base.regressed };
    });
  }

  function toggleRegress(): void {
    setDraft(function (prev) {
      const base = prev && prev.checkpoint === cp!.month ? prev : cur;
      return { checkpoint: cp!.month, miss: base.miss, regressed: !base.regressed };
    });
  }

  function save(): void {
    if (b.demo) return; // 预演不写盘
    void addEvent('growth_mile', { checkpoint: cp!.month, miss: cur.miss, regressed: cur.regressed }, b.today, '发育标志自查');
    setDraft(null);
  }

  return (
    <div className="page">
      <SubTabs items={GROWTH_TABS} label="成长导航" />
      <TopBar eyebrow={'发育标志 · ' + ageLabel(age)} title={cp.month + ' 月龄这五项'} />
      {b.demo ? <DemoNote edd={b.edd} /> : null}

      {hint ? (
        <div className="note note--mild">
          <Icon name="info" />
          <span>{hint}</span>
        </div>
      ) : null}

      <div className="note">
        <Icon name="info" />
        <span>
          勾「还不会」的那几项就行，不用打勾「会」。只作筛查，不下「发育迟缓」的结论 ——
          正式评估要用标准量表，由专业人员做。
        </span>
      </div>

      <div className="section">
        <SectionHead title={cp.month + ' 月龄'} sub="五维度各一条，多数孩子在这个月龄能做到" />
        <div className="card card--flush">
          {DIMS.map(function (d) {
            const off = cur.miss.indexOf(d.key) >= 0;
            return (
              <button
                key={d.key}
                type="button"
                className={'ms-item' + (off ? ' ms-item--off' : '')}
                onClick={() => toggle(d.key)}
                aria-pressed={off}
              >
                <span className="ms-item__dim">{d.label}</span>
                <span className="ms-item__text">{cp.items[d.key]}</span>
                <span className={'ms-item__flag' + (off ? ' ms-item__flag--on' : '')}>{off ? '还不会' : '会了'}</span>
              </button>
            );
          })}
        </div>
        <button className={'ms-regress' + (cur.regressed ? ' ms-regress--on' : '')} type="button" onClick={toggleRegress}>
          <Icon name="alert" size={16} />
          <span>他以前会、现在不会了（技能倒退）</span>
        </button>
      </div>

      <div className={'note ' + (LEVEL_CLASS[grade.grade] || '')}>
        <Icon name={grade.grade === 'ok' ? 'check' : 'alert'} />
        <span>
          <b>{grade.title}</b>
          <br />
          {grade.action}
          {grade.window ? (
            <>
              <br />
              观察窗：{grade.window}
            </>
          ) : null}
        </span>
      </div>

      {b.demo ? null : (
        <button className="btn btn--block" type="button" onClick={save}>
          {saved ? '再存一次（覆盖上一条）' : '存下这次自查'}
        </button>
      )}

      <div className="section">
        <SectionHead title="这一段要警惕的信号" sub="任一条出现，就约儿保号，不要等下次体检" />
        <div className="card">
          {warningsFor(cm).map(function (w) {
            return (
              <div className="gr-warn" key={w.label}>
                <div className="gr-warn__label">{w.label}</div>
                <ul className="gr-ul">
                  {w.items.map(function (t, i) {
                    return <li key={i}>{t}</li>;
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </div>

      {nextCp ? (
        <div className="note">
          <Icon name="calendar" />
          <span>
            下一个对照点是 {nextCp.month} 月龄（还有 {nextCp.month - cm} 个月左右）。现在不用提前练下一段。
          </span>
        </div>
      ) : null}

      <div className="note note--mild">
        <Icon name="heart" />
        <span>阶段是参考，不是标尺。同一月龄的孩子差两三个月很常见，早产儿按矫正月龄看。</span>
      </div>

      <SourceChip sourceId="NHC-EARLY" reviewedAt="2026-12-06" label="这五项从哪来" />
      <Disclaimer />
    </div>
  );
}

/* ---------------- 4. 辅食 ---------------- */

export function GrowthFood({ go }: { go: (p: string) => void }) {
  const b = useBirth();
  if (!/^\d{4}-\d{2}-\d{2}/.test(b.bornAt)) return <NoBirth go={go} />;
  const age = monthAgeOf(b.bornAt, b.today);
  const now = foodStageFor(age.months);
  const [openKey, setOpenKey] = useState<string>(now ? now.key : FOOD_STAGES[0].key);

  return (
    <div className="page">
      <SubTabs items={GROWTH_TABS} label="成长导航" />
      <TopBar eyebrow={'辅食 · ' + ageLabel(age)} title={now ? now.name : '6 月龄起加辅食'} />
      {b.demo ? <DemoNote edd={b.edd} /> : null}

      {!now ? (
        <div className="note note--warn">
          <Icon name="alert" />
          <span>
            还没到 6 月龄，这一段只做一件事：纯奶喂养，不提前加辅食、不喂水。到 5—6 个月开始看信号（能靠坐、对食物感兴趣、挺舌反射消失、勺子靠近会张嘴）。
          </span>
        </div>
      ) : (
        <div className="card gr-hero">
          <div className="gr-hero__phase">{now.name} · 质地</div>
          <div className="gr-hero__line">{now.texture}</div>
          <div className="gr-hero__meta">
            <span>{now.meals}</span>
          </div>
        </div>
      )}

      <div className="section">
        <SectionHead title="各段怎么吃" sub="点开看质地、餐次、奶量、铁和份量" />
        {FOOD_STAGES.map(function (s) {
          const on = openKey === s.key;
          const isNow = now && now.key === s.key;
          return (
            <div className={'gr-acc' + (on ? ' gr-acc--on' : '')} key={s.key}>
              <button className="gr-acc__head" type="button" onClick={() => setOpenKey(on ? '' : s.key)}>
                <span className="gr-acc__name">
                  {s.name}
                  {isNow ? <span className="badge badge--ok">当前</span> : null}
                </span>
                <Icon name="chevron" size={15} />
              </button>
              {on ? (
                <div className="gr-acc__body">
                  <dl className="gr-dl">
                    <dt>质地</dt>
                    <dd>{s.texture}</dd>
                    <dt>餐次</dt>
                    <dd>{s.meals}</dd>
                    <dt>奶量</dt>
                    <dd>{s.milk}</dd>
                    <dt>铁的来路</dt>
                    <dd>{s.iron}</dd>
                    <dt>一餐多少</dt>
                    <dd>{s.amount}</dd>
                  </dl>
                  <ul className="gr-ul">
                    {s.tips.map(function (t, i) {
                      return <li key={i}>{t}</li>;
                    })}
                  </ul>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="section">
        <SectionHead title="三条硬底线" sub="任何阶段都不变" />
        <div className="card card--flush">
          {FOOD_BOTTOM_LINES.map(function (l, i) {
            return (
              <div className="gr-line" key={i}>
                <span className="gr-line__no">{i + 1}</span>
                <span className="gr-line__body">
                  <span className="gr-line__text">{l.text}</span>
                  <span className="gr-line__badges">
                    <span className={'badge badge--' + l.evidence}>[{l.evidence === 'guideline' ? '指南推荐' : '专家共识'}]</span>
                    <SourceChip sourceId={l.sourceId} reviewedAt="2026-12-06" label="出处" />
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="防噎：这些必须改刀或不给" sub="3 岁前都适用" />
        <div className="card card--flush">
          {CHOKING_RISK.map(function (c) {
            return (
              <div className="gr-pair" key={c.name}>
                <span className="gr-pair__left">{c.name}</span>
                <span className="gr-pair__right">{c.fix}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="note note--danger">
        <Icon name="alert" />
        <span>
          {EATING_RULES.join(' ')}
        </span>
      </div>

      <SourceChip sourceId="CNS-7-24" reviewedAt="2026-12-06" label="辅食口径从哪来" />
      <Disclaimer />
    </div>
  );
}

/* ---------------- 5. 疫苗 ---------------- */

function useVacDone(): string[] {
  const s = useApp();
  const ab = activeBabyOf(s.profile);
  const activeId = ab ? ab.id : '';
  return useMemo(
    function () {
      const rows = eventsOf('vac_done');
      const map: Record<string, boolean> = {};
      for (let i = 0; i < rows.length; i++) {
        const p = rows[i].payload as Record<string, unknown>;
        if (typeof p.key === 'string') map[p.key] = Boolean(p.done);
      }
      return Object.keys(map).filter(function (k) {
        return map[k];
      });
    },
    [s.events, activeId]
  );
}

export function GrowthVac({ go }: { go: (p: string) => void }) {
  const b = useBirth();
  const doneKeys = useVacDone();

  if (!/^\d{4}-\d{2}-\d{2}/.test(b.bornAt)) return <NoBirth go={go} />;

  const rows = scheduleOf(b.bornAt, b.today, doneKeys);
  const st = vacStats(rows);
  const age = monthAgeOf(b.bornAt, b.today);
  const groups: { month: number; rows: VacRow[] }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const last = groups[groups.length - 1];
    if (last && last.month === rows[i].month) last.rows.push(rows[i]);
    else groups.push({ month: rows[i].month, rows: [rows[i]] });
  }

  return (
    <div className="page">
      <SubTabs items={GROWTH_TABS} label="成长导航" />
      <TopBar eyebrow={'免疫规划 · ' + ageLabel(age)} title={st.done + ' / ' + st.total + ' 已接种'} />
      {b.demo ? <DemoNote edd={b.edd} /> : null}

      <div className="tiles">
        <div className="tile">
          <div className="tile__label">已完成</div>
          <div className="tile__value">
            {st.done}
            <span className="tile__unit">剂</span>
          </div>
        </div>
        <div className="tile">
          <div className="tile__label">已到期未勾</div>
          <div className="tile__value">
            {st.overdue}
            <span className="tile__unit">剂</span>
          </div>
        </div>
        <div className="tile">
          <div className="tile__label">下一剂</div>
          <div className="tile__value" style={{ fontSize: 15 }}>
            {st.next ? st.next.name.replace('疫苗', '') : '全部完成'}
          </div>
        </div>
      </div>

      {st.overdue > 0 ? (
        <div className="note note--warn">
          <Icon name="alert" />
          <span>{OVERDUE_NOTE}</span>
        </div>
      ) : null}

      <div className="section">
        <SectionHead title="免疫规划排期" sub="按月龄排；打完了点右侧勾一下" />
        {groups.map(function (g) {
          return (
            <div className="gr-vac-group" key={g.month}>
              <div className="gr-vac-group__head">{g.month === 0 ? '出生时' : g.month + ' 月龄'}</div>
              <div className="card card--flush">
                {g.rows.map(function (r) {
                  return (
                    <div className={'gr-vac' + (r.done ? ' gr-vac--done' : '')} key={r.key}>
                      <span className="gr-vac__body">
                        <span className="gr-vac__name">{r.name}</span>
                        <span className="gr-vac__sub">
                          {r.note ? r.note + ' · ' : ''}
                          {r.done ? '已接种' : r.due ? '已到期（' + fmtDot(r.around) + ' 前后）' : relDays(r.around, b.today) + '到期'}
                        </span>
                      </span>
                      <button
                        className={'meal-row__check gr-vac__check' + (r.done ? ' meal-row__check--on' : '')}
                        type="button"
                        aria-label={r.done ? '取消' + r.name : '标记已接种' + r.name}
                        aria-disabled={b.demo || undefined}
                        onClick={() => {
                          if (b.demo) return; // 预演不写盘
                          void addEvent('vac_done', { key: r.key, done: !r.done }, b.today, '接种记录');
                        }}
                      >
                        {r.done ? <Icon name="check" size={15} /> : null}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="section">
        <SectionHead title="非免疫规划疫苗（自费、知情自愿）" sub="按当地供应与门诊建议，不是必打" />
        <div className="card card--flush">
          {OPTIONAL_VACCINES.map(function (v) {
            return (
              <div className="gr-pair gr-pair--stack" key={v.name}>
                <span className="gr-pair__left">{v.name}</span>
                <span className="gr-pair__right">
                  {v.when}
                  <br />
                  {v.why}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="note note--warn">
        <Icon name="alert" />
        <span>
          这里只做排期提醒。具体时点、间隔、补种方案、禁忌症一律以接种门诊与《预防接种证》为准；各地程序细则不同，出门前打个电话问一下最省事。
        </span>
      </div>

      <SourceChip sourceId="NHC-EPI-2025" reviewedAt="2026-12-06" label="排期从哪来" />
      <Disclaimer />
    </div>
  );
}

/* ---------------- 6. 依据 ---------------- */

export function GrowthKnow() {
  const b = useBirth();
  const age = /^\d{4}-\d{2}-\d{2}/.test(b.bornAt) ? monthAgeOf(b.bornAt, b.today) : null;

  return (
    <div className="page">
      <SubTabs items={GROWTH_TABS} label="成长导航" />
      <TopBar eyebrow="婴儿喂养与成长 · 依据" title="口径与边界" />

      <div className="section">
        <SectionHead title="这个模块不做什么" sub="先讲清楚，比讲多少条都重要" />
        <div className="card">
          <ul className="gr-ul">
            <li>
              <b>不做百分位计算。</b>
              {PERCENTILE_NOTE}
            </li>
            <li>
              <b>不下「发育迟缓」的结论。</b>发育标志自查只用来判断「要不要去看医生」，正式评估用标准量表（儿心量表、DDST），由专业人员做。
            </li>
            <li>
              <b>不做接种决策。</b>排期只回答「大概什么时候该去」，具体时点、间隔、补种、禁忌以接种门诊与《预防接种证》为准。
            </li>
            <li>
              <b>不深钻母乳技术问题。</b>含接疼痛、乳头皲裂、真实奶量判断、追奶、背奶储存转泌乳顾问；喂养量与辅食可以在这里看。
            </li>
            <li>
              <b>不做心理干预。</b>产后情绪持续低落、自责、出现伤害自己的念头，转心理支持；有安全风险时直接给急救动作。
            </li>
          </ul>
        </div>
      </div>

      <div className="section">
        <SectionHead title="四段的任务单从哪来" sub="每段都对应到来源，不凭印象" />
        <div className="card card--flush">
          {STAGES.map(function (s) {
            return (
              <div className="row" key={s.key}>
                <span className="row__icon">
                  <Icon name="baby" size={18} />
                </span>
                <span className="row__body">
                  <span className="row__title">{s.name}</span>
                  <span className="row__sub">{s.headline}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="来源" sub="点开看机构、文件名、版本与最后核对日" />
        <div className="chips">
          <SourceChip sourceId="NHC-EARLY" reviewedAt="2026-12-06" label="发育标志" />
          <SourceChip sourceId="CNS-7-24" reviewedAt="2026-12-06" label="辅食" />
          <SourceChip sourceId="CNS-0-6-2022" reviewedAt="2026-12-06" label="0–6 月喂养" />
          <SourceChip sourceId="CNS-DG-2022" reviewedAt="2026-12-06" label="膳食指南" />
          <SourceChip sourceId="WHO-IYCF" reviewedAt="2026-12-06" label="WHO 喂养" />
          <SourceChip sourceId="WHO-GROWTH" reviewedAt="2026-12-06" label="生长标准" />
          <SourceChip sourceId="WS-423-2022" reviewedAt="2026-12-06" label="我国生长标准" />
          <SourceChip sourceId="NHC-EPI-2025" reviewedAt="2026-12-06" label="免疫程序" />
          <SourceChip sourceId="AAP-SLEEP-2022" reviewedAt="2026-12-06" label="安全睡眠" />
        </div>
        <div className="note">
          <Icon name="info" />
          <span>
            标「待复核」的来源只作为灰标呈现，不作为定稿引用；数值口径以原文为准
            {age ? '，你当前月龄为 ' + ageLabel(age) : ''}。
          </span>
        </div>
      </div>

      <div className="section">
        <SectionHead title="复核节奏" sub="避免用过期的口径" />
        <div className="card">
          <ul className="gr-ul">
            <li>每条来源 12 个月复核一次；免疫程序随国家文件调整，发布新版即以新版为准。</li>
            <li>本模块最近一次整体核对：2026-12-06。</li>
          </ul>
        </div>
      </div>

      <Disclaimer />
    </div>
  );
}

export type { Indicator, Measure };
