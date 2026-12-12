import { useEffect, useRef, useState } from 'react';
import { addBaby, refreshHousehold, removeBaby, updateBaby, updateProfile, useApp } from '../data/store';
import { saveDisplayName, savePassword } from '../data/auth';
import { addDays, diffDays, fmtDot, isYMD, nowISO, todayYMD } from '../lib/date';
import { dayAge } from '../lib/nb/core';
import type { BabyInfo } from '../data/db';
import { Icon } from './icons';
import { Sheet } from './components';

/**
 * 「我的」页面上三个可编辑的弹层：预产期 / 称呼 / 密码。
 *
 * 都只在打开时挂载（父级用条件渲染），所以 state 的初始值就是当前值，
 * 关掉再打开会自动重新取一次，不用手动同步 props。
 */

/** 改预产期：两种口径二选一，实时互算，校验规则与建档页一致 */
export function ProfileSheet({ onClose }: { onClose: () => void }) {
  const s = useApp();
  const today = s.realToday || todayYMD();
  const hadEdd = s.profile.eddSource === 'edd' && Boolean(s.profile.customEdd);
  const [mode, setMode] = useState<'lmp' | 'edd'>(hadEdd ? 'edd' : 'lmp');
  const [lmp, setLmp] = useState(s.profile.lmp || '');
  const [edd, setEdd] = useState(hadEdd ? String(s.profile.customEdd) : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const computedEdd = mode === 'lmp' && isYMD(lmp) ? addDays(lmp, 280) : '';
  const computedLmp = mode === 'edd' && isYMD(edd) ? addDays(edd, -280) : '';
  const shownEdd = mode === 'lmp' ? computedEdd : edd;
  const shownLmp = mode === 'lmp' ? lmp : computedLmp;
  const gaDays = shownLmp && isYMD(shownLmp) ? diffDays(shownLmp, today) : NaN;
  const gaValid = isFinite(gaDays) && gaDays >= 0 && gaDays <= 300;

  function check(): string {
    if (mode === 'lmp') {
      if (!isYMD(lmp)) return '请选择末次月经第一天。';
      const since = diffDays(lmp, today);
      if (since < 0) return '末次月经不能是未来的日期。';
      if (since > 300) return '末次月经距今超过 300 天，请确认是否填错。';
      return '';
    }
    if (!isYMD(edd)) return '请选择预产期。';
    const until = diffDays(today, edd);
    if (until > 300) return '预产期距今超过 300 天，请确认是否填错。';
    if (until < -42) return '预产期已过去 42 天以上，请改用「分娩与产褥」登记出生日期。';
    return '';
  }

  async function save() {
    const bad = check();
    if (bad) {
      setErr(bad);
      return;
    }
    setErr('');
    setBusy(true);
    if (mode === 'lmp') {
      await updateProfile({ lmp: lmp, eddSource: 'lmp', customEdd: undefined });
    } else {
      await updateProfile({ lmp: addDays(edd, -280), eddSource: 'edd', customEdd: edd });
    }
    setBusy(false);
    onClose();
  }

  return (
    <Sheet open={true} title="修改预产期" onClose={onClose}>
      <div className="stack">
        <div className="seg" role="tablist" aria-label="填写方式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'lmp'}
            className={'seg__btn' + (mode === 'lmp' ? ' seg__btn--on' : '')}
            onClick={() => {
              setMode('lmp');
              setErr('');
            }}
          >
            按末次月经
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'edd'}
            className={'seg__btn' + (mode === 'edd' ? ' seg__btn--on' : '')}
            onClick={() => {
              setMode('edd');
              setErr('');
            }}
          >
            按预产期
          </button>
        </div>

        {mode === 'lmp' ? (
          <label className="field">
            <span className="field__label">末次月经第一天</span>
            <input className="input" type="date" value={lmp} max={today} onChange={(e) => setLmp(e.target.value)} />
          </label>
        ) : (
          <label className="field">
            <span className="field__label">预产期</span>
            <input className="input" type="date" value={edd} onChange={(e) => setEdd(e.target.value)} />
          </label>
        )}

        {shownEdd && isYMD(shownEdd) ? (
          <div className="setup__calc">
            <div className="setup__calc-row">
              <span className="setup__calc-k">末次月经</span>
              <span className="setup__calc-v">{fmtDot(shownLmp)}</span>
            </div>
            <div className="setup__calc-row">
              <span className="setup__calc-k">预产期</span>
              <span className="setup__calc-v setup__calc-v--strong">{fmtDot(shownEdd)}</span>
            </div>
            <div className="setup__calc-row">
              <span className="setup__calc-k">今天孕周</span>
              <span className="setup__calc-v">{gaValid ? Math.floor(gaDays / 7) + ' 周 ' + (gaDays % 7) + ' 天' : '还没到末次月经'}</span>
            </div>
          </div>
        ) : null}

        {err ? (
          <div className="note note--danger" role="alert">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}

        <button className="btn btn--primary btn--block" type="button" disabled={busy} onClick={save}>
          <Icon name="check" size={17} />
          {busy ? '保存中…' : '保存'}
        </button>
        <button className="btn btn--block" type="button" onClick={onClose}>
          取消
        </button>

        <div className="note">
          <Icon name="info" />
          <span>只改推算的基准，已有记录不会动。同家庭的另一位下次同步就能看到新的预产期。</span>
        </div>
      </div>
    </Sheet>
  );
}

/** 改称呼：登录名不改，只改展示名（记录里的署名会自动跟着显示成新名字） */
export function NameSheet({ onClose }: { onClose: () => void }) {
  const s = useApp();
  const [name, setName] = useState(s.user ? s.user.displayName : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function save() {
    const v = name.trim();
    if (!v) {
      setErr('称呼不能为空。');
      return;
    }
    if (v.length > 16) {
      setErr('最多 16 个字符。');
      return;
    }
    if (v === (s.user ? s.user.displayName : '')) {
      onClose();
      return;
    }
    setBusy(true);
    const r = await saveDisplayName(v);
    setBusy(false);
    if (!r.ok) {
      setErr(r.error);
      return;
    }
    // 顶栏、欢迎语、成员列表都读 state.user，这里拉一次让它们一起变
    await refreshHousehold();
    onClose();
  }

  return (
    <Sheet open={true} title="修改称呼" onClose={onClose}>
      <div className="stack">
        <label className="field">
          <span className="field__label">怎么称呼你</span>
          <input
            className="input"
            type="text"
            value={name}
            maxLength={16}
            placeholder="例如 妈妈 / 爸爸 / 小张"
            onChange={(e) => setName(e.target.value)}
          />
          <span className="field__hint">显示在欢迎语、成员列表和每条记录的署名上。</span>
        </label>

        {s.user ? (
          <div className="note note--mild">
            <Icon name="info" />
            <span>
              登录名 @{s.user.username} 不能改 —— 记录里的署名按它归档，改了会让历史记录对不上人。
            </span>
          </div>
        ) : null}

        {err ? (
          <div className="note note--danger" role="alert">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}

        <button className="btn btn--primary btn--block" type="button" disabled={busy} onClick={save}>
          <Icon name="check" size={17} />
          {busy ? '保存中…' : '保存'}
        </button>
        <button className="btn btn--block" type="button" onClick={onClose}>
          取消
        </button>
      </div>
    </Sheet>
  );
}

/**
 * 加一个宝宝 / 改一个宝宝。
 *
 * 一个弹层干两件事，因为字段完全一样：新建和修改只差「保存时调用哪个 store 函数」。
 * 出生时间默认取第一个宝宝的时间——双胎前后差几分钟，让用户重填一遍全天日期没有意义。
 */
export function BabySheet({ baby, onClose }: { baby?: BabyInfo | null; onClose: () => void }) {
  const s = useApp();
  const list = s.profile.babies || [];
  const edit = baby || null;
  const first = list[0] || null;
  /** datetime-local 只认到分钟；存成纯日期（旧数据）时补 00:00，别让输入框空着 */
  const seedAt = edit
    ? edit.birth
      ? edit.birth.bornAt
      : edit.bornAt || ''
    : /* 新建时沿用「已经在记的那个宝宝」的出生时间：
         双胎前后差几分钟，让用户把同一天的日期再选一遍没有意义。
         单宝宝没有 babies 数组，出生时间还在 nbBirth 上，所以两处都要看。 */
      (first && first.bornAt) || (s.profile.nbBirth && s.profile.nbBirth.bornAt) || nowISO();
  const [name, setName] = useState(edit ? edit.name : '');
  const [bornAt, setBornAt] = useState(seedAt.length >= 16 ? seedAt.slice(0, 16) : seedAt.slice(0, 10) + 'T00:00');
  const [weight, setWeight] = useState(String(edit && edit.birth && edit.birth.birthWeightG ? edit.birth.birthWeightG : ''));
  const [mode, setMode] = useState<'vaginal' | 'csection'>(
    edit && edit.birth && edit.birth.deliveryMode === 'csection' ? 'csection' : 'vaginal'
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const delRef = useRef<HTMLButtonElement>(null);

  /* 点「删掉这个宝宝」后，确认按钮落在弹层可视区之外，人会以为点了没反应。
     第一次点之后把按钮滚进视野——删除是两步操作，第二步必须看得见。 */
  useEffect(
    function () {
      if (confirmDel && delRef.current) delRef.current.scrollIntoView({ block: 'center' });
    },
    [confirmDel]
  );

  const days = /^\d{4}-\d{2}-\d{2}/.test(bornAt) ? dayAge(bornAt, s.today) : 0;
  /* 这个宝宝名下已经记了多少条。删档不会删记录，但两个以上宝宝时这些记录
     会从列表里看不见——所以先数出来，让人在按「确认删掉」之前就知道代价。 */
  const owned = edit
    ? s.events.filter(function (e) {
        return e.babyId === edit.id;
      }).length
    : 0;

  function check(): string {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(bornAt)) return '请选一个出生日期和时间。';
    if (bornAt.slice(0, 10) > s.realToday) return '出生时间不能是未来的日期。';
    if (name.trim().length > 10) return '称呼最多 10 个字。';
    return '';
  }

  async function save() {
    const bad = check();
    if (bad) {
      setErr(bad);
      return;
    }
    setErr('');
    setBusy(true);
    const payload = { name: name, bornAt: bornAt, birthWeightG: Number(weight) || 0, deliveryMode: mode };
    if (edit) await updateBaby(edit.id, payload);
    else await addBaby(payload);
    setBusy(false);
    onClose();
  }

  async function del() {
    if (!edit) return;
    if (!confirmDel) {
      setConfirmDel(true);
      return;
    }
    await removeBaby(edit.id);
    onClose();
  }

  return (
    <Sheet open={true} title={edit ? '宝宝的档案' : '加一个宝宝'} onClose={onClose}>
      <div className="stack">
        <label className="field">
          <span className="field__label">家里怎么叫</span>
          <input
            className="input"
            type="text"
            value={name}
            maxLength={10}
            placeholder="如 大宝 / 妹妹 / 二宝"
            onChange={(e) => setName(e.target.value)}
          />
          <span className="field__hint">显示在「我的」和宝宝记录页的顶栏上。留空就按「宝宝 N」称呼。</span>
        </label>

        <label className="field">
          <span className="field__label">出生时间（精确到分钟，日龄按此算）</span>
          <input className="input" type="datetime-local" value={bornAt} onChange={(e) => setBornAt(e.target.value)} />
          {days >= 0 && /^\d{4}-\d{2}-\d{2}/.test(bornAt) ? (
            <span className="field__hint">
              出生第 {days} 天{bornAt.slice(0, 10) === s.today ? '（今天出生）' : ''}
            </span>
          ) : null}
        </label>

        <label className="field">
          <span className="field__label">出生体重（g，可留空）</span>
          <input
            className="input input--num"
            inputMode="numeric"
            value={weight}
            placeholder="如 3200"
            onChange={(e) => setWeight(e.target.value)}
          />
          <span className="field__hint">留空只是暂时不显示「较出生 ±%」，之后可以补。</span>
        </label>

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

        {err ? (
          <div className="note note--danger" role="alert">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}

        <button className="btn btn--primary btn--block" type="button" disabled={busy} onClick={save}>
          <Icon name="check" size={17} />
          {busy ? '保存中…' : edit ? '保存修改' : '加上这个宝宝'}
        </button>
        <button className="btn btn--block" type="button" onClick={onClose}>
          取消
        </button>

        {edit && list.length > 1 ? (
          <>
            {confirmDel ? (
              <div className="note note--danger">
                <Icon name="alert" />
                <span>
                  {owned
                    ? '确认删掉 ' + edit.name + '？他名下已经记了 ' + owned + ' 条。这些记录不会被删，但删完还剩两个以上宝宝时，它们在列表里就看不到了。'
                    : '确认删掉 ' + edit.name + '？他名下还没有记录，删掉不影响任何已记的数据。'}
                </span>
              </div>
            ) : null}
            <button ref={delRef} className="btn btn--danger btn--block" type="button" data-baby-del="1" onClick={del}>
              {confirmDel ? '确认删掉这个宝宝' : '删掉这个宝宝'}
            </button>
          </>
        ) : null}

        <div className="note">
          <Icon name="info" />
          <span>
            双胎或二胎：每个宝宝分开记喂养、睡眠、尿便，统计各算各的。切换在「我的 · 宝宝档案」里，随时可以换回来。
          </span>
        </div>
      </div>
    </Sheet>
  );
}

/** 改密码：要旧密码；成功后别的设备上的登录会失效，这台保留 */
export function PasswordSheet({ onClose }: { onClose: () => void }) {
  const [old1, setOld1] = useState('');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  async function save() {
    if (!old1) {
      setErr('请输入现在的密码。');
      return;
    }
    if (p1.length < 6) {
      setErr('新密码至少 6 位。');
      return;
    }
    if (p1 !== p2) {
      setErr('两次输入的新密码不一样。');
      return;
    }
    if (p1 === old1) {
      setErr('新密码和旧的一样，换一个吧。');
      return;
    }
    setErr('');
    setBusy(true);
    const r = await savePassword(old1, p1);
    setBusy(false);
    if (!r.ok) {
      setErr(r.error);
      return;
    }
    setDone(true);
  }

  if (done) {
    return (
      <Sheet open={true} title="密码已改" onClose={onClose}>
        <div className="stack">
          <div className="note">
            <Icon name="check" />
            <span>新密码已经生效。别的设备上的登录已被踢掉，这台继续用。</span>
          </div>
          <button className="btn btn--primary btn--block" type="button" onClick={onClose}>
            知道了
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet open={true} title="修改密码" onClose={onClose}>
      <div className="stack">
        <label className="field">
          <span className="field__label">现在的密码</span>
          <input
            className="input"
            type="password"
            value={old1}
            autoComplete="current-password"
            onChange={(e) => setOld1(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field__label">新密码</span>
          <input
            className="input"
            type="password"
            value={p1}
            autoComplete="new-password"
            placeholder="至少 6 位"
            onChange={(e) => setP1(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field__label">再输一次</span>
          <input
            className="input"
            type="password"
            value={p2}
            autoComplete="new-password"
            onChange={(e) => setP2(e.target.value)}
          />
        </label>

        {err ? (
          <div className="note note--danger" role="alert">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}

        <button className="btn btn--primary btn--block" type="button" disabled={busy} onClick={save}>
          <Icon name="lock" size={17} />
          {busy ? '提交中…' : '确认修改'}
        </button>
        <button className="btn btn--block" type="button" onClick={onClose}>
          取消
        </button>

        <div className="note note--mild">
          <Icon name="shieldCheck" />
          <span>改完之后，这个账号在别的设备上会被登出，需要重新输密码。</span>
        </div>
      </div>
    </Sheet>
  );
}
