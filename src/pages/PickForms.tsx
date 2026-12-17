/**
 * 选品清单的两张表单弹层：记价格 / 添加或编辑自选采购项。
 *
 * 只做输入与当场校验，不直接碰 store：
 * 保存、撤销、删除都由 Pick.tsx 传入（这样 toast、筛选切换、弹层开关只有一处）。
 * 按 key 重建组件（见 Pick.tsx 的 key 写法），useState 初值只在打开时读一次。
 */
import { useState } from 'react';
import { Sheet, UndoBtn } from '../ui/components';
import { Icon } from '../ui/icons';
import { PICK_CATS, type PickCat } from '../knowledge/picks';
import { fmtYuan } from '../lib/fee';
import { parsePriceFen, type CustomDraft, type CustomPick } from '../lib/pick/buy';

/** 记 / 改一件已备物品的实付金额 */
export function PriceForm({
  open,
  name,
  priceFen,
  buyNote,
  onClose,
  onSave,
}: {
  open: boolean;
  name: string;
  priceFen: number | null;
  buyNote: string;
  onClose: () => void;
  onSave: (priceFen: number | null, buyNote: string) => Promise<boolean>;
}) {
  const [amount, setAmount] = useState(priceFen !== null ? fmtYuan(priceFen) : '');
  const [note, setNote] = useState(buyNote || '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const fen = parsePriceFen(amount);
  /* 输了一半不骂人：只有非空且解析不出来才标红 */
  const bad = Boolean(amount.trim()) && fen === null;
  const canSave = fen !== null;

  async function save() {
    if (busy) return;
    if (fen === null) {
      setErr(amount.trim() ? '金额要写成不小于 0 的数，最多两位小数。' : '填一下实付金额，例如 128 或 59.90。');
      return;
    }
    setBusy(true);
    setErr('');
    const ok = await onSave(fen, note.replace(/\s+/g, ' ').trim().slice(0, 40));
    setBusy(false);
    if (ok) onClose();
    else setErr('没存上，稍后再试一次。');
  }

  async function clear() {
    if (busy) return;
    setBusy(true);
    setErr('');
    const ok = await onSave(null, '');
    setBusy(false);
    if (ok) onClose();
    else setErr('没存上，稍后再试一次。');
  }

  return (
    <Sheet open={open} title={priceFen !== null ? '改价格' : '记价格'} onClose={onClose}>
      <div className="stack">
        <div className="small muted">给「{name}」记下你实际付了多少。只存进你自己的记录，不参与任何推荐排序。</div>

        <div className="field">
          <label className="field__label" htmlFor="pick-price">
            实付金额（元）
          </label>
          <input
            id="pick-price"
            className={'input input--money' + (bad ? ' input--bad' : '')}
            type="text"
            inputMode="decimal"
            value={amount}
            placeholder="0.00"
            onChange={function (e) {
              setAmount(e.target.value);
            }}
          />
          {bad ? (
            <div className="small fbad">金额要写成不小于 0 的数，最多两位小数（赠品可记 0）。</div>
          ) : (
            <span className="field__help">按整笔实付金额填，不按单价；赠品或别人送的可记 0。</span>
          )}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="pick-buynote">
            购买备注（选填）
          </label>
          <input
            id="pick-buynote"
            className="input"
            type="text"
            value={note}
            maxLength={40}
            placeholder="如：2 包 / 京东 / 满减后"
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
          {busy ? '保存中…' : '记下价格'}
        </button>

        {priceFen !== null ? (
          <button className="btn btn--ghost btn--block" type="button" disabled={busy} onClick={clear} data-pick-price-clear="1">
            清除已记价格
          </button>
        ) : null}

        <div className="small muted">取消已备时，记好的价格会跟着记录一起进回收站，能再找回。</div>
      </div>
    </Sheet>
  );
}

/** 添加 / 编辑一件自选采购物 */
export function CustomForm({
  open,
  rec,
  defaultCat,
  onClose,
  onCreate,
  onUpdate,
  onDelete,
}: {
  open: boolean;
  rec: CustomPick | null;
  defaultCat: PickCat;
  onClose: () => void;
  onCreate: (d: CustomDraft) => Promise<boolean>;
  onUpdate: (evId: string, d: CustomDraft) => Promise<boolean>;
  onDelete: (evId: string) => Promise<void>;
}) {
  const [name, setName] = useState(rec ? rec.name : '');
  const [cat, setCat] = useState<PickCat>(rec ? rec.cat : defaultCat);
  const [qty, setQty] = useState(rec ? rec.qty : '');
  const [note, setNote] = useState(rec ? rec.note : '');
  const [price, setPrice] = useState(rec && rec.priceFen !== null ? fmtYuan(rec.priceFen) : '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const fen = parsePriceFen(price);
  const bad = Boolean(price.trim()) && fen === null;
  const canSave = Boolean(name.trim()) && !bad;

  function draft(): CustomDraft {
    return {
      name: name.replace(/\s+/g, ' ').trim().slice(0, 24),
      cat: cat,
      qty: qty.replace(/\s+/g, ' ').trim().slice(0, 12),
      note: note.replace(/\s+/g, ' ').trim().slice(0, 60),
      priceFen: price.trim() ? fen : null,
    };
  }

  async function save() {
    if (busy) return;
    if (!name.trim()) {
      setErr('给这件东西起个名字。');
      return;
    }
    if (bad) {
      setErr('金额要写成不小于 0 的数，最多两位小数。');
      return;
    }
    setBusy(true);
    setErr('');
    const d = draft();
    const ok = rec ? await onUpdate(rec.evId, d) : await onCreate(d);
    setBusy(false);
    if (ok) onClose();
    else setErr('没存上，稍后再试一次。');
  }

  return (
    <Sheet open={open} title={rec ? '改这件自选' : '添加要买的东西'} onClose={onClose}>
      <div className="stack">
        <div className="field">
          <label className="field__label" htmlFor="pick-cname">
            名称
          </label>
          <input
            id="pick-cname"
            className="input"
            type="text"
            value={name}
            maxLength={24}
            placeholder="如：婴儿指甲剪、出院帽子"
            onChange={function (e) {
              setName(e.target.value);
            }}
          />
        </div>

        <div className="field">
          <span className="field__label">归到哪一类</span>
          <div className="chips chips--wrap chipgrid" role="group" aria-label="归到哪一类">
            {PICK_CATS.map(function (c) {
              return (
                <button
                  key={c[0]}
                  type="button"
                  className={'chip' + (cat === c[0] ? ' chip--on' : '')}
                  aria-pressed={cat === c[0]}
                  data-pick-ccat={c[0]}
                  onClick={() => setCat(c[0])}
                >
                  {c[1]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="field">
          <label className="field__label" htmlFor="pick-cqty">
            数量（选填）
          </label>
          <input
            id="pick-cqty"
            className="input"
            type="text"
            value={qty}
            maxLength={12}
            placeholder="如：2 包、1 个"
            onChange={function (e) {
              setQty(e.target.value);
            }}
          />
        </div>

        <div className="field">
          <label className="field__label" htmlFor="pick-cprice">
            实付金额（选填）
          </label>
          <input
            id="pick-cprice"
            className={'input input--money' + (bad ? ' input--bad' : '')}
            type="text"
            inputMode="decimal"
            value={price}
            placeholder={rec ? '留空即清除已记价格' : '还没买就留空'}
            onChange={function (e) {
              setPrice(e.target.value);
            }}
          />
          {bad ? (
            <div className="small fbad">金额要写成不小于 0 的数，最多两位小数。</div>
          ) : (
            <span className="field__help">
              {rec
                ? '填了就会记下价格；清空则清除已记价格（已备状态不变）。'
                : '填了就直接记为已备并记下价格；没买留空，之后在清单里点「记价格」。'}
            </span>
          )}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="pick-cnote">
            备注（选填）
          </label>
          <input
            id="pick-cnote"
            className="input"
            type="text"
            value={note}
            maxLength={60}
            placeholder="型号、在哪买、给谁用"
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
          {busy ? '保存中…' : rec ? '保存修改' : '加进清单'}
        </button>

        {rec ? (
          <UndoBtn
            label={rec.name}
            text="删掉这件自选"
            confirmText="确认删掉？"
            onUndo={function () {
              onClose();
              void onDelete(rec.evId);
            }}
          />
        ) : null}

        <div className="small muted">
          自选条目只存在你自己的记录里，跟着账号同步；删掉后可在「时间轴 · 回收站」找回。
        </div>
      </div>
    </Sheet>
  );
}
