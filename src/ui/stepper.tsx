/**
 * 带弹性的数字步进器。
 *
 * 为什么不是「输入框两边加两个 按钮」那么简单：
 * 这几处数（出生体重、喂养量、孕周）原先都只有一个光秃秃的输入框。改一档，
 * 要么调出键盘、要么长按退格 —— 记一次喂养要多按好几下。加了 −/+ 之后，
 * 最常走的「加一档」变成一次点击。
 *
 * 但输入框不能删：3200 这种四位数，打字永远比点快。所以两样都留 ——
 * 没聚焦时输入框的字符是透明的，盖在上面的滚动层逐位显示数字（好做动画）；
 * 一聚焦就反过来，露出真实输入框和光标。这样键入法、粘贴、读屏全都不受影响。
 *
 * 弹性怎么来的（对着 SwiftUI 的 settle / roll 两条弹簧做的 web 等价）：
 * - 逐位滚动：位移 + 缩放 + 透明度一起走，过冲写死在关键帧里 ——
 *   Chromium 83 没有 linear()，弹簧曲线不能直接表达，只能在 62% 处手动垫一点。
 * - 按钮按下缩 0.9、松手用带过冲的贝塞尔弹回，跟弹层把手同一套手感。
 * - 长按连发时不演滚动动画：110ms 一次，动画 340ms 根本播不完，
 *   会变成一片糊的抖动，所以那时直接换数字（"快速掠过"反而更像真步进器的追针）。
 */
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export type StepperProps = {
  /** 沿用页面原有的 string 状态：空串表示还没填 */
  value: string;
  onChange: (v: string) => void;
  /** 读屏念的名字，如「出生体重」 */
  label: string;
  /** 单位，只在读屏播报里出现（界面上单位写在字段标题里了） */
  unit: string;
  /** 空值状态下按一次落在哪 —— 取最常见的那一档，不要落在 min 上 */
  start: number;
  step: number;
  min: number;
  max: number;
  /** 小数位（体温这类要一位）。整数就传 0 */
  decimals?: number;
  hint?: string;
  /** 框里右侧的单位（「周」「天」）。两列并排、外面没有标签时靠它区分谁是谁 */
  suffix?: string;
  /** 两列并排时用小的（孕周 / 天） */
  compact?: boolean;
};

/** 0.1 这种步长累加会攒出 37.199999，按小数位收一下再给出去 */
function quantize(n: number, decimals: number): string {
  const p = Math.pow(10, decimals);
  return (Math.round(n * p) / p).toFixed(decimals);
}

export function Stepper({
  value,
  onChange,
  label,
  unit,
  start,
  step,
  min,
  max,
  decimals = 0,
  hint,
  suffix,
  compact,
}: StepperProps) {
  /* 长按连发期间置真：那会儿不演滚动动画（见文件头） */
  const [rapid, setRapid] = useState(false);
  const [echo, setEcho] = useState('');
  const timer = useRef(0);
  /* 上一次连发改值的时刻。松手后浏览器还会补一个 click（长按也照样补），
     那个 click 必须吞掉，否则「按住 1 秒」会多走一格。
     用时间戳而不是「按过一次」的布尔标记：布尔标记在「合成 click 不经过 pointerdown」
     的场景里（读屏双击、脚本 .click()）会一直挂着，把下一次真点击也一起吞了。 */
  const lastFire = useRef(0);
  const live = useRef(value);
  const prev = useRef(value);

  useEffect(
    function () {
      prev.current = value;
    },
    [value]
  );
  useEffect(
    function () {
      /* 外部把值清空/回填（保存后清场、切换到别的记录）时要跟上，
         否则连发的下一步会从旧数上接着算 */
      live.current = value;
    },
    [value]
  );
  useEffect(function () {
    return function () {
      window.clearTimeout(timer.current);
    };
  }, []);

  const num = value === '' ? null : Number(value);
  const known = num !== null && isFinite(num);
  const atMin = known && (num as number) <= min;
  const atMax = known && (num as number) >= max;

  function apply(dir: 1 | -1) {
    const raw = live.current === '' ? NaN : Number(live.current);
    const cur = isFinite(raw) ? raw : null;
    let next = cur === null ? start : cur + dir * step;
    if (next < min) next = min;
    if (next > max) next = max;
    /* 顶到边界时不要再往外抛：父组件会白重渲染一遍，长按时每秒十几次 */
    if (cur !== null && next === cur) return;
    const s = quantize(next, decimals);
    live.current = s;
    setEcho(s + unit);
    onChange(s);
  }

  function startHold(dir: 1 | -1) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(function again() {
      lastFire.current = Date.now();
      setRapid(true);
      apply(dir);
      timer.current = window.setTimeout(again, 110);
    }, 380);
  }

  function stopHold() {
    window.clearTimeout(timer.current);
    timer.current = 0;
    setRapid(false);
  }

  /* 单击走 click（键盘回车、读屏双击、脚本 .click() 都会走到这里），
     长按由上面的定时器负责 —— 两条路都改值，靠 lastFire 去重 */
  function tap(dir: 1 | -1) {
    if (Date.now() - lastFire.current < 200) {
      lastFire.current = 0;
      return;
    }
    apply(dir);
  }

  function bind(dir: 1 | -1) {
    return {
      onPointerDown: function (e: ReactPointerEvent<HTMLButtonElement>) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        startHold(dir);
      },
      onPointerUp: stopHold,
      onPointerLeave: stopHold,
      onPointerCancel: stopHold,
      onClick: function () {
        tap(dir);
      },
    };
  }

  const from = prev.current === '' ? -Infinity : Number(prev.current);
  const to = value === '' ? -Infinity : Number(value);
  const dir: 'up' | 'down' = to >= from ? 'up' : 'down';
  const sameLen = prev.current.length === value.length;

  return (
    <div className={'stepper' + (compact ? ' stepper--sm' : '')} data-stepper="1">
      <button
        type="button"
        className="stepper__btn"
        aria-label={'减少' + label}
        disabled={atMin}
        data-stepper-dir="-1"
        {...bind(-1)}
      >
        <span aria-hidden="true">−</span>
      </button>

      <div className="stepper__box">
        <input
          className="input input--num stepper__in"
          inputMode={decimals ? 'decimal' : 'numeric'}
          value={value}
          placeholder={hint}
          aria-label={label}
          onChange={function (e: ChangeEvent<HTMLInputElement>) {
            /* 手打进来的东西不裁剪、不纠正：正在输「3」的路上不该被改成 30 */
            live.current = e.target.value;
            onChange(e.target.value);
          }}
        />
        <span className="stepper__roll" aria-hidden="true">
          {value.split('').map(function (ch, i) {
            const moved = !rapid && (!sameLen || prev.current.charAt(i) !== ch);
            return (
              <span key={i + '|' + ch} className={'stepper__d' + (moved ? ' stepper__d--' + dir : '')}>
                {ch}
              </span>
            );
          })}
        </span>
        {suffix ? (
          <span className="stepper__unit" aria-hidden="true">
            {suffix}
          </span>
        ) : null}
      </div>

      <button
        type="button"
        className="stepper__btn"
        aria-label={'增加' + label}
        disabled={atMax}
        data-stepper-dir="1"
        {...bind(1)}
      >
        <span aria-hidden="true">+</span>
      </button>

      {/* 点按钮时焦点在按钮上，数字变了没人念 —— 补一条只播报「按钮改出来的值」的状态区。
          手打过程不播报，否则每敲一位都要抢一次话。 */}
      <span className="sr-only" role="status" aria-live="polite">
        {echo}
      </span>
    </div>
  );
}
