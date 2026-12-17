import { useEffect, useState } from 'react';
import { useApp, useOfflineMode } from '../data/store';
import { Icon } from './icons';

/**
 * 游客态的两块界面：顶部一条说明 + 被挡下时的提示。
 *
 * 为什么要分开做两件：
 *  - GuestBar 是**常驻**的。游客需要随时知道「现在看到的这份数据只在这台设备上」，
 *    否则他记了半天，换手机发现没有，会认为是产品丢数据。
 *  - WriteGate 是**事件驱动**的。游客点「记一笔」时不能只是没反应 ——
 *    写入口是在数据层挡下的（store 的 blockWrite），界面这一层不知道他点了什么，
 *    所以靠 state.blocked 这个计数器把「刚才被挡下的是哪一件事」传上来。
 *
 * 两者都只在 phase === 'anon' 时出现。`local`（服务端不可达／用户显式选了仅本机）
 * 不在此列：那种情况下本来就没有「登录后同步」可言，把写操作锁掉只会让人记不了账。
 */
export function GuestBar({ go }: { go: (path: string) => void }) {
  const s = useApp();
  if (s.phase !== 'anon') return null;
  return (
    <div className="guestbar" data-guest-bar="1">
      <span className="guestbar__icon">
        <Icon name="lock" size={16} />
      </span>
      <span className="guestbar__text">
        <strong>游客浏览</strong>
        <span className="guestbar__sub">
          {s.ready
            ? '能看的都在。要记新的，可以切本机模式（只存这台设备），登录则能同步到另一台手机。'
            : '正在读取这台设备上的数据…'}
        </span>
      </span>
      <span className="guestbar__acts">
        <button className="btn btn--primary btn--sm" type="button" onClick={() => go('/login')} data-guest-login="1">
          登录 / 注册
        </button>
      </span>
    </div>
  );
}

/**
 * 只读成员（viewer）的常驻说明条：能看同一份数据，写操作会被数据层挡下。
 * 和 GuestBar / WriteGate 分开三块，各说各的状态，避免「游客态」文案串到已登录账号上。
 */
export function ReadOnlyBar() {
  const s = useApp();
  if (!(s.phase === 'user' && s.user && s.user.role === 'viewer')) return null;
  return (
    <div className="guestbar guestbar--viewer" data-readonly-bar="1">
      <span className="guestbar__icon">
        <Icon name="lock" size={16} />
      </span>
      <span className="guestbar__text">
        <strong>只读成员</strong>
        <span className="guestbar__sub">
          {s.user.displayName || s.user.username} 可查看全部记录与知识；要新增或修改，请让发起人在「双亲协作 › 家庭成员」里改回成员。
        </span>
      </span>
    </div>
  );
}

/**
 * 被挡下时的提示条：说清楚「哪件事没做成」和「怎么才能做」。
 *
 * 计时用 5.2 秒而不是 3 秒：这句话有三十多个字，手机上读完要两三秒，
 * 太短的话人只看到一行字闪过去，仍然以为按钮坏了。
 */
export function WriteGate({ go }: { go: (path: string) => void }) {
  const s = useApp();
  const viewer = Boolean(s.phase === 'user' && s.user && s.user.role === 'viewer');
  const [tick, setTick] = useState(0);
  const [what, setWhat] = useState('');

  useEffect(
    function () {
      if (!s.blocked) return;
      setTick(s.blocked);
      setWhat(s.blockedWhat);
      const t = window.setTimeout(function () {
        setTick(0);
      }, 5200);
      return function () {
        window.clearTimeout(t);
      };
    },
    [s.blocked, s.blockedWhat]
  );

  if (!tick || !what) return null;

  if (viewer) {
    return (
      <div className="gate" role="status" aria-live="polite" data-blocked={what} data-viewer-gate="1">
        <span className="gate__icon">
          <Icon name="lock" size={17} />
        </span>
        <span className="gate__text">
          「{what}」没做成：当前账号是只读成员，只能查看，不能新增或修改。
        </span>
      </div>
    );
  }

  return (
    <div className="gate" role="status" aria-live="polite" data-blocked={what}>
      <span className="gate__icon">
        <Icon name="lock" size={17} />
      </span>
      <span className="gate__text">
        「{what}」在游客态存不进去。切本机模式就只存这台设备，登录则能同步给另一台手机。
      </span>
      <button
        className="btn btn--primary btn--sm gate__btn"
        type="button"
        onClick={function () {
          setTick(0);
          go('/login');
        }}
      >
        去登录
      </button>
      <button
        className="linkbtn gate__alt"
        type="button"
        onClick={function () {
          setTick(0);
          void useOfflineMode();
        }}
        data-gate-local="1"
      >
        或改用本机模式
      </button>
    </div>
  );
}

/**
 * 页面级的「这里要登录」占位。用在整块功能都写不了的地方（例如「我的」页的账号区），
 * 比抛一个提示条更直白 —— 提示条是给「点了某个按钮」用的，占位是给「整块都空着」用的。
 */
export function GuestBlock({ title, children, go }: { title: string; children?: string; go: (p: string) => void }) {
  const s = useApp();
  if (s.phase !== 'anon') return null;
  return (
    <div className="card guestblock">
      <div className="guestblock__head">
        <Icon name="lock" size={17} />
        <span>{title}</span>
      </div>
      {children ? <div className="small muted mt1">{children}</div> : null}
      <div className="btnrow mt2">
        <button className="btn btn--primary" type="button" onClick={() => go('/login')} data-guest-login="1">
          用邀请码注册 / 登录
        </button>
        <button className="btn btn--ghost" type="button" onClick={() => go('/tour')}>
          先看功能介绍
        </button>
      </div>
    </div>
  );
}
