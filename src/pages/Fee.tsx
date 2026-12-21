import { useRef, useState, type ChangeEvent } from 'react';
import { addFee, deleteFee, feesOf, importFees, updateFee, useApp, type FeeInput } from '../data/store';
import {
  FEE_CATEGORIES,
  FEE_PAYS,
  fmtMoney,
  fmtYuan,
  isInsured,
  parseFen,
  recent,
  summarize,
  type FeeRec,
} from '../lib/fee';
import { parseFeeTable, sumImport, type ParsedFeeTable } from '../lib/feeimport';
import { fmtCN, todayYMD, ymdOf } from '../lib/date';
import type { ScheduledNode } from '../lib/schedule';
import { SectionHead, Sheet, UndoBtn } from '../ui/components';
import { Icon } from '../ui/icons';

/**
 * 产检花费。
 *
 * 这个页面的排序规则和别处不一样，先写清楚：
 *  - 汇总卡永远在最上面，因为它回答的是「这一年到底花了多少」——这是记账的第一目的；
 *  - 明细按日期**倒序**，最近记的在前（与「已发生的事从新到旧看」一致）；
 *  - 分类、支付方式按**金额降序**，因为要看的是「哪一类最花钱」。
 *
 * 金额一律走 lib/fee.ts 的整数分口径，这个文件里不出现任何 `Number(x) * 100`。
 */

/** 大号金额：货币符号与小数位收小，整数部分用主字重。 */
function BigMoney({ fen }: { fen: number }) {
  const t = fmtYuan(fen);
  const dot = t.indexOf('.');
  const int = dot < 0 ? t : t.slice(0, dot);
  const dec = dot < 0 ? '' : t.slice(dot);
  return (
    <span className="bigmoney">
      <span className="bigmoney__cur">¥</span>
      <span className="bigmoney__int">{int}</span>
      {dec ? <span className="bigmoney__dec">{dec}</span> : null}
    </span>
  );
}

/** 一条横条：类别 / 支付方式的占比。宽度按金额相对最大项算，最小 3% 保证「有一笔」看得见。 */
function Bar({
  label,
  fen,
  max,
  count,
  insured,
  order,
}: {
  label: string;
  fen: number;
  max: number;
  count: number;
  insured?: boolean;
  /** 第几条：错峰生长的延迟按它算 */
  order?: number;
}) {
  const pct = max > 0 ? Math.max(3, Math.round((fen / max) * 100)) : 0;
  return (
    <div className="fbar" data-fbar={label}>
      <span className="fbar__top">
        <span className="fbar__label">
          {label}
          {insured ? <span className="fbar__tag">非自付</span> : null}
        </span>
        <span className="fbar__val">
          {fmtMoney(fen)}
          <span className="fbar__count">{count} 笔</span>
        </span>
      </span>
      <span className="fbar__track">
        {/* 宽度还是真实占比（无障碍和读屏读的是它）；入场那一下只动 transform，
            从 0 弹性拉到 1 —— 样式表里 fbar-grow，key 随金额变，加完一笔会重新长 */}
        <span className="fbar__fill" style={{ width: pct + '%', animationDelay: (order || 0) * 80 + 'ms' }} />
      </span>
    </div>
  );
}

export function FeeTab({
  nodes,
  onOpen,
  title,
  sub,
  totalLabel,
}: {
  nodes: ScheduledNode[];
  onOpen: (rec: FeeRec | null, nodeId: string) => void;
  /** 独立花费页可换标题（默认仍用记录页的「产检花费」口径，不改动原页面） */
  title?: string;
  sub?: string;
  totalLabel?: string;
}) {
  const headTitle = title || '产检花费';
  const headSub = sub || '把产检单上的数字记下来，一年到头能算清一笔账';
  const totalText = totalLabel || '产检总花费';
  /* 订阅一次就够：feesOf() 读的是模块级 state，不订阅的话记完一笔这个 tab 不会重渲染 */
  useApp();
  const [impOpen, setImpOpen] = useState(false);
  const list = feesOf();
  const sum = summarize(list);
  const maxCat = sum.byCategory.length ? sum.byCategory[0].total : 0;
  const maxPay = sum.byPay.length ? sum.byPay[0].total : 0;
  const maxMon = sum.byMonth.reduce(function (m, b) {
    return Math.max(m, b.total);
  }, 0);

  const nodeName = function (id: string): string {
    const n = nodes.filter(function (x) {
      return x.id === id;
    })[0];
    return n ? n.name : '';
  };

  if (!list.length) {
    return (
      /* 导入弹层必须挂在两个分支**之外**的位置上。
         空态和有数据态是两棵不同的子树：第一笔账导进去的瞬间 list 从 0 变 26，
         如果 FeeImport 写在空态那棵树里，它会被卸载再重建，
         里面「已导入 26 笔」的状态跟着丢掉 —— 用户看到的是弹层闪一下又回到空白的粘贴框。
         Fragment 的两个孩子位置固定，FeeImport 就能跨过这次切换保住状态。 */
      <>
        <div className="section" style={{ marginTop: 12 }}>
          <SectionHead title={headTitle} sub={headSub} />
          <div className="card feecard feecard--empty">
            <div className="feecard__emptyicon">
              <Icon name="wallet" size={26} />
            </div>
            <div className="feecard__emptytitle">还没有记过一笔</div>
            <div className="small muted mt1">
              一次产检可能有挂号、B 超、化验、药费几笔。分开记，才知道钱花在哪一类上。
            </div>
            <button className="btn btn--primary mt3" type="button" onClick={() => onOpen(null, '')} data-fee-add="1">
              <Icon name="plus" size={17} /> 记第一笔
            </button>
            {/* 之前用 Excel 记过账的人，最想要的是「把那张表弄进来」，而不是从头补录一遍。
                入口放在空态里，是因为第一次打开这一页的人正好就是这批人。 */}
            <button className="btn btn--ghost mt2" type="button" onClick={() => setImpOpen(true)} data-fee-import="1">
              从表格导入
            </button>
          </div>
          <div className="note">
            <Icon name="info" />
            <span>医保统筹、商业保险付掉的那部分不计入「自己付」，但仍算在总花费里 —— 产检单上的总额就是总额。</span>
          </div>
        </div>
        <FeeImport open={impOpen} onClose={() => setImpOpen(false)} />
      </>
    );
  }

  /* 明细按月分组：产检的花费天然按月成簇（一次产检几笔），
     平铺成几十行会看不出「这个月花得特别多」。 */
  const groups: { key: string; rows: FeeRec[] }[] = [];
  const desc = recent(list, list.length);
  desc.forEach(function (r) {
    const k = String(r.at || '').slice(0, 7);
    const last = groups[groups.length - 1];
    if (last && last.key === k) last.rows.push(r);
    else groups.push({ key: k, rows: [r] });
  });

  return (
    <>
    <div className="section" style={{ marginTop: 12 }}>
      {/* ---- 汇总 ---- */}
      <div className="card feecard">
        <div className="feecard__top">
          <div>
            <div className="feecard__label">{totalText}</div>
            {/* key 用金额：记完一笔 / 导入后总额变了，整块金额重新入场（浅 pop 一下），
                数字本身不动文字、不滚动计数 —— 验收脚本和读屏读到的始终是最终值 */}
            <BigMoney key={sum.total} fen={sum.total} />
          </div>
          {/* 两个按钮并排：「导入」是次要动作，但它对应的场景要一次性补几十笔，
              藏在哪一级菜单里都不合适，就放在「记一笔」旁边 */}
          <div className="feecard__acts">
            <button className="btn btn--ghost btn--sm" type="button" onClick={() => setImpOpen(true)} data-fee-import="1">
              <Icon name="file" size={15} /> 导入
            </button>
            <button className="btn btn--primary btn--sm" type="button" onClick={() => onOpen(null, '')} data-fee-add="1">
              <Icon name="plus" size={16} /> 记一笔
            </button>
          </div>
        </div>
        <div className="feecard__grid">
          <div className="feecard__cell">
            <span className="feecard__k">自己付</span>
            <span className="feecard__v" data-fee-selfpay="1">
              {fmtMoney(sum.selfPay)}
            </span>
          </div>
          <div className="feecard__cell">
            <span className="feecard__k">医保 / 商保</span>
            <span className="feecard__v">{fmtMoney(sum.insured)}</span>
          </div>
          <div className="feecard__cell">
            <span className="feecard__k">共</span>
            {/* 笔数和「均多少」拆成两行：「26 笔 · 均 ¥240.93」挤在一格里会在「均」字后面
                硬断开（变成「共 26 笔 · 均」+「¥240.93」），看着像排版坏了 */}
            <span className="feecard__v" data-fee-count="1">
              {sum.count} 笔
            </span>
            <span className="feecard__sub">均 {fmtMoney(sum.avg)}</span>
          </div>
        </div>
        {sum.max ? (
          <div className="feecard__max">
            最贵一笔：{sum.max.item} {fmtMoney(sum.max.amountFen)} · {fmtCN(sum.max.at)}
          </div>
        ) : null}
      </div>

      {/* ---- 按月 ---- */}
      {sum.byMonth.length > 1 ? (
        <div className="card mt3">
          <div className="sec-title">按月</div>
          <div className="fmonth">
            {sum.byMonth.map(function (b, i) {
              const h = maxMon > 0 ? Math.max(6, Math.round((b.total / maxMon) * 100)) : 0;
              return (
                <span className="fmonth__col" key={b.key + ':' + b.total} title={b.key + ' ' + fmtMoney(b.total)}>
                  <span className="fmonth__barwrap">
                    <span className="fmonth__bar" style={{ height: h + '%', animationDelay: i * 70 + 'ms' }} />
                  </span>
                  <span className="fmonth__val">{fmtYuan(b.total)}</span>
                  <span className="fmonth__key">{b.key.slice(5)} 月</span>
                </span>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* ---- 按类别 / 支付方式 ---- */}
      <div className="card mt3">
        <div className="sec-title">按类别</div>
        <div className="fbar-list">
          {sum.byCategory.map(function (b, i) {
            return (
              <Bar
                key={b.key + ':' + b.total + ':' + b.count}
                order={i}
                label={b.key}
                fen={b.total}
                max={maxCat}
                count={b.count}
              />
            );
          })}
        </div>
      </div>

      <div className="card mt3">
        <div className="sec-title">按支付方式</div>
        <div className="fbar-list">
          {sum.byPay.map(function (b, i) {
            return (
              <Bar
                key={b.key + ':' + b.total + ':' + b.count}
                order={i}
                label={b.key}
                fen={b.total}
                max={maxPay}
                count={b.count}
                insured={isInsured(b.key)}
              />
            );
          })}
        </div>
      </div>

      {/* ---- 明细 ---- */}
      <SectionHead title="明细" sub={sum.count + ' 笔 · 点一条可改金额、类别或删掉'} />
      <div className="fdetail">
        {groups.map(function (gk) {
          const total = gk.rows.reduce(function (n, r) {
            return n + r.amountFen;
          }, 0);
          return (
            <div className="fgroup" key={gk.key}>
              <div className="fgroup__head">
                <span className="fgroup__mon">{gk.key.replace('-', ' 年 ') + ' 月'}</span>
                <span className="fgroup__total">{fmtMoney(total)}</span>
              </div>
              <div className="card card--flush">
                {gk.rows.map(function (r) {
                  const nm = nodeName(r.nodeId);
                  return (
                    <button
                      className="frow"
                      type="button"
                      key={r.id}
                      onClick={() => onOpen(r, r.nodeId)}
                      data-fee-row={r.id}
                    >
                      <span className="frow__date">{r.at.slice(5).replace('-', '/')}</span>
                      <span className="frow__body">
                        <span className="frow__item">{r.item}</span>
                        <span className="frow__meta">
                          {r.category} · {r.pay}
                          {nm ? ' · ' + nm : ''}
                          {r.note ? ' · ' + r.note : ''}
                        </span>
                      </span>
                      <span className="frow__amtwrap">
                        <span className={isInsured(r.pay) ? 'frow__amt frow__amt--off' : 'frow__amt'}>
                          {fmtMoney(r.amountFen)}
                        </span>
                        {/* 混合支付必须把统筹那截写出来：不然这行写着「现金 ¥633.61」，
                            用户会以为自己那天掏了 633，其实只掏了 323 —— 差额是医保出的。 */}
                        {/* 只有在「混合支付」时才写这一行：整笔都是医保的账，金额本身已经灰显，
                            再补一句「统筹 ¥410」是把同一件事说了两遍。 */}
                        {r.insFen > 0 && !isInsured(r.pay) ? (
                          <span className="frow__ins">统筹 {fmtYuan(r.insFen)}</span>
                        ) : null}
                      </span>
                      <Icon name="chevron" size={14} />
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="note">
        <Icon name="info" />
        <span>
          只记自己家里的账，不做报销凭证。分类和支付方式是固定的几项 —— 手输的名字一旦分成「检查费 / 检查费用」，
          统计就没意义了。
        </span>
      </div>
    </div>

    <FeeImport open={impOpen} onClose={() => setImpOpen(false)} />
    </>
  );
}

/**
 * 记一笔 / 改一笔。
 *
 * `rec` 为 null 是新增；带 id 是改。两种共用一个表单，因为字段完全一样 ——
 * 分成两个组件的话，改一处忘另一处（比如上限校验）是迟早的事。
 */
export function FeeForm({
  open,
  rec,
  presetNode,
  nodes,
  onClose,
}: {
  open: boolean;
  rec: FeeRec | null;
  presetNode: string;
  nodes: ScheduledNode[];
  onClose: () => void;
}) {
  const s = useApp();
  const [at, setAt] = useState(rec ? rec.at : s.realToday || todayYMD());
  const [item, setItem] = useState(rec ? rec.item : '');
  const [amount, setAmount] = useState(rec ? fmtYuan(rec.amountFen) : '');
  const [category, setCategory] = useState(rec ? rec.category : '检查费');
  const [pay, setPay] = useState(rec ? rec.pay : '医保统筹');
  const [note, setNote] = useState(rec ? rec.note : '');
  const [nodeId, setNodeId] = useState(rec ? rec.nodeId : presetNode || '');
  /* 统筹额：只有「自己出了钱、但也有一部分是医保出的」时才有值。
     整笔医保统筹的情况由支付方式那一栏说，这里留空。 */
  const [ins, setIns] = useState(rec && rec.insFen > 0 ? fmtYuan(rec.insFen) : '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const fen = parseFen(amount);
  /* 金额输了一半不报错（否则打字过程中每一下都在骂人），只在非空且解析不出来时提示 */
  const amtBad = Boolean(amount.trim()) && fen === null;

  /** 统筹额可以为 0（表示没有），但 `parseFen` 拒绝 0，所以单独放行「0」「0.00」 */
  const insFen = (function (): number | null {
    const t = ins.trim();
    if (!t) return 0;
    if (/^0+(\.0+)?$/.test(t.replace(/[¥￥\s,]/g, ''))) return 0;
    return parseFen(t);
  })();
  const insBad = !isInsured(pay) && (insFen === null || (fen !== null && insFen > fen));
  const insOk = isInsured(pay) || (insFen !== null && (fen === null || insFen <= fen));
  const canSave = Boolean(item.trim()) && fen !== null && Boolean(at) && insOk;

  async function save() {
    if (busy) return;
    if (!item.trim()) {
      setErr('填一下这笔是什么项目，例如「彩超（NT）」。');
      return;
    }
    if (fen === null) {
      setErr(amount.trim() ? '金额要写成正数，最多两位小数。' : '金额还没填。');
      return;
    }
    if (!at) {
      setErr('选一下这笔是哪天花的。');
      return;
    }
    if (!isInsured(pay) && insFen === null) {
      setErr('医保统筹那一栏要写成数字；没有就空着。');
      return;
    }
    if (!isInsured(pay) && insFen !== null && insFen > fen) {
      setErr('医保统筹不能比这一笔的总额还多。');
      return;
    }
    setBusy(true);
    setErr('');
    const input: FeeInput = {
      at: at,
      item: item.trim(),
      amountFen: fen,
      category: category,
      pay: pay,
      note: note.trim(),
      nodeId: nodeId,
      /* 支付方式本身就是医保统筹时，整笔都不算自付，insFen 再填就重复了 —— 归零 */
      insFen: isInsured(pay) || insFen === null ? 0 : insFen,
    };
    const ok = rec ? await updateFee(rec.id, input) : Boolean(await addFee(input));
    setBusy(false);
    if (!ok) {
      /* 游客态是在数据层挡下的（blockWrite），提示条由 WriteGate 统一出；
         这里不再叠一条红字，否则同一个原因会同时出现两个提示。 */
      onClose();
      return;
    }
    onClose();
  }

  return (
    <Sheet open={open} title={rec ? '改这一笔' : '记一笔花费'} onClose={onClose}>
      <div className="stack">
        <div className="field">
          <label className="field__label" htmlFor="fee-item">
            项目名称
          </label>
          <input
            id="fee-item"
            className="input"
            type="text"
            value={item}
            maxLength={30}
            placeholder="如：彩超（NT）、糖耐量、产科挂号"
            onChange={function (e) {
              setItem(e.target.value);
            }}
          />
        </div>

        <div className="fee2col">
          <div className="field">
            <label className="field__label" htmlFor="fee-amount">
              金额（元）
            </label>
            <input
              id="fee-amount"
              className={'input input--money' + (amtBad ? ' input--bad' : '')}
              type="text"
              inputMode="decimal"
              value={amount}
              placeholder="0.00"
              onChange={function (e) {
                setAmount(e.target.value);
              }}
            />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="fee-date">
              日期
            </label>
            <input
              id="fee-date"
              className="input"
              type="date"
              value={at}
              onChange={function (e) {
                setAt(e.target.value);
              }}
            />
          </div>
        </div>
        {amtBad ? (
          <div className="small fbad">金额只能是正数，最多两位小数（例如 280 或 280.50）。</div>
        ) : null}

        {/* 混合支付：一张单子上统筹出一部分、自己出一部分（医保结算单基本都这么开）。
            支付方式本身选了医保类的就不用填这栏 —— 整笔都算统筹，再填一次等于重复，
            所以直接藏起来，少一个会让人犹豫的空格。 */}
        {isInsured(pay) ? null : (
          <div className="field">
            <label className="field__label" htmlFor="fee-ins">
              其中医保统筹（元，选填）
            </label>
            <input
              id="fee-ins"
              className={'input input--money' + (insBad ? ' input--bad' : '')}
              type="text"
              inputMode="decimal"
              value={ins}
              placeholder="0.00"
              onChange={function (e) {
                setIns(e.target.value);
              }}
              data-fee-ins="1"
            />
            <span className="field__help">这张单子里医保付掉的那部分。填了之后，「自己付」会减掉它，总额不变。</span>
          </div>
        )}
        {insBad ? (
          <div className="small fbad">医保统筹要是数字，且不能比这一笔的总额还多。</div>
        ) : null}

        <div className="field">
          <span className="field__label">类别</span>
          <div className="chips chips--wrap chipgrid" role="group" aria-label="类别">
            {FEE_CATEGORIES.map(function (c) {
              return (
                <button
                  key={c}
                  type="button"
                  className={'chip' + (category === c ? ' chip--on' : '')}
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  data-fee-cat={c}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>

        <div className="field">
          <span className="field__label">支付方式</span>
          <div className="chips chips--wrap chipgrid" role="group" aria-label="支付方式">
            {FEE_PAYS.map(function (p) {
              return (
                <button
                  key={p}
                  type="button"
                  className={'chip' + (pay === p ? ' chip--on' : '')}
                  aria-pressed={pay === p}
                  onClick={() => setPay(p)}
                  data-fee-pay={p}
                >
                  {p}
                </button>
              );
            })}
          </div>
          <span className="field__help">
            {isInsured(pay) ? '这一类不算「自己付」，但仍计入总花费。' : '这一类算自己付。'}
          </span>
        </div>

        <div className="field">
          <label className="field__label" htmlFor="fee-node">
            关联哪一次产检（选填）
          </label>
          <select
            id="fee-node"
            className="input"
            value={nodeId}
            onChange={function (e) {
              setNodeId(e.target.value);
            }}
          >
            <option value="">不关联</option>
            {nodes.map(function (n) {
              return (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              );
            })}
          </select>
          <span className="field__help">关联后，时间轴上那次产检会显示「已记 ¥x」，不用再翻回来对。</span>
        </div>

        <div className="field">
          <label className="field__label" htmlFor="fee-note">
            备注（选填）
          </label>
          <input
            id="fee-note"
            className="input"
            type="text"
            value={note}
            maxLength={40}
            placeholder="如：市妇幼 3 楼、医生开了钙片"
            onChange={function (e) {
              setNote(e.target.value);
            }}
          />
        </div>

        {err ? (
          <div className="note note--danger" role="alert">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}

        <button className="btn btn--primary btn--block" type="button" disabled={!canSave || busy} onClick={save}>
          {busy ? '保存中…' : rec ? '保存修改' : '记下这一笔'}
        </button>

        {rec ? (
          <UndoBtn
            label={rec.item + ' ' + fmtMoney(rec.amountFen)}
            text="删掉这一笔"
            confirmText="确认删掉？"
            onUndo={function () {
              void deleteFee(rec.id);
              onClose();
            }}
          />
        ) : null}
        <div className="small muted">日期记的是花出去的那天，不是录入的那天。删掉的账在「时间轴 · 回收站」里能拿回来。</div>
      </div>
    </Sheet>
  );
}

/**
 * 节点内花费块：打开某次产检时，直接看到这次已经记了多少、并能立刻补记。
 * 只读 + 一个入口，列表本身在「花费」tab 里，不在这里铺开（弹层已经很长了）。
 */
export function NodeFeeBlock({ nodeId, onOpen }: { nodeId: string; onOpen: () => void }) {
  const list = feesOf().filter(function (f) {
    return f.nodeId === nodeId;
  });
  const total = list.reduce(function (n, f) {
    return n + f.amountFen;
  }, 0);
  const last = recent(list, 3);
  return (
    <div className="card feeblock">
      <div className="feeblock__head">
        <span className="sec-title">这次花了多少</span>
        {total ? <span className="feeblock__total">{fmtMoney(total)}</span> : null}
      </div>
      {list.length ? (
        <div className="feeblock__list">
          {last.map(function (f) {
            return (
              <div className="feeblock__row" key={f.id}>
                <span className="feeblock__item">{f.item}</span>
                <span className="feeblock__meta">
                  {ymdOf(f.at).slice(5)} · {f.pay}
                </span>
                <span className={isInsured(f.pay) ? 'feeblock__amt feeblock__amt--off' : 'feeblock__amt'}>
                  {fmtMoney(f.amountFen)}
                </span>
              </div>
            );
          })}
          {list.length > 3 ? <div className="small muted mt1">还有 {list.length - 3} 笔，在「花费」里看全部</div> : null}
        </div>
      ) : (
        <div className="small muted mt1">挂号、B 超、化验、药费可以分开记，也能合成一笔。</div>
      )}
      <button className="btn btn--ghost btn--block mt2" type="button" onClick={onOpen} data-fee-add="1">
        <Icon name="plus" size={16} /> {list.length ? '再记一笔' : '记下这次的花费'}
      </button>
    </div>
  );
}

/**
 * 读文件：Windows 版 Excel「另存为 CSV」默认写 GBK，直接按 UTF-8 解会整片乱码。
 * 先按 UTF-8 解，出现替换符 U+FFFD 再退回 GBK —— 反过来先猜 GBK 会把正常的
 * UTF-8 中文解成乱码，而 UTF-8 是现在更常见的那个。
 */
function decodeBytes(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes);
  }
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  if (utf8.indexOf('\ufffd') < 0) return utf8;
  try {
    return new TextDecoder('gbk').decode(bytes);
  } catch (e) {
    return utf8;
  }
}

/**
 * 从表格导入。
 *
 * 这个弹层里最重要的不是那个输入框，是下面那块预览。导入这件事最坏的结果不是报错，
 * 是「安静地少了几条」—— 用户以为导完了，月底一对账少了三百块，根本查不出是哪天。
 * 所以条数、合计、前几条长什么样、哪几行没读进来，四样全都要在点击之前摆出来。
 */
export function FeeImport({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  /** 导入成功的条数；大于 0 时弹层切到「完成」态，让人看清导了几笔再走 */
  const [doneCount, setDoneCount] = useState(0);
  const [doneTotal, setDoneTotal] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  /* 粘进来的字平均几十行，解析是纯字符串扫描，比一次多余的渲染便宜得多，
     所以不做 memo —— 少一层缓存，就少一处「数据变了但预览没变」的可能 */
  const parsed: ParsedFeeTable | null = text.trim() ? parseFeeTable(text) : null;
  const sum = parsed ? sumImport(parsed.rows) : null;
  const ready = Boolean(parsed && parsed.rows.length && !parsed.error);

  function close() {
    setText('');
    setBusy(false);
    setDoneCount(0);
    setDoneTotal(0);
    onClose();
  }

  async function run() {
    if (!parsed || !ready || busy) return;
    setBusy(true);
    const n = await importFees(
      parsed.rows.map(function (r) {
        return {
          at: r.at,
          item: r.item,
          amountFen: r.amountFen,
          insFen: r.insFen,
          category: r.category,
          pay: r.pay,
          note: r.note,
        };
      })
    );
    setBusy(false);
    if (!n) {
      /* 一条都没进库只可能是门禁挡的（游客态）。提示条由 WriteGate 统一出，
         这里直接收起，免得同一个原因出现两处说法。 */
      close();
      return;
    }
    setDoneTotal(sum ? sum.total : 0);
    setDoneCount(n);
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = function () {
      setText(decodeBytes(reader.result as ArrayBuffer));
    };
    reader.readAsArrayBuffer(f);
    /* 清空 value：同一个文件改完之后再选一次，也要能触发 change */
    e.target.value = '';
  }

  if (doneCount > 0) {
    return (
      <Sheet open={open} title="导入完成" onClose={close}>
        <div className="fimp__done">
          <div className="fimp__doneicon">
            <Icon name="check" size={28} />
          </div>
          <div className="fimp__donetitle">已导入 {doneCount} 笔</div>
          <div className="small muted mt1">合计 {fmtMoney(doneTotal)}，已经算进上面的汇总里了。</div>
          <div className="small muted mt2">分类是按项目名猜的，个别不对的可以在明细里点开改。</div>
          <button className="btn btn--primary btn--block mt3" type="button" onClick={close} data-fee-import-done="1">
            看看导进来的账
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet open={open} title="从表格导入" onClose={close} tall>
      <div className="stack">
        <div className="small muted">
          在 Excel 里选中那片区域（连表头一起）Ctrl+C，粘到下面。表头要有「日期」和「项目」，
          金额那一列叫「金额」或「总计」都行；如果是「统筹 / 个账 / 现金」三列分开记的，也能读。
        </div>

        <textarea
          className="fimp__area"
          value={text}
          spellCheck={false}
          placeholder={'日期\t项目\t金额\t支付方式\n2026/7/4\t挂号费\t25.00\t医保统筹\n2026/7/5\t彩超（NT）\t280.00\t微信'}
          onChange={function (e) {
            setText(e.target.value);
          }}
          data-fee-import-area="1"
        />

        <div className="fimp__file">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            className="fimp__fileinput"
            onChange={onFile}
            data-fee-import-file="1"
          />
          <button className="linkbtn" type="button" onClick={() => fileRef.current && fileRef.current.click()}>
            或者选一个 CSV 文件
          </button>
        </div>

        {parsed && parsed.error ? (
          <div className="note note--danger" role="alert">
            <Icon name="alert" />
            <span>{parsed.error}</span>
          </div>
        ) : null}

        {parsed && !parsed.error ? (
          <>
            <div className="fimp__sum">
              <div className="fimp__sumcell">
                <span className="fimp__k">读到</span>
                <span className="fimp__v" data-fee-import-count="1">
                  {parsed.rows.length} 笔
                </span>
              </div>
              <div className="fimp__sumcell">
                <span className="fimp__k">合计</span>
                <span className="fimp__v" data-fee-import-total="1">
                  {sum ? fmtMoney(sum.total) : '—'}
                </span>
              </div>
              <div className="fimp__sumcell">
                <span className="fimp__k">其中医保</span>
                <span className="fimp__v">{sum ? fmtMoney(sum.ins) : '—'}</span>
              </div>
            </div>

            <div className="small muted">
              认出这些列：{parsed.cols.join('、') || '—'}
              {parsed.split ? '（按统筹/个账/现金拆开记，医保那部分不计入自己付）' : ''}
            </div>

            <div className="fimp__prev">
              {parsed.rows.slice(0, 5).map(function (r, i) {
                return (
                  <div className="fimp__prow" key={i}>
                    <span className="fimp__pdate">{r.at.slice(5).replace('-', '/')}</span>
                    <span className="fimp__pitem">{r.item}</span>
                    <span className="fimp__pamt">{fmtMoney(r.amountFen)}</span>
                  </div>
                );
              })}
              {parsed.rows.length > 5 ? (
                <div className="small muted mt1">……还有 {parsed.rows.length - 5} 笔</div>
              ) : null}
            </div>

            {parsed.skipped.length ? (
              <div className="note note--danger">
                <Icon name="alert" />
                <span>
                  有 {parsed.skipped.length} 行没读进来：
                  {parsed.skipped
                    .slice(0, 3)
                    .map(function (s) {
                      return '第 ' + s.line + ' 行（' + s.reason + '）';
                    })
                    .join('；')}
                  {parsed.skipped.length > 3 ? ' …' : ''}。这几行可以先在表里补好再粘一次。
                </span>
              </div>
            ) : null}
          </>
        ) : null}

        <button
          className="btn btn--primary btn--block"
          type="button"
          disabled={!ready || busy}
          onClick={run}
          data-fee-import-go="1"
        >
          {busy ? '导入中…' : ready && parsed ? '导入这 ' + parsed.rows.length + ' 笔' : '导入'}
        </button>

        <div className="small muted">
          导进去的每一笔都跟手记的一样，可以单独改、单独删（删掉的在回收站里能拿回来）。
        </div>
      </div>
    </Sheet>
  );
}
