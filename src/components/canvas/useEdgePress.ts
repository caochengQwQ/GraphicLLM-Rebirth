import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { distance } from '../../core/geometry';
import { store } from '../../core/store';
import type { Point } from '../../core/types';
import { clientPoint } from './useDockingView';

type PressOptions = {
  onTap?: () => void;
  onDrag?: (point: Point) => void;
  onDrop?: (point: Point) => void;
  onDragEnd?: () => void;
  onHold?: () => void;
  onDoubleTap?: (point: Point) => void;
  waypoint?: number;
};

type Tap = { id: string; waypoint?: number; point: Point; time: number; type: string };

export function useEdgePress(canvasId: string, enabled: boolean) {
  const [selection, setSelection] = useState<{ id: string; inspect?: boolean; waypoint?: number }>();
  const pending = useRef<AbortController | undefined>(undefined);
  const lastTap = useRef<Tap | undefined>(undefined);
  const nativeDoubleClick = useRef(true);

  useLayoutEffect(() => {
    setSelection(undefined);
    if (!enabled) return;
    const outside = (event: globalThis.PointerEvent) => {
      pending.current?.abort();
      const target = event.target as Element;
      if (
        target.closest('.edge-inspector, .edge-edit-bar, .zoom-controls, .resize-handle, .dock-resize-handle')
      )
        return;
      // 在卸载设置框前提交正在编辑的注释。
      const input = document.activeElement;
      if (input instanceof HTMLInputElement && input.closest('.edge-inspector')) input.blur();
      if (target.closest('.reference-edge [data-controls], .edge-anchor-handle')) return;
      lastTap.current = undefined;
      if (target.matches('.canvas') && event.button === 0) {
        setSelection((prev) => (prev && !prev.inspect ? { id: prev.id } : undefined));
      } else setSelection(undefined);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      pending.current?.abort();
      setSelection(undefined);
    };
    window.addEventListener('keydown', escape);
    window.addEventListener('pointerdown', outside, true);
    return () => {
      pending.current?.abort();
      lastTap.current = undefined;
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointerdown', outside, true);
    };
  }, [canvasId, enabled]);

  const select = (id: string, waypoint?: number) => {
    const state = store.get().interaction;
    if (state.selectedNodeIds.length || state.selectedInkIds.length || state.activeSelection)
      store.interact({ selectedNodeIds: [], selectedInkIds: [], activeSelection: undefined });
    setSelection({ id, waypoint });
  };
  const finish = () => {
    lastTap.current = undefined;
    setSelection(undefined);
  };
  const press = (event: PointerEvent, id: string, options: PressOptions = {}) => {
    if (!enabled || event.button !== 0 || (event.pointerType === 'touch' && !event.isPrimary)) return;
    event.stopPropagation();
    select(id);
    const { pointerId, pointerType } = event;
    const origin = clientPoint(event);
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    const previous = lastTap.current;
    lastTap.current = undefined;
    nativeDoubleClick.current = pointerType === 'mouse';
    const timer = window.setTimeout(() => {
      controller.abort();
      nativeDoubleClick.current = false;
      options.onHold?.();
      setSelection({ id, inspect: true });
    }, 450);
    signal.addEventListener('abort', () => {
      window.clearTimeout(timer);
      pending.current = undefined;
      if (dragging) options.onDragEnd?.();
    });
    let dragging = false;
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const p = clientPoint(e);
      if (!dragging && distance(origin, p) <= (options.onHold ? 3 : 6)) return;
      dragging = true;
      window.clearTimeout(timer);
      options.onDrag?.(p);
    };
    const up = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      controller.abort();
      // iPad 上触摸和笔不一定合成 dblclick，按同一条线、同一控制点识别双击。
      const point = clientPoint(e);
      if (dragging) return options.onDrop?.(point);
      if (distance(point, origin) > 6) return;
      if (nativeDoubleClick.current || !options.onDoubleTap) return options.onTap?.();
      const time = e.timeStamp;
      if (
        previous?.id === id &&
        previous.type === pointerType &&
        previous.waypoint === options.waypoint &&
        time - previous.time < 350 &&
        distance(previous.point, point) <= 16
      ) {
        options.onDoubleTap(point);
      } else {
        options.onTap?.();
        lastTap.current = { id, waypoint: options.waypoint, point, time, type: pointerType };
      }
    };
    const cancel = () => controller.abort();
    window.addEventListener('pointermove', move, { capture: true, signal });
    window.addEventListener('pointerup', up, { capture: true, signal });
    window.addEventListener('pointercancel', cancel, { capture: true, signal });
    window.addEventListener('blur', cancel, { signal });
  };
  return { selection, select, press, finish, nativeDoubleClick };
}
