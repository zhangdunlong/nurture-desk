import {
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { releaseOpens, rubberAt, springAt, SPRING_CLOSE, SPRING_OPEN } from './swipe-motion';

/**
 * 侧滑操作行：向左滑，行内容跟手平移，右侧露出操作胶囊。
 *
 * 规则（对齐 Stringers 的 swipe-to-action-spring-row，换成本项目的像素/秒）：
 *   - 跟手到露出宽度为止；再拉是橡皮筋（×0.5），往回推只剩 ×0.15；
 *   - 松手按「速度投影」判定去留（120ms），不是按松手时停在哪；
 *     手指停住超过 80ms 再松开，速度作废 —— 否则「拖一半又犹豫」会被判成甩开；
 *   - 位移是 rAF 逐帧采样的解析弹簧（不写 CSS transition）：内联 transition
 *     样式表压不住，而且过冲反弹用 cubic-bezier 写不出；
 *   - 一次只开一行由父组件持有 open 决定；点另一行、或别的行开始拖，
 *     父组件把上一行关掉（本组件在 pointerdown 时只会「通知合上」）；
 *   - 点开着的那一行的内容 = 合上（不用记得怎么划回去）；
 *   - 减弱动态效果：不演弹簧，直接落位；拖动仍然跟手（那是直接操作，不是动画）。
 *
 * 动作层始终在 DOM 里（不是滑开才挂）：读屏能直接读到每行的「撤销：xxx」，
 * 键盘 Tab 落到动作按钮时自动把行划开，让人看见焦点在哪。
 * 关闭状态动作层被不透明的内容盖住，真实指针点不到；脚本的 DOM click 仍能触发。
 *
 * 露出宽度不写死：量 `.swipe__actions` 的实际宽度（它由 CSS 的 padding 与
 * 胶囊宽度决定），所以改样式不用回来改数字。
 */
export type SwipeRowProps = {
  /** 是否划开（受控：一次只开一行由父组件保证） */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 露出的动作胶囊（`.undo` 之类），渲染在 `.swipe__actions` 里 */
  actions: ReactNode;
  /** 行内容，渲染在会平移的 `.swipe__content` 里 */
  children: ReactNode;
  /** 根的额外类名（`tl__item` / `row`），行间距、分隔线靠它接回原样式 */
  className?: string;
  /** 透传到根节点的验收/语义属性（如 `data-trash-row`） */
  attrs?: Record<string, string>;
};

/** 小于这个位移算点击，不算拖（手指抖几像素不该被当成滑行） */
const CLICK_SLOP = 6;
/** 停手超过这么久，速度按 0 计（防止「拖一半又停住」被最后那段速度带走） */
const VELOCITY_FRESH_MS = 80;

type Drag = {
  id: number;
  startX: number;
  startY: number;
  from: number;
  lastX: number;
  lastT: number;
  /** px/ms，正数=正在拉开（手指向左） */
  v: number;
  axis: '' | 'x' | 'y';
  captured: boolean;
};

function calmNow(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function SwipeRow({ open, onOpenChange, actions, children, className, attrs }: SwipeRowProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  /** 当前露出多少 px（正数=已向左平移） */
  const cur = useRef(0);
  /** 动作层的实测宽度 = 完全划开要平移的距离 */
  const width = useRef(0);
  /** 最近一次要落到的目标（避免「松手已启动弹簧，open 回来又重启一遍」） */
  const target = useRef(0);
  const raf = useRef(0);
  const openRef = useRef(open);
  const changeRef = useRef(onOpenChange);
  const dragRef = useRef<Drag | null>(null);

  useEffect(function () {
    openRef.current = open;
    changeRef.current = onOpenChange;
  });

  function cancelAnim() {
    if (raf.current) {
      window.cancelAnimationFrame(raf.current);
      raf.current = 0;
    }
  }

  function paint(x: number) {
    cur.current = x;
    const c = contentRef.current;
    if (c) c.style.transform = 'translate3d(' + (-x).toFixed(2) + 'px,0,0)';
  }

  /** 从当前位置弹到 target：解析式弹簧按帧采样，过冲自然收回来 */
  function settle(to: number) {
    cancelAnim();
    target.current = to;
    const from = cur.current;
    if (calmNow() || Math.abs(to - from) < 0.5) {
      paint(to);
      if (rootRef.current) rootRef.current.classList.remove('swipe--move');
      return;
    }
    if (rootRef.current) rootRef.current.classList.add('swipe--move');
    const p = to > from ? SPRING_OPEN : SPRING_CLOSE;
    const t0 = performance.now();
    function step(now: number) {
      const t = (now - t0) / 1000;
      const x = from + (to - from) * springAt(t, p);
      paint(x);
      if (t > 1.4 || (t > 0.1 && Math.abs(to - x) < 0.4)) {
        paint(to);
        raf.current = 0;
        if (rootRef.current) rootRef.current.classList.remove('swipe--move');
        return;
      }
      raf.current = window.requestAnimationFrame(step);
    }
    raf.current = window.requestAnimationFrame(step);
  }

  /* 量一次露出宽度；挂着 open 进场（理论上没有）也直接落位 */
  useLayoutEffect(function () {
    const a = actionsRef.current;
    width.current = a ? a.getBoundingClientRect().width : 0;
    target.current = openRef.current ? width.current : 0;
    paint(openRef.current ? width.current : 0);
    return function () {
      cancelAnim();
    };
  }, []);

  /* 划开着的时候点页面别处（顶栏、空白、弹层蒙层）就合上：
     不用等下一次点行才收，开着的行不会一直杵在屏幕上 */
  useEffect(
    function () {
      if (!open) return;
      function onDoc(e: PointerEvent) {
        const root = rootRef.current;
        if (root && e.target instanceof Node && root.contains(e.target)) return;
        changeRef.current(false);
      }
      document.addEventListener('pointerdown', onDoc, true);
      return function () {
        document.removeEventListener('pointerdown', onDoc, true);
      };
    },
    [open]
  );

  /* open 由父组件改（别的行开了 / 点了别处 / 键盘焦点进来）：跟着弹到对应位置。
     松手时已经朝同一目标启动了弹簧，这里不重启动，免得把手感里的初速度抹掉。 */
  useEffect(
    function () {
      const to = open ? width.current : 0;
      if (target.current === to) return;
      settle(to);
    },
    [open]
  );

  function onDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    cancelAnim();
    dragRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      from: cur.current,
      lastX: e.clientX,
      lastT: e.timeStamp,
      v: 0,
      axis: '',
      captured: false,
    };
    /* 另一行还开着：先让它合上（自己开着时不动，等松手判定） */
    if (!openRef.current) changeRef.current(false);
  }

  function onMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = d.startX - e.clientX;
    const dy = d.startY - e.clientY;
    if (!d.axis) {
      if (Math.abs(dx) < CLICK_SLOP && Math.abs(dy) < CLICK_SLOP) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        /* 竖向：交给页面滚动（touch-action: pan-y），这里不再插手 */
        d.axis = 'y';
        return;
      }
      d.axis = 'x';
      if (rootRef.current) rootRef.current.classList.add('swipe--drag');
      if (!d.captured) {
        d.captured = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch (err) {
          void err;
        }
      }
      d.lastX = e.clientX;
      d.lastT = e.timeStamp;
    }
    if (d.axis !== 'x') return;
    const dt = e.timeStamp - d.lastT;
    if (dt > 0) {
      d.v = (d.lastX - e.clientX) / dt;
      d.lastX = e.clientX;
      d.lastT = e.timeStamp;
    }
    paint(rubberAt(d.from + dx, width.current));
  }

  function onUp(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    if (rootRef.current) rootRef.current.classList.remove('swipe--drag');
    if (d.captured) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch (err) {
        void err;
      }
    }
    if (d.axis !== 'x') {
      /* 没进入横向拖动：这是一次轻点。开着的那行点内容就合上 */
      if (e.type !== 'pointercancel' && openRef.current) {
        settle(0);
        changeRef.current(false);
      }
      return;
    }
    if (e.type === 'pointercancel') {
      /* 被系统收走的手势（竖滚、来电）：回到拖动前的状态，不替用户做决定 */
      settle(openRef.current ? width.current : 0);
      return;
    }
    const fresh = e.timeStamp - d.lastT <= VELOCITY_FRESH_MS;
    const v = fresh ? d.v : 0;
    const wantOpen = releaseOpens(cur.current, v, width.current);
    settle(wantOpen ? width.current : 0);
    if (wantOpen !== openRef.current) changeRef.current(wantOpen);
  }

  return (
    <div
      ref={rootRef}
      className={'swipe' + (className ? ' ' + className : '')}
      data-swipe="1"
      data-swipe-open={open ? '1' : '0'}
      {...attrs}
    >
      <div
        ref={contentRef}
        className="swipe__content"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {children}
      </div>
      {/* 动作层写在内容之后：读屏和 Tab 先遇到记录名，再遇到动作。
          视觉上它在下面（内容层 z-index 1 且不透明），只有划开才露出来 */}
      <div
        ref={actionsRef}
        className="swipe__actions"
        onFocus={function () {
          /* 键盘 Tab 进来：把行划开，让人看得见焦点落在哪颗按钮上 */
          if (!openRef.current) changeRef.current(true);
        }}
      >
        {actions}
      </div>
    </div>
  );
}
