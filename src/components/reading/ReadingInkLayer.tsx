import { useLayoutEffect, useMemo, useRef, type PointerEvent } from 'react';
import {
  drawInk,
  freezeStroke,
  inkGeometry,
  inkPath,
  type InkAttachment,
  type InkGeometry,
} from '../../core/ink';
import { contains } from '../../core/geometry';
import { store } from '../../core/store';
import { uid, type Canvas, type InkStroke, type Point } from '../../core/types';
import type { PenSettings } from '../canvas/useInkGestures';
import type { ReadingViewport } from './useReadingViewport';

type Pending = { id: number; geometry: InkGeometry; attached: InkAttachment; stroke: InkStroke };

export function useReadingInk(
  view: ReadingViewport,
  canvas: Canvas,
  docId: string,
  pen: PenSettings,
  enabled: boolean,
  readOnly: boolean,
) {
  const { paper, zoom, width, height, x, top, paperHeight } = view;
  const committed = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const pending = useRef<Pending>(undefined);
  const strokes = useMemo(() => canvas.ink.filter((s) => s.anchor?.sourceId === docId), [canvas.ink, docId]);
  const geometry = (sheet: HTMLElement) =>
    inkGeometry(sheet, { ...canvas, view: { ...canvas.view, viewport: { zoom, x: 0, y: 0 } } });
  const paths = useRef(new WeakMap<InkStroke, Path2D>());
  const prepare = (layer: HTMLCanvasElement) => {
    const ctx = layer.getContext('2d')!;
    const dpr = Math.min(2, devicePixelRatio);
    if (layer.width !== Math.round(width * dpr)) layer.width = Math.round(width * dpr);
    if (layer.height !== Math.round(height * dpr)) layer.height = Math.round(height * dpr);
    ctx.resetTransform();
    ctx.clearRect(0, 0, layer.width, layer.height);
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, x * dpr, view.pageTop * dpr);
    return ctx;
  };

  useLayoutEffect(() => {
    paths.current = new WeakMap();
  }, [paperHeight]);
  useLayoutEffect(() => {
    const sheet = paper.current;
    if (!sheet || !committed.current) return;
    const paint = () => {
      if (!committed.current) return;
      const context = prepare(committed.current);
      const layout = geometry(sheet);
      for (const stroke of strokes) {
        let path = paths.current.get(stroke);
        if (!path) {
          const raw = freezeStroke(stroke, layout);
          if (!raw) continue;
          path = inkPath(raw.points, raw.width);
          paths.current.set(stroke, path);
        }
        context.fillStyle = stroke.color;
        context.fill(path);
      }
    };
    const reflow = () => {
      paths.current = new WeakMap();
      paint();
    };
    paint();
    sheet.addEventListener('scroll', reflow, true);
    sheet.addEventListener('load', reflow, true);
    sheet.addEventListener('graphicllm:geometry', reflow, true);
    return () => {
      sheet.removeEventListener('scroll', reflow, true);
      sheet.removeEventListener('load', reflow, true);
      sheet.removeEventListener('graphicllm:geometry', reflow, true);
    };
  }, [strokes, paperHeight, zoom, x, top, width, height]);

  const fingerInkEnabled = () => {
    try {
      return localStorage.getItem('graphicllm:fingerInk') === '1';
    } catch {
      return false;
    }
  };

  useLayoutEffect(() => {
    const sheet = paper.current;
    if (!sheet || readOnly) return;
    const allowFinger = enabled && fingerInkEnabled();
    sheet.style.touchAction = allowFinger ? 'none' : '';
    const stylus = (event: TouchEvent) => {
      if (
        allowFinger ||
        [...event.changedTouches].some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus')
      )
        event.preventDefault();
    };
    sheet.addEventListener('touchstart', stylus, { passive: false });
    return () => {
      sheet.style.touchAction = '';
      sheet.removeEventListener('touchstart', stylus);
    };
  }, [readOnly, enabled]);

  const preview = (stroke?: InkStroke) => {
    if (!live.current) return;
    const context = prepare(live.current);
    if (stroke) drawInk(context, stroke.points, stroke.color, stroke.width);
  };
  const start = (event: PointerEvent<HTMLDivElement>, point: Point) => {
    if (
      readOnly ||
      pending.current ||
      !(
        event.pointerType === 'pen' ||
        (event.pointerType === 'mouse' && enabled && event.button === 0) ||
        (event.pointerType === 'touch' && enabled && fingerInkEnabled())
      )
    )
      return false;
    event.preventDefault();
    const layout = geometry(event.currentTarget);
    const attached = layout.attachment(point);
    if (!attached) return true;
    event.currentTarget.setPointerCapture(event.pointerId);
    const stroke = {
      id: uid(),
      canvasId: canvas.id,
      points: [layout.sample(point, event.pressure)],
      width: pen.width / zoom,
      color: pen.color,
    };
    pending.current = { id: event.pointerId, geometry: layout, attached, stroke };
    preview(stroke);
    return true;
  };
  const move = (event: PointerEvent) => {
    const active = pending.current;
    if (active?.id !== event.pointerId) return;
    const samples = event.nativeEvent.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) {
      const point = { x: sample.clientX, y: sample.clientY };
      const { rect, clip } = active.attached.surface;
      const box = active.attached.anchor.kind === 'page' ? rect : clip;
      if (contains(box, point)) active.stroke.points.push(active.geometry.sample(point, sample.pressure));
    }
    preview(active.stroke);
  };
  const finish = (event: PointerEvent) => {
    const active = pending.current;
    if (active?.id !== event.pointerId) return;
    pending.current = undefined;
    preview();
    if (event.type !== 'pointerup') return;
    const stroke = active.geometry.anchor(active.stroke, active.attached);
    if (stroke.anchor)
      store.canvas(canvas.id, (current) => ({ ...current, ink: [...current.ink, stroke] }), '画笔');
  };
  return { start, move, finish, committed, live, size: { width, height }, count: strokes.length };
}

export function ReadingInkLayer({ ink }: { ink: ReturnType<typeof useReadingInk> }) {
  return (
    <div className="reading-ink" aria-hidden="true" data-ink-count={ink.count}>
      <canvas ref={ink.committed} style={ink.size} />
      <canvas ref={ink.live} style={ink.size} />
    </div>
  );
}
