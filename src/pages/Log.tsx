import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addEvent,
  appointmentsOf,
  clearAppointment,
  deleteEvent,
  doneNodeIds,
  eventsOf,
  feesOf,
  setAppointment,
  toggleNodeDone,
  updateProfile,
  useApp,
  type Appt,
} from '../data/store';
import { feeByNode, fmtMoney, type FeeRec } from '../lib/fee';
import { FeeForm, FeeTab, NodeFeeBlock } from './Fee';
import { gestationOf, roadmapOf } from '../lib/derive';
import { fmtCN, fmtDot, hhmmOf, nowISO, relDays, ymdOf } from '../lib/date';
import { eventTitle } from '../lib/eventTitle';
import { toastSaved } from '../ui/toast';
import type { Ev, FileRec } from '../data/db';
import { addPhotos, listPhotos, photoBytes, photoCounts, removePhoto, PHOTOS_PER_NODE, syncPhotos } from '../data/photos';
import type { ScheduledNode } from '../lib/schedule';
import { metricsOfNode } from '../lib/metrics';
import { Disclaimer, SectionHead, Sheet, SourceChip, StateBadge, UndoBtn } from '../ui/components';
import { useFetalSession, useQuickRecord } from '../ui/quick-record';
import { FetalBigButton, FetalHistory, FetalMeta, FetalOptions, FetalTrend } from '../ui/fetal';
import { ContractionBigButton, ContractionHistory } from '../ui/contraction';
import { buildFetalBackfill, fetalDayReports, fetalEventTag, fetalSummary } from '../lib/fetal/core';
import {
  buildContractionPayload,
  contractionNote,
  contractionViews,
  formatPadClock,
  lastContractionEndMs,
} from '../lib/contraction/core';
import { Icon } from '../ui/icons';
import { Stepper } from '../ui/stepper';
import { KNOWLEDGE } from '../knowledge/items';
import { param } from '../lib/url';
import { isKind, NODE_VITAL, VitalTab, type Kind } from './Vital';

type Tab = 'check' | 'vital' | 'count' | 'med' | 'fee';

export function Log({ go, qs }: { go: (path: string) => void; qs: string }) {
  const s = useApp();
  /* ?vital=glucose 是指标参考页点过来的深链：直接落在体征 tab 并弹出对应表单。
     只在挂载时读一次——之后用户点 tab、关弹层都不该被查询串拽回去。 */
  const want = param(qs, 'vital');
  const [tab, setTab] = useState<Tab>(want ? 'vital' : 'check');
  const [detail, setDetail] = useState<ScheduledNode | null>(null);
  const [editing, setEditing] = useState(false);
  /* 表单提到这一层，是为了让「产检节点」能直接把对应体征的表单打开：
     看完 OGTT 节点就顺手把三个数记进去，不用自己再摸回体征 tab。 */
  const [vital, setVital] = useState<Kind | null>(isKind(want) ? want : null);
  /* 花费表单提到这一层，理由和 vital 一样：节点弹层里点「记这笔花费」时，
     要先把节点弹层关掉再开花费表单——两层 Sheet 叠在一起，谁盖谁看层叠上下文的脸色
     （PhotoView 当初就是因为这个才提到最外层）。 */
  const [feeEdit, setFeeEdit] = useState<{ rec: FeeRec | null; nodeId: string } | null>(null);
  const g = gestationOf(s.profile, s.today);
  const nodes = roadmapOf(s.profile, s.today, doneNodeIds());
  const appts = appointmentsOf();
  const feeSum = feeByNode(feesOf());

  /* 每个节点挂了几张报告单。只读键不读图——时间轴要显示「3 张」，
     为此把每张几百 KB 的照片都读进内存不划算。 */
  const [counts, setCounts] = useState<Record<string, number>>({});
  /* 照片增删的计数器。角标靠 counts 刷新，弹层里的缩略图列表靠自己那份 state，
     两边不同步会出现「角标没了，缩略图还在」——所以用一个数把两处一起推一下。 */
  const [photoVer, setPhotoVer] = useState(0);
  const [photo, setPhoto] = useState<FileRec | null>(null);
  const refreshCounts = useCallback(function () {
    setPhotoVer(function (v) {
      return v + 1;
    });
    void photoCounts()
      .then(setCounts)
      .catch(function () {
        /* 附件表还没建起来（旧内核里升级失败）时，时间轴不显示角标就行，不该挡住整页 */
      });
  }, []);
  useEffect(
    function () {
      refreshCounts();
    },
    [refreshCounts]
  );

  return (
    <div className="page page--log">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">
            孕 {g.weeks} 周 {g.dayInWeek} 天 · {g.monthLabel}
          </div>
          <h1 className="topbar__title">孕期记录</h1>
        </div>
        <div className="topbar__actions">
          <button className="iconbtn" type="button" aria-label="修正预产期" onClick={() => setEditing(true)}>
            <Icon name="settings" size={19} />
          </button>
        </div>
      </div>

      <div className="seg">
        {([
          ['check', '产检'],
          ['vital', '体征'],
          ['count', '胎动宫缩'],
          ['med', '症状用药'],
          ['fee', '花费'],
        ] as [Tab, string][]).map(function (pair) {
          return (
            <button
              key={pair[0]}
              type="button"
              className={'seg__btn' + (tab === pair[0] ? ' seg__btn--on' : '')}
              onClick={() => setTab(pair[0])}
            >
              {pair[1]}
            </button>
          );
        })}
      </div>

      {tab === 'check' ? <CheckTab nodes={nodes} appts={appts} counts={counts} fees={feeSum} onDetail={setDetail} /> : null}
      {tab === 'vital' ? <VitalTab form={vital} onForm={setVital} /> : null}
      {tab === 'count' ? <CountTab /> : null}
      {tab === 'med' ? <MedTab /> : null}
      {tab === 'fee' ? <FeeTab nodes={nodes} onOpen={(rec, nodeId) => setFeeEdit({ rec: rec, nodeId: nodeId })} /> : null}

      <Disclaimer />

      <NodeSheet
        node={detail}
        appt={detail ? appts[detail.id] : undefined}
        go={go}
        onClose={() => setDetail(null)}
        onPhotos={refreshCounts}
        photoVer={photoVer}
        onOpenPhoto={setPhoto}
        onRecord={(k) => {
          setDetail(null);
          setTab('vital');
          setVital(k);
        }}
        onFee={() => {
          const id = detail ? detail.id : '';
          setDetail(null);
          setFeeEdit({ rec: null, nodeId: id });
        }}
        onToggle={() => {
          if (detail) toggleNodeDone(detail.id);
        }}
      />
      {/* 大图放在这层，不嵌在节点弹层里：两层弹层用同一个 z-index，
          套在一起时谁盖谁要看 DOM 与层叠上下文的脸色，放在同一层最省事。 */}
      <PhotoView
        photo={photo}
        onClose={() => setPhoto(null)}
        onGone={() => {
          setPhoto(null);
          refreshCounts();
        }}
      />
      <ProfileSheet open={editing} onClose={() => setEditing(false)} today={s.today} />

      {/* key 里带 id：从「新增」切到「改某一条」时组件要重建，
          否则输入框还留着上一笔的值（useState 的初值只读一次）。 */}
      <FeeForm
        key={feeEdit ? (feeEdit.rec ? 'fee-' + feeEdit.rec.id : 'fee-new-' + feeEdit.nodeId) : 'fee-off'}
        open={!!feeEdit}
        rec={feeEdit ? feeEdit.rec : null}
        presetNode={feeEdit ? feeEdit.nodeId : ''}
        nodes={nodes}
        onClose={() => setFeeEdit(null)}
      />
    </div>
  );
}

function CheckTab({
  nodes,
  appts,
  counts,
  fees,
  onDetail,
}: {
  nodes: ScheduledNode[];
  appts: Record<string, Appt>;
  counts: Record<string, number>;
  /** 每个节点已经记了多少花费：时间轴上直接显示「已记 ¥312」，不用再点进去看 */
  fees: Record<string, { total: number; count: number }>;
  onDetail: (n: ScheduledNode) => void;
}) {
  const s = useApp();
  const overdue = nodes.filter(function (n) {
    return n.state === 'overdue';
  }).length;
  /* 已约且还没到的那几次：按日期升序，取最近一次做标题副说明。
     原来这里只写「按当前孕周自动标记状态」——等于在描述功能而不是给信息。 */
  const booked = nodes
    .filter(function (n) {
      return appts[n.id] && appts[n.id].date >= s.today && n.state !== 'done';
    })
    .sort(function (a, b) {
      return appts[a.id].date < appts[b.id].date ? -1 : 1;
    });
  const nextAppt = booked[0];
  const sub = nextAppt
    ? '下次 ' + fmtCN(appts[nextAppt.id].date) +
      (appts[nextAppt.id].time ? ' ' + appts[nextAppt.id].time : '') +
      ' · ' + nextAppt.name +
      (booked.length > 1 ? '（共 ' + booked.length + ' 个已约）' : '')
    : overdue
      ? '有 ' + overdue + ' 个节点已逾期，请尽快补检'
      : '点节点可填预约时间、看指标参考';

  return (
    <>
      <div className="section">
        <SectionHead title="产检时间轴" sub={sub} />
        <div className="card card--flush">
          <div className="tl">
            {nodes.map(function (n) {
              const ap = appts[n.id];
              return (
                <div className="tl__item" key={n.id}>
                  <span className="tl__rail" />
                  <span
                    className={
                      'tl__dot' +
                      (n.state === 'done' ? ' tl__dot--done' : '') +
                      (n.state === 'active' ? ' tl__dot--active' : '') +
                      (n.state === 'overdue' ? ' tl__dot--overdue' : '') +
                      (ap && n.state !== 'done' ? ' tl__dot--booked' : '')
                    }
                  />
                  <button className="tl__body" type="button" style={{ textAlign: 'left' }} onClick={() => onDetail(n)}>
                    <span className="tl__head">
                      <span className="tl__name">{n.name}</span>
                      <StateBadge state={n.state} />
                    </span>
                    <span className="tl__when" style={{ display: 'block' }}>
                      {fmtDot(n.start)} – {fmtDot(n.end)} · {relDays(n.start, s.today)}
                    </span>
                    {ap ? (
                      <span className="tl__appt">
                        <Icon name="calendarCheck" size={13} />
                        <span className="tl__appt-main">
                          已约 {fmtCN(ap.date)}
                          {ap.time ? ' ' + ap.time : ''}
                        </span>
                        <span className="tl__appt-rel">{relDays(ap.date, s.today)}</span>
                      </span>
                    ) : null}
                    {/* 有报告单的节点标一下：三个月后要找「那张 B 超单」，
                        得先知道它在哪一次产检上。没有就不占位。 */}
                    {counts[n.id] ? (
                      <span className="tl__photos">
                        <Icon name="camera" size={14} />
                        <span>{counts[n.id]} 张报告单</span>
                      </span>
                    ) : null}
                    {/* 这次产检已经记了多少钱。金额不进时间轴的话，
                        想核对「糖耐那趟花了多少」还得先切到花费 tab 再翻回来。 */}
                    {fees[n.id] ? (
                      <span className="tl__fee" data-fee-badge={n.id}>
                        <Icon name="wallet" size={12} />
                        <span style={{ marginLeft: 4 }}>
                          已记 {fmtMoney(fees[n.id].total)}
                          {fees[n.id].count > 1 ? ' · ' + fees[n.id].count + ' 笔' : ''}
                        </span>
                      </span>
                    ) : null}
                    {!ap && (n.state === 'active' || n.state === 'overdue') ? (
                      <span className="tl__desc" style={{ display: 'block' }}>
                        {n.items ? n.items.slice(0, 3).join(' · ') : ''}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="note">
        <Icon name="info" />
        <span>
          节点为通用程序，个体化加减项以产检医嘱为准。点开任一节点可填写预约时间，并直接跳到该检查的
          指标参考与依据。
        </span>
      </div>
    </>
  );
}

function NodeSheet({
  node,
  appt,
  go,
  onClose,
  onPhotos,
  photoVer,
  onOpenPhoto,
  onRecord,
  onFee,
  onToggle,
}: {
  node: ScheduledNode | null;
  appt?: Appt;
  go: (p: string) => void;
  onClose: () => void;
  onPhotos: () => void;
  /** 照片增删的计数器：变了就让照片区重新读一遍库 */
  photoVer: number;
  onOpenPhoto: (p: FileRec) => void;
  onRecord: (k: Kind) => void;
  /** 记这次产检的花费（表单在本页最外层，见 Log() 里的说明） */
  onFee: () => void;
  onToggle: () => void;
}) {
  if (!node) return null;
  const item = KNOWLEDGE.filter(function (k) {
    return k.id === node.knowledgeId;
  })[0];
  const mets = metricsOfNode(node.id);
  return (
    <Sheet open={!!node} title={node.name} onClose={onClose} tall>
      <div className="stack">
        <div className="hstack">
          <StateBadge state={node.state} />
          <span className="small muted">
            {fmtDot(node.start)} – {fmtDot(node.end)}
          </span>
        </div>

        {/* 预约块放在最上面：打开节点的人，十次有八次是为了记「约在哪天」。 */}
        <ApptBlock key={node.id} node={node} appt={appt} />

        {/* 报告单紧跟在预约后面：从医院回来，打开同一个节点，
            记下次时间 + 把这次的单子拍进去，是同一趟动作。 */}
        <PhotoBlock
          key={'ph-' + node.id}
          nodeId={node.id}
          version={photoVer}
          onChanged={onPhotos}
          onOpen={onOpenPhoto}
        />

        {/* 花费紧跟在报告单后面：从医院回来那一趟，拍单子和记花了多少是同一个动作。 */}
        <NodeFeeBlock key={'fee-' + node.id} nodeId={node.id} onOpen={onFee} />

        {node.prep ? (
          <div className="note">
            <Icon name="clock" />
            <span>
              <strong>来之前</strong>　{node.prep}
            </span>
          </div>
        ) : null}

        {node.items ? (
          <div className="card">
            <div className="sec-title">检查项目</div>
            <div className="mt2">
              {node.items.map(function (it) {
                return (
                  <div className="redcard__item" key={it}>
                    <span className="redcard__idx" style={{ background: 'var(--primary-tint)', color: 'var(--primary)' }}>
                      ·
                    </span>
                    <span>{it}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {node.note ? (
          <div className="note">
            <Icon name="info" />
            <span>{node.note}</span>
          </div>
        ) : null}

        {/* 两个跳转：指标参考（这次查的数怎么判）与依据（为什么这么查）。
            原来只有一个内嵌知识卡，长条目被截成一段摘要，想看全文没有出口。 */}
        <div className="jump">
          <button
            className="jump__row"
            type="button"
            onClick={() => go('/metrics?node=' + node.id)}
            aria-label="查看本次检查的指标参考"
          >
            <span className="jump__icon">
              <Icon name="activity" size={18} />
            </span>
            <span className="jump__body">
              <span className="jump__title">指标参考</span>
              <span className="jump__sub">
                {mets.length
                  ? mets.map(function (m) {
                      return m.name;
                    }).join(' · ')
                  : '这次没有独立数值指标，看依据即可'}
              </span>
            </span>
            <Icon name="chevron" size={15} />
          </button>
          <button
            className="jump__row"
            type="button"
            onClick={() => go(item ? '/knowledge?k=' + item.id : '/knowledge')}
            aria-label="查看相关资料"
          >
            <span className="jump__icon">
              <Icon name="book" size={18} />
            </span>
            <span className="jump__body">
              <span className="jump__title">相关资料</span>
              <span className="jump__sub">{item ? item.title : '孕期知识库里同类条目'}</span>
            </span>
            <Icon name="chevron" size={15} />
          </button>
          {/* 有对应体征的节点（目前只有 OGTT）直接给一条录入入口：
              抽完血拿着单子回来，看节点与记数值本该是同一个动作。 */}
          {NODE_VITAL[node.id] ? (
            <button
              className="jump__row"
              type="button"
              onClick={() => onRecord(NODE_VITAL[node.id])}
              aria-label="记录这次检查的数值"
            >
              <span className="jump__icon">
                <Icon name="edit" size={18} />
              </span>
              <span className="jump__body">
                <span className="jump__title">记录这次结果</span>
                <span className="jump__sub">空腹、1 小时、2 小时一起记</span>
              </span>
              <Icon name="chevron" size={15} />
            </button>
          ) : null}
        </div>

        <SourceChip sourceId={node.sourceId} reviewedAt={'2026-12-06'} />
        <button className={'btn btn--block ' + (node.state === 'done' ? '' : 'btn--primary')} type="button" onClick={onToggle}>
          {node.state === 'done' ? '标记为未完成' : '标记为已完成'}
        </button>
      </div>
    </Sheet>
  );
}

/** 预约编辑器：查看态与编辑态分开，常态只显示「几号几点、还有几天」。 */
function ApptBlock({ node, appt }: { node: ScheduledNode; appt?: Appt }) {
  const s = useApp();
  const [open, setOpen] = useState(!appt);
  const [date, setDate] = useState(appt ? appt.date : node.start);
  const [time, setTime] = useState(appt ? appt.time : '09:00');
  const [place, setPlace] = useState(appt ? appt.place : '');

  /* 窗口外提醒不做硬拦截：医院给的档期经常就在窗口边缘（比如 NT 约在 13⁺⁶ 当天），
     拦下来只会逼用户去别处记。只提示，不阻止。 */
  const out = date && (date < node.start || date > node.end);

  async function save() {
    if (!date) return;
    await setAppointment(node.id, date, time, place.trim());
    setOpen(false);
  }

  if (appt && !open) {
    return (
      <div className="appt">
        <div className="appt__top">
          <span className="appt__label">我的预约</span>
          <span className="badge badge--ok">已记下</span>
        </div>
        <div className="appt__when">
          {fmtCN(appt.date)}
          {appt.time ? <span className="appt__time">{appt.time}</span> : null}
          <span className="appt__rel">{relDays(appt.date, s.today)}</span>
        </div>
        {appt.place ? <div className="appt__place">{appt.place}</div> : null}
        <div className="appt__acts">
          <button className="btn btn--ghost" type="button" onClick={() => setOpen(true)}>
            改期
          </button>
          <button
            className="btn btn--ghost"
            type="button"
            onClick={function () {
              void clearAppointment(node.id);
            }}
          >
            取消预约
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="appt">
      <div className="appt__top">
        <span className="appt__label">预约这个检查</span>
      </div>
      <div className="appt__grid">
        <div className="field">
          <label className="field__label" htmlFor="appt-date">
            日期
          </label>
          <input
            id="appt-date"
            className="input"
            type="date"
            value={date}
            onChange={function (e) {
              setDate(e.target.value);
            }}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="appt-time">
            时间
          </label>
          <input
            id="appt-time"
            className="input"
            type="time"
            value={time}
            onChange={function (e) {
              setTime(e.target.value);
            }}
          />
        </div>
      </div>
      <div className="field">
        <label className="field__label" htmlFor="appt-place">
          医院 / 科室（选填）
        </label>
        <input
          id="appt-place"
          className="input"
          type="text"
          value={place}
          maxLength={40}
          placeholder="如：市妇幼 产科门诊 3 楼"
          onChange={function (e) {
            setPlace(e.target.value);
          }}
        />
      </div>
      {out ? (
        <div className="note note--warn">
          <Icon name="alert" />
          <span>
            这一天不在建议窗口（{fmtDot(node.start)} – {fmtDot(node.end)}）内。部分检查过了窗口就做不了，
            例如 NT 超过 14 周无法补测，确认前先和医院核对。
          </span>
        </div>
      ) : null}
      <div className="appt__acts">
        <button className="btn btn--primary" type="button" disabled={!date} onClick={save}>
          {appt ? '保存改期' : '保存预约'}
        </button>
        {appt ? (
          <button
            className="btn btn--ghost"
            type="button"
            onClick={function () {
              setOpen(false);
            }}
          >
            返回
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 一张照片的 object URL。
 *
 * 原图挪到服务端之后，「有 blob」不再是想当然的事：
 *   · 缩略图 —— 本机有就直接用；刚在另一台设备上传的，第一次要取一下。
 *   · 原图   —— 基本都得取。取回来不写回 IndexedDB（写回就等于又把
 *               MB 级的东西搬回手机，这轮改造就白做了），只是临时挂上。
 * 组件卸载时立刻回收，几十张不回收内存会一直往上涨。
 */
function usePhotoUrl(photo: FileRec | null | undefined, thumb: boolean): string {
  const [url, setUrl] = useState('');
  const id = photo ? photo.id : '';
  const local = photo ? (thumb ? photo.thumb : photo.blob) : undefined;
  useEffect(
    function () {
      if (!id) {
        setUrl('');
        return;
      }
      let alive = true;
      let made = '';
      if (local) {
        made = URL.createObjectURL(local);
        setUrl(made);
      } else {
        setUrl('');
        void photoBytes(id, thumb, photo || undefined)
          .then(function (b) {
            if (!alive || !b) return;
            made = URL.createObjectURL(b);
            setUrl(made);
          })
          .catch(function () {
            /* 取不到就保持空白；下面有「打不开」的兜底文案 */
          });
      }
      return function () {
        alive = false;
        if (made) URL.revokeObjectURL(made);
      };
    },
    [id, thumb, local, photo]
  );
  return url;
}

function Thumb({ photo }: { photo: FileRec }) {
  const url = usePhotoUrl(photo, true);
  if (!url) return <span className="photo-cell__wait" aria-label="正在取图" />;
  return <img src={url} alt={photo.name} />;
}

/**
 * 产检报告照片：挂在节点上，只是索引。
 * 原图仍留在相册里，这里存一份压缩件，为的是「三个月后要找那张单子」时
 * 不用从几千张照片里翻，打开当次产检就能看见。
 */
function PhotoBlock({
  nodeId,
  version,
  onChanged,
  onOpen,
}: {
  nodeId: string;
  version: number;
  onChanged: () => void;
  onOpen: (p: FileRec) => void;
}) {
  const [list, setList] = useState<FileRec[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(
    function () {
      void listPhotos(nodeId)
        .then(setList)
        .catch(function () {
          setList([]);
        });
    },
    [nodeId]
  );
  /* version 变了就重读：照片在大图那边被删掉时，这里不重读会留一张已经不在库里的缩略图。
     顺带跟服务端对一次账——另一台手机传的照片、本机还没传上去的那些，
     都在这一步对齐。syncPhotos 自己按 30 秒节流，来回进出节点不会反复拉清单。 */
  useEffect(
    function () {
      load();
      void syncPhotos()
        .then(function (r) {
          if (r.pushed || r.pulled || r.deleted) load();
        })
        .catch(function () {
          /* 对账失败不影响看本机已有的那几张 */
        });
    },
    [load, version]
  );

  function openPicker() {
    const el = fileRef.current;
    if (el) el.click();
  }

  async function pick(e: { target: HTMLInputElement }) {
    const input = e.target;
    const files: File[] = [];
    const n = input.files ? input.files.length : 0;
    for (let i = 0; i < n; i++) {
      const f = input.files ? input.files.item(i) : null;
      if (f) files.push(f);
    }
    /* 立刻清空：不清的话，再选同一张不会触发 change，用户会以为「点了没反应」 */
    input.value = '';
    if (!files.length) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await addPhotos(nodeId, files);
      setMsg(r.fail.length ? r.fail.join('；') : '已存 ' + r.ok + ' 张');
    } catch (err) {
      setMsg('存不进去：' + (err instanceof Error ? err.message : '未知错误'));
    }
    setBusy(false);
    load();
    onChanged();
  }

  const used = list ? list.length : 0;
  const full = used >= PHOTOS_PER_NODE;

  return (
    <div className="card">
      <div className="sec-title">报告单照片</div>
      <div className="small muted mt1">
        {used ? '共 ' + used + ' 张，点开可放大或删掉' : '把这次的 B 超单、化验单拍下来，跟着节点一起存'}
      </div>
      <div className="photo-grid">
        {(list || []).map(function (p) {
          return (
            <button className="photo-cell" type="button" key={p.id} onClick={() => onOpen(p)} aria-label={'查看报告单 ' + p.name}>
              <span className="photo-cell__box">
                <Thumb photo={p} />
              </span>
            </button>
          );
        })}
        {full ? null : (
          <button
            className="photo-cell"
            type="button"
            disabled={busy}
            onClick={openPicker}
            data-photo-add="1"
            aria-label="添加报告单照片"
          >
            <span className="photo-cell__box photo-cell__box--add">
              <Icon name="camera" size={20} />
              <span className="photo-cell__cap">{busy ? '处理中' : '添加'}</span>
            </span>
          </button>
        )}
      </div>
      {msg ? (
        <div className="small muted mt1" data-photo-msg="1">
          {msg}
        </div>
      ) : null}
      <input ref={fileRef} className="photo-input" type="file" accept="image/*" multiple onChange={pick} />
      <div className="note">
        <Icon name="info" />
        <span>
          照片会存到云端：换手机登录同一个账号就能看见。手机上只留一张缩略图，点开才取原图，所以导出备份里不含照片。
        </span>
      </div>
    </div>
  );
}

/** 大图：看单子上的字，以及删除。存到相册走浏览器自带的下载。 */
function PhotoView({ photo, onClose, onGone }: { photo: FileRec | null; onClose: () => void; onGone: () => void }) {
  const url = usePhotoUrl(photo, false);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState('');
  useEffect(
    function () {
      setConfirm(false);
      setErr('');
    },
    [photo]
  );
  /* 桌面上按 Esc 关掉：大图铺满整屏，右上角那个叉在小屏上够得着，在桌面反而远。 */
  useEffect(
    function () {
      if (!photo) return;
      function onKey(e: KeyboardEvent) {
        if (e.key === 'Escape') onClose();
      }
      window.addEventListener('keydown', onKey);
      return function () {
        window.removeEventListener('keydown', onKey);
      };
    },
    [photo, onClose]
  );

  if (!photo) return null;

  async function del() {
    if (!photo) return;
    if (!confirm) {
      setConfirm(true);
      return;
    }
    try {
      await removePhoto(photo.id);
      onGone();
    } catch (e) {
      setErr('删不掉：' + (e instanceof Error ? e.message : '未知错误'));
    }
  }

  const hhmm = hhmmOf(photo.at);
  return (
    <div className="photo-modal" role="dialog" aria-label="报告单">
      <div className="photo-modal__bar">
        <span className="photo-modal__meta">
          {fmtCN(ymdOf(photo.at))}
          {hhmm ? ' ' + hhmm : ''} · {photo.w}×{photo.h} · {Math.max(1, Math.round(photo.size / 1024))} KB
        </span>
        <button className="photo-modal__close" type="button" onClick={onClose} aria-label="关闭">
          <Icon name="close" size={20} />
        </button>
      </div>
      <div className="photo-modal__stage">
        {url ? (
          <img src={url} alt={photo.name} />
        ) : (
          /* 原图在服务端，第一次点开要先取回来。别让人对着一个白框猜是坏了还是慢。 */
          <span className="small muted">正在取原图…</span>
        )}
      </div>
      {err ? <div className="photo-modal__err">{err}</div> : null}
      <div className="photo-modal__acts">
        <a className="btn" href={url || undefined} download={photo.name.replace(/\.[^.]+$/, '') + '.jpg'}>
          <Icon name="download" size={16} /> 存到相册
        </a>
        <button className={'btn ' + (confirm ? 'btn--danger' : '')} type="button" onClick={del}>
          {confirm ? '确认删除' : '删除'}
        </button>
      </div>
    </div>
  );
}

function CountTab() {
  const s = useApp();
  const q = useQuickRecord();
  const f = useFetalSession({ closeOnSave: false });
  const [cStart, setCStart] = useState<number | null>(null);
  const [cElapsed, setCElapsed] = useState(0);
  const [cBusy, setCBusy] = useState(false);
  const timerRef = useRef<number | null>(null);
  const cLock = useRef(false);
  const kicks = eventsOf('fetal_movement');
  const contractions = eventsOf('contraction');
  const g = gestationOf(s.profile, s.today);
  const sum = fetalSummary(kicks, s.today, 7);
  const reports = fetalDayReports(kicks);
  const cViews = contractionViews(contractions);
  const realToday = q.todayDate || s.today;

  /* 补记一轮：漏保存时按真实日期 + 时间补上，时段按时间自动带出 */
  const [bfOpen, setBfOpen] = useState(false);
  const [bfDate, setBfDate] = useState(realToday);
  const [bfTime, setBfTime] = useState(function () {
    const d = new Date();
    const p = function (n: number) {
      return n < 10 ? '0' + n : String(n);
    };
    return p(d.getHours()) + ':' + p(d.getMinutes());
  });
  const [bfCount, setBfCount] = useState('1');
  const [bfBusy, setBfBusy] = useState(false);
  const [bfErr, setBfErr] = useState('');
  const bfLock = useRef(false);

  useEffect(
    function () {
      return function () {
        if (timerRef.current !== null) window.clearInterval(timerRef.current);
      };
    },
    []
  );

  async function saveBackfill() {
    if (bfLock.current) return;
    const built = buildFetalBackfill({ date: bfDate, time: bfTime, count: Number(bfCount), today: realToday });
    if (!built.ok) {
      setBfErr(built.err);
      return;
    }
    bfLock.current = true;
    setBfBusy(true);
    setBfErr('');
    try {
      const ev = await addEvent('fetal_movement', built.payload, built.at);
      if (!ev.id) {
        setBfErr('当前账号是只读成员或尚未登录，记录没有保存。');
        return;
      }
      toastSaved('胎动 · ' + built.count + ' 次', ev.id);
      setBfOpen(false);
      setBfCount('1');
      setBfDate(realToday);
    } catch (e) {
      setBfErr('保存没有成功，记录还在，请再试一次。');
    } finally {
      bfLock.current = false;
      setBfBusy(false);
    }
  }

  function startContraction() {
    if (cStart !== null || cBusy) return;
    const t0 = Date.now();
    setCStart(t0);
    setCElapsed(0);
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(function () {
      setCElapsed(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
  }

  function stopTimer() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function cancelContraction() {
    if (cBusy || cLock.current) return;
    stopTimer();
    setCStart(null);
    setCElapsed(0);
  }

  /* 结束时点同一个大圆：自动算持续时间与距上一次结束的间隔（秒级；不足 1 分钟不记间隔） */
  async function finishContraction() {
    if (cStart === null || cLock.current || cBusy) return;
    cLock.current = true;
    setCBusy(true);
    stopTimer();
    const endMs = Date.now();
    const payload = buildContractionPayload(cStart, endMs, lastContractionEndMs(contractions));
    const note = contractionNote(payload.gapSec);
    try {
      const ev = await addEvent(
        'contraction',
        payload as unknown as Record<string, unknown>,
        nowISO(cStart),
        note,
        nowISO(Math.max(cStart, endMs))
      );
      if (ev.id) {
        toastSaved('宫缩 · ' + Math.floor(payload.durationSec / 60) + ' 分 ' + (payload.durationSec % 60) + ' 秒', ev.id);
      }
      setCStart(null);
      setCElapsed(0);
    } finally {
      cLock.current = false;
      setCBusy(false);
    }
  }

  /* 记录页胎动大圆：开始 → 计时；计时中 → 有次数就保存，0 次则取消 */
  function fetalBigClick() {
    if (f.busy) return;
    if (!f.started) {
      f.start();
      return;
    }
    if (f.count > 0) void f.save();
    else f.cancel();
  }

  return (
    <div className="stack">
      <div className="section" style={{ marginTop: 12 }}>
        <SectionHead
          title="胎动计数"
          sub={g.weeks >= 28 ? '已到每日自数胎动窗口' : `${28 - g.weeks} 周后开始每日计数`}
        />
        <div className="card fetal-card">
          <div className="fetal-hint small muted">
            每天早、中、晚各数 1 小时：点「开始」计时，宝宝动一下点一下「记一次」；连续动作 5 分钟内按 1 次「胎动次数（有效）」估算。
          </div>
          <FetalBigButton draft={f.draft} now={f.now} busy={f.busy} onClick={fetalBigClick} />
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
            className="btn quick-save btn--block"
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
          <div className="small muted fetal-card__rule">
            连续动作间隔约 5 分钟内按 1 次估算「有效约」，仅供参考；具体数法以产检医院要求为准。
          </div>
          <div className="note note--danger">
            <Icon name="alert" />
            <span>胎动较平日明显减少或长时间无胎动，立即就医，不用甜食或活动“刺激”后继续观察。</span>
          </div>
          <button
            className="btn btn--ghost btn--block fetal-card__backfill-btn"
            type="button"
            aria-expanded={bfOpen}
            onClick={() => {
              setBfOpen(!bfOpen);
              setBfErr('');
            }}
          >
            {bfOpen ? '收起补记' : '忘了当时保存？补记一轮'}
          </button>
          {bfOpen ? (
            <div className="fetal-backfill" data-fetal-backfill="1">
              <div className="fetal-backfill__row">
                <div className="field">
                  <label className="field__label" htmlFor="fetal-bf-date">
                    日期
                  </label>
                  <input
                    id="fetal-bf-date"
                    className="input"
                    type="date"
                    max={realToday}
                    value={bfDate}
                    onChange={(e) => setBfDate(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="fetal-bf-time">
                    时间
                  </label>
                  <input
                    id="fetal-bf-time"
                    className="input"
                    type="time"
                    value={bfTime}
                    onChange={(e) => setBfTime(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label className="field__label" htmlFor="fetal-bf-count">
                  次数（1–999）
                </label>
                <input
                  id="fetal-bf-count"
                  className="input input--num"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="999"
                  value={bfCount}
                  onChange={(e) => setBfCount(e.target.value)}
                />
              </div>
              {bfErr ? (
                <div className="note note--danger" role="alert">
                  <Icon name="alert" />
                  <span>{bfErr}</span>
                </div>
              ) : null}
              <button
                className="btn btn--soft btn--block fetal-backfill__save"
                type="button"
                disabled={bfBusy}
                onClick={() => {
                  void saveBackfill();
                }}
              >
                {bfBusy ? '保存中…' : bfErr ? '重试保存补记' : '保存补记'}
              </button>
              <div className="small muted">补记按所选时间记一轮，时段按时间自动带出；只能补真实今天及更早的日期。</div>
            </div>
          ) : null}
          <div className="kcard__foot">
            <span className="small muted">已记录 {kicks.length} 轮</span>
            <SourceChip sourceId="CMA-2018" label="依据" />
          </div>
        </div>
        <SectionHead title="近 7 天" sub="每日胎动次数 · 只和自己平日比" />
        <FetalTrend summary={sum} />
        <SectionHead title="全部记录" sub="按天：开始时间 / 胎动次数 / 实际点击" />
        <FetalHistory reports={reports} today={s.today} />
        <SectionHead title="最近记录" sub={kicks.length ? '记错了点行尾撤销' : undefined} />
        <RecentList list={kicks.slice(-6).reverse()} today={s.today} empty="还没有记过胎动。一轮数完点「保存本轮」。" />
      </div>
      <div className="section">
        <SectionHead title="数宫缩" sub="开始 / 结束点同一个大圆，自动算持续时间与间隔" />
        <div className="card">
          <div className="quick-count quick-count--timer" aria-live="polite">
            <span data-contraction-elapsed="1">{cStart ? formatPadClock(cElapsed) : '00:00'}</span>
          </div>
          <ContractionBigButton
            running={cStart !== null}
            elapsedSec={cElapsed}
            busy={cBusy}
            onClick={cStart === null ? startContraction : () => void finishContraction()}
          />
          {cStart === null ? null : (
            <div className="quick-form__pair mt2">
              <button className="btn btn--primary" type="button" disabled={cBusy} onClick={() => void finishContraction()}>
                {cBusy ? '保存中…' : '结束并记录'}
              </button>
              <button className="btn btn--soft" type="button" disabled={cBusy} onClick={cancelContraction}>
                取消本次计时
              </button>
            </div>
          )}
          <div className="note">
            <Icon name="clock" />
            <span>若宫缩规律且逐渐增强（未足月），或伴出血/流液，按就医红线处理。</span>
          </div>
          <div className="small muted mt2">累计记录 {contractions.length} 次 · 间隔 = 这一次开始 − 上一次结束</div>
        </div>
        <SectionHead title="全部记录" sub="开始时间 / 持续时间 / 间隔时间" />
        <ContractionHistory views={cViews} />
        <SectionHead title="最近记录" sub={contractions.length ? '记错了点行尾撤销' : undefined} />
        <RecentList
          list={contractions.slice(-8).reverse()}
          today={s.today}
          empty="还没有记过宫缩。点「开始」，结束后再点「结束」保存一次。"
        />
      </div>
    </div>
  );
}

/** 最近记录：胎动、宫缩都只列最后几条，记错了就地撤销（不用再去时间轴翻） */
function RecentList({ list, today, empty }: { list: Ev[]; today: string; empty: string }) {
  if (!list.length) return <div className="empty">{empty}</div>;
  return (
    <div className="card card--flush">
      {list.map(function (e) {
        const name = eventTitle(e);
        const hhmm = hhmmOf(e.at);
        const extra = e.type === 'fetal_movement' ? fetalEventTag(e) : '';
        return (
          <div className={'row' + (e.type === 'fetal_movement' ? ' row--fetal' : '')} key={e.id} data-recent-row="1">
            <span className="row__body">
              <span className="row__title">{name}</span>
              <span className="row__sub">
                {fmtCN(ymdOf(e.at))}
                {hhmm ? ' ' + hhmm : ''}
                {extra ? ' · ' + extra : ''} · {relDays(ymdOf(e.at), today)}
              </span>
            </span>
            <span className="row__trail">
              <UndoBtn
                label={name}
                onUndo={function () {
                  void deleteEvent(e.id);
                }}
              />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MedTab() {
  const [name, setName] = useState('');
  const meds = eventsOf('medication');
  return (
    <div className="stack">
      <div className="section" style={{ marginTop: 12 }}>
        <SectionHead title="症状与用药" sub="含保健品；孕期用药安全需遵医嘱" />
        <div className="card">
          <div className="field">
            <label className="field__label" htmlFor="med-name">
              药品 / 保健品名称
            </label>
            <input id="med-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="如：叶酸 0.4mg" />
          </div>
          <button
            className="btn btn--primary btn--block mt3"
            type="button"
            disabled={!name.trim()}
            onClick={async () => {
              const ev = await addEvent('medication', { name: name.trim() });
              toastSaved('用药 · ' + name.trim(), ev.id);
              setName('');
            }}
          >
            记录一条
          </button>
          <div className="note note--danger">
            <Icon name="alert" />
            <span>孕期任何用药（包括中成药与保健品）的安全性与剂量均需遵医嘱，本工具只做记录。</span>
          </div>
        </div>
      </div>
      <div className="section">
        <SectionHead title="最近记录" sub={meds.length ? '记错了点行尾撤销' : undefined} />
        <div className="card card--flush">
          {meds.length ? (
            meds
              .slice(-8)
              .reverse()
              .map(function (m) {
                return (
                  <div className="row" key={m.id}>
                    <span className="row__icon">
                      <Icon name="pill" size={18} />
                    </span>
                    <span className="row__body">
                      <span className="row__title">{String(m.payload.name)}</span>
                      <span className="row__sub">{fmtCN(m.at)}</span>
                    </span>
                    <span className="row__trail">
                      <UndoBtn
                        label={'用药 ' + String(m.payload.name)}
                        onUndo={function () {
                          void deleteEvent(m.id);
                        }}
                      />
                    </span>
                  </div>
                );
              })
          ) : (
            <div className="empty">暂无记录</div>
          )}
        </div>
      </div>
    </div>
  );
}

function ProfileSheet({ open, onClose, today }: { open: boolean; onClose: () => void; today: string }) {
  const s = useApp();
  const [mode, setMode] = useState<'lmp' | 'edd' | 'us'>(s.profile.eddSource);
  const [lmp, setLmp] = useState(s.profile.lmp);
  const [edd, setEdd] = useState(s.profile.customEdd || '');
  const [usDate, setUsDate] = useState(s.profile.usDate || '');
  const [uw, setUw] = useState(String(s.profile.usWeeks || 12));
  const [ud, setUd] = useState(String(s.profile.usDays || 0));

  const g = gestationOf(s.profile, today);
  return (
    <Sheet open={open} title="核对孕周" onClose={onClose}>
      <div className="stack">
        <div className="note">
          <Icon name="info" />
          <span>当前按「{s.profile.eddSource === 'lmp' ? '末次月经' : s.profile.eddSource === 'edd' ? '预产期' : '早孕 B 超'}」推算：EDD {fmtDot(g.edd)}。优先级 B 超 &gt; 末次月经 &gt; 预产期；所有修正都会留痕。</span>
        </div>
        <div className="seg">
          {([
            ['lmp', '末次月经'],
            ['edd', '预产期'],
            ['us', '早孕 B 超'],
          ] as ['lmp' | 'edd' | 'us', string][]).map(function (p) {
            return (
              <button
                key={p[0]}
                type="button"
                className={'seg__btn' + (mode === p[0] ? ' seg__btn--on' : '')}
                onClick={() => setMode(p[0])}
              >
                {p[1]}
              </button>
            );
          })}
        </div>
        {mode === 'lmp' ? (
          <div className="field">
            <label className="field__label" htmlFor="f-lmp">末次月经第一天</label>
            <input id="f-lmp" className="input" type="date" value={lmp} onChange={(e) => setLmp(e.target.value)} />
          </div>
        ) : null}
        {mode === 'edd' ? (
          <div className="field">
            <label className="field__label" htmlFor="f-edd">医生给出的预产期</label>
            <input id="f-edd" className="input" type="date" value={edd} onChange={(e) => setEdd(e.target.value)} />
          </div>
        ) : null}
        {mode === 'us' ? (
          <div className="stack">
            <div className="field">
              <label className="field__label" htmlFor="f-usd">B 超检查日期</label>
              <input id="f-usd" className="input" type="date" value={usDate} onChange={(e) => setUsDate(e.target.value)} />
            </div>
            <div className="btnrow">
              {/* 两列并排，所以用 compact：46px 的圆按钮 ×4 在 390px 上会挤成一坨。
                  外面没有可见标签（原先只有两个光框），单位就贴在框里区分谁是谁 */}
              <Stepper
                value={uw}
                onChange={setUw}
                label="孕周"
                unit="周"
                suffix="周"
                start={12}
                step={1}
                min={4}
                max={45}
                compact
              />
              <Stepper
                value={ud}
                onChange={setUd}
                label="天数"
                unit="天"
                suffix="天"
                start={0}
                step={1}
                min={0}
                max={6}
                compact
              />
            </div>
          </div>
        ) : null}
        <button
          className="btn btn--primary btn--block"
          type="button"
          onClick={async () => {
            const patch: Record<string, unknown> = { eddSource: mode };
            if (mode === 'lmp') patch.lmp = lmp;
            if (mode === 'edd') patch.customEdd = edd;
            if (mode === 'us') {
              patch.usDate = usDate;
              patch.usWeeks = Number(uw);
              patch.usDays = Number(ud);
            }
            await updateProfile({
              ...patch,
              eddHistory: s.profile.eddHistory.concat([
                { at: today, from: g.edd, to: '按新口径重算', reason: '用户手动修正', by: s.profile.deviceName },
              ]),
            } as Parameters<typeof updateProfile>[0]);
            onClose();
          }}
        >
          保存并重算
        </button>
        <div className="small muted">
          已保留 {s.profile.eddHistory.length} 条修正记录 · 计算依据：EDD = LMP + 280 天
        </div>
      </div>
    </Sheet>
  );
}
