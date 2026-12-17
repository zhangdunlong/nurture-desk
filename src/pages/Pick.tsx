import { useState } from 'react';
import { addEvent, deleteEvent, eventsOf, restoreEvent, updateEvent, useApp } from '../data/store';
import { Disclaimer, SectionHead, SourceChip } from '../ui/components';
import { Icon } from '../ui/icons';
import { toast, toastSaved } from '../ui/toast';
import { gestationOf } from '../lib/derive';
import { fmtMoney } from '../lib/fee';
import type { Ev } from '../data/db';
import {
  NEED_LABEL,
  PICK_CATS,
  PICK_GROUPS,
  PICK_ITEMS,
  PICK_STDS,
  PICK_TIMING,
  WHEN_LABEL,
  missingMust,
  pickStats,
  timingIndex,
  type PickCat,
  type PickItem,
  type PickNeed,
} from '../knowledge/picks';
import {
  PICK_CUSTOM_TYPE,
  buildCustomPayload,
  newCustomId,
  pickSpend,
  readCustom,
  readPickPrice,
  type CustomDraft,
  type CustomPick,
  type PickPriceInfo,
} from '../lib/pick/buy';
import { CustomForm, PriceForm } from './PickForms';

/**
 * 选品清单：待产 → 3 个月。
 *
 * 三件事：按类别列清要买什么、每件看哪条硬指标、哪些根本不用买；
 * 勾选状态写成 `pick` 事件（软删可撤），跟别处的记录一样能落到本机与同步里。
 * 买完后的实付金额由用户自己记（同一条 `pick` 事件上带 priceFen/buyNote）；
 * 自己想到要买的东西写成 `pick_custom` 事件，归进对应分类，同样可勾、可记价、可改、可删。
 * 站方仍然不写参考价与品牌推荐 —— 没有可溯源的价目数据，写上去就是编。
 */

/** 一条内置条目对应的事件快照 */
interface ItemRec {
  evId: string;
  info: PickPriceInfo;
  stamp: string;
}

/** 正在记 / 改价格的对象：内置条目按 itemId 找，自选条目按事件 id 找 */
interface PriceTarget {
  key: string;
  kind: 'builtin' | 'custom';
  targetId: string;
  name: string;
  priceFen: number | null;
  buyNote: string;
}

interface CustomEdit {
  key: string;
  rec: CustomPick | null;
  cat: PickCat;
}

export function Pick() {
  const s = useApp();
  const [cat, setCat] = useState<PickCat | 'all'>('all');
  /* 清单一次铺开有一万四千多像素，找一类东西要滑很久。
     默认展开（老场景不变），需要时一键收起所有分类卡，只看标题快速定位。
     只切换 class，条目仍在 DOM 里 —— 勾选状态、验收脚本的读取都不受影响。 */
  const [folded, setFolded] = useState(false);
  const [priceFor, setPriceFor] = useState<PriceTarget | null>(null);
  const [customEdit, setCustomEdit] = useState<CustomEdit | null>(null);
  const g = gestationOf(s.profile, s.today);

  const pickEvents = eventsOf('pick');
  /* 同一条目万一有多条勾选事件（旧版本重复写入），以 updatedAt 最新的一条为准 */
  const recByItem: Record<string, ItemRec> = {};
  pickEvents.forEach(function (e) {
    const id = String(e.payload.itemId || '');
    if (!id) return;
    const stamp = String(e.updatedAt || e.at || '');
    const cur = recByItem[id];
    if (cur && cur.stamp > stamp) return;
    recByItem[id] = { evId: e.id, info: readPickPrice(e), stamp: stamp };
  });
  const doneIds = Object.keys(recByItem);
  const doneSet: Record<string, boolean> = {};
  doneIds.forEach(function (id) {
    doneSet[id] = true;
  });

  const customAll = eventsOf(PICK_CUSTOM_TYPE)
    .map(function (e) {
      return readCustom(e);
    })
    .filter(function (c): c is CustomPick {
      return c !== null;
    });

  const st = pickStats(doneIds);
  const left = missingMust(doneIds);
  const shown = PICK_ITEMS.filter(function (it) {
    return cat === 'all' || it.cat === cat;
  });
  const phase = timingIndex(g.weeks);
  const spend = pickSpend(
    doneIds.map(function (id) {
      return recByItem[id].info;
    }),
    customAll
  );

  function customsOf(c: PickCat): CustomPick[] {
    return customAll.filter(function (x) {
      return x.cat === c;
    });
  }

  function catSub(c: PickCat): string {
    const base = st.totalOf[c] ? (st.doneOf[c] || 0) + ' / ' + st.totalOf[c] + ' 已备' : '';
    const n = customsOf(c).length;
    const extra = n ? '自选 ' + n + ' 件' : '';
    return base && extra ? base + ' · ' + extra : base || extra;
  }

  function stamp(): string {
    return Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  }

  async function toggle(it: PickItem) {
    if (doneSet[it.id]) {
      const hits = pickEvents.filter(function (e) {
        return String(e.payload.itemId || '') === it.id;
      });
      if (!hits.length) return;
      const hadPrice = hits.some(function (e) {
        return readPickPrice(e).priceFen !== null;
      });
      for (let i = 0; i < hits.length; i++) await deleteEvent(hits[i].id);
      /* 价格跟着勾选事件走，取消已备会一起进回收站：这里给一条能直接撤回的提示 */
      if (hadPrice) {
        toast('已取消已备，记的价格可在回收站找回', {
          label: '撤销',
          run: function () {
            hits.forEach(function (e) {
              void restoreEvent(e.id);
            });
          },
        });
      }
      return;
    }
    await addEvent('pick', { itemId: it.id });
  }

  async function toggleCustom(c: CustomPick) {
    const e = eventsOf(PICK_CUSTOM_TYPE).filter(function (x) {
      return x.id === c.evId;
    })[0];
    if (!e) return;
    await updateEvent(e.id, { payload: { ...e.payload, bought: !c.bought } });
  }

  function openPrice(it: PickItem) {
    const rec = recByItem[it.id];
    if (!rec) return;
    setPriceFor({
      key: 'pb-' + it.id + '-' + stamp(),
      kind: 'builtin',
      targetId: it.id,
      name: it.name,
      priceFen: rec.info.priceFen,
      buyNote: rec.info.buyNote,
    });
  }

  function openPriceCustom(c: CustomPick) {
    setPriceFor({
      key: 'pc-' + c.evId + '-' + stamp(),
      kind: 'custom',
      targetId: c.evId,
      name: c.name,
      priceFen: c.priceFen,
      buyNote: c.buyNote,
    });
  }

  /** 保存 / 清除一条已备物品（内置或自选）的实付金额 */
  async function savePrice(fen: number | null, note: string): Promise<boolean> {
    const t = priceFor;
    if (!t) return false;
    let ev: Ev | null = null;
    if (t.kind === 'builtin') {
      const hits = eventsOf('pick').filter(function (e) {
        return String(e.payload.itemId || '') === t.targetId;
      });
      hits.forEach(function (e) {
        if (!ev || String(e.updatedAt || '') >= String(ev.updatedAt || '')) ev = e;
      });
    } else {
      ev =
        eventsOf(PICK_CUSTOM_TYPE).filter(function (e) {
          return e.id === t.targetId;
        })[0] || null;
    }
    if (!ev) return false;
    const payload: Record<string, unknown> = { ...ev.payload };
    if (fen === null) delete payload.priceFen;
    else payload.priceFen = fen;
    if (note) payload.buyNote = note;
    else delete payload.buyNote;
    const ok = await updateEvent(ev.id, { payload: payload });
    if (ok) {
      toast(fen === null ? '已清除「' + t.name + '」的价格' : '已记下「' + t.name + '」' + fmtMoney(fen));
    }
    return ok;
  }

  function openAdd() {
    const def: PickCat = cat === 'all' ? 'birth' : cat;
    setCustomEdit({ key: 'cnew-' + stamp(), rec: null, cat: def });
  }

  function openEdit(c: CustomPick) {
    setCustomEdit({ key: 'cedit-' + c.evId + '-' + stamp(), rec: c, cat: c.cat });
  }

  async function createCustom(d: CustomDraft): Promise<boolean> {
    const payload = buildCustomPayload(d);
    payload.cid = newCustomId();
    const ev = await addEvent(PICK_CUSTOM_TYPE, payload);
    if (ev.id) toastSaved('自选「' + d.name + '」', ev.id);
    /* 正在看某一类时，新加的东西归到别的类会看不见 —— 跟着切过去；
       在「全部」下不动筛选，新条目自然出现。 */
    if (cat !== 'all' && cat !== d.cat) setCat(d.cat);
    setFolded(false);
    return true;
  }

  async function updateCustom(evId: string, d: CustomDraft): Promise<boolean> {
    const base =
      eventsOf(PICK_CUSTOM_TYPE).filter(function (x) {
        return x.id === evId;
      })[0] || null;
    if (!base) return false;
    const payload = buildCustomPayload(d, base.payload, base.payload.bought === true);
    const ok = await updateEvent(base.id, { payload: payload });
    if (ok) {
      toast('已保存「' + d.name + '」');
      if (cat !== 'all' && cat !== d.cat) setCat(d.cat);
    }
    return ok;
  }

  async function deleteCustom(evId: string) {
    await deleteEvent(evId);
    toast('已删掉这件自选，可在回收站找回');
  }

  const groupProps = {
    doneSet: doneSet,
    recByItem: recByItem,
    onToggle: toggle,
    onPrice: openPrice,
    onToggleCustom: toggleCustom,
    onPriceCustom: openPriceCustom,
    onEditCustom: openEdit,
    folded: folded,
  };

  return (
    <div className="page page--pick">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">
            孕 {g.weeks} 周 {g.dayInWeek} 天（{g.monthLabel}）· 待产到 3 个月
          </div>
          <h1 className="topbar__title">选品清单</h1>
        </div>
      </div>

      {/* 进度：只算「必需」，可选不进分子也不进分母 */}
      <div className="card pickstat">
        <div className="pickstat__num">
          已备 {st.done}
          <span className="pickstat__of"> / {st.must} 件必需</span>
        </div>
        <div className="pickstat__hint">
          {left.length === 0
            ? '必需项都已勾齐，剩下的是按需补货'
            : '还差 ' + left.length + ' 件：' + left.slice(0, 3).map(function (x) { return x.name; }).join('、') + (left.length > 3 ? ' 等' : '')}
        </div>
        <div className="pickstat__bar" role="img" aria-label={'必需项完成 ' + st.done + ' / ' + st.must}>
          <span
            className="pickstat__fill"
            style={{ width: st.must ? Math.round((st.done / st.must) * 100) + '%' : '0%' }}
          />
        </div>
        <div className={'pickstat__spend' + (spend.priced ? '' : ' pickstat__spend--empty')} data-pick-spend="1">
          {spend.priced ? (
            <>
              已记录花费 <b>{fmtMoney(spend.totalFen)}</b>
              <span className="pickstat__spend-sub">· {spend.priced} 件记了价</span>
            </>
          ) : (
            '还没记价格：已备的物品点「记价格」记下实付，这里自动汇总'
          )}
        </div>
        <div className="pickstat__foot">
          另有 <b>{st.avoid}</b> 件「别买」条目，写在对应分类里并标了原因
        </div>
        <div className="pickstat__acts">
          <button className="btn btn--ghost btn--block pick__add" type="button" data-pick-add="1" onClick={openAdd}>
            <Icon name="plus" size={17} /> 添加要买的东西
          </button>
        </div>
      </div>

      <div className="section">
        <SectionHead title="什么时候买" sub="按孕周推进，别一次买齐" />
        <div className="card card--flush">
          <div className="rows">
            {PICK_TIMING.map(function (t, i) {
              const on = i === phase;
              return (
                <div className={'row pick__time' + (on ? ' pick__time--on' : '')} key={t.weeks}>
                  <span className="row__body">
                    <span className="row__title">
                      {t.title}
                      <span className={'badge ' + (on ? 'badge--ok' : 'badge--muted')}>{on ? '现在这段' : t.weeks}</span>
                    </span>
                    <span className="row__sub">{t.body}</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="chips chips--wrap pick__chips">
        {([['all', '全部'] as [PickCat | 'all', string]].concat(PICK_CATS)).map(function (c) {
          return (
            <button
              key={c[0]}
              type="button"
              className={'chip' + (cat === c[0] ? ' chip--on' : '')}
              onClick={() => {
                setCat(c[0]);
                setFolded(false);
              }}
            >
              {c[1]}
            </button>
          );
        })}
      </div>

      <div className="pick__fold">
        <button
          type="button"
          className="btn btn--ghost btn--block"
          aria-expanded={!folded}
          onClick={() => setFolded(!folded)}
        >
          {folded ? '展开全部清单' : '收起清单，只看分类'}
          <Icon name="chevron" size={16} />
        </button>
        <span className="pick__fold-hint">{folded ? '选中上方分类芯片即可只看一类条目' : '清单较长，收起后可快速定位要看的分类'}</span>
      </div>

      {cat === 'all'
        ? PICK_CATS.map(function (c) {
            return (
              <PickGroup
                key={c[0]}
                title={c[1]}
                items={shown.filter(function (it) {
                  return it.cat === c[0];
                })}
                customs={customsOf(c[0])}
                sub={catSub(c[0])}
                {...groupProps}
              />
            );
          })
        : (function () {
            const one = PICK_CATS.filter(function (c) {
              return c[0] === cat;
            })[0];
            return (
              <PickGroup
                title={one ? one[1] : ''}
                items={shown}
                customs={customsOf(cat)}
                sub={catSub(cat)}
                {...groupProps}
              />
            );
          })()}

      <div className="section">
        <SectionHead title="安全标准清单" sub="买之前先认这几条，比看评测更快" />
        <div className="card card--flush">
          <div className="stdlist">
            {PICK_STDS.map(function (s2) {
              return (
                <div className="std" key={s2.code}>
                  <div className="std__top">
                    <span className="std__code">{s2.code}</span>
                    <span className="std__name">{s2.name}</span>
                  </div>
                  <div className="std__state">{s2.state}</div>
                  <div className="std__look">
                    <Icon name="check" size={14} />
                    <span>{s2.look}</span>
                  </div>
                  <div className="std__src">
                    <SourceChip sourceId={s2.sourceId} label="标准原文" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="note">
        <Icon name="info" />
        <span>
          本页只给「该不该买、看哪条标准、别买什么样的」，不给品牌排序与参考价：没有可溯源的价目数据，写出来就是编。
          你自己买完后的实付金额和自选条目只存进你的账号记录，不参与任何推荐排序。
          目录范围（例如牙胶算不算玩具）以《强制性产品认证目录描述与界定表》和属地监管部门认定为准。
        </span>
      </div>

      <Disclaimer />

      <PriceForm
        key={priceFor ? priceFor.key : 'pick-price-off'}
        open={!!priceFor}
        name={priceFor ? priceFor.name : ''}
        priceFen={priceFor ? priceFor.priceFen : null}
        buyNote={priceFor ? priceFor.buyNote : ''}
        onClose={function () {
          setPriceFor(null);
        }}
        onSave={savePrice}
      />
      <CustomForm
        key={customEdit ? customEdit.key : 'pick-custom-off'}
        open={!!customEdit}
        rec={customEdit ? customEdit.rec : null}
        defaultCat={customEdit ? customEdit.cat : 'birth'}
        onClose={function () {
          setCustomEdit(null);
        }}
        onCreate={createCustom}
        onUpdate={updateCustom}
        onDelete={deleteCustom}
      />
    </div>
  );
}

function PickGroup({
  title,
  items,
  customs,
  doneSet,
  recByItem,
  sub,
  onToggle,
  onPrice,
  onToggleCustom,
  onPriceCustom,
  onEditCustom,
  folded,
}: {
  title: string;
  items: PickItem[];
  customs: CustomPick[];
  doneSet: Record<string, boolean>;
  recByItem: Record<string, ItemRec>;
  sub: string;
  onToggle: (it: PickItem) => void;
  onPrice: (it: PickItem) => void;
  onToggleCustom: (c: CustomPick) => void;
  onPriceCustom: (c: CustomPick) => void;
  onEditCustom: (c: CustomPick) => void;
  folded: boolean;
}) {
  if (!items.length && !customs.length) return null;
  const parts = items.length ? splitGroups(items) : [];
  return (
    <div className="section">
      <SectionHead title={title} sub={sub || items.length + customs.length + ' 项'} />
      <div className={'card card--flush' + (folded ? ' pick__card--folded' : '')}>
        {/* 自选条目放在本类最前：那是用户自己加进来的，先看见 */}
        {customs.length ? (
          <div className="pick__grp">
            <div className="pick__cat pick__cat--custom" data-pick-custom="1">
              自选采购
              <span className="pick__cat-n">{customs.length}</span>
            </div>
            <div className="pick__grp-body">
              {customs.map(function (c) {
                return (
                  <CustomRow
                    key={c.evId}
                    c={c}
                    onToggle={onToggleCustom}
                    onPrice={onPriceCustom}
                    onEdit={onEditCustom}
                  />
                );
              })}
            </div>
          </div>
        ) : null}
        {parts.map(function (p) {
          return (
            <div className="pick__grp" key={p.key}>
              {p.label ? (
                <div className="pick__cat" data-pick-group={p.key}>
                  {p.label}
                  <span className="pick__cat-n">{p.items.length}</span>
                </div>
              ) : null}
              {/* 组标题要跨整行，所以标题不能和条目同属一个网格：
                  两者分开包着，桌面端两列只作用在这一层上 */}
              <div className="pick__grp-body">
                {p.items.map(function (it) {
                  const rec = recByItem[it.id];
                  return (
                    <PickRow
                      key={it.id}
                      it={it}
                      done={!!doneSet[it.id]}
                      price={rec ? rec.info : null}
                      onToggle={onToggle}
                      onPrice={onPrice}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 分类内的二级分组。待产包二十多条堆一张卡里没法看，
 * 按「进产房拎哪袋」拆成三摞；其余品类没有 group，原样平铺。
 */
function splitGroups(items: PickItem[]): { key: string; label: string; items: PickItem[] }[] {
  const hasGroup = items.some(function (it) {
    return !!it.group;
  });
  if (!hasGroup) return [{ key: 'all', label: '', items: items }];
  const out: { key: string; label: string; items: PickItem[] }[] = [];
  const loose = items.filter(function (it) {
    return !it.group;
  });
  if (loose.length) out.push({ key: 'other', label: '其他', items: loose });
  PICK_GROUPS.forEach(function (g) {
    const rows = items.filter(function (it) {
      return it.group === g[0];
    });
    if (rows.length) out.push({ key: g[0], label: g[1], items: rows });
  });
  return out;
}

function PickRow({
  it,
  done,
  price,
  onToggle,
  onPrice,
}: {
  it: PickItem;
  done: boolean;
  price: PickPriceInfo | null;
  onToggle: (it: PickItem) => void;
  onPrice: (it: PickItem) => void;
}) {
  const isAvoid = it.need === 'avoid';
  const fen = price ? price.priceFen : null;
  const buyNote = price ? price.buyNote : '';
  return (
    <div
      className={'pick__item' + (done ? ' pick__item--done' : '') + (isAvoid ? ' pick__item--avoid' : '')}
      key={it.id}
    >
      <div className="pick__head">
        <span className="pick__name">{it.name}</span>
        <span className={'badge ' + needCls(it.need)}>{NEED_LABEL[it.need]}</span>
        <span className="pick__when">{WHEN_LABEL[it.when]}</span>
        {it.qty ? <span className="pick__qty">{it.qty}</span> : null}
        {done ? <span className="pick__flag">已备</span> : null}
        {!isAvoid && done ? (
          <button
            className={'pick__price' + (fen !== null ? ' pick__price--on' : '')}
            type="button"
            data-pick-price="1"
            aria-label={(fen !== null ? '修改价格：' : '记价格：') + it.name}
            onClick={() => onPrice(it)}
          >
            {fen !== null ? fmtMoney(fen) : '记价格'}
          </button>
        ) : null}
      </div>
      <p className="pick__tips">{it.tips}</p>
      {done && buyNote ? <p className="pick__buynote">购买备注：{buyNote}</p> : null}
      {it.avoid ? (
        <p className="pick__avoid">
          <Icon name="alert" size={14} />
          <span>{it.avoid}</span>
        </p>
      ) : null}
      <div className="pick__foot">
        <span className="pick__stds">
          {(it.stds || []).map(function (code) {
            return (
              <span className="pick__std" key={code}>
                {code}
              </span>
            );
          })}
        </span>
        <span className="pick__srcs">
          {it.sourceIds.map(function (id) {
            return <SourceChip key={id} sourceId={id} label="依据" />;
          })}
        </span>
        {isAvoid ? null : (
          <button
            className={'pick__toggle' + (done ? ' pick__toggle--on' : '')}
            type="button"
            aria-label={(done ? '取消已备：' : '标记已备：') + it.name}
            onClick={() => onToggle(it)}
          >
            {done ? '取消已备' : '标记已备'}
          </button>
        )}
      </div>
    </div>
  );
}

/** 用户自己加进清单的一条：没有标准与依据链接，可编辑、可删、可勾、可记价 */
function CustomRow({
  c,
  onToggle,
  onPrice,
  onEdit,
}: {
  c: CustomPick;
  onToggle: (c: CustomPick) => void;
  onPrice: (c: CustomPick) => void;
  onEdit: (c: CustomPick) => void;
}) {
  return (
    <div
      className={'pick__item pick__item--custom' + (c.bought ? ' pick__item--done' : '')}
      data-pick-custom-row="1"
    >
      <div className="pick__head">
        <span className="pick__name">{c.name}</span>
        <span className="badge badge--muted">自选</span>
        {c.qty ? <span className="pick__qty">{c.qty}</span> : null}
        {c.bought ? <span className="pick__flag">已备</span> : null}
        {c.bought ? (
          <button
            className={'pick__price' + (c.priceFen !== null ? ' pick__price--on' : '')}
            type="button"
            data-pick-price="1"
            aria-label={(c.priceFen !== null ? '修改价格：' : '记价格：') + c.name}
            onClick={() => onPrice(c)}
          >
            {c.priceFen !== null ? fmtMoney(c.priceFen) : '记价格'}
          </button>
        ) : null}
      </div>
      {c.note ? <p className="pick__tips">{c.note}</p> : null}
      {c.bought && c.buyNote ? <p className="pick__buynote">购买备注：{c.buyNote}</p> : null}
      <div className="pick__foot">
        <button
          className="pick__edit"
          type="button"
          data-pick-edit="1"
          aria-label={'编辑自选：' + c.name}
          onClick={() => onEdit(c)}
        >
          编辑
        </button>
        <button
          className={'pick__toggle' + (c.bought ? ' pick__toggle--on' : '')}
          type="button"
          aria-label={(c.bought ? '取消已备：' : '标记已备：') + c.name}
          onClick={() => onToggle(c)}
        >
          {c.bought ? '取消已备' : '标记已备'}
        </button>
      </div>
    </div>
  );
}

function needCls(n: PickNeed): string {
  if (n === 'must') return 'badge--must';
  if (n === 'avoid') return 'badge--danger';
  return 'badge--muted';
}
