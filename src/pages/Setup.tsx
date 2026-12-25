import { useState } from 'react';
import { brandFor, signOut, updateProfile, useApp } from '../data/store';
import { isMobileShell, lanes, mobileServer } from '../data/api';
import { MobileServerSheet } from '../ui/mobile-server-sheet';
import { addDays, diffDays, fmtDot, isYMD, todayYMD } from '../lib/date';
import { Icon } from '../ui/icons';
import { DISCLAIMER } from '../ui/components';
import { BrandMark } from '../ui/brand';

/**
 * 建档页：登录后的第一件事，自己填预产期。
 *
 * 为什么必须自己填：早先版本把某一个真实日期写死成默认档案，
 * 谁打开这个站点都能看到那个人的预产期。现在代码里不留任何日期，
 * 只在本人填完之后写进档案，并同步给同一家庭的另一位。
 *
 * 两种口径二选一：末次月经（LMP + 280 天）或已知预产期（EDD − 280 天），
 * 页面实时把另一头算出来给对方看，避免「填完不知道对不对」。
 */
export function Setup() {
  const s = useApp();
  const today = s.realToday || todayYMD();
  const [mode, setMode] = useState<'lmp' | 'edd'>('lmp');
  const [lmp, setLmp] = useState('');
  const [edd, setEdd] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [serverOpen, setServerOpen] = useState(false);
  /* 手机壳专属：服务器连不上时会落到这一页（等价于本机模式），
     自建服务端地址填错了得能从这儿改回来，不然只能先建档再绕去「我的」。 */
  const mobile = isMobileShell();

  // 实时互算：填哪一头就把另一头算出来
  const computedEdd = mode === 'lmp' && isYMD(lmp) ? addDays(lmp, 280) : '';
  const computedLmp = mode === 'edd' && isYMD(edd) ? addDays(edd, -280) : '';
  const shownEdd = mode === 'lmp' ? computedEdd : edd;
  const shownLmp = mode === 'lmp' ? lmp : computedLmp;

  // 孕周只做展示，不参与校验（diffDays(a,b) = b − a）
  const gaDays = shownLmp && isYMD(shownLmp) ? diffDays(shownLmp, today) : NaN;
  const gaValid = isFinite(gaDays) && gaDays >= 0 && gaDays <= 300;

  function check(): string {
    if (mode === 'lmp') {
      if (!isYMD(lmp)) return '请选择末次月经第一天。';
      const since = diffDays(lmp, today); // 今天 − 末次月经
      if (since < 0) return '末次月经不能是未来的日期。';
      if (since > 300) return '末次月经距今超过 300 天，请确认是否填错。';
      return '';
    }
    if (!isYMD(edd)) return '请选择预产期。';
    const until = diffDays(today, edd); // 预产期 − 今天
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
      await updateProfile({
        lmp: addDays(edd, -280),
        eddSource: 'edd',
        customEdd: edd,
      });
    }
    setBusy(false);
  }

  return (
    <div className="login setup">
      <div className="login__card">
        <div className="login__brand">
          <BrandMark scope={brandFor(s)} className="login__mark" />
          <div>
            <div className="login__name">先建一份档案</div>
            <div className="login__tag">填一次，之后所有页面都按这个日期推算</div>
          </div>
        </div>

        <div className="login__title">你的预产期是哪天？</div>
        <div className="login__sub">
          有两种填法，任选一种。页面会立刻把另一种算给你看，对不上就是填错了。
        </div>

        <div className="seg mt3" role="tablist" aria-label="填写方式">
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
            我知道末次月经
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
            我知道预产期
          </button>
        </div>

        {mode === 'lmp' ? (
          <label className="field">
            <span className="field__label">末次月经第一天</span>
            <input
              className="input"
              type="date"
              value={lmp}
              max={today}
              onChange={(e) => setLmp(e.target.value)}
            />
            <span className="field__hint">按「第一天开始出血」那天算，不是结束那天。</span>
          </label>
        ) : (
          <label className="field">
            <span className="field__label">预产期</span>
            <input
              className="input"
              type="date"
              value={edd}
              onChange={(e) => setEdd(e.target.value)}
            />
            <span className="field__hint">按产检本或 B 超报告单上医生写的那天填。</span>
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
              <span className="setup__calc-v">
                {gaValid ? Math.floor(gaDays / 7) + ' 周 ' + (gaDays % 7) + ' 天' : '还没到末次月经'}
              </span>
            </div>
          </div>
        ) : null}

        {err ? (
          <div className="note note--danger mt3" role="alert">
            <Icon name="alert" />
            <span>{err}</span>
          </div>
        ) : null}

        <button className="btn btn--primary btn--block mt3" type="button" disabled={busy} onClick={save}>
          <Icon name="check" size={17} />
          {busy ? '保存中…' : '保存并进入'}
        </button>

        <div className="note mt3">
          <Icon name="shieldCheck" />
          <span>
            这个日期只存在你家的服务端，同家庭的另一位登录后才看得到；不会写进代码、不会出现在示例数据里。
            推算口径：预产期 = 末次月经 + 280 天，早孕 B 超口径优先，以产检本为准。
          </span>
        </div>

        <div className="login__foot">
          <Icon name="info" size={14} />
          <span>填错了也没关系，之后可在「我的」重新校准。</span>
        </div>

        {s.user ? (
          <div className="login__switch">
            <button
              className="linkbtn"
              type="button"
              onClick={function () {
                void signOut();
              }}
            >
              换一个账号（当前 {s.user.displayName}）
            </button>
          </div>
        ) : null}

        <div className="login__disclaimer">{DISCLAIMER}</div>

        {mobile ? (
          <div className="login__server">
            <button
              className="row"
              type="button"
              data-mobile-server-open="1"
              onClick={() => setServerOpen(true)}
            >
              <span className="row__icon">
                <Icon name="cloud" size={18} />
              </span>
              <span className="row__body">
                <span className="row__title">服务器设置</span>
                <span className="row__sub">
                  {mobileServer()
                    ? '自定义：' + mobileServer()
                    : lanes().length
                      ? '内置线路：' + lanes().map(function (l) { return l.label; }).join(' / ')
                      : '未连接服务器（仅本机使用）'}
                </span>
              </span>
              <span className="row__trail">
                <Icon name="chevron" size={16} />
              </span>
            </button>
          </div>
        ) : null}
      </div>
      {serverOpen ? <MobileServerSheet onClose={() => setServerOpen(false)} /> : null}
    </div>
  );
}
