import { useEffect, useMemo, useState } from 'react';
import { addEvent, activeBabyOf, birthOf, eventsOf, setNbBirth, useApp } from '../data/store';
import { Disclaimer, EvidenceBadge, NB_TABS, SectionHead, Sheet, SourceChip, SubTabs, TopBar } from '../ui/components';
import { Icon } from '../ui/icons';
import { Stepper } from '../ui/stepper';
import { NB_KNOWLEDGE } from '../knowledge/nb-items';
import {
  ageOf,
  dayAge,
  dayKeyOf,
  diaperStats,
  evalRedFlags,
  feedStats,
  HOME_LIST,
  HOSPITAL_LIST,
  jaundiceStage,
  jaundiceTrend,
  MANUAL_SYMPTOMS,
  METHOD_LABEL,
  nowISO,
  reminders,
  SIDE_LABEL,
  SITE_LABEL,
  siteLabel,
  siteRank,
  STAGE_LABEL,
  TEMP_BAND_LABEL,
  tempBand,
  tempStats,
  timeOf,
  TOP_SIGNALS,
  weightTrend,
  type DiaperLike,
  type FeedLike,
  type JaundiceLike,
  type JaundiceSite,
  type JaundiceTrend,
  type Latch,
  type Side,
  type SleepLike,
  type TempLike,
} from '../lib/nb/core';

/* ---------------- 数据装配 ---------------- */

type Rec<T> = T & { id: string };

export function useNb() {
  const s = useApp();
  /* 出生信息按「当前宝宝」取，不读 profile.nbBirth：
     双胎切到妹妹之后，日龄与体重下降必须按妹妹的出生时间和出生体重算。 */
  const birth = birthOf(s.profile);
  /* 页内切换宝宝（顶部常驻切换条）不会重建组件：下面这些 useMemo 用 eventsOf() 按当前宝宝
     过滤过，依赖只写 [s.events] 会留着上一个孩子的喂养/睡眠/尿便，切过去看着没变。
     把当前宝宝 id 放进依赖，切换时这些缓存全部重算。 */
  const activeBaby = activeBabyOf(s.profile);
  const activeId = activeBaby ? activeBaby.id : '';

  const feeds = useMemo(function (): Rec<FeedLike>[] {
    return eventsOf('nb_feed').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return {
        id: e.id,
        at: e.at,
        endAt: e.endAt,
        method: p.method as FeedLike['method'],
        side: p.side as Side | undefined,
        leftMin: p.leftMin as number | undefined,
        rightMin: p.rightMin as number | undefined,
        volumeMl: p.volumeMl as number | undefined,
        burped: Boolean(p.burped),
        latch: p.latch as Latch | undefined,
        cues: (p.cues as string[]) || [],
      };
    });
  }, [s.events, activeId]);

  const pumps = useMemo(function () {
    return eventsOf('nb_pump').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return {
        id: e.id,
        at: e.at,
        leftMin: Number(p.leftMin) || 0,
        rightMin: Number(p.rightMin) || 0,
        volumeMl: Number(p.volumeMl) || 0,
      };
    });
  }, [s.events, activeId]);

  const sleeps = useMemo(function (): Rec<SleepLike>[] {
    return eventsOf('nb_sleep').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return { id: e.id, at: e.at, endAt: e.endAt, kind: p.kind as string | undefined };
    });
  }, [s.events, activeId]);

  const diapers = useMemo(function (): Rec<DiaperLike>[] {
    return eventsOf('nb_diaper').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return {
        id: e.id,
        at: e.at,
        kind: p.kind as DiaperLike['kind'],
        wet: Boolean(p.wet),
        stoolColor: p.stoolColor as string | undefined,
      };
    });
  }, [s.events, activeId]);

  const weights = useMemo(function () {
    return eventsOf('nb_weight').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return { id: e.id, at: e.at, grams: Number(p.grams) || 0 };
    });
  }, [s.events, activeId]);

  const jaundices = useMemo(function (): Rec<JaundiceLike>[] {
    return eventsOf('nb_jaundice').map(function (e) {
      const p = e.payload as Record<string, unknown>;
      return { id: e.id, at: e.at, site: p.site as JaundiceSite, valueMgDl: p.valueMgDl as number | undefined };
    });
  }, [s.events, activeId]);

  const temps = useMemo(function (): Rec<TempLike>[] {
    return eventsOf('nb_temp')
      .map(function (e) {
        const p = e.payload as Record<string, unknown>;
        return { id: e.id, at: e.at, celsius: Number(p.celsius) || 0 };
      })
      .filter(function (t) {
        return t.celsius > 0;
      });
  }, [s.events, activeId]);

  const vitd = useMemo(function () {
    return eventsOf('nb_vitd').map(function (e) {
      return e.at.slice(0, 10);
    });
  }, [s.events, activeId]);

  const vax = useMemo(function () {
    return eventsOf('nb_vax').map(function (e) {
      return String((e.payload as Record<string, unknown>).code || '');
    });
  }, [s.events, activeId]);

  const checks = useMemo(function () {
    return eventsOf('nb_check').map(function (e) {
      return { id: e.id, at: e.at, payload: e.payload as Record<string, unknown> };
    });
  }, [s.events, activeId]);

  const tasks = useMemo(function () {
    const map: Record<string, boolean> = {};
    const rows = eventsOf('nb_task').slice().sort(function (a, b) {
      return (a.updatedAt || '') < (b.updatedAt || '') ? -1 : 1;
    });
    for (let i = 0; i < rows.length; i++) {
      const p = rows[i].payload as Record<string, unknown>;
      map[String(p.itemId)] = Boolean(p.on);
    }
    return map;
  }, [s.events, activeId]);

  return { s: s, birth: birth, feeds: feeds, pumps: pumps, sleeps: sleeps, diapers: diapers, weights: weights, jaundices: jaundices, temps: temps, vitd: vitd, vax: vax, checks: checks, tasks: tasks };
}

/* ---------------- 出生信息录入 ---------------- */

/** 出生信息录入 / 修改。initial 有值就是改已有的，不要让人重打一遍出生时间。 */
function BirthForm({ onDone, initial }: { onDone: () => void; initial?: { bornAt: string; birthWeightG: number; deliveryMode: 'vaginal' | 'csection' } }) {
  const [bornAt, setBornAt] = useState(initial ? initial.bornAt.slice(0, 16) : nowISO());
  const [weight, setWeight] = useState(initial && initial.birthWeightG ? String(initial.birthWeightG) : '');
  const [mode, setMode] = useState<'vaginal' | 'csection'>(initial ? initial.deliveryMode : 'vaginal');

  return (
    <div className="stack">
      <div className="field">
        <label className="field__label" htmlFor="nb-born-at">出生时间（精确到分钟，日龄按此计算）</label>
        <input id="nb-born-at" className="input" type="datetime-local" value={bornAt} onChange={(e) => setBornAt(e.target.value)} />
      </div>
      <div className="field">
        <div className="field__label">出生体重（g）</div>
        <Stepper
          value={weight}
          onChange={setWeight}
          label="出生体重"
          unit="克"
          start={3200}
          step={50}
          min={500}
          max={6000}
          hint="如 3200"
        />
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
        </div>
      </div>
      <button
        className="btn btn--primary btn--block"
        type="button"
        disabled={!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(bornAt)}
        onClick={() => {
          void setNbBirth({ bornAt: bornAt, birthWeightG: Number(weight) || 0, deliveryMode: mode });
          /* 只有第一次录入才顺手落一条出生体重。改出生时间/改体重时再落一条，
             体重曲线上就会多一个重复点，看起来像「同一天轻了 300 克」。 */
          if (!initial && Number(weight) > 0) {
            void addEvent('nb_weight', { grams: Number(weight), device: 'hospital' }, bornAt.slice(0, 10));
          }
          onDone();
        }}
      >
        保存并开始记录
      </button>
      <div className="note">
        <Icon name="info" />
        <span>数据只存本机与自建服务端；出生信息用于计算日龄、生理性体重下降与黄疸观察窗口。</span>
      </div>
    </div>
  );
}

/* ---------------- 红线弹窗 ---------------- */

function RedModal({ hits, onClose }: { hits: { label: string; action: string }[]; onClose: () => void }) {
  if (!hits.length) return null;
  return (
    <>
      <div className="sheet-mask" onClick={onClose} aria-hidden="true" />
      <div className="redmodal" role="alertdialog" aria-modal="true" aria-label="需要立即处理">
        <div className="redmodal__title">
          <Icon name="alert" />
          这些情况不要在家等
        </div>
        <div className="redmodal__list">
          {hits.map(function (h, i) {
            return (
              <div className="redmodal__item" key={i}>
                <span className="redmodal__idx">{i + 1}</span>
                <span className="redmodal__label">{h.label}</span>
                <span className="redmodal__act">{h.action}</span>
              </div>
            );
          })}
        </div>
        <div className="redmodal__foot">带好母子健康手册与体温记录，直接去儿科急诊。</div>
        <button className="btn btn--danger btn--block" type="button" onClick={onClose}>
          我知道了
        </button>
      </div>
    </>
  );
}

function RedBanner({ hits }: { hits: { label: string }[] }) {
  if (!hits.length) return null;
  return (
    <div className="redbanner">
      <Icon name="alert" />
      <span>
        红线信号 {hits.length} 条：{hits[0].label}
        {hits.length > 1 ? ' 等' : ''}
      </span>
    </div>
  );
}

/* ---------------- 今日 ---------------- */

export function NbToday({ go }: { go: (p: string) => void }) {
  const n = useNb();
  const [open, setOpen] = useState(false);
  const [alert, setAlert] = useState(false);
  const [tempIn, setTempIn] = useState('');
  const [tempMsg, setTempMsg] = useState('');
  const birth = n.birth;
  const today = n.s.today;
  /* 两个宝宝时，顶栏要说清现在记的是谁——「出生第 8 天」在两份档案下是两句话 */
  const baby = activeBabyOf(n.s.profile);
  const multi = (n.s.profile.babies || []).length > 1;
  const who = multi && baby ? baby.name : '';
  const eyebrow = who ? '新生儿喂养 · ' + who : '新生儿喂养 · 0–28 天';

  if (!birth) {
    return (
      <div className="page">
        <SubTabs items={NB_TABS} label="新生儿喂养导航" />
        <TopBar eyebrow={eyebrow} title="先填出生信息" />
        <div className="card">
          <SectionHead title="30 秒录入" sub="日龄、体重下降与黄疸窗口都从这里算起" />
          <BirthForm onDone={() => setOpen(false)} />
        </div>
        <Disclaimer />
      </div>
    );
  }

  const age = ageOf(birth.bornAt);
  const da = dayAge(birth.bornAt, today);
  const fs = feedStats(n.feeds, today);
  const ds = diaperStats(n.diapers, today);
  const wt = weightTrend(n.weights, birth.birthWeightG);
  const lastJ = n.jaundices.length ? n.jaundices[n.jaundices.length - 1] : null;
  const stage = jaundiceStage(da);
  const ts = tempStats(n.temps, today);
  const tBand = ts.last ? tempBand(ts.last.celsius) : 'normal';
  const rm = reminders({
    ageDays: da,
    ageHoursTotal: age.totalHours,
    vitdDoneToday: n.vitd.indexOf(today) >= 0,
    jaundiceDoneToday: lastJ ? dayKeyOf(lastJ.at) === today : false,
    hepb1Done: n.vax.indexOf('hepb1') >= 0,
    bcgDone: n.vax.indexOf('bcg') >= 0,
    hepb2Done: n.vax.indexOf('hepb2') >= 0,
    checkDoneToday: n.checks.some(function (c) {
      return c.at.slice(0, 10) === today;
    }),
  });
  const flags = evalRedFlags({
    ageDays: da,
    wet: ds.wet,
    firstStoolAt: ds.firstStoolAt,
    bornAt: birth.bornAt,
    weightLossPct: wt ? wt.lossPct : 0,
    jaundiceSite: lastJ ? lastJ.site : undefined,
    jaundiceAt: lastJ ? lastJ.at : undefined,
    symptoms: [],
    tempC: ts.last ? ts.last.celsius : undefined,
    tempAt: ts.last ? ts.last.at : undefined,
  });

  /** 记录体温：范围校验 → 落事件 → 按段位给一句话，红线交由上面的 evalRedFlags 判定 */
  async function saveTemp() {
    const v = Number(tempIn);
    if (!(v >= 34 && v <= 42)) {
      setTempMsg('请填 34–42 之间的体温，例如 36.8');
      return;
    }
    const c = Math.round(v * 10) / 10;
    await addEvent('nb_temp', { celsius: c, site: 'axillary' }, nowISO(), c.toFixed(1) + '℃');
    setTempIn('');
    const band = tempBand(c);
    setTempMsg(
      band === 'fever'
        ? '已记录。达到 38℃，3 月龄内按红线处理：立即就医。'
        : band === 'low'
          ? '已记录。低于 36℃，先保暖复测，同时准备就医。'
          : band === 'warm'
            ? '已记录。偏高，2 小时后复测；仍高则当日就诊。'
            : '已记录。'
    );
  }

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow={eyebrow} title={'出生第 ' + da + ' 天'} action="出生信息" icon="settings" onAction={() => setOpen(true)} />

      <RedBanner hits={flags.hits.filter(function (h) {
        return h.level >= 2;
      })} />

      <div className="card nb-hero">
        <div className="nb-hero__age">
          <span className="nb-hero__num">{da}</span>
          <span className="nb-hero__unit">天</span>
          <span className="nb-hero__sub">
            {age.hours} 小时 {age.minutes} 分
          </span>
        </div>
        <div className="nb-hero__meta">
          <span>{birth.deliveryMode === 'csection' ? '剖宫产' : '顺产'}</span>
          <span>出生 {birth.birthWeightG} g</span>
          <span>距上次喂养 {fs.lastAt ? (fs.sinceLastMin >= 0 ? fs.sinceLastMin + ' 分钟' : '—') : '未记录'}</span>
        </div>
        <div className="nb-hero__actions">
          <button className="btn btn--primary" type="button" onClick={() => go('/nb/feed')}>
            <Icon name="timer" size={16} /> 开始喂奶
          </button>
          <button className="btn btn--ghost" type="button" onClick={() => go('/nb/diaper')}>
            <Icon name="drop" size={16} /> 换尿布
          </button>
        </div>
      </div>

      <div className="section">
        <div className="tiles">
          <div className="tile">
            <div className="tile__label">今日喂养</div>
            <div className="tile__value">
              {fs.count}
              <span className="tile__unit">次</span>
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">湿尿布</div>
            <div className="tile__value">
              {ds.wet}
              <span className="tile__unit">/6</span>
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">体重变化</div>
            <div className="tile__value" style={{ fontSize: 18 }}>
              {wt ? (wt.lossPct > 0 ? '−' + wt.lossPct + '%' : '+' + Math.abs(wt.lossPct) + '%') : '—'}
            </div>
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="体温" sub="统一测腋温；36–37.4℃ 是常见范围" />
        <div className="card">
          <div className="rows">
            <div className="row">
              <span className="row__body">
                <span className="row__title">
                  {ts.last ? '最近 ' + ts.last.celsius.toFixed(1) + '℃' : '还没有体温记录'}
                  {ts.last ? (
                    <span className={'badge badge--' + (tBand === 'normal' ? 'ok' : tBand === 'warm' ? 'warn' : 'danger')}>
                      {TEMP_BAND_LABEL[tBand]}
                    </span>
                  ) : null}
                </span>
                <span className="row__sub">
                  {ts.last
                    ? timeOf(ts.last.at) +
                      ' · ' +
                      (dayKeyOf(ts.last.at) === today ? '今天' : dayKeyOf(ts.last.at)) +
                      ' · 今日已记 ' +
                      ts.todayCount +
                      ' 次'
                    : '每天固定两个时段测（如 8:00 / 20:00），吃奶后半小时再测'}
                </span>
              </span>
            </div>
          </div>
          <div className="nb-temp">
            <input
              className="input input--num nb-temp__input"
              inputMode="decimal"
              value={tempIn}
              placeholder="36.8"
              onChange={(e) => {
                setTempIn(e.target.value);
                setTempMsg('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveTemp();
              }}
            />
            <span className="nb-temp__unit">℃</span>
            <button className="btn btn--primary" type="button" onClick={() => void saveTemp()}>
              记录
            </button>
          </div>
          {tempMsg ? <div className="sheet-hint">{tempMsg}</div> : null}
          <div className="nm-notes">
            腋温 37.5–37.9℃ 先减一件、通风，2 小时后复测；≥38℃ 或 &lt;36℃ 直接走下面的红线。
            额温枪只作筛查，记数请用腋温，别混着比。
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="今日待办" sub="到点提醒，需保持页面打开" />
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
                    {r.done ? <span className="badge badge--ok">已完成</span> : r.level === 'due' ? <span className="badge badge--warn">待完成</span> : null}
                  </span>
                  <span className="row__sub">{r.sub}</span>
                </span>
                {!r.done && r.id === 'rm-vitd' ? (
                  <button className="sec-action" type="button" onClick={() => void addEvent('nb_vitd', { iu: 400 }, today)}>
                    打卡
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="看这三个数" action="详细" onAction={() => go('/nb/growth')} />
        <div className="card">
          <div className="rows">
            <div className="row">
              <span className="row__body">
                <span className="row__title">黄疸观察</span>
                <span className="row__sub">
                  {lastJ ? '今日已记：' + siteLabel(lastJ.site) : '今日未记录'} · {STAGE_LABEL[stage]}
                </span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </div>
            <div className="row">
              <span className="row__body">
                <span className="row__title">体重趋势</span>
                <span className="row__sub">
                  {wt ? wt.currentG + ' g · 下降 ' + wt.lossPct + '%' + (wt.recovered ? '（已恢复）' : '') : '尚未记录体重'}
                </span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </div>
            <div className="row">
              <span className="row__body">
                <span className="row__title">胎便</span>
                <span className="row__sub">
                  {ds.firstStoolAt ? '首次 ' + timeOf(ds.firstStoolAt) + '（生后 ' + Math.round((new Date(ds.firstStoolAt).getTime() - new Date(birth.bornAt).getTime()) / 3600000) + ' 小时）' : '尚未记录，24 小时内应排出'}
                </span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </div>
          </div>
          <div className="kcard__foot">
            <SourceChip sourceId="AAP-BF-2022" locator="Indicators of adequate intake" reviewedAt="2026-12-06" />
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="带去医院" />
        <div className="card card--flush">
          <button className="row" type="button" onClick={() => go('/report')}>
            <span className="row__icon">
              <Icon name="file" size={18} />
            </span>
            <span className="row__body">
              <span className="row__title">一周记录（给医生看）</span>
              <span className="row__sub">喂养、睡眠、尿便、体温、体重汇成一页，可打印或存 PDF</span>
            </span>
            <span className="row__trail">
              <Icon name="chevron" size={16} />
            </span>
          </button>
        </div>
      </div>

      <div className="section">
        <SectionHead title="出现这些，立刻走" action="全部红线" onAction={() => go('/nb/red')} />
        <div className="redcard">
          <div className="redcard__head">
            <Icon name="alert" />
            最高级红线（触发即弹窗）
          </div>
          <div className="redcard__list">
            {TOP_SIGNALS.map(function (m, i) {
              return (
                <div className="redcard__item" key={m.id}>
                  <span className="redcard__idx">{i + 1}</span>
                  <span>{m.label}</span>
                </div>
              );
            })}
          </div>
        </div>
        <button className="btn btn--ghost btn--block mt3" type="button" onClick={() => setAlert(true)}>
          我现在有这些情况（查看处理建议）
        </button>
      </div>

      <Disclaimer />
      <RedModal hits={alert ? TOP_SIGNALS : []} onClose={() => setAlert(false)} />

      <Sheet open={open} title={who ? '出生信息 · ' + who : '出生信息'} onClose={() => setOpen(false)}>
        <BirthForm initial={birth} onDone={() => setOpen(false)} />
      </Sheet>
    </div>
  );
}

/* ---------------- 喂养 ---------------- */

const CUES = ['张嘴觅食', '吃手', '扭动烦躁', '哭闹', '清醒安静'];

export function NbFeed() {
  const n = useNb();
  const today = n.s.today;
  const [side, setSide] = useState<Side>('L');
  const [running, setRunning] = useState(false);
  const [startAt, setStartAt] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [leftMin, setLeftMin] = useState(0);
  const [rightMin, setRightMin] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [cues, setCues] = useState<string[]>([]);
  const [latch, setLatch] = useState<Latch>('good');
  const [burped, setBurped] = useState(false);
  const [volume, setVolume] = useState('');
  /* 吸奶是独立一件事：泵出来存冰箱的奶，跟宝宝这一顿亲喂不是同一条记录。
     混进 nb_feed 会让「今日瓶喂量」把泵出的奶重复算一遍。 */
  const [pumpOpen, setPumpOpen] = useState(false);
  const [pL, setPL] = useState('');
  const [pR, setPR] = useState('');
  const [pMl, setPMl] = useState('');

  useEffect(
    function () {
      if (!running) return;
      const t = window.setInterval(function () {
        setElapsed(function (v) {
          return v + 1;
        });
      }, 1000);
      return function () {
        window.clearInterval(t);
      };
    },
    [running]
  );

  const fs = feedStats(n.feeds, today);
  const rows = n.feeds.filter(function (f) {
    return dayKeyOf(f.at) === today;
  });

  function start() {
    setRunning(true);
    setStartAt(nowISO());
    setElapsed(0);
    setLeftMin(0);
    setRightMin(0);
    setSide('L');
  }

  function swap() {
    const min = Math.floor(elapsed / 60);
    if (side === 'L') {
      setLeftMin(leftMin + min);
      setSide('R');
    } else {
      setRightMin(rightMin + min);
      setSide('L');
    }
    setElapsed(0);
  }

  function finish() {
    const min = Math.floor(elapsed / 60);
    const l = leftMin + (side === 'L' ? min : 0);
    const r = rightMin + (side === 'R' ? min : 0);
    setLeftMin(l);
    setRightMin(r);
    setRunning(false);
    setSheet(true);
  }

  async function save() {
    const vol = Number(volume) || 0;
    await addEvent(
      'nb_feed',
      {
        method: vol > 0 ? 'mixed' : 'breast',
        side: leftMin > 0 && rightMin > 0 ? 'both' : leftMin > 0 ? 'L' : 'R',
        leftMin: leftMin,
        rightMin: rightMin,
        volumeMl: vol || undefined,
        burped: burped,
        latch: latch,
        cues: cues,
      },
      startAt || nowISO(),
      leftMin + rightMin > 0 ? '左 ' + leftMin + ' 分 / 右 ' + rightMin + ' 分' : undefined
    );
    setSheet(false);
    setCues([]);
    setVolume('');
    setBurped(false);
    setElapsed(0);
    setLeftMin(0);
    setRightMin(0);
  }

  function fmt(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return (m < 10 ? '0' + m : String(m)) + ':' + (s < 10 ? '0' + s : String(s));
  }

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow="新生儿喂养" title="喂养计时与记录" />

      <div className="card nb-timer">
        <div className="nb-timer__sides">
          <button className={'nb-timer__side' + (running && side === 'L' ? ' nb-timer__side--on' : '')} type="button" onClick={() => setSide('L')}>
            <span>左侧</span>
            <em>{leftMin + (running && side === 'L' ? Math.floor(elapsed / 60) : 0)} 分</em>
          </button>
          <button className={'nb-timer__side' + (running && side === 'R' ? ' nb-timer__side--on' : '')} type="button" onClick={() => setSide('R')}>
            <span>右侧</span>
            <em>{rightMin + (running && side === 'R' ? Math.floor(elapsed / 60) : 0)} 分</em>
          </button>
        </div>
        <div className="nb-timer__clock">{fmt(elapsed)}</div>
        <div className="nb-timer__hint">
          {running ? '正在记录 ' + SIDE_LABEL[side] + '侧 · 以有效吸吮为准，不掐表' : '按需喂养，8 次以上/日；先吸空一侧再换边'}
        </div>
        <div className="nb-timer__btns">
          {!running ? (
            <button className="btn btn--primary btn--block" type="button" onClick={start}>
              开始
            </button>
          ) : (
            <>
              <button className="btn btn--ghost" type="button" onClick={swap}>
                换边
              </button>
              <button className="btn btn--primary" type="button" onClick={finish}>
                结束并保存
              </button>
            </>
          )}
        </div>
      </div>

      <div className="section">
        <SectionHead title="今日汇总" sub="左 / 右 / 瓶喂分开记" />
        <div className="tiles">
          <div className="tile">
            <div className="tile__label">次数</div>
            <div className="tile__value">
              {fs.count}
              <span className="tile__unit">次</span>
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">总时长</div>
            <div className="tile__value">
              {fs.totalMin}
              <span className="tile__unit">分</span>
            </div>
          </div>
          <div className="tile">
            <div className="tile__label">瓶喂</div>
            <div className="tile__value">
              {fs.volumeMl}
              <span className="tile__unit">ml</span>
            </div>
          </div>
        </div>
        <div className="note">
          <Icon name="info" />
          <span>
            左 {fs.leftMin} 分 / 右 {fs.rightMin} 分；最长间隔 {fs.longestGapMin} 分钟。夜间不必强拉间隔。
          </span>
        </div>
      </div>

      <div className="section">
        <SectionHead title="今天的每一次" action="补记" onAction={() => void addEvent('nb_feed', { method: 'formula', volumeMl: 30 }, nowISO())} />
        <div className="rows meal-rows">
          {rows.length ? (
            rows.map(function (f) {
              return (
                <div className="nb-log" key={f.id}>
                  <div className="nb-log__time">{timeOf(f.at)}</div>
                  <div className="nb-log__body">
                    <div className="nb-log__title">
                      {METHOD_LABEL[(f.method || 'breast') as keyof typeof METHOD_LABEL]}
                      {f.side ? ' · ' + SIDE_LABEL[f.side] : ''}
                      {f.leftMin || f.rightMin ? ' · 左 ' + (f.leftMin || 0) + '/右 ' + (f.rightMin || 0) + ' 分' : ''}
                      {f.volumeMl ? ' · ' + f.volumeMl + ' ml' : ''}
                    </div>
                    <div className="nb-log__sub">
                      {f.latch === 'good' ? '含接良好' : f.latch === 'fair' ? '含接一般' : f.latch === 'poor' ? '含接欠佳，建议看哺乳门诊' : ''}
                      {f.burped ? ' · 已拍嗝' : ''}
                      {f.cues && f.cues.length ? ' · ' + f.cues.join('/') : ''}
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="empty">今天还没有记录</div>
          )}
        </div>
      </div>

      <div className="section">
        <SectionHead title="吸奶" sub="泵出来的奶单独记，不算进宝宝这顿" action="记一次" onAction={() => setPumpOpen(true)} />
        <div className="rows meal-rows">
          {n.pumps.filter(function (p) {
            return dayKeyOf(p.at) === today;
          }).length ? (
            n.pumps
              .filter(function (p) {
                return dayKeyOf(p.at) === today;
              })
              .slice()
              .reverse()
              .map(function (p) {
                return (
                  <div className="row" key={p.id}>
                    <span className="row__body">
                      <span className="row__title">
                        吸奶
                        {p.leftMin || p.rightMin ? ' · 左 ' + p.leftMin + ' / 右 ' + p.rightMin + ' 分' : ''}
                        {p.volumeMl ? ' · ' + p.volumeMl + ' ml' : ''}
                      </span>
                      <span className="row__sub">{timeOf(p.at)}</span>
                    </span>
                  </div>
                );
              })
          ) : (
            <div className="empty">今天还没有吸奶记录</div>
          )}
        </div>
      </div>

      <Disclaimer />

      <Sheet open={pumpOpen} title="记一次吸奶" onClose={() => setPumpOpen(false)}>
        <div className="stack">
          <div className="field">
            <div className="field__label">左侧（分钟）</div>
            <input className="input input--num" inputMode="numeric" value={pL} onChange={(e) => setPL(e.target.value)} placeholder="如 12" />
          </div>
          <div className="field">
            <div className="field__label">右侧（分钟）</div>
            <input className="input input--num" inputMode="numeric" value={pR} onChange={(e) => setPR(e.target.value)} placeholder="如 10" />
          </div>
          <div className="field">
            <div className="field__label">这一侧泵出（ml，可留空）</div>
            <input className="input input--num" inputMode="numeric" value={pMl} onChange={(e) => setPMl(e.target.value)} placeholder="如 80" />
          </div>
          <div className="note">
            <Icon name="info" />
            <span>泵出的奶放冰箱，喂的时候按瓶喂记在「今天的每一次」里。</span>
          </div>
          <button
            className="btn btn--primary btn--block"
            type="button"
            onClick={function () {
              const l = Number(pL) || 0;
              const r = Number(pR) || 0;
              const ml = Number(pMl) || 0;
              if (!l && !r && !ml) return;
              void addEvent('nb_pump', { leftMin: l, rightMin: r, volumeMl: ml || undefined }, nowISO());
              setPL('');
              setPR('');
              setPMl('');
              setPumpOpen(false);
            }}
          >
            保存
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet} title="这一餐的情况" onClose={() => setSheet(false)}>
        <div className="stack">
          <div className="note">
            <Icon name="info" />
            <span>
              本次：左 {leftMin} 分 / 右 {rightMin} 分
            </span>
          </div>
          <div className="field">
            <div className="field__label">含接</div>
            <div className="seg">
              {(['good', 'fair', 'poor'] as Latch[]).map(function (v) {
                return (
                  <button key={v} type="button" className={'seg__btn' + (latch === v ? ' seg__btn--on' : '')} onClick={() => setLatch(v)}>
                    {v === 'good' ? '良好' : v === 'fair' ? '一般' : '欠佳'}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="field">
            <div className="field__label">饥饿信号（可多选）</div>
            <div className="chips chips--wrap">
              {CUES.map(function (c) {
                return (
                  <button
                    key={c}
                    type="button"
                    className={'chip' + (cues.indexOf(c) >= 0 ? ' chip--on' : '')}
                    onClick={() =>
                      setCues(function (cur) {
                        return cur.indexOf(c) >= 0
                          ? cur.filter(function (x) {
                              return x !== c;
                            })
                          : cur.concat([c]);
                      })
                    }
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="field">
            <div className="field__label">补充瓶喂（ml，可留空）</div>
            {/* 10ml 一档：奶量就是这么加起来的（30→40→50），比一位一位打快 */}
            <Stepper
              value={volume}
              onChange={setVolume}
              label="补充瓶喂量"
              unit="毫升"
              start={30}
              step={10}
              min={0}
              max={400}
              hint="如 30"
            />
          </div>
          <label className="nb-check-line">
            <input type="checkbox" checked={burped} onChange={(e) => setBurped(e.target.checked)} />
            <span>已拍嗝</span>
          </label>
          <button className="btn btn--primary btn--block" type="button" onClick={() => void save()}>
            保存这一餐
          </button>
        </div>
      </Sheet>
    </div>
  );
}

/* ---------------- 尿便 ---------------- */

const STOOL_COLORS = [
  { key: 'meconium', label: '墨绿（胎便）', cls: 'sw-meconium' },
  { key: 'transitional', label: '黄绿（过渡）', cls: 'sw-transitional' },
  { key: 'yellow', label: '金黄（母乳便）', cls: 'sw-yellow' },
  { key: 'green', label: '绿色', cls: 'sw-green' },
  { key: 'pale', label: '灰白（异常）', cls: 'sw-pale' },
  { key: 'bloody', label: '带血', cls: 'sw-bloody' },
];

export function NbDiaper() {
  const n = useNb();
  const today = n.s.today;
  const [sheet, setSheet] = useState<'urine' | 'stool' | null>(null);
  const [color, setColor] = useState('meconium');

  const ds = diaperStats(n.diapers, today);
  const rows = n.diapers.filter(function (d) {
    return dayKeyOf(d.at) === today;
  });

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow="新生儿" title="尿与便" />

      <div className="card">
        <div className="nb-gauge">
          <div className="nb-gauge__head">
            <span>今日湿尿布</span>
            <span className="nb-gauge__val">
              {ds.wet} / 6
            </span>
          </div>
          <div className="nb-gauge__bar">
            <div className="nb-gauge__fill" style={{ width: Math.min(100, (ds.wet / 6) * 100) + '%' }} />
          </div>
          <div className="nb-gauge__hint">
            {ds.wet >= 6 ? '达标：尿量提示摄入足够' : '生后第 4–5 天起应达 6 片/日，尿色淡黄为宜'}
          </div>
        </div>
        <div className="btnrow mt3">
          <button className="btn btn--primary" type="button" onClick={() => setSheet('urine')}>
            记一次尿
          </button>
          <button className="btn btn--ghost" type="button" onClick={() => setSheet('stool')}>
            记一次便
          </button>
        </div>
      </div>

      <div className="section">
        <SectionHead title="今日记录" sub={'便 ' + ds.stool + ' 次'} />
        <div className="rows meal-rows">
          {rows.length ? (
            rows.map(function (d) {
              const c = STOOL_COLORS.filter(function (x) {
                return x.key === d.stoolColor;
              })[0];
              return (
                <div className="nb-log" key={d.id}>
                  <div className="nb-log__time">{timeOf(d.at)}</div>
                  <div className="nb-log__body">
                    <div className="nb-log__title">{d.kind === 'urine' ? '尿' : d.kind === 'mixed' ? '尿 + 便' : '便'}</div>
                    {c ? <div className="nb-log__sub">{c.label}</div> : null}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="empty">还没有记录。胎便应在 24 小时内排出。</div>
          )}
        </div>
        <div className="kcard__foot">
          <SourceChip sourceId="UTD-NB-ROUTINE" locator="Meconium passage and stool transition" reviewedAt="2026-12-06" />
        </div>
      </div>

      <Disclaimer />

      <Sheet open={sheet !== null} title={sheet === 'urine' ? '记一次尿' : '记一次便'} onClose={() => setSheet(null)}>
        <div className="stack">
          {sheet === 'stool' ? (
            <div className="field">
              <div className="field__label">颜色</div>
              <div className="nb-swatches">
                {STOOL_COLORS.map(function (c) {
                  return (
                    <button
                      key={c.key}
                      type="button"
                      className={'nb-swatch' + (color === c.key ? ' nb-swatch--on' : '')}
                      onClick={() => setColor(c.key)}
                    >
                      <span className={'nb-swatch__dot ' + c.cls} />
                      <span className="nb-swatch__label">{c.label}</span>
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
            className="btn btn--primary btn--block"
            type="button"
            onClick={() => {
              void addEvent(
                'nb_diaper',
                sheet === 'urine' ? { kind: 'urine', wet: true } : { kind: 'stool', wet: false, stoolColor: color },
                nowISO()
              );
              setSheet(null);
            }}
          >
            保存
          </button>
        </div>
      </Sheet>
    </div>
  );
}

/* ---------------- 体重 / 黄疸 ---------------- */

/** 黄疸走势：横轴日龄，纵轴黄染到达部位。部位比单次数值可靠，也更容易看出方向。 */
function JaundiceChart({ trend }: { trend: JaundiceTrend }) {
  const W = 320;
  const H = 156;
  const L = 34;
  const R = 10;
  const T = 10;
  const B = 18;
  const span = Math.max(6, trend.maxAge);
  const rows = ['面', '胸', '腹', '四肢', '手脚'];

  function px(day: number): number {
    return L + (Math.min(day, span) * (W - L - R)) / span;
  }
  function py(rank: number): number {
    return H - B - (rank * (H - T - B)) / 4;
  }

  const bands = [
    { from: 0, to: 3, cls: 'rising' },
    { from: 4, to: 5, cls: 'peak' },
    { from: 6, to: 13, cls: 'fading' },
  ];

  return (
    <>
      <svg className="chart nb-jchart" viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label="黄疸走势">
        {bands.map(function (b) {
          const x1 = px(b.from);
          const x2 = px(b.to + 1);
          if (x2 <= L) return null;
          return (
            <rect
              key={b.cls}
              className={'nb-jband nb-jband--' + b.cls}
              x={x1}
              y={T}
              width={Math.max(0, x2 - x1)}
              height={H - T - B}
            />
          );
        })}
        {rows.map(function (label, i) {
          return (
            <g key={label}>
              <line className="chart__grid" x1={L} y1={py(i)} x2={W - R} y2={py(i)} />
              <text className="chart__tick" x={2} y={py(i) + 3}>
                {label}
              </text>
            </g>
          );
        })}
        {trend.points.length > 1 ? (
          <polyline
            className="chart__line"
            points={trend.points
              .map(function (p) {
                return px(p.ageDay) + ',' + py(p.rank);
              })
              .join(' ')}
          />
        ) : null}
        {trend.points.map(function (p, i) {
          return (
            <circle
              key={p.at + '-' + i}
              className={'chart__dot' + (p.site === 'palms_soles' ? ' nb-jdot--danger' : '')}
              cx={px(p.ageDay)}
              cy={py(p.rank)}
              r={p.site === 'palms_soles' ? 4 : 3}
            />
          );
        })}
        <text className="chart__tick" x={L} y={H - 4}>
          第 0 天
        </text>
        <text className="chart__tick" x={W - R} y={H - 4} textAnchor="end">
          第 {span} 天
        </text>
      </svg>
      <div className="nb-legend">
        <span>
          <i className="nb-legend__band nb-legend__band--rising" />
          上升期
        </span>
        <span>
          <i className="nb-legend__band nb-legend__band--peak" />
          高峰期
        </span>
        <span>
          <i className="nb-legend__band nb-legend__band--fading" />
          消退期
        </span>
      </div>
    </>
  );
}

export function NbGrowth() {
  const n = useNb();
  const today = n.s.today;
  const [w, setW] = useState('');
  const [site, setSite] = useState<JaundiceSite>('face');
  const [sheet, setSheet] = useState(false);

  const birth = n.birth;
  if (!birth) {
    return (
      <div className="page">
        <TopBar eyebrow="新生儿" title="体重与黄疸" />
        <div className="card">
          <div className="empty">先录入出生信息</div>
        </div>
      </div>
    );
  }

  const da = dayAge(birth.bornAt, today);
  const wt = weightTrend(n.weights, birth.birthWeightG);
  const stage = jaundiceStage(da);
  const lastJ = n.jaundices.length ? n.jaundices[n.jaundices.length - 1] : null;
  const jt = jaundiceTrend(n.jaundices, birth.bornAt);

  const sorted = n.weights.slice().sort(function (a, b) {
    return a.at < b.at ? -1 : 1;
  });
  const W = 320;
  const H = 150;
  const maxG = Math.max(birth.birthWeightG, ...sorted.map((x) => x.grams));
  const minG = Math.min(...sorted.map((x) => x.grams), Math.round(birth.birthWeightG * 0.85));
  const span = Math.max(1, maxG - minG);
  function px(i: number): number {
    return sorted.length <= 1 ? W / 2 : 12 + (i * (W - 24)) / (sorted.length - 1);
  }
  function py(g: number): number {
    return H - 14 - ((g - minG) / span) * (H - 28);
  }

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow="新生儿" title="体重与黄疸" action="记录体重" icon="plus" onAction={() => setSheet(true)} />

      <div className="card">
        <div className="kcard__top">
          <div className="kcard__title">体重趋势</div>
          <EvidenceBadge evidence="guideline" />
        </div>
        {wt ? (
          <>
            <div className="nb-weight">
              <span className="nb-weight__num">{wt.currentG}</span>
              <span className="nb-weight__unit">g</span>
              <span className={'nb-weight__delta nb-weight__delta--' + wt.band}>
                {wt.lossPct > 0 ? '较出生 −' + wt.lossPct + '%' : '较出生 +' + Math.abs(wt.lossPct) + '%'}
              </span>
            </div>
            <svg className="chart" viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label="体重曲线">
              <line className="chart__grid" x1="8" y1={py(birth.birthWeightG)} x2={W - 8} y2={py(birth.birthWeightG)} strokeDasharray="4 3" />
              <line className="nb-line7" x1="8" y1={py(birth.birthWeightG * 0.93)} x2={W - 8} y2={py(birth.birthWeightG * 0.93)} strokeDasharray="2 4" />
              <line className="nb-line10" x1="8" y1={py(birth.birthWeightG * 0.9)} x2={W - 8} y2={py(birth.birthWeightG * 0.9)} strokeDasharray="2 4" />
              <polyline
                className="chart__line"
                points={sorted
                  .map(function (x, i) {
                    return px(i) + ',' + py(x.grams);
                  })
                  .join(' ')}
              />
              {sorted.map(function (x, i) {
                return <circle className="chart__dot" key={x.id} cx={px(i)} cy={py(x.grams)} r="3" />;
              })}
            </svg>
            <div className="nb-legend">
              <span>
                <i className="nb-legend__dash" />
                出生体重
              </span>
              <span>
                <i className="nb-legend__dot7" />
                −7%（中国营养学会）
              </span>
              <span>
                <i className="nb-legend__dot10" />
                −10%（UpToDate/AAP）
              </span>
            </div>
            <div className="kcard__body">
              <p>
                {wt.band === 'above10'
                  ? '已超过 10% 口径：当天就诊评估，同时检查含接与喂养频率，不要自行加奶粉。'
                  : wt.band === 'above7'
                    ? '已超过 7% 口径但未到 10%：先评估含接与喂养频率，加强哺乳支持；若伴尿量减少或嗜睡，当天就诊。'
                    : wt.recovered
                      ? '已回到出生体重，继续按需喂养。'
                      : '在生理性下降范围内，2–3 天达最低点后应逐步回升。'}
              </p>
              <p className="small muted">
                两个口径并列显示，本工具不替你二选一。剖宫产、纯母乳者下降幅度常更明显。
              </p>
            </div>
            <div className="kcard__foot">
              <SourceChip sourceId="CNS-0-6-2016" locator="体重下降 ≤7% 应坚持纯母乳喂养" reviewedAt="2026-12-06" />
            </div>
          </>
        ) : (
          <div className="empty">还没有体重记录</div>
        )}
      </div>

      <div className="section">
        <SectionHead
          title="黄疸走势"
          sub={
            jt.worst
              ? '到过的最深部位：' + siteLabel(jt.worst.site) + ' · 第 ' + jt.worst.ageDay + ' 天'
              : '还没有打卡记录'
          }
        />
        <div className="card">
          {jt.points.length ? (
            <>
              <JaundiceChart trend={jt} />
              <div className="kcard__body">
                <p>{jt.note}</p>
                <p className="small muted">
                  横轴是出生第几天，纵轴是黄染最远到的部位。部位向上爬说明在变深，往回退说明在消退；趋势比单次判断可靠。
                </p>
              </div>
            </>
          ) : (
            <div className="empty">每天在同一光线下看一次，记录黄染最远到的部位，这里会画出走势</div>
          )}
          <div className="kcard__foot">
            <SourceChip sourceId="AAP-HYPERBIL-2022" locator="Follow-up and escalation thresholds" reviewedAt="2026-12-06" />
          </div>
        </div>
      </div>

      <div className="section">
        <SectionHead title="黄疸打卡" sub={'生后第 ' + da + ' 天 · ' + STAGE_LABEL[stage]} />
        <div className="card">
          <div className="nb-sites">
            {(['face', 'chest', 'abdomen', 'limbs', 'palms_soles'] as JaundiceSite[]).map(function (s2) {
              const on = lastJ && lastJ.site === s2;
              return (
                <button key={s2} type="button" className={'nb-site' + (on ? ' nb-site--on' : '')} onClick={() => setSite(s2)}>
                  <span className="nb-site__rank">{siteRank(s2) + 1}</span>
                  <span>{SITE_LABEL[s2]}</span>
                </button>
              );
            })}
          </div>
          <div className="note">
            <Icon name="info" />
            <span>自然光下轻压皮肤看底色，记录黄染最远到的部位；数值判断交给经皮或血胆红素测量。</span>
          </div>
          <button
            className="btn btn--primary btn--block mt3"
            type="button"
            onClick={() => void addEvent('nb_jaundice', { site: site }, today)}
          >
            记录今天：{SITE_LABEL[site]}
          </button>
          {site === 'palms_soles' ? (
            <div className="note note--danger mt3">
              <Icon name="alert" />
              <span>黄染到达手心脚心属需要尽快就诊的信号，请立即就医。</span>
            </div>
          ) : null}
          <div className="kcard__foot">
            <SourceChip sourceId="AAP-HYPERBIL-2022" locator="Follow-up and escalation thresholds" reviewedAt="2026-12-06" />
          </div>
        </div>
      </div>

      <Disclaimer />

      <Sheet open={sheet} title="记录体重" onClose={() => setSheet(false)}>
        <div className="stack">
          <div className="field">
            <div className="field__label">体重（g）· 同一台秤、同一时间</div>
            {/* 一档 10g：家里那台婴儿秤就是这个精度，50g 一档会跳过真实变化 */}
            <Stepper
              value={w}
              onChange={setW}
              label="体重"
              unit="克"
              start={3020}
              step={10}
              min={500}
              max={20000}
              hint="如 3020"
            />
          </div>
          <button
            className="btn btn--primary btn--block"
            type="button"
            onClick={() => {
              void addEvent('nb_weight', { grams: Number(w) || 0, device: 'home' }, today);
              setW('');
              setSheet(false);
            }}
          >
            保存
          </button>
        </div>
      </Sheet>
    </div>
  );
}

/* ---------------- 核查 ---------------- */

export function NbCheck() {
  const n = useNb();
  const today = n.s.today;
  const [symptoms, setSymptoms] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const birth = n.birth;
  const da = birth ? dayAge(birth.bornAt, today) : 0;
  const fs = feedStats(n.feeds, today);
  const ds = diaperStats(n.diapers, today);
  const wt = birth ? weightTrend(n.weights, birth.birthWeightG) : null;
  const lastJ = n.jaundices.length ? n.jaundices[n.jaundices.length - 1] : null;
  const ckTs = tempStats(n.temps, today);
  const ckLastT = ckTs.last;
  const flags = evalRedFlags({
    ageDays: da,
    wet: ds.wet,
    firstStoolAt: ds.firstStoolAt,
    bornAt: birth ? birth.bornAt : '',
    weightLossPct: wt ? wt.lossPct : 0,
    jaundiceSite: lastJ ? lastJ.site : undefined,
    jaundiceAt: lastJ ? lastJ.at : undefined,
    symptoms: symptoms,
    tempC: ckLastT ? ckLastT.celsius : undefined,
    tempAt: ckLastT ? ckLastT.at : undefined,
  });

  const items = [
    { key: 'wet', ok: ds.wet >= 6, label: '湿尿布 ≥6 片且尿色淡', sub: '今日 ' + ds.wet + ' 片' },
    { key: 'stool', ok: Boolean(ds.firstStoolAt), label: '胎便已排出并转黄', sub: ds.firstStoolAt ? '首次 ' + timeOf(ds.firstStoolAt) : '尚未记录' },
    { key: 'feeds', ok: fs.count >= 8, label: '喂养 8 次以上', sub: '今日 ' + fs.count + ' 次' },
    {
      key: 'temp',
      ok: Boolean(ckLastT && ckLastT.celsius >= 36 && ckLastT.celsius < 37.5),
      label: '体温 36–37.4℃（腋温）',
      sub: ckLastT
        ? timeOf(ckLastT.at) + ' 记 ' + ckLastT.celsius.toFixed(1) + '℃' + (ckTs.todayCount ? ' · 今日 ' + ckTs.todayCount + ' 次' : '')
        : '今天还没记',
    },
    { key: 'weight', ok: Boolean(wt && wt.band !== 'above10'), label: '体重在可接受区间', sub: wt ? '下降 ' + wt.lossPct + '%' : '未记录' },
    {
      key: 'jaundice',
      ok: Boolean(lastJ && dayKeyOf(lastJ.at) === today && siteRank(lastJ.site) <= 2),
      label: '黄疸未越过腹部',
      sub: lastJ ? (dayKeyOf(lastJ.at) === today ? '今日已记：' + siteLabel(lastJ.site) : '最新记录：' + siteLabel(lastJ.site)) : '今日未记录',
    },
    { key: 'calm', ok: true, label: '吃饱后安静或自行松口', sub: '主观判断，勾选即可' },
  ];

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow="新生儿" title="今天吃够了吗" action="保存小结" icon="check" onAction={() => {
        void addEvent('nb_check', { wet: ds.wet, stool: ds.stool, feeds: fs.count, weightG: wt ? wt.currentG : 0, symptoms: symptoms }, today);
        setSaved(true);
      }} />

      {saved ? (
        <div className="note">
          <Icon name="check" />
          <span>已保存今日小结。</span>
        </div>
      ) : null}

      <div className="card">
        <div className="nb-check-list">
          {items.map(function (it) {
            return (
              <div className={'nb-check-item' + (it.ok ? ' nb-check-item--ok' : '')} key={it.key}>
                <span className="nb-check-box">{it.ok ? <Icon name="check" size={14} /> : null}</span>
                <span className="nb-check-text">
                  <span className="nb-check-label">{it.label}</span>
                  <span className="nb-check-sub">{it.sub}</span>
                </span>
              </div>
            );
          })}
        </div>
        <div className="kcard__foot">
          <SourceChip sourceId="AAP-BF-2022" locator="Indicators of adequate intake" reviewedAt="2026-12-06" />
        </div>
      </div>

      <div className="section">
        <SectionHead title="今天有没有这些情况" sub="勾选后立即给出去向建议" />
        <div className="card">
          <div className="chips chips--wrap">
            {MANUAL_SYMPTOMS.map(function (m) {
              return (
                <button
                  key={m.id}
                  type="button"
                  className={'chip' + (symptoms.indexOf(m.id) >= 0 ? ' chip--on' : '')}
                  onClick={() =>
                    setSymptoms(function (cur) {
                      return cur.indexOf(m.id) >= 0
                        ? cur.filter(function (x) {
                            return x !== m.id;
                          })
                        : cur.concat([m.id]);
                    })
                  }
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <RedModal hits={flags.level >= 2 ? flags.hits : []} onClose={() => setSymptoms([])} />
      <Disclaimer />
    </div>
  );
}

/* ---------------- 清单 ---------------- */

export function NbPlan() {
  const n = useNb();
  const list = function (rows: { id: string; text: string }[]) {
    const done = rows.filter(function (r) {
      return n.tasks[r.id];
    }).length;
    return (
      <div className="card">
        <div className="nb-list__head">
          <span className="kcard__title">{rows === HOSPITAL_LIST ? '住院期（院内完成）' : '回家后（前两周）'}</span>
          <span className="nb-list__count">
            {done}/{rows.length}
          </span>
        </div>
        <div className="nb-check-list">
          {rows.map(function (r) {
            const on = Boolean(n.tasks[r.id]);
            return (
              <button
                className={'nb-check-item nb-check-item--btn' + (on ? ' nb-check-item--ok' : '')}
                key={r.id}
                type="button"
                onClick={() => void addEvent('nb_task', { itemId: r.id, on: !on })}
              >
                <span className="nb-check-box">{on ? <Icon name="check" size={14} /> : null}</span>
                <span className="nb-check-text">
                  <span className="nb-check-label">{r.text}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow="新生儿" title="两张清单" />
      <div className="section">{list(HOSPITAL_LIST)}</div>
      <div className="section">{list(HOME_LIST)}</div>
      <Disclaimer />
    </div>
  );
}

/* ---------------- 依据 ---------------- */

export function NbKnow() {
  const [open, setOpen] = useState('');
  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow="新生儿喂养" title="依据与说明" />
      <div className="note">
        <Icon name="info" />
        <span>全部条目均标注来源机构、文件名、年份与定位；数值只在原文支持时给出，否则写「请咨询医生」。</span>
      </div>
      <div className="stack">
        {NB_KNOWLEDGE.map(function (k) {
          const expanded = open === k.id;
          return (
            <div className={'card' + (expanded ? ' nb-k--open' : '')} key={k.id}>
              <button className="nb-k-head" type="button" onClick={() => setOpen(expanded ? '' : k.id)}>
                <span className="nb-k-title">{k.title}</span>
                <span className="nb-k-right">
                  <EvidenceBadge evidence={k.evidence} />
                  <Icon name="chevron" size={15} />
                </span>
              </button>
              <div className="kcard__body">
                <p>{k.summary}</p>
              </div>
              {expanded && k.body ? (
                <div className="kcard__body nb-k-more">
                  {k.body.map(function (p, i) {
                    return <p key={i}>{p}</p>;
                  })}
                  {k.numbers ? (
                    <div className="rows rows--wrap mt3">
                      {k.numbers.map(function (n2) {
                        return (
                          <div className="row" key={n2.label}>
                            <span className="row__body">
                              <span className="row__title">{n2.label}</span>
                              {n2.note ? <span className="row__sub">{n2.note}</span> : null}
                            </span>
                            <span className="row__trail">
                              {n2.value}
                              {n2.unit ? ' ' + n2.unit : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  {k.kind === 'myth' && k.correct ? (
                    <div className="myth mt3">
                      <div className="myth__tag">正确做法</div>
                      <div className="myth__right">{k.correct}</div>
                    </div>
                  ) : null}
                  {k.note ? <p className="small muted">{k.note}</p> : null}
                </div>
              ) : null}
              <div className="kcard__foot">
                <SourceChip sourceId={k.sourceId} locator={k.sourceLocator} reviewedAt={k.reviewedAt} />
              </div>
            </div>
          );
        })}
      </div>
      <Disclaimer />
    </div>
  );
}

/* ---------------- 红线 ---------------- */

export function NbRed() {
  const [alert, setAlert] = useState(false);
  return (
    <div className="page">
      <SubTabs items={NB_TABS} label="新生儿喂养导航" />
      <TopBar eyebrow="新生儿" title="就医红线" />
      <div className="redcard">
        <div className="redcard__head">
          <Icon name="alert" />
          触发即弹窗的最高级信号
        </div>
        <div className="redcard__list">
          {MANUAL_SYMPTOMS.filter(function (m) {
            return m.level === 3;
          }).map(function (m, i) {
            return (
              <div className="redcard__item" key={m.id}>
                <span className="redcard__idx">{i + 1}</span>
                <span>
                  {m.label}
                  <em className="meal-action">{m.action}</em>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <SectionHead title="当日就诊也要去" sub="不满足上述条件，但今天内应看医生" />
        <div className="card">
          <div className="rows">
            {MANUAL_SYMPTOMS.filter(function (m) {
              return m.level === 2;
            }).map(function (m) {
              return (
                <div className="row" key={m.id}>
                  <span className="row__body">
                    <span className="row__title">{m.label}</span>
                  </span>
                  <span className="row__trail">当日就诊</span>
                </div>
              );
            })}
            <div className="row">
              <span className="row__body">
                <span className="row__title">黄疸持续超过 2 周（足月儿）</span>
              </span>
              <span className="row__trail">当日就诊</span>
            </div>
          </div>
        </div>
      </div>

      <button className="btn btn--danger btn--block" type="button" onClick={() => setAlert(true)}>
        我现在有这些情况
      </button>
      <RedModal hits={alert ? MANUAL_SYMPTOMS.filter(function (m) {
        return m.level === 3;
      }) : []} onClose={() => setAlert(false)} />
      <Disclaimer />
    </div>
  );
}
