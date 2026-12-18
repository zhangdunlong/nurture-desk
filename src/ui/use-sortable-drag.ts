import { useEffect, useRef, type RefObject } from 'react';

/**
 * 长按拖动重排（配置页分组 / 组内入口共用）。
 *
 * 交互口径：
 *  - 按住把手（或分组标题）约 340ms 进入拖动，提前松手仍是普通点击（折叠/展开）；
 *  - 进入拖动后跟手的是 fixed 浮层（.drag-ghost），原位置变淡作占位；
 *  - 用按下那一刻量好的兄弟项中线判断落点，目标变化时给出插入线，松手才提交；
 *  - 鼠标与触摸都走 Pointer Events；触摸在激活后由非 passive 的 touchmove 阻止页面滚动，
 *    激活前不拦截（按住前滑动仍是正常滚动）。
 */

export interface SortableDragView {
  kind: 'group' | 'row' | 'nav';
  id: string;
  group: string;
  /** true=已过长按进入拖动；false=按住等待中（把手高亮） */
  active: boolean;
  /** 最终插入位置（0..others.length）；-1 表示放回原位（不显示插入线） */
  dropIndex: number;
  /** 插入线画在这个兄弟项之前 / 最后一个兄弟项之后 */
  beforeKey: string | null;
  afterKey: string | null;
}

export interface SortableDrop {
  kind: 'group' | 'row' | 'nav';
  id: string;
  group: string;
  /** 除被拖项以外的兄弟项顺序（提交时把 id 插到 dropIndex） */
  others: string[];
  dropIndex: number;
}

interface Options {
  rootRef: RefObject<HTMLDivElement | null>;
  /** 弹层是否打开（关闭时不绑监听） */
  open: boolean;
  /** 全局可用（搜索过滤态下不可拖） */
  enabled: boolean;
  /** 组内入口是否可手动排序（最近使用优先开启时不可拖） */
  rowsEnabled: boolean;
  onView: (v: SortableDragView | null) => void;
  onDrop: (d: SortableDrop) => void;
}

interface ItemRef {
  id: string;
  el: HTMLElement;
}

interface Session {
  kind: 'group' | 'row' | 'nav';
  id: string;
  group: string;
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  grabbed: HTMLElement;
  itemEl: HTMLElement;
  others: ItemRef[];
  startIndex: number;
  rect: { left: number; top: number; width: number };
  scrollEl: HTMLElement | null;
  timer: number;
  raf: number;
  active: boolean;
  lastDrop: number;
  ghost: HTMLElement | null;
}

const ARM_MS = 340;
const SLOP = 12;

function baseView(s: Session): SortableDragView {
  return {
    kind: s.kind,
    id: s.id,
    group: s.group,
    active: s.active,
    dropIndex: s.lastDrop,
    beforeKey: null,
    afterKey: null,
  };
}

export function useSortableDrag(opts: Options): void {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const sessionRef = useRef<Session | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(
    function () {
      if (!opts.open) return;
      const rootEl = opts.rootRef.current;
      if (!rootEl) return;
      const root: HTMLDivElement = rootEl;

      function removeGhost(s: Session) {
        if (s.ghost && s.ghost.parentNode) s.ghost.parentNode.removeChild(s.ghost);
        s.ghost = null;
      }

      function stop(s: Session) {
        window.clearTimeout(s.timer);
        if (s.raf) window.cancelAnimationFrame(s.raf);
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
        document.removeEventListener('touchmove', onTouchMove, false);
        document.removeEventListener('contextmenu', onCtx, true);
        removeGhost(s);
        cleanupRef.current = null;
        sessionRef.current = null;
        optsRef.current.onView(null);
      }

      function onCtx(ev: Event) {
        if (sessionRef.current) ev.preventDefault();
      }

      function onTouchMove(ev: TouchEvent) {
        const s = sessionRef.current;
        if (!s || !s.active) return;
        if (ev.cancelable) ev.preventDefault();
      }

      function swallowClick() {
        let done = false;
        function kill(ev: Event) {
          if (done) return;
          done = true;
          ev.stopPropagation();
          ev.preventDefault();
          window.removeEventListener('click', kill, true);
        }
        window.addEventListener('click', kill, true);
        window.setTimeout(function () {
          if (done) return;
          done = true;
          window.removeEventListener('click', kill, true);
        }, 400);
      }

      function ghostText(itemEl: HTMLElement, kind: 'group' | 'row' | 'nav') {
        const titleSel = kind === 'group' ? '.layout-group__title' : kind === 'nav' ? '.nav-slot__title' : '.layout-row__title';
        const subSel = kind === 'group' ? '.layout-group__meta' : kind === 'nav' ? '.nav-slot__sub' : '.layout-row__sub';
        const t = itemEl.querySelector(titleSel);
        const sub = itemEl.querySelector(subSel);
        const title = t ? String(t.textContent || '').trim() : '';
        const subText = sub ? String(sub.textContent || '').trim() : '';
        return { title: title, sub: subText };
      }

      function makeGhost(s: Session) {
        const txt = ghostText(s.itemEl, s.kind);
        const g = document.createElement('div');
        g.className = 'drag-ghost drag-ghost--' + (s.kind === 'nav' ? 'row' : s.kind);
        const grip = document.createElement('span');
        grip.className = 'drag-ghost__grip';
        grip.textContent = '⋮⋮';
        const title = document.createElement('span');
        title.className = 'drag-ghost__title';
        title.textContent = txt.title;
        g.appendChild(grip);
        g.appendChild(title);
        if (txt.sub) {
          const sub = document.createElement('span');
          sub.className = 'drag-ghost__sub';
          sub.textContent = txt.sub;
          g.appendChild(sub);
        }
        g.style.width = s.rect.width + 'px';
        g.style.transform = 'translate3d(' + s.rect.left + 'px,' + s.rect.top + 'px,0)';
        document.body.appendChild(g);
        s.ghost = g;
      }

      function moveGhost(s: Session, x: number, y: number) {
        if (!s.ghost) return;
        s.ghost.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
      }

      function midOf(s: Session, el: HTMLElement): number {
        let target = el;
        if (s.kind === 'group') {
          /* 分组高度差很大（展开后从 1 行到 11 行）：落点按分组标题栏的中线判断 */
          const bar = el.querySelector('.layout-group__bar') as HTMLElement | null;
          if (bar) target = bar;
        }
        const r = target.getBoundingClientRect();
        return r.top + r.height / 2;
      }

      function applyDrop(s: Session, y: number, initial: boolean) {
        let k = 0;
        for (let i = 0; i < s.others.length; i++) {
          if (midOf(s, s.others[i].el) < y) k += 1;
        }
        const eff = k === s.startIndex ? -1 : k;
        if (!initial && eff === s.lastDrop) return;
        s.lastDrop = eff;
        const view = baseView(s);
        if (eff >= 0) {
          view.dropIndex = k;
          if (k < s.others.length) view.beforeKey = s.others[k].id;
          else if (s.others.length) view.afterKey = s.others[s.others.length - 1].id;
        }
        optsRef.current.onView(view);
      }

      function findScrollParent(from: HTMLElement): HTMLElement | null {
        let p = from.parentElement;
        while (p) {
          const cs = getComputedStyle(p);
          if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && p.scrollHeight > p.clientHeight + 2) return p;
          p = p.parentElement;
        }
        return null;
      }

      function tick(s: Session) {
        if (sessionRef.current !== s || !s.active) return;
        const sc = s.scrollEl;
        if (sc) {
          const r = sc.getBoundingClientRect();
          const edge = 64;
          let dy = 0;
          if (s.lastY < r.top + edge) dy = -Math.min(16, Math.ceil((r.top + edge - s.lastY) / 3));
          else if (s.lastY > r.bottom - edge) dy = Math.min(16, Math.ceil((s.lastY - (r.bottom - edge)) / 3));
          if (dy !== 0) {
            const before = sc.scrollTop;
            const maxTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
            sc.scrollTop = Math.max(0, Math.min(maxTop, before + dy));
            if (sc.scrollTop !== before) applyDrop(s, s.lastY, false);
          }
        }
        s.raf = window.requestAnimationFrame(function () {
          tick(s);
        });
      }

      function activate(s: Session) {
        if (sessionRef.current !== s) return;
        s.active = true;
        try {
          if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(12);
        } catch {
          // 个别浏览器禁震动的环境直接忽略
        }
        makeGhost(s);
        applyDrop(s, s.startY, true);
        s.raf = window.requestAnimationFrame(function () {
          tick(s);
        });
      }

      function onMove(ev: PointerEvent) {
        const s = sessionRef.current;
        if (!s || ev.pointerId !== s.pointerId) return;
        if (!s.active) {
          const dx = ev.clientX - s.startX;
          const dy = ev.clientY - s.startY;
          if (dx * dx + dy * dy > SLOP * SLOP) stop(s);
          return;
        }
        if (ev.cancelable) ev.preventDefault();
        s.lastX = ev.clientX;
        s.lastY = ev.clientY;
        moveGhost(s, s.rect.left + (ev.clientX - s.startX), s.rect.top + (ev.clientY - s.startY));
        applyDrop(s, ev.clientY, false);
      }

      function onUp(ev: PointerEvent) {
        const s = sessionRef.current;
        if (!s || ev.pointerId !== s.pointerId) return;
        if (!s.active) {
          stop(s);
          return;
        }
        const drop = s.lastDrop >= 0 && s.lastDrop !== s.startIndex;
        const payload: SortableDrop | null = drop
          ? {
              kind: s.kind,
              id: s.id,
              group: s.group,
              others: s.others.map(function (o) {
                return o.id;
              }),
              dropIndex: s.lastDrop,
            }
          : null;
        stop(s);
        if (payload) {
          swallowClick();
          optsRef.current.onDrop(payload);
        } else {
          swallowClick();
        }
      }

      function onCancel(ev: PointerEvent) {
        const s = sessionRef.current;
        if (!s || ev.pointerId !== s.pointerId) return;
        if (s.active) swallowClick();
        stop(s);
      }

      function onDown(ev: PointerEvent) {
        const o = optsRef.current;
        if (!o.enabled) return;
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        if (sessionRef.current) return;
        const target = ev.target as Element | null;
        if (!target || !target.closest) return;
        const handle = target.closest('[data-drag-handle]') as HTMLElement | null;
        const head = target.closest('[data-layout-group-toggle]') as HTMLElement | null;
        let kind: 'group' | 'row' | 'nav';
        let grabbed: HTMLElement | null = null;
        if (handle) {
          const k = handle.getAttribute('data-drag-handle');
          if (k !== 'group' && k !== 'row' && k !== 'nav') return;
          kind = k;
          grabbed = handle;
        } else if (head) {
          kind = 'group';
          grabbed = head;
        } else {
          return;
        }
        if (kind === 'row' && !o.rowsEnabled) return;

        const items: ItemRef[] = [];
        let itemEl: HTMLElement | null = null;
        let groupKey = '';
        if (kind === 'group') {
          const els = Array.prototype.slice.call(root.querySelectorAll('.layout-group')) as HTMLElement[];
          for (let i = 0; i < els.length; i++) {
            const el = els[i];
            const id = el.getAttribute('data-layout-group') || '';
            if (!id) continue;
            items.push({ id: id, el: el });
            if (handle && id === handle.getAttribute('data-drag-id')) itemEl = el;
            if (!handle && el.contains(head)) itemEl = el;
          }
        } else if (kind === 'nav') {
          /* 底栏槽位：独立于分组拖动，只收集 [data-nav-slot] */
          groupKey = 'nav';
          const els = Array.prototype.slice.call(root.querySelectorAll('[data-nav-slot]')) as HTMLElement[];
          for (let i = 0; i < els.length; i++) {
            const el = els[i];
            const id = el.getAttribute('data-nav-slot') || '';
            if (!id) continue;
            items.push({ id: id, el: el });
            if (handle && id === handle.getAttribute('data-drag-id')) itemEl = el;
          }
        } else {
          const gEl = grabbed.closest('.layout-group') as HTMLElement | null;
          if (!gEl) return;
          groupKey = gEl.getAttribute('data-layout-group') || '';
          const body = gEl.querySelector('.layout-group__body');
          if (!body) return;
          const els = Array.prototype.slice.call(
            body.querySelectorAll('.layout-row[data-layout-id]')
          ) as HTMLElement[];
          for (let i = 0; i < els.length; i++) {
            const el = els[i];
            if (el.className.indexOf('layout-row--locked') >= 0) continue;
            const id = el.getAttribute('data-layout-id') || '';
            if (!id) continue;
            items.push({ id: id, el: el });
            if (handle && id === handle.getAttribute('data-drag-id')) itemEl = el;
          }
        }
        if (!itemEl || items.length < 2) return;
        const id =
          kind === 'group'
            ? itemEl.getAttribute('data-layout-group') || ''
            : kind === 'nav'
              ? itemEl.getAttribute('data-nav-slot') || ''
              : itemEl.getAttribute('data-layout-id') || '';
        if (kind === 'group') groupKey = id;
        const startIndex = items.findIndex(function (x) {
          return x.id === id;
        });
        if (startIndex < 0) return;
        const others = items.filter(function (x) {
          return x.id !== id;
        });
        const rect = itemEl.getBoundingClientRect();
        const s: Session = {
          kind: kind,
          id: id,
          group: groupKey,
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          lastX: ev.clientX,
          lastY: ev.clientY,
          grabbed: grabbed || itemEl,
          itemEl: itemEl,
          others: others,
          startIndex: startIndex,
          rect: { left: rect.left, top: rect.top, width: rect.width },
          scrollEl: findScrollParent(root),
          timer: 0,
          raf: 0,
          active: false,
          lastDrop: -1,
          ghost: null,
        };
        sessionRef.current = s;
        cleanupRef.current = function () {
          stop(s);
        };
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onCancel, true);
        document.addEventListener('touchmove', onTouchMove, { passive: false });
        document.addEventListener('contextmenu', onCtx, true);
        const view = baseView(s);
        view.active = false;
        view.dropIndex = -1;
        optsRef.current.onView(view);
        s.timer = window.setTimeout(function () {
          activate(s);
        }, ARM_MS);
        /* 按住分组标题/把手时别让浏览器把长按当作文本选择或拖拽图片 */
        try {
          s.grabbed.classList.add('is-arming');
          window.setTimeout(function () {
            if (s.grabbed) s.grabbed.classList.remove('is-arming');
          }, ARM_MS + 40);
        } catch {
          // ignore
        }
      }

      root.addEventListener('pointerdown', onDown);
      return function () {
        root.removeEventListener('pointerdown', onDown);
        if (cleanupRef.current) cleanupRef.current();
      };
    },
    [opts.open, opts.rootRef]
  );
}
