import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Icon } from './icons';
// 循环引用（components ⇄ preview）是安全的：两边都只在渲染期调用函数声明，模块初始化期不互相取值
import { PreviewChip } from './preview';
import { accessOf, citeText, getSource, linkLabel } from '../knowledge/sources';
import type { Evidence } from '../knowledge/items';
import { fmtDot, todayYMD } from '../lib/date';
import { copyToClipboard } from '../lib/clipboard';
import { useApp } from '../data/store';
import { roleLabel } from '../data/auth';

export const DISCLAIMER = '本工具仅作记录与科普参考，不构成医疗建议；任何异常请以来院面诊为准。';

export function Disclaimer() {
  return (
    <div className="disclaimer" role="note">
      <Icon name="info" />
      <span>{DISCLAIMER}</span>
    </div>
  );
}

const EVIDENCE_LABEL: Record<Evidence, string> = {
  guideline: '指南推荐',
  consensus: '专家共识',
  folklore: '民俗参考',
};

export function EvidenceBadge({ evidence }: { evidence: Evidence }) {
  return (
    <span className={'badge badge--' + evidence}>
      <Icon name={evidence === 'guideline' ? 'shield' : evidence === 'consensus' ? 'check' : 'book'} size={12} />[
      {EVIDENCE_LABEL[evidence]}]
    </span>
  );
}

export function StateBadge({ state }: { state: string }) {
  const map: Record<string, string> = {
    done: 'ok',
    active: 'warn',
    upcoming: 'muted',
    overdue: 'danger',
  };
  const label: Record<string, string> = {
    done: '已完成',
    active: '进行中',
    upcoming: '未开始',
    overdue: '已逾期',
  };
  return <span className={'badge badge--' + (map[state] || 'muted')}>{label[state] || state}</span>;
}

export function Sheet({
  open,
  title,
  onClose,
  children,
  tall,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 内容较多时用更高的弹层（90vh），仍可滚动 */
  tall?: boolean;
}) {
  // 手机上「打开弹层的那一次点击」会在 touchend 后被浏览器再合成一次 click；
  // 若此时蒙层已挂载，这一次 click 落在蒙层上会把弹层立即关掉（表现为点了没反应）。
  // 因此刚打开的 350ms 内忽略蒙层点击。
  const [openedAt, setOpenedAt] = useState(0);
  useEffect(
    function () {
      if (open) setOpenedAt(Date.now());
    },
    [open]
  );

  /* 键盘与读屏：弹层必须自己管焦点，否则打开后焦点还留在页面上，
     Tab 会跑到弹层背后、Esc 也没有反应 —— 触摸用户看不出来，键盘用户完全用不了。
     onClose 常是调用方现写的箭头函数，每次渲染都是新引用；放进 ref 才能让下面的
     effect 只在 open 变化时跑一次，不要因为父组件重渲染就反复抢焦点。 */
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(
    function () {
      if (!open) return;
      const dialog = dialogRef.current;
      restoreRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;

      function focusable() {
        if (!dialog) return [];
        const nodes = dialog.querySelectorAll(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
        );
        return Array.prototype.slice.call(nodes);
      }

      const list = focusable();
      if (list.length) list[0].focus();
      else if (dialog) dialog.focus();

      function onKey(e: KeyboardEvent) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeRef.current();
          return;
        }
        if (e.key !== 'Tab') return;
        const items = focusable();
        const first = items[0];
        const last = items[items.length - 1];
        if (!first) {
          e.preventDefault();
          if (dialog) dialog.focus();
          return;
        }
        // 焦点在最后一项再按 Tab → 回到第一项；在第一项 Shift+Tab → 去最后一项。
        // 弹层内只有一个可聚焦元素时，两个方向都停在它身上。
        if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
          e.preventDefault();
          last.focus();
        }
      }

      document.addEventListener('keydown', onKey);
      return function () {
        document.removeEventListener('keydown', onKey);
        // 关掉之后把焦点还给打开它的那个按钮，键盘用户不会丢到页面开头。
        const back = restoreRef.current;
        if (back && document.contains(back)) back.focus();
        restoreRef.current = null;
      };
    },
    [open]
  );

  /* ---------- 出入场 + 下拉关闭 ----------
     原先弹层只有一道入场动画（animation: up），关掉时整块瞬间消失；而那条 grabber
     一直画在那里却拖不动，等于给了个假把手 —— 手机上「往下甩一把就关」是比「去点 ×」
     更自然的动作，缺了它，弹层就显得又重又死。

     只在 touch / pen 下拖：桌面端这个弹层是右下角的浮动面板，鼠标拖动既别扭又容易误触。
     拖动也只挂在 grabber 那一小块上 —— 弹层主体要能滚，抢了 touchmove 就滚不动了。 */
  const mountedRef = useRef(open);
  const [mounted, setMounted] = useState(open);
  const [entered, setEntered] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragY, setDragY] = useState(0);
  /* 蒙层的深浅跟着位移走：弹层往下走、露出后面那页，底色还死沉着会像「拖了个假弹层」。
     高度在按下那一刻量一次就够，拖动过程中不会变。 */
  const [panelH, setPanelH] = useState(0);
  const grab = useRef({ startY: 0, lastY: 0, lastT: 0, v: 0, h: 0, id: -1, on: false });

  /* 系统开了「减弱动态效果」就别做位移：这类用户里有一部分前庭敏感，
     一块内容从屏幕外整片滑上来会真的难受。淡入也一并关掉，只留「出现 / 消失」。

     两处都得听它的，而且必须当场听：
     - 退场要等多久（下面那个 setTimeout）读的是 ref，不等 React 渲染；
     - transition 是**内联**写在元素上的，样式表里的降级规则压不住内联，
       所以只能在 JS 里改成 none —— 只靠 CSS 的话这条降级等于没写。
     设置随时可能被改（不想重启 App），所以挂个监听，改了立刻重渲染。 */
  const calmRef = useRef(
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const [calm, setCalm] = useState(calmRef.current);

  useEffect(function () {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    function sync() {
      calmRef.current = mq.matches;
      setCalm(mq.matches);
    }
    sync();
    /* 老 Safari 只有 addListener，Chromium 83 两个都有 */
    if (mq.addEventListener) mq.addEventListener('change', sync);
    else mq.addListener(sync);
    return function () {
      if (mq.removeEventListener) mq.removeEventListener('change', sync);
      else mq.removeListener(sync);
    };
  }, []);

  useEffect(
    function () {
      if (open) {
        mountedRef.current = true;
        setMounted(true);
        setLeaving(false);
        setDragY(0);
        /* 挂载那一帧必须还在屏幕外，下一帧才挪到 0：同一帧里起点和终点同值，
           浏览器不会插值，动画等于没写。 */
        const r = window.requestAnimationFrame(function () {
          setEntered(true);
        });
        return function () {
          window.cancelAnimationFrame(r);
        };
      }
      if (!mountedRef.current) return;
      setLeaving(true);
      setDragging(false);
      const t = window.setTimeout(
        function () {
          mountedRef.current = false;
          setMounted(false);
          setEntered(false);
          setLeaving(false);
          setDragY(0);
        },
        calmRef.current ? 0 : 220
      );
      return function () {
        window.clearTimeout(t);
      };
    },
    [open]
  );

  function grabStart(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse') return;
    if (grab.current.on) return;
    const panel = dialogRef.current;
    const h = panel ? panel.getBoundingClientRect().height : 0;
    setPanelH(h);
    grab.current = {
      startY: e.clientY,
      lastY: 0,
      lastT: e.timeStamp,
      v: 0,
      h: h,
      id: e.pointerId,
      on: true,
    };
    setDragging(true);
    /* 捕获失败不挡主流程（合成事件没有真实指针时会抛），只是手指移出把手后会断 */
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (err) {
      void err;
    }
  }

  function grabMove(e: ReactPointerEvent<HTMLDivElement>) {
    const g = grab.current;
    if (!g.on || e.pointerId !== g.id) return;
    const raw = e.clientY - g.startY;
    /* 往上拖不跟手（留 18% 让人知道拖到了）：这个弹层没有「更高一档」，
       往上是露空白，不是展开。 */
    let y = raw >= 0 ? raw : raw * 0.18;
    /* 超过八成高度后按 0.3 的系数继续跟手，学的是 iOS 的橡皮筋：
       拉得动，但越拉越沉，去留交给松手时的速度决定。 */
    const stop = Math.max(120, g.h * 0.8);
    if (y > stop) y = stop + (y - stop) * 0.3;
    const dt = Math.max(1, e.timeStamp - g.lastT);
    g.v = (raw - g.lastY) / dt;
    g.lastY = raw;
    g.lastT = e.timeStamp;
    setDragY(y);
  }

  function grabEnd(e: ReactPointerEvent<HTMLDivElement>) {
    const g = grab.current;
    if (!g.on) return;
    g.on = false;
    setDragging(false);
    if (e.type !== 'pointercancel') {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch (err) {
        void err;
      }
    }
    /* 判「关掉」还是「弹回」，看的是**按当前速度再滑 140ms 会到哪**，不是松手时停在哪。
       快速甩一把只移动了三四十像素，但那句话的意思是「我要关掉」；
       只看位移会把这类手势全判成弹回，人的感受就是「怎么甩都不走」。

       速度要先过期：手指停下来按住不放再松开，速度仍然是「最后那段的」，
       照它算就会把「拖一半又犹豫了」判成关闭。停手超过 90ms，速度按 0 计。

       被系统取消的手势（来电、手势导航）一律弹回，不替用户做关闭决定。 */
    const v = e.timeStamp - g.lastT > 90 ? 0 : g.v;
    const projected = dragY + v * 140;
    if (e.type !== 'pointercancel' && (projected > Math.max(90, g.h * 0.3) || v > 0.75)) {
      onClose();
      return;
    }
    setDragY(0);
  }

  /* 判挂载必须看 open 本身，不能只看 mounted：mounted 是在 effect 里打开的，
     晚一帧 —— 而焦点那条 effect 恰好在同一轮里跑，它那时拿到的 dialogRef 还是 null，
     结果是弹层弹出来了、焦点却留在背后的页面上，键盘用户完全用不了。
     mounted 只负责「退场还没演完，先别卸载」。 */
  if (!open && !mounted) return null;
  /* 位移只有三种取值，且都用 translateY：拖动时跟手（无过渡），
     退场滑出屏幕，其余滑到 0。混用百分比与 px 在两个值之间切换会闪一下。 */
  const shift = dragging
    ? 'translateY(' + Math.round(dragY) + 'px)'
    : leaving || !entered
      ? 'translateY(100%)'
      : 'translateY(0px)';
  /* 这里是内联的 transition，样式表里的 @media 降级压不住它（同优先级下内联赢），
     所以「减弱动态效果」必须在 JS 里就把时长去掉 —— 只写 CSS 那条规则是空的。 */
  const move = calm
    ? 'none'
    : dragging
      ? 'none'
      : leaving
        ? 'transform 0.22s cubic-bezier(0.4, 0, 1, 1)'
        : 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
  /* 蒙层跟着位移一起变浅：弹层往下走、后面那页露出来，底色还死沉着就像拖了个假弹层。
     只淡到 35%，别淡成透明 —— 下面是可点的页面，全亮会让人以为已经关掉了。 */
  const veil = leaving || !entered ? 0 : Math.max(0.35, 1 - (panelH ? dragY / panelH : 0));
  return (
    <>
      <div
        className="sheet-mask"
        style={{ opacity: veil }}
        onClick={function () {
          if (Date.now() - openedAt < 350 || leaving) return;
          onClose();
        }}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        className={'sheet' + (tall ? ' sheet--tall' : '')}
        style={{ transform: shift, transition: move, willChange: dragging ? 'transform' : 'auto' }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-sheet="1"
      >
        <div
          className="sheet__drag"
          aria-hidden="true"
          data-sheet-drag="1"
          onPointerDown={grabStart}
          onPointerMove={grabMove}
          onPointerUp={grabEnd}
          onPointerCancel={grabEnd}
        >
          <div className={'sheet__grab' + (dragging ? ' sheet__grab--on' : '')} />
        </div>
        <div className="sheet__head">
          <h2 className="sheet__title">{title}</h2>
          <button className="sheet__close" type="button" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className="sheet__body">{children}</div>
      </div>
    </>
  );
}

/** 每个知识/指标卡右上角「数据从哪来」入口 */
export function SourceChip({
  sourceId,
  locator,
  reviewedAt,
  label,
}: {
  sourceId: string;
  locator?: string;
  reviewedAt?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const src = getSource(sourceId);
  const stale = Boolean(reviewedAt && reviewedAt < '2025-12-06');
  const acc = src ? accessOf(src) : 'ok';
  // 没有直达链接的来源不是「打不开」，单独用灰标，别把网络问题扣到文献头上
  const accBadge = !src || !src.url ? 'muted' : acc === 'ok' ? 'ok' : acc === 'slow' ? 'warn' : 'danger';

  async function copyCite() {
    if (!src) return;
    const ok = await copyToClipboard(citeText(src));
    setMsg(ok ? '引文已复制，可粘到知网、万方或图书馆检索' : '复制没成功，请手动抄下上面的引文');
  }

  return (
    <>
      <button className={'src' + (stale ? ' src--stale' : '')} onClick={() => setOpen(true)} type="button">
        <Icon name="info" />
        {label || '数据从哪来'}
      </button>
      <Sheet open={open} title="数据从哪来" onClose={() => setOpen(false)}>
        {src ? (
          <div className="stack">
            <div className="kcard">
              <div className="kcard__top">
                <div className="kcard__title">{src.doc}</div>
                <span className={'badge badge--' + accBadge}>{linkLabel(src)}</span>
              </div>
              <div className="kcard__body">
                <p>{src.org}</p>
                <p>
                  {src.year}
                  {src.version ? ' · ' + src.version : ''}
                </p>
                {locator || src.locator ? (
                  <p className="small muted">定位：{locator || src.locator}</p>
                ) : null}
                <p className="small muted">最后核对：{fmtDot(src.checkedAt)}</p>
              </div>
            </div>
            {src.status === 'pending' ? (
              <div className="note">
                <Icon name="alert" />
                <span>链接与版本待复核，本条暂不作为定稿引用。</span>
              </div>
            ) : null}
            <button className="btn btn--block" type="button" onClick={copyCite}>
              <Icon name="copy" size={16} /> 复制引文
            </button>
            {msg ? <div className="sheet-hint">{msg}</div> : null}
            {src.url ? (
              acc === 'blocked' ? (
                <a className="btn btn--ghost btn--block" href={src.url} target="_blank" rel="noreferrer">
                  仍要尝试打开（境外站点，境内常打不开） <Icon name="external" size={16} />
                </a>
              ) : (
                <a className="btn btn--ghost btn--block" href={src.url} target="_blank" rel="noreferrer">
                  打开来源页面 <Icon name="external" size={16} />
                </a>
              )
            ) : (
              <div className="note note--mild">
                <Icon name="info" />
                <span>该来源没有可直达的固定链接，已按原文条目摘录；请复制引文，在机构官网或标准库按文件名检索。</span>
              </div>
            )}
            {src.url && acc !== 'ok' ? (
              <div className="note note--mild">
                <Icon name="info" />
                <span>
                  打不开不代表来源有问题：{acc === 'blocked' ? '这些境外期刊站在境内网络通常连不上' : '这些站点境内外都能开，只是慢'}
                  ，复制引文去知网、万方或单位图书馆一般都能查到。
                </span>
              </div>
            ) : null}
            <div className="note">
              <Icon name="info" />
              <span>仅作对照与科普；任何异常请以来院面诊为准。</span>
            </div>
          </div>
        ) : (
          <div className="note note--danger">
            <Icon name="alert" />
            <span>该条目缺少可追溯来源，界面不展示其结论。</span>
          </div>
        )}
      </Sheet>
    </>
  );
}

/**
 * 两段式撤销：第一次点只把文字换成「确认撤销」，第二次点才真删。
 * 删除走各页已有的软删（打 deletedAt），这里只管交互，不碰存储。
 * `label` 会拼进 aria-label —— 一屏几十个「撤销」，读屏和验收都得知道点的是哪条。
 * 回收站里的「彻底删」复用同一套两段式（`text` / `confirmText` 换文案），
 * 免得同一屏上出现两种「要点两下」的规矩。
 */
export function UndoBtn({
  label,
  onUndo,
  text,
  confirmText,
  className,
}: {
  label: string;
  onUndo: () => void;
  text?: string;
  confirmText?: string;
  /** 额外类名：侧滑动作槽里用 `swipe__act` 换成胶囊样式 */
  className?: string;
}) {
  const [ask, setAsk] = useState(false);
  const t = text || '撤销';
  const c = confirmText || '确认撤销';
  return (
    <button
      className={'undo' + (ask ? ' undo--ask' : '') + (className ? ' ' + className : '')}
      type="button"
      aria-label={(ask ? c : t) + '：' + label}
      onClick={function () {
        if (ask) {
          setAsk(false);
          onUndo();
          return;
        }
        setAsk(true);
      }}
    >
      {ask ? c : t}
    </button>
  );
}

export function SectionHead({
  title,
  sub,
  action,
  onAction,
}: {
  title: string;
  sub?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="sec-head">
      <div>
        <h2 className="sec-title">{title}</h2>
        {sub ? <div className="sec-sub">{sub}</div> : null}
      </div>
      {action ? (
        <button className="sec-action" type="button" onClick={onAction}>
          {action}
        </button>
      ) : null}
    </div>
  );
}

export function Ring({ progress, value, cap }: { progress: number; value: string; cap?: string }) {
  const r = 38;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - Math.max(0, Math.min(1, progress)));
  /* 第一帧先画成空环，下一帧再交给目标值：同一帧里起终点相同，浏览器不会插值，
     过渡等于没写。减弱动态效果时样式表把 transition 去掉，直接落到目标值。 */
  const [drawn, setDrawn] = useState(false);
  useEffect(function () {
    const id = window.requestAnimationFrame(function () {
      setDrawn(true);
    });
    return function () {
      window.cancelAnimationFrame(id);
    };
  }, []);
  return (
    <div className="ring" aria-label={'进度 ' + Math.round(progress * 100) + '%'}>
      <svg width="92" height="92" viewBox="0 0 92 92">
        <circle cx="46" cy="46" r={r} fill="none" stroke="rgba(180,71,43,.13)" strokeWidth="6" />
        <circle
          className="ring__arc"
          cx="46"
          cy="46"
          r={r}
          fill="none"
          stroke="#b4472b"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={drawn ? offset : c}
          transform="rotate(-90 46 46)"
        />
      </svg>
      <div className="ring__inner">
        <div>
          <div className="ring__value">{value}</div>
          <span className="ring__cap">{cap || '孕期进度'}</span>
        </div>
      </div>
    </div>
  );
}

/** 导航唯一数据源：path 必须带斜杠，避免底部导航把 key 当路由写入 hash。 */
export const NAV_ITEMS = [
  { key: 'home', label: '首页', icon: 'home', path: '/' },
  { key: 'log', label: '记录', icon: 'log', path: '/log' },
  { key: 'timeline', label: '时间轴', icon: 'calendar', path: '/timeline' },
  { key: 'knowledge', label: '知识', icon: 'book', path: '/knowledge' },
  { key: 'me', label: '我的', icon: 'user', path: '/me' },
];

export const BIRTH_TABS = [
  { key: 'birth', label: '今日', icon: 'heart', path: '/birth' },
  { key: 'birth-log', label: '记录', icon: 'activity', path: '/birth/log' },
  { key: 'birth-checkup', label: '42 天复查', icon: 'calendar', path: '/birth/checkup' },
  { key: 'birth-nanny', label: '月嫂', icon: 'users', path: '/birth/nanny' },
  { key: 'birth-signals', label: '入院信号', icon: 'alert', path: '/birth/signals' },
  { key: 'birth-know', label: '依据与红线', icon: 'book', path: '/birth/know' },
];

export const NB_TABS = [
  { key: 'nb', label: '今日', icon: 'baby', path: '/nb' },
  { key: 'nb-feed', label: '喂养', icon: 'timer', path: '/nb/feed' },
  { key: 'nb-sleep', label: '睡眠', icon: 'moon', path: '/nb/sleep' },
  { key: 'nb-diaper', label: '尿与便', icon: 'drop', path: '/nb/diaper' },
  { key: 'nb-growth', label: '体重·黄疸', icon: 'scale', path: '/nb/growth' },
  { key: 'nb-care', label: '护理', icon: 'drop', path: '/nb/care' },
  { key: 'nb-check', label: '今日核查', icon: 'check', path: '/nb/check' },
  { key: 'nb-shift', label: '交班', icon: 'copy', path: '/nb/shift' },
  { key: 'nb-plan', label: '清单', icon: 'file', path: '/nb/plan' },
  { key: 'nb-know', label: '依据', icon: 'book', path: '/nb/know' },
  { key: 'nb-red', label: '就医红线', icon: 'alert', path: '/nb/red' },
];

export const MEAL_TABS = [
  { key: 'meal', label: '今日月子餐', icon: 'clock', path: '/meal' },
  { key: 'meal-plan', label: '全期计划', icon: 'calendar', path: '/meal/plan' },
  { key: 'meal-list', label: '采购清单', icon: 'log', path: '/meal/list' },
  { key: 'meal-know', label: '依据与红线', icon: 'book', path: '/meal/know' },
];

export const NAME_TABS = [
  // 民俗域独立入口：不进底部 Tab（底部只留五个主功能），走侧栏与「我的」
  { key: 'name', label: '八字取名', icon: 'moon', path: '/name' },
];

/** 选品清单：同样不进底部 Tab，走侧栏与首页「更多功能」入口 */
export const PICK_TABS = [
  { key: 'pick', label: '选品清单', icon: 'file', path: '/pick' },
];

export const GROWTH_TABS = [
  { key: 'growth', label: '本阶段', icon: 'baby', path: '/growth' },
  { key: 'growth-chart', label: '生长趋势', icon: 'scale', path: '/growth/chart' },
  { key: 'growth-mile', label: '发育标志', icon: 'activity', path: '/growth/milestone' },
  { key: 'growth-food', label: '辅食进阶', icon: 'pill', path: '/growth/food' },
  { key: 'growth-vac', label: '疫苗排期', icon: 'calendarCheck', path: '/growth/vac' },
  { key: 'growth-know', label: '口径与边界', icon: 'book', path: '/growth/know' },
];

export const COOP_TABS = [
  // 账号与协作独立入口：不进底部 Tab，走侧栏与「我的」
  { key: 'coop', label: '双亲协作', icon: 'users', path: '/coop' },
];

/**
 * 故事模块的子导航。定义在这里而不是 pages/Story.tsx：
 * 侧栏要用它渲染分组，而 Story 页本身要 import components —— 放到页面里会形成循环引用。
 */
export const STORY_TABS = [
  { key: 'story', label: '今天', icon: 'moon', path: '/story' },
  { key: 'story-all', label: '全部故事', icon: 'book', path: '/story/all' },
  /* 常讲：收藏 + 最近讲过。放在第三位是因为它是「找回来」的入口，
     而前两个是「今天讲什么」，先用后找。 */
  { key: 'story-mine', label: '常讲', icon: 'heart', path: '/story/mine' },
  /* 有声绘本放在最后：前三个是「自己写的、随时能念」的池子，
     这一个是从外面抓来的、要联网听音频，性质不同，排在后面当补充。 */
  { key: 'story-picture', label: '有声绘本', icon: 'bell', path: '/story/picture' },
];

const SIDE_EXTRA = [
  // 功能介绍：既是游客的落地页，也是登录用户「推荐给朋友」时发的链接
  { key: 'tour', label: '功能介绍', icon: 'book', path: '/tour' },
  // 指标参考：产检节点详情里的「指标参考」是它的深链入口，这里给一个平级入口，
  // 免得只有点开某个节点才找得到（孕晚期常要反复对同一组数）。
  { key: 'metrics', label: '指标参考', icon: 'activity', path: '/metrics' },
  { key: 'news', label: '母婴资讯', icon: 'rss', path: '/news' },
  { key: 'sources', label: '权威来源', icon: 'shield', path: '/sources' },
  // 与「新生儿 · 就医红线」区分：这里是孕期/产褥/新生儿三域汇总页
  { key: 'redflags', label: '全站红线', icon: 'alert', path: '/redflags' },
];

/**
 * 模块内子导航。移动端隐藏侧边栏，子页之间必须有一条可切换的条，
 * 否则从「今日」进入「喂养」后无法回到同模块其他页（只能靠浏览器后退）。
 *
 * 超过 12 个才横滚：8 个以内换行是上一轮的修法，但新生儿有 10 个标签，
 * 横滚会把「清单 / 依据 / 就医红线」切在屏幕外 —— 它们恰恰是不常点但最需要找到的。
 * 两行换行最多占 88px，比"永远滚不到"划算。
 */
export function SubTabs({
  items,
  label,
}: {
  items: { key: string; label: string; path: string }[];
  label: string;
}) {
  const cur = window.location.hash.replace(/^#/, '') || '/';
  const wrap = items.length <= 12;
  return (
    <div className={'chips subtabs' + (wrap ? ' chips--wrap' : '')} role="tablist" aria-label={label}>
      {items.map(function (t) {
        const on = cur === t.path;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            className={'chip' + (on ? ' chip--on' : '')}
            onClick={function () {
              window.location.hash = t.path;
            }}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export function TabBar({ current, onGo }: { current: string; onGo: (path: string) => void }) {
  const idx = NAV_ITEMS.map(function (t) {
    return t.key;
  }).indexOf(current);
  /* 整条底栏共用一根指示块：位置按「第几格」算，用百分比而不是像素，
     这样桌面/窄屏、tabbar 限宽 460 时都不用重新量。 */
  const pct = 100 / NAV_ITEMS.length;
  return (
    <nav className="tabbar" aria-label="主导航">
      <div className="tabbar__inner">
        {NAV_ITEMS.map(function (t) {
          return (
            <button
              key={t.key}
              type="button"
              className={'tab' + (current === t.key ? ' tab--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={current === t.key ? 'page' : undefined}
            >
              <Icon name={t.icon} size={22} />
              <span>{t.label}</span>
            </button>
          );
        })}
        <span
          className={'tabbar__ind' + (idx < 0 ? ' tabbar__ind--off' : '')}
          aria-hidden="true"
          style={{ width: pct + '%', transform: 'translateX(' + (idx < 0 ? 0 : idx * 100) + '%)' }}
        >
          <span className="tabbar__ind-bar" />
        </span>
      </div>
    </nav>
  );
}

/** PC 主控台侧边导航：移动端隐藏，桌面端替代底部 Tab。 */
export function Sidebar({
  current,
  path,
  onGo,
}: {
  current: string;
  path: string;
  onGo: (path: string) => void;
}) {
  const app = useApp();
  const who = app.user;
  const householdName = app.household ? app.household.name : '';
  /* 高亮判断只看基路径：深链会带查询串（/metrics?node=nt），
     拿整串去比会让侧栏在深链页上一条都不亮。 */
  const basePath = path.split('?')[0];
  return (
    <aside className="sidebar" aria-label="侧边导航">
      <div className="sidebar__brand">
        <div className="sidebar__mark">育</div>
        <div>
          <div className="sidebar__name">暖橙育儿台</div>
          <div className="sidebar__tag">孕期 · 0–3 岁</div>
        </div>
      </div>

      <div className="sidebar__group">工作台</div>
      <nav className="sidebar__nav">
        {NAV_ITEMS.map(function (t) {
          const on = current === t.key;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">分娩与产褥</div>
      <nav className="sidebar__nav">
        {BIRTH_TABS.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">新生儿</div>
      <nav className="sidebar__nav">
        {NB_TABS.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">月子</div>
      <nav className="sidebar__nav">
        {MEAL_TABS.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">婴儿成长</div>
      <nav className="sidebar__nav">
        {GROWTH_TABS.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">准备与采购</div>
      <nav className="sidebar__nav">
        {PICK_TABS.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">故事 · 睡前</div>
      <nav className="sidebar__nav">
        {STORY_TABS.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">取名 · 民俗</div>
      <nav className="sidebar__nav">
        {NAME_TABS.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">账号与协作</div>
      <nav className="sidebar__nav">
        {COOP_TABS.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__group">参考与支持</div>
      <nav className="sidebar__nav">
        {SIDE_EXTRA.map(function (t) {
          const on = basePath === t.path;
          return (
            <button
              key={t.key}
              type="button"
              className={'sidebar__item' + (on ? ' sidebar__item--on' : '')}
              onClick={() => onGo(t.path)}
              aria-current={on ? 'page' : undefined}
            >
              <Icon name={t.icon} size={19} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__foot">
        <div className="sidebar__foot-title">
          {who ? who.displayName : '仅本机使用'}
          {who ? <span className="sidebar__foot-role">{roleLabel(who.role)}</span> : null}
        </div>
        <div className="sidebar__foot-text">
          {who
            ? (householdName || '宝宝的家') + ' · 与另一半共用同一份记录'
            : '数据只在这台设备，登录后可与另一半共用。'}
        </div>
        <button className="sidebar__foot-btn" type="button" onClick={() => onGo('/coop')}>
          {who ? '查看协作与邀请码' : '登录 / 创建账号'}
          <Icon name="chevron" size={14} />
        </button>
      </div>
      <div className="sidebar__disclaimer">{DISCLAIMER}</div>
    </aside>
  );
}

export function TopBar({
  eyebrow,
  title,
  action,
  onAction,
  icon,
}: {
  eyebrow: string;
  title: string;
  action?: string;
  onAction?: () => void;
  icon?: string;
}) {
  return (
    <header className="topbar">
      <div>
        <div className="topbar__eyebrow">{eyebrow}</div>
        <h1 className="topbar__title">{title}</h1>
      </div>
      <div className="topbar__actions">
        <PreviewChip />
        {action ? (
          <button className="iconbtn" type="button" onClick={onAction} aria-label={action}>
            <Icon name={icon || 'plus'} size={20} />
          </button>
        ) : null}
      </div>
    </header>
  );
}

export function todayLabel(today: string): string {
  const d = new Date(today + 'T12:00:00');
  const w = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 周${w}`;
}

export function StaleNote() {
  return (
    <div className="note">
      <Icon name="info" />
      <span>共 {todayYMD() >= '2027-12-06' ? '若干' : '0'} 条知识进入年度复核窗口。点击任意「数据从哪来」可查看核对日期。</span>
    </div>
  );
}
