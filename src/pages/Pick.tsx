import { useState } from 'react';
import { addEvent, deleteEvent, eventsOf, useApp } from '../data/store';
import { Disclaimer, SectionHead, SourceChip } from '../ui/components';
import { Icon } from '../ui/icons';
import { gestationOf } from '../lib/derive';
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

/**
 * 选品清单：待产 → 3 个月。
 *
 * 只做三件事：按类别列清要买什么、每件看哪条硬指标、哪些根本不用买；
 * 勾选状态写成 `pick` 事件（软删可撤），跟别处的记录一样能落到本机与同步里。
 * 不写价格与品牌 —— 没有可溯源的价格数据，写上去就是编。
 */
export function Pick() {
  const s = useApp();
  const [cat, setCat] = useState<PickCat | 'all'>('all');
  /* 清单一次铺开有一万四千多像素，找一类东西要滑很久。
     默认展开（老场景不变），需要时一键收起所有分类卡，只看标题快速定位。
     只切换 class，条目仍在 DOM 里 —— 勾选状态、验收脚本的读取都不受影响。 */
  const [folded, setFolded] = useState(false);
  const g = gestationOf(s.profile, s.today);

  const picks = eventsOf('pick');
  const doneIds = picks
    .map(function (e) {
      return String(e.payload.itemId || '');
    })
    .filter(function (id) {
      return id !== '';
    });
  const doneSet: Record<string, boolean> = {};
  doneIds.forEach(function (id) {
    doneSet[id] = true;
  });

  const st = pickStats(doneIds);
  const left = missingMust(doneIds);
  const shown = PICK_ITEMS.filter(function (it) {
    return cat === 'all' || it.cat === cat;
  });
  const phase = timingIndex(g.weeks);

  async function toggle(it: PickItem) {
    if (doneSet[it.id]) {
      const hit = picks.filter(function (e) {
        return String(e.payload.itemId || '') === it.id;
      })[0];
      if (hit) await deleteEvent(hit.id);
      return;
    }
    await addEvent('pick', { itemId: it.id });
  }

  return (
    <div className="page page--pick">
      <div className="topbar">
        <div>
          <div className="topbar__eyebrow">孕 {g.weeks} 周 {g.dayInWeek} 天（{g.monthLabel}）· 待产到 3 个月</div>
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
        <div className="pickstat__foot">
          另有 <b>{st.avoid}</b> 件「别买」条目，写在对应分类里并标了原因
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
                doneSet={doneSet}
                sub={st.totalOf[c[0]] ? (st.doneOf[c[0]] || 0) + ' / ' + st.totalOf[c[0]] + ' 已备' : ''}
                onToggle={toggle}
                folded={folded}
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
                doneSet={doneSet}
                sub={st.totalOf[cat] ? (st.doneOf[cat] || 0) + ' / ' + st.totalOf[cat] + ' 已备' : ''}
                onToggle={toggle}
                folded={folded}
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
          本页只给「该不该买、看哪条标准、别买什么样的」，不给品牌排序与价格：没有可溯源的价格数据，写出来就是编。
          目录范围（例如牙胶算不算玩具）以《强制性产品认证目录描述与界定表》和属地监管部门认定为准。
        </span>
      </div>

      <Disclaimer />
    </div>
  );
}

function PickGroup({
  title,
  items,
  doneSet,
  sub,
  onToggle,
  folded,
}: {
  title: string;
  items: PickItem[];
  doneSet: Record<string, boolean>;
  sub: string;
  onToggle: (it: PickItem) => void;
  folded: boolean;
}) {
  if (!items.length) return null;
  const parts = splitGroups(items);
  return (
    <div className="section">
      <SectionHead title={title} sub={sub || items.length + ' 项'} />
      <div className={'card card--flush' + (folded ? ' pick__card--folded' : '')}>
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
                  return <PickRow key={it.id} it={it} done={!!doneSet[it.id]} onToggle={onToggle} />;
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
  onToggle,
}: {
  it: PickItem;
  done: boolean;
  onToggle: (it: PickItem) => void;
}) {
  const isAvoid = it.need === 'avoid';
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
      </div>
      <p className="pick__tips">{it.tips}</p>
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

function needCls(n: PickNeed): string {
  if (n === 'must') return 'badge--must';
  if (n === 'avoid') return 'badge--danger';
  return 'badge--muted';
}
