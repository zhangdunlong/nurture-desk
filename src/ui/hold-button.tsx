import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { holdProgress } from './hold-motion';

/**
 * 长按蓄力确认按钮。
 *
 * 为什么不是「点两下」：同一屏里「彻底删」「清空回收站」都用两段式，但两段式挡不住
 * 手滑 —— 双击是很多人点按钮的默认节奏，两下连点正好把一次误触变成一次删除。
 * 按住 0.8 秒则不是任何人的默认节奏：手指必须停在原地等进度条走满，
 * 松手就清零（清空回收站这种批量不可逆动作，值得多花这 0.8 秒）。
 *
 * 三条路都照顾到：
 *  - 指针（手指 / 鼠标）：按住蓄力，松手或系统取消一律取消；
 *  - 键盘 / 读屏：按 Enter/Space（或读屏双击）走**两段式** —— 第一次只就绪，
 *    第二次才确认。不能要求读屏用户「按住」；
 *  - 减弱动态效果：进度填充还在（它是进度不是装饰），只是去掉松手后的回弹过渡。
 *
 * 有意不做的事：
 *  - 不靠 CSS animation 计时（动画被降级或标签页切走就停，会变成永远按不满）；
 *    计时走 rAF 的时间戳，填充宽度由同一个函数算出，松手和按满走同一条路径；
 *  - 不弹原生 confirm。留白、焦点和语气都归样式表管。
 */

export type HoldButtonProps = {
  /** 平时显示的字（也是读屏名） */
  label: string;
  /** 按住过程中显示的字 */
  chargingText?: string;
  /** 就绪（键盘第一下之后）的确认文案 */
  confirmText: string;
  /** 要按住多少毫秒才算确认 */
  holdMs?: number;
  /** 按钮里那行小提示，如「按住 0.8 秒」 */
  hint?: string;
  className?: string;
  attrs?: Record<string, string>;
  onConfirm: () => void;
};

const DEFAULT_HOLD_MS = 800;

function nowMs(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

export function HoldButton({
  label,
  chargingText,
  confirmText,
  holdMs = DEFAULT_HOLD_MS,
  hint,
  className,
  attrs,
  onConfirm,
}: HoldButtonProps) {
  const [charging, setCharging] = useState(false);
  const [armed, setArmed] = useState(false);

  const fillRef = useRef<HTMLSpanElement | null>(null);
  const holdRef = useRef({ on: false, t0: 0, raf: 0 });
  /* 刚由指针事件处理过的这次 click 不是「键盘点击」—— 指针按下再松开，
     浏览器照样会补发 click，不认出来就会变成「按一下松手 = 进入就绪」，
     等于轻点两下就能删库。pointerup 读完这次 click 之后（下一轮事件循环）才放行。 */
  const skipClickRef = useRef(false);
  const confirmRef = useRef(onConfirm);
  confirmRef.current = onConfirm;

  useEffect(function () {
    return function () {
      const h = holdRef.current;
      h.on = false;
      if (h.raf) {
        window.cancelAnimationFrame(h.raf);
        h.raf = 0;
      }
    };
  }, []);

  function paint(p: number) {
    if (fillRef.current) {
      fillRef.current.style.transform = 'scaleX(' + p.toFixed(3) + ')';
    }
  }

  function beginHold() {
    const h = holdRef.current;
    if (h.on) return;
    h.on = true;
    h.t0 = nowMs();
    paint(0);
    setArmed(false);
    setCharging(true);
    function step() {
      if (!h.on) return;
      const p = holdProgress(nowMs() - h.t0, holdMs);
      paint(p);
      if (p >= 1) {
        h.on = false;
        h.raf = 0;
        setCharging(false);
        paint(0);
        confirmRef.current();
        return;
      }
      h.raf = window.requestAnimationFrame(step);
    }
    h.raf = window.requestAnimationFrame(step);
  }

  function cancelHold() {
    const h = holdRef.current;
    if (!h.on) return;
    h.on = false;
    if (h.raf) {
      window.cancelAnimationFrame(h.raf);
      h.raf = 0;
    }
    setCharging(false);
    paint(0);
  }

  function onDown(e: ReactPointerEvent<HTMLButtonElement>) {
    // 只认主键：右键菜单、鼠标中键都不要开始蓄力
    if (e.button > 0) return;
    skipClickRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (err) {
      // 合成事件没有真实指针时会抛；捕获失败只影响手指移出按钮后是否继续计数
      void err;
    }
    beginHold();
  }

  function onUp() {
    cancelHold();
    // 让这次 pointerup 之后紧跟的 click 先被 skipClickRef 吃掉，再放行下一次键盘点击
    window.setTimeout(function () {
      skipClickRef.current = false;
    }, 0);
  }

  function onClick(e: ReactMouseEvent<HTMLButtonElement>) {
    if (skipClickRef.current) {
      skipClickRef.current = false;
      return;
    }
    /* 能走到这里的都是没有经过 pointerdown 的点击：键盘 Enter/Space、读屏双击、
       或者测试里直接 element.click()。这些操作没法「按住」，走两段式。 */
    e.preventDefault();
    if (armed) {
      setArmed(false);
      confirmRef.current();
      return;
    }
    setArmed(true);
  }

  const active = armed || charging;
  const cls =
    'holdbtn btn btn--block' +
    (active ? ' btn--danger holdbtn--armed' : ' btn--ghost') +
    (charging ? ' holdbtn--charge' : '') +
    (className ? ' ' + className : '');
  const shown = charging ? chargingText || '继续按住…' : armed ? confirmText : label;

  return (
    <button
      type="button"
      className={cls}
      data-hold-state={charging ? 'charging' : armed ? 'armed' : 'idle'}
      aria-label={active ? shown : label}
      title={hint}
      onPointerDown={onDown}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onClick={onClick}
      onBlur={function () {
        setArmed(false);
      }}
      onContextMenu={function (e) {
        // 安卓长按会弹「选择文字 / 打开链接」菜单，一弹就把蓄力打断了
        e.preventDefault();
      }}
      {...attrs}
    >
      <span ref={fillRef} className="holdbtn__fill" aria-hidden="true" />
      <span className="holdbtn__label">{shown}</span>
      {hint && !charging ? (
        <span className="holdbtn__hint" aria-hidden="true">
          {armed ? '再点一次' : hint}
        </span>
      ) : null}
    </button>
  );
}
