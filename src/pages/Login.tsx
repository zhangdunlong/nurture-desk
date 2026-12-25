import { useState, type FormEvent } from 'react';
import { signIn, signUp, brandFor, useApp, useOfflineMode } from '../data/store';
import { isMobileShell, lanes, mobileServer } from '../data/api';
import { MobileServerSheet } from '../ui/mobile-server-sheet';
import { clearInvite, takeInvite } from '../lib/invite';
import { Icon } from '../ui/icons';
import { DISCLAIMER } from '../ui/components';
import { BrandMark, BrandName } from '../ui/brand';

/**
 * 登录门禁页：没登录就看不到任何孕期数据。
 *
 * 两种形态：
 *  - 服务端还没有账号 → 「创建第一个账号」，自动成为发起人，不需要邀请码
 *  - 已有账号         → 默认登录；可切「用邀请码加入」给另一半开账号
 *
 * 从邀请链接（?rc=..&hc=..）进来时直接落到注册形态、两个码已经填好，
 * 对方只需要想一个用户名和密码。
 *
 * 若服务端不可达（离线/静态预览），底部给一条「先在本机使用」的出口，
 * 否则开发环境和断网时会被彻底卡死。
 */
export function Login({ go }: { go?: (p: string) => void }) {
  const s = useApp();
  /* 从「整站门禁」变成普通路由之后，这一页得有一条回得去的路；
     没传 go 的调用方（老代码/测试）退回直接改 hash。 */
  const nav = go || function (p: string) { window.location.hash = p; };
  // 链接里的码只读一次；takeInvite 内部会顺手把地址栏清干净
  const [inv] = useState(() => takeInvite());
  const [mode, setMode] = useState<'login' | 'register'>(
    inv && inv.rc ? 'register' : s.hasUsers ? 'login' : 'register',
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [invite, setInvite] = useState(inv ? inv.hc : '');
  const [regCode, setRegCode] = useState(inv ? inv.rc : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [serverOpen, setServerOpen] = useState(false);
  /* 手机壳专属：新装的应用还没有档案，游客会被门禁留在介绍/登录这两页，
     进不了「我的」。把服务器设置也放一份在登录页，自建服务端的人注册前就能改地址。 */
  const mobile = isMobileShell();

  const firstRun = !s.hasUsers;
  /** 从链接带进来的码：显示一条提示，让用户知道为什么输入框里已经有内容 */
  const fromLink = Boolean(inv && (inv.rc || inv.hc));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setErr('');

    const u = username.trim();
    if (u.length < 2) {
      setErr('用户名至少 2 个字符。');
      return;
    }
    if (password.length < 6) {
      setErr('密码至少 6 位。');
      return;
    }
    if (mode === 'register' && !firstRun && regCode.trim().length !== 8) {
      setErr('注册邀请码是 8 位，跟家庭邀请码（6 位）不是一个码。');
      return;
    }
    if (mode === 'register' && !firstRun && invite.trim() && invite.trim().length !== 6) {
      setErr('家庭邀请码是 6 位。加入别人的家才要填；用「新家名额」自己开一个家的话留空。');
      return;
    }

    setBusy(true);
    const msg =
      mode === 'login'
        ? await signIn(u, password)
        : await signUp({
            username: u,
            password: password,
            displayName: displayName.trim() || u,
            invite: firstRun ? '' : invite.trim().toUpperCase(),
            regCode: firstRun ? '' : regCode.trim().toUpperCase(),
          });
    setBusy(false);
    if (msg) {
      setErr(readableError(msg));
      return;
    }
    /* 成功必须走人。
       以前这里只清了 busy —— 服务端已经签了 token，界面却还停在登录卡片上，
       等数据回来（ready 变 true）又原样显示一遍账号密码。
       用户看到的正是「登录成功后卡死」，于是反复点登录，
       服务端 sessions.json 里就会连着多出好几条成功记录。 */
    if (mode === 'register') clearInvite();
    nav('/');
  }

  return (
    <div className="login">
      <div className="login__card">
        <div className="login__brand">
          <BrandMark scope={brandFor(s)} className="login__mark" />
          <div>
            <BrandName scope={brandFor(s)} className="login__name" />
            <div className="login__tag">孕期 · 0–3 岁 · 双亲共用一份记录</div>
          </div>
        </div>

        <div className="login__title">
          {mode === 'login' ? '登录后查看' : firstRun ? '创建第一个账号' : '用邀请码开号'}
        </div>
        <div className="login__sub">
          {mode === 'login'
            ? '预产期、产检记录、月子餐打卡都存在家里这一份数据里，登录后才能读。'
            : firstRun
              ? '这个账号是家里的「发起人」，之后另一半用邀请码加入，两人看到同一份数据。'
              : '注册邀请码（8 位）决定能不能开号。家庭邀请码（6 位）决定加入哪个家 —— 用「新家名额」的话这里留空，系统会给你开一个自己的家。'}
        </div>

        {fromLink && mode === 'register' && !firstRun ? (
          <div className="note note--mild mt3">
            <Icon name="check" />
            <span>
              邀请码已经从链接里填好了
              {inv && inv.hc ? '（注册码 + 家庭码）' : '（新家名额）'}，想个用户名和密码就能进。
              <button
                className="linkbtn"
                type="button"
                style={{ marginLeft: 4 }}
                onClick={() => {
                  clearInvite();
                  setRegCode('');
                  setInvite('');
                }}
              >
                换成手动填写
              </button>
            </span>
          </div>
        ) : null}

        <form onSubmit={submit} noValidate>
          <label className="field">
            <span className="field__label">用户名</span>
            <input
              className="input"
              type="text"
              value={username}
              autoComplete="username"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="例如 mama / baba"
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>

          {mode === 'register' ? (
            <label className="field">
              <span className="field__label">怎么称呼你</span>
              <input
                className="input"
                type="text"
                value={displayName}
                placeholder="例如 妈妈 / 爸爸 / 小张"
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </label>
          ) : null}

          <label className="field">
            <span className="field__label">密码</span>
            <input
              className="input"
              type="password"
              value={password}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder="至少 6 位"
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {mode === 'register' && !firstRun ? (
            <>
              <label className="field">
                <span className="field__label">
                  注册邀请码 <span className="field__hint">8 位 · 服务端发放</span>
                </span>
                <input
                  className="input input--code"
                  type="text"
                  name="regCode"
                  value={regCode}
                  inputMode="text"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={8}
                  placeholder="8 位，一次性"
                  onChange={(e) => setRegCode(e.target.value.toUpperCase())}
                />
                <span className="field__help">管的是「这台服务器还允许再开一个账号」，用一次就作废。</span>
              </label>

              <label className="field">
                <span className="field__label">
                  家庭邀请码 <span className="field__hint">6 位 · 加入别人家时填</span>
                </span>
                <input
                  className="input input--code"
                  type="text"
                  name="invite"
                  value={invite}
                  inputMode="text"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={6}
                  placeholder="6 位；自己开新家可留空"
                  onChange={(e) => setInvite(e.target.value.toUpperCase())}
                />
                <span className="field__help">
                  决定「加入哪一个家」，加入后两人看到同一份记录。拿到的是「新家名额」就留空，注册后你会成为一个新家的发起人。
                </span>
              </label>
            </>
          ) : null}

          {err ? (
            <div className="note note--danger mt3" role="alert">
              <Icon name="alert" />
              <span>{err}</span>
            </div>
          ) : null}

          <button className="btn btn--primary btn--block mt3" type="submit" disabled={busy}>
            <Icon name="lock" size={17} />
            {busy ? '处理中…' : mode === 'login' ? '登录' : firstRun ? '创建并进入' : '完成注册'}
          </button>
        </form>

        <div className="login__switch">
          {mode === 'login' ? (
            <button
              type="button"
              className="linkbtn"
              onClick={() => {
                setMode('register');
                setErr('');
              }}
            >
              还没有账号？用邀请码开号
            </button>
          ) : firstRun ? null : (
            <button
              type="button"
              className="linkbtn"
              onClick={() => {
                setMode('login');
                setErr('');
              }}
            >
              已经有账号了，去登录
            </button>
          )}
        </div>

        <div className="login__back">
          <button className="linkbtn" type="button" onClick={() => nav('/tour')} data-login-back="1">
            先看看功能介绍
          </button>
          <span className="login__back-dot">·</span>
          {/* 这一条必须真的切到本机模式（nd_mode=local），不能只改地址栏：
              游客态（anon）下没档案会被门禁送回功能介绍页，点完看起来像「没反应」。
              切成本机模式之后 phase 变 local，建档与记录都成立，数据只留在这台设备。 */}
          <button className="linkbtn" type="button" onClick={() => void useOfflineMode()} data-login-local="1">
            直接在本机开始用（不登录）
          </button>
        </div>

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

        {!s.serverAvailable ? (
          <div className="login__offline">
            <div className="note note--mild">
              <Icon name="info" />
              <span>没连上家里的服务端（离线或直接打开的静态页面）。可以先用本机模式，数据只存在这台设备。</span>
            </div>
            <button className="btn btn--block" type="button" onClick={() => void useOfflineMode()}>
              先在本机使用
            </button>
          </div>
        ) : null}

        <div className="login__foot">
          <Icon name="shieldCheck" size={14} />
          <span>密码只以哈希保存在家里的服务端，本机只留登录凭证。</span>
        </div>
        <div className="login__disclaimer">{DISCLAIMER}</div>
      </div>
      {serverOpen ? <MobileServerSheet onClose={() => setServerOpen(false)} /> : null}
    </div>
  );
}

/** 把服务端错误码翻成人话；服务端本身已回中文时原样透出 */
function readableError(code: string): string {
  // 服务端错误文案本身就是中文（"邀请码不正确" 等），直接展示
  if (/[\u4e00-\u9fa5]/.test(code)) return code;
  const map: Record<string, string> = {
    'no-server': '连不上家里的服务端，检查手机是否在同一网络。',
    network: '网络不通，稍后再试。',
    unauthorized: '登录已过期，请重新登录。',
  };
  if (map[code]) return map[code];
  if (/^HTTP 5/.test(code)) return '服务端出错了，稍后再试。';
  if (/^HTTP 429/.test(code)) return '试错次数太多，等一分钟再试。';
  return '操作没成功（' + code + '），请重试。';
}
