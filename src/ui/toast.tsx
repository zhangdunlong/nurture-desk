import { useEffect, useState } from 'react';
import { Icon } from './icons';
import { deleteEvent } from '../data/store';

/**
 * 底部轻提示（胶囊条）。
 *
 * 为什么要有：这个应用里「保存成功」一直是**没有反应**的 —— 表单收起来、列表多一行，
 * 就这么多。手机上人看不到列表那一行，只会觉得按钮没按动，于是再点一次，
 * 于是记了两条一样的。删除也有同一个问题：撤掉了但不知道撤没撤。
 *
 * 动效参考 Stringers 的 dynamic-pill-toast-notification（胶囊从底部弹起、内容错开淡入、
 * 退场快速收回）。原版是 SwiftUI 的 spring(response: 0.42, dampingFraction: 0.62)，
 * web 上换成一条带轻微过冲的 cubic-bezier。全过程只动 transform / opacity ——
 * 60fps 是「不碰布局」换来的，宽度动画和全屏模糊一概不做。
 *
 * 有意不做的事：
 *  - 不抢焦点、不阻挡点击（底下还能继续操作，「撤销」不需要先关掉提示）；
 *  - 不做队列。同一时刻只留一条，新的直接顶掉旧的 —— 连点三次「记录」只该有一条提示，
 *    排队只会让提示滞后于手上的动作；
 *  - 不用它报错。出错有专门的 .gate 条（带「去登录 / 改用本机」两条出路），
 *    那是需要解释和处理的事，不该混进一条会自己消失的提示里。
 */

export type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; action?: ToastAction; ms: number };

let current: Toast | null = null;
let listeners: (() => void)[] = [];
let seq = 0;

function emit(): void {
  listeners.slice().forEach(function (f) {
    f();
  });
}

function subscribe(f: () => void): () => void {
  listeners.push(f);
  return function () {
    listeners = listeners.filter(function (x) {
      return x !== f;
    });
  };
}

/** 弹一条提示。带动作的多留两秒 —— 拇指从底部挪到「撤销」上要时间。 */
export function toast(text: string, action?: ToastAction, ms?: number): void {
  seq += 1;
  current = { id: seq, text: text, action: action, ms: ms || (action ? 5200 : 3200) };
  emit();
}

export function dismissToast(): void {
  if (!current) return;
  current = null;
  emit();
}

/**
 * 「写进去了 + 可撤销」这一对。
 *
 * `evId` 为空表示这行其实没写进去（游客态被 blockWrite 挡下，库层返回的 id 是空串）。
 * 那种情况界面已经有一条说明条了，这里必须**不出声**：先说「已记录」再解释
 * 「其实没存」是两句互相打架的话。
 */
export function toastSaved(label: string, evId: string): void {
  if (!evId) return;
  toast(label + '已记录', {
    label: '撤销',
    run: function () {
      void deleteEvent(evId).then(function () {
        toast('已撤销，可在「回收站」找回');
      });
    },
  });
}

/** 挂在应用壳层一次，全站共用这一条。 */
export function ToastHost() {
  const [item, setItem] = useState<Toast | null>(null);
  const [entered, setEntered] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /* 手指压着、或键盘焦点落在「撤销」上时暂停倒计时。
     until 是「松手之后至少还要站多久」—— 松手就立刻消失等于没给机会点。 */
  const [paused, setPaused] = useState(false);
  const [until, setUntil] = useState(0);

  /* 订阅模块状态：任何页面（包括以后新加的）都能直接 toast()，
     不必层层传 callback，也不必为了显示一条提示去改组件树。 */
  useEffect(function () {
    function sync() {
      if (current) {
        setItem(current);
        setLeaving(false);
        setEntered(false);
        return;
      }
      setLeaving(true);
    }
    const off = subscribe(sync);
    sync(); // 订阅之前就可能已经 toast 过一条，先对齐
    return off;
  }, []);

  /* 只在新的一条出现时播入场；站着一条时换内容不再从底部弹一遍 ——
     连点时整条反复跳比提示本身更吵。 */
  useEffect(
    function () {
      if (!item || entered) return;
      const r = window.requestAnimationFrame(function () {
        setEntered(true);
      });
      return function () {
        window.cancelAnimationFrame(r);
      };
    },
    [item, entered]
  );

  useEffect(
    function () {
      if (!item || leaving || paused) return;
      const left = until - Date.now();
      const t = window.setTimeout(function () {
        dismissToast();
      }, left > 0 ? left : item.ms);
      return function () {
        window.clearTimeout(t);
      };
    },
    [item, leaving, paused, until]
  );

  /* 退场结束再卸载 */
  useEffect(
    function () {
      if (!leaving) return;
      const t = window.setTimeout(function () {
        setItem(null);
        setEntered(false);
        setLeaving(false);
      }, 170);
      return function () {
        window.clearTimeout(t);
      };
    },
    [leaving]
  );

  if (!item) return null;

  return (
    <div
      className={'toast' + (entered && !leaving ? ' toast--in' : '')}
      role="status"
      aria-live="polite"
      data-toast="1"
      onPointerDown={function () {
        setPaused(true);
      }}
      onPointerUp={function () {
        setUntil(Date.now() + 1800);
        setPaused(false);
      }}
      onPointerLeave={function () {
        if (!paused) return;
        setUntil(Date.now() + 1800);
        setPaused(false);
      }}
      onFocusCapture={function () {
        setPaused(true);
      }}
      onBlurCapture={function () {
        setUntil(Date.now() + 1800);
        setPaused(false);
      }}
    >
      <span className="toast__icon" aria-hidden="true">
        <Icon name="check" size={16} />
      </span>
      <span className="toast__text" key={item.id}>
        {item.text}
      </span>
      {item.action ? (
        <button
          className="toast__act"
          type="button"
          aria-label={item.action.label + '：' + item.text}
          onClick={function () {
            const act = item.action;
            dismissToast();
            if (act) act.run();
          }}
        >
          {item.action.label}
        </button>
      ) : null}
    </div>
  );
}
