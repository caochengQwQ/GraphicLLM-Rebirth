import { useLayoutEffect, useMemo, useRef, type PointerEvent } from 'react';
import { drawInk, hitInk, segments, inkGeometry, type InkAttachment, type InkGeometry } from '../../core/ink';
import { DocumentInk } from '../DocumentInk';
import { capturePointer } from '../../services/pencilInput';
import { findPressedLoop } from '../../core/penLoop';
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
  onLoop: (surface: HTMLElement, polygon: Point[], excludeInkId: string, drop?: Point) => boolean,
) {
  const { paper, zoom, width, height, x, paperHeight } = view;
  const enabled = !!tool;
  const loop = usePenLoop();
  const erasing = useRef<Erasing>(undefined);
  const repaint = useRef<() => void>(() => {});
  const documents = useRef(new DocumentInk());
  const live = useRef<HTMLCanvasElement>(null);
  const pending = useRef<Pending>(undefined);
  const strokes = useMemo(() => canvas.ink.filter((s) => s.anchor?.sourceId === docId), [canvas.ink, docId]);
  const geometry = (sheet: HTMLElement) =>
    inkGeometry(sheet, { ...canvas, view: { ...canvas.view, viewport: { zoom, x: 0, y: 0 } } });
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

  useLayoutEffect(() => () => documents.current.clear(), [docId]);
  useLayoutEffect(() => {
    const sheet = paper.current;
    if (!sheet) return;
    const paint = () => {
      const visible = strokes.filter((s) => s.id !== loop.hiddenId && !erasing.current?.removed.has(s.id));
      documents.current.sync(visible, geometry(sheet), zoom);
    };
    repaint.current = paint;
    paint();
    sheet.addEventListener('load', paint, true);
    sheet.addEventListener('graphicllm:geometry', paint, true);
    return () => {
      sheet.removeEventListener('load', paint, true);
      sheet.removeEventListener('graphicllm:geometry', paint, true);
    };
  }, [strokes, loop.hiddenId, paperHeight, zoom, width, height]);

  useLayoutEffect(() => {
    const sheet = paper.current;
    if (!sheet || readOnly) return;
    const allowFinger = enabled && pen.fingerInk;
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
  }, [readOnly, enabled, pen.fingerInk]);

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
        (event.pointerType === 'touch' && enabled && pen.fingerInk)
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
    const active = { id: event.pointerId, geometry: layout, attached, stroke };
    pending.current = active;
    if (pen.hold)
      loop.press(
        point,
        () => {
          const latest = store.getCanvas(canvas.id);
          if (pending.current !== active || !latest) return;
          return findPressedLoop(latest.ink, layout, attached.anchor, point, zoom);
        },
        () => preview(),
      );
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
    if (loop.move(client, event.nativeEvent)) return;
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
    const selecting = loop.ready();
    loop.clear();
    preview();
    if (!save || selecting) return;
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
        if (
          store.getCanvas(canvas.id)?.ink.some((s) => s.id === pull.id) &&
          onLoop(
            active.attached.surface.element.closest<HTMLElement>('[data-source-surface]') ??
              active.attached.surface.element,
            pull.polygon,
            pull.id,
            pull.dragged ? pull.end : undefined,
          )
        ) {
          store.canvas(
            canvas.id,
            (c) => ({ ...c, ink: c.ink.filter((s) => s.id !== pull.id) }),
            '再次按住圈选',
          );
        }
        return;
      }
    }
    if (event.type === 'pointerup') move(event);
    complete(event.pointerId, event.type === 'pointerup' || event.pointerType === 'pen');
  };
  return { loop, start, move, finish, live, size: { width, height }, count: strokes.length };
}

export function ReadingInkLayer({ ink }: { ink: ReturnType<typeof useReadingInk> }) {
  return (
    <div className="reading-ink" aria-hidden="true" data-ink-count={ink.count}>
      <canvas ref={ink.live} style={ink.size} />
    </div>
  );
}
