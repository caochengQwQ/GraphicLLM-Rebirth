import { useLayoutEffect, useMemo, useRef, type PointerEvent } from 'react';
import {
  drawInk,
  freezeStroke,
  hitInk,
  segments,
  inkGeometry,
  inkPath,
  type InkAttachment,
  type InkGeometry,
} from '../../core/ink';
import { capturePointer } from '../../services/pencilInput';
import { usePenLoop } from '../usePenLoop';
import { contains, distance } from '../../core/geometry';
import { store } from '../../core/store';
import { uid, type Canvas, type InkStroke, type Point } from '../../core/types';
import type { PenSettings } from '../PenOptions';
import type { ReadingViewport } from './useReadingViewport';

type Erasing = {
  id: number;
  geometry: InkGeometry;
  last: Point;
  removed: Set<string>;
  parts: { id: string; points: ReturnType<typeof segments> }[];
};
type Pending = { id: number; geometry: InkGeometry; attached: InkAttachment; stroke: InkStroke };

export function useReadingInk(
  view: ReadingViewport,
  canvas: Canvas,
  docId: string,
  pen: PenSettings,
  tool: 'pen' | 'eraser' | undefined,
  readOnly: boolean,
  onLoop: (surface: HTMLElement, polygon: Point[], drop?: Point) => void,
) {
  const { paper, zoom, width, height, x, top, paperHeight } = view;
  const enabled = !!tool;
  const loop = usePenLoop();
  const erasing = useRef<Erasing>(undefined);
  const repaint = useRef<() => void>(() => {});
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
        if (erasing.current?.removed.has(stroke.id)) continue;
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
    repaint.current = paint;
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
  const erase = (active: Erasing, point: Point) => {
    const world = active.geometry.sample(point, 1);
    const before = active.removed.size;
    for (const part of active.parts) {
      if (!active.removed.has(part.id) && hitInk(part.points, world, 12 / zoom, active.last))
        active.removed.add(part.id);
    }
    active.last = world;
    if (before !== active.removed.size) repaint.current();
  };
  const start = (event: PointerEvent<HTMLDivElement>, point: Point) => {
    if (!readOnly && event.pointerType === 'pen') {
      const prior = pending.current ?? erasing.current;
      if (prior) complete(prior.id, true);
    } else if (pending.current || erasing.current) {
      // 书写期间落下的手掌不能另开框选。
      event.preventDefault();
      return true;
    }
    if (
      readOnly ||
      !(
        event.pointerType === 'pen' ||
        (event.pointerType === 'mouse' && enabled && event.button === 0) ||
        (event.pointerType === 'touch' && enabled && fingerInkEnabled())
      )
    )
      return false;
    event.preventDefault();
    const layout = geometry(event.currentTarget);
    if (
      tool === 'eraser' ||
      (event.pointerType === 'pen' && (event.button === 5 || (event.buttons & 32) !== 0))
    ) {
      capturePointer(event.currentTarget, event);
      const active: Erasing = {
        id: event.pointerId,
        geometry: layout,
        last: layout.sample(point, 1),
        removed: new Set(),
        parts: strokes.map((s) => ({ id: s.id, points: segments(s, layout) })),
      };
      erasing.current = active;
      erase(active, point);
      return true;
    }
    const attached = layout.attachment(point);
    if (!attached) return true;
    capturePointer(event.currentTarget, event);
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
    const eraser = erasing.current;
    if (eraser?.id === event.pointerId) {
      const samples = event.nativeEvent.getCoalescedEvents?.();
      for (const sample of samples?.length ? samples : [event])
        erase(eraser, { x: sample.clientX, y: sample.clientY });
      return;
    }
    const active = pending.current;
    if (active?.id !== event.pointerId) return;
    const client = { x: event.clientX, y: event.clientY };
    if (loop.move(client)) return;
    const samples = event.nativeEvent.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) {
      const point = { x: sample.clientX, y: sample.clientY };
      const { rect, clip } = active.attached.surface;
      const box = active.attached.anchor.kind === 'page' ? rect : clip;
      if (contains(box, point)) {
        const next = active.geometry.sample(point, sample.pressure);
        if (distance(next, active.stroke.points.at(-1)!) * zoom >= 0.45) active.stroke.points.push(next);
      }
    }
    preview(active.stroke);
    if (pen.hold && active.stroke.points.length >= 5 && event.type === 'pointermove') {
      loop.track(
        client,
        () => {
          const paperRect = paper.current?.getBoundingClientRect();
          if (!paperRect) return [];
          return active.stroke.points.map((p) => ({
            x: paperRect.x + p.x * zoom,
            y: paperRect.y + p.y * zoom,
          }));
        },
        () => {
          if (pending.current !== active) return false;
          preview();
          return true;
        },
      );
    }
  };
  const complete = (id: number, save: boolean) => {
    const eraser = erasing.current;
    if (eraser?.id === id) {
      erasing.current = undefined;
      if (save && eraser.removed.size)
        store.canvas(
          canvas.id,
          (current) => ({ ...current, ink: current.ink.filter((s) => !eraser.removed.has(s.id)) }),
          '擦除笔迹',
        );
      else repaint.current();
      return;
    }
    const active = pending.current;
    if (active?.id !== id) return;
    pending.current = undefined;
    loop.clear();
    preview();
    if (!save) return;
    const stroke = active.geometry.anchor(active.stroke, active.attached);
    if (stroke.anchor)
      store.canvas(canvas.id, (current) => ({ ...current, ink: [...current.ink, stroke] }), '画笔');
  };
  const finish = (event: PointerEvent) => {
    if (
      event.type === 'lostpointercapture' &&
      (event.target !== event.currentTarget || event.currentTarget.hasPointerCapture(event.pointerId))
    )
      return;
    const active = pending.current;
    if (event.type === 'pointerup' && active?.id === event.pointerId && loop.ready()) {
      const pull = loop.finish({ x: event.clientX, y: event.clientY });
      if (pull) {
        pending.current = undefined;
        preview();
        onLoop(active.attached.surface.element, pull.polygon, pull.dragged ? pull.end : undefined);
        return;
      }
    }
    if (event.type === 'pointerup') move(event);
    complete(event.pointerId, event.type === 'pointerup' || event.pointerType === 'pen');
  };
  return { loop, start, move, finish, committed, live, size: { width, height }, count: strokes.length };
}

export function ReadingInkLayer({ ink }: { ink: ReturnType<typeof useReadingInk> }) {
  return (
    <div className="reading-ink" aria-hidden="true" data-ink-count={ink.count}>
      <canvas ref={ink.committed} style={ink.size} />
      <canvas ref={ink.live} style={ink.size} />
    </div>
  );
}
