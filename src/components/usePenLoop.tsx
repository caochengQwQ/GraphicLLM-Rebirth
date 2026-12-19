import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { bounds, distance } from '../core/geometry';
import { findPressedLoop, HOLD_DELAY, HOLD_RADIUS, HOLD_TRANSITION, PULL_DISTANCE } from '../core/penLoop';
import type { Point } from '../core/types';
import './penLoop.css';

type Guide = { id: string; polygon: Point[]; origin: Point; angle: number; ready: boolean };
type Pull = { id: string; origin: Point; polygon: Point[]; end: Point; dragged: boolean };
export function usePenLoop() {
  const [guide, setGuide] = useState<Guide>();
  const current = useRef<Guide>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pivot = useRef<Point>(undefined);
  const arrow = useRef<SVGGElement>(null);
  const clear = () => {
    clearTimeout(timer.current);
    pivot.current = undefined;
    if (current.current) setGuide(undefined);
    current.current = undefined;
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const press = (origin: Point, find: () => ReturnType<typeof findPressedLoop>, activated: () => void) => {
    clear();
    pivot.current = origin;
    timer.current = setTimeout(() => {
      const found = find();
      if (!found) return clear();
      const box = bounds(found.polygon);
      const angle =
        (Math.atan2(origin.y - box.y - box.height / 2, origin.x - box.x - box.width / 2) * 180) / Math.PI;
      const cue = { ...found, origin, angle, ready: false };
      current.current = cue;
      setGuide(cue);
      timer.current = setTimeout(() => {
        activated();
        current.current = { ...cue, ready: true };
        setGuide(current.current);
      }, HOLD_TRANSITION);
    }, HOLD_DELAY);
  };
  const move = (point: Point, event: PointerEvent) => {
    const state = current.current;
    if (!state?.ready) {
      const start = pivot.current;
      if (
        start &&
        (distance(start, point) > HOLD_RADIUS ||
          event
            .getCoalescedEvents?.()
            .some((p) => distance(start, { x: p.clientX, y: p.clientY }) > HOLD_RADIUS))
      )
        clear();
      return false;
    }
    const el = arrow.current;
    if (el) {
      const delta = distance(state.origin, point);
      const pulling = delta >= PULL_DISTANCE;
      const length = pulling ? delta : 23;
      const angle = pulling
        ? (Math.atan2(point.y - state.origin.y, point.x - state.origin.x) * 180) / Math.PI
        : state.angle;
      el.setAttribute('transform', `translate(${state.origin.x} ${state.origin.y}) rotate(${angle})`);
      el.ownerSVGElement?.toggleAttribute('data-pulling', pulling);
      el.querySelector('line')?.setAttribute('x2', String(Math.max(0, length - 2)));
      el.querySelector('path')?.setAttribute('transform', `translate(${length} 0)`);
    }
    return true;
  };
  const finish = (end: Point): Pull | undefined => {
    const state = current.current;
    clear();
    if (state?.ready) return { ...state, end, dragged: distance(state.origin, end) >= PULL_DISTANCE };
  };
  const overlay =
    guide &&
    createPortal(
      <svg aria-hidden="true" className="pen-loop" data-ready={guide.ready}>
        <polygon points={guide.polygon.map((p) => p.x + ',' + p.y).join(' ')} />
        <g
          ref={arrow}
          opacity={guide.ready ? 1 : 0}
          className="pen-leader"
          transform={`translate(${guide.origin.x} ${guide.origin.y}) rotate(${guide.angle})`}
        >
          <line x1="0" y1="0" x2="21" y2="0" />
          <path transform="translate(23 0)" d="M -10 -5 L 0 0 L -10 5" />
        </g>
        <g transform={`translate(${guide.origin.x} ${guide.origin.y})`}>
          <circle className="pen-hold-ring" r="12" pathLength="1" />
          <circle className="pen-hold-dot" r="5" />
        </g>
      </svg>,
      document.body,
    );
  return {
    press,
    move,
    finish,
    clear,
    overlay,
    hiddenId: guide?.ready ? guide.id : undefined,
    ready: () => !!current.current?.ready,
  };
}
