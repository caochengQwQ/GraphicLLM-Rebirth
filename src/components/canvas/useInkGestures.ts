import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  distance,
  bounds,
  projectPointToNodeEdge,
  isArrowShaft,
  recognizeGesture,
  recognizeTwoStrokeArrow,
} from '../../core/geometry';
import {
  drawInk,
  freezeStroke,
  hitInk,
  inkBounds,
  inkGeometry,
  segments,
  translateStroke,
  type InkAttachment,
  type InkGeometry,
} from '../../core/ink';
import { store } from '../../core/store';
import type { PenSettings } from '../PenOptions';
import { usePenLoop } from '../usePenLoop';
import { createQuestion } from '../../core/graph';
import { uid, lastAnswered, wholeSource, type InkPoint, type InkStroke, type Point } from '../../core/types';
import type { InkLayerHandle } from '../InkLayer';
import { clientPoint, type DockingView } from './useDockingView';
import type { Placement } from './usePlacement';
import type { CanvasSelection } from './useSelection';

export type PenStroke = {
  kind: 'ink';
  circled?: 'selection' | 'empty';
  points: InkPoint[];
  surface?: HTMLElement;
  attachment: InkAttachment | null;
  geometry: InkGeometry;
  zoom: number;
  width: number;
  color: string;
};
export type EraserStroke = {
  kind: 'erase';
  last: Point;
  erased: Set<string>;
  parts: { stroke: InkStroke; points: InkPoint[][] }[];
};
export type InkDrag = {
  kind: 'inkMove';
  start: Point;
  strokes: InkStroke[];
  geometry: InkGeometry;
  nodes: Map<string, Point>;
};

export function useInkGestures(
  view: DockingView,
  layer: RefObject<InkLayerHandle | null>,
  selection: CanvasSelection,
  placement: Placement,
  pen: PenSettings,
) {
  const { color, width, recognize } = pen;
  const loop = usePenLoop();
  const [correction, setCorrection] = useState<{ id: string; point: Point }>();
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const shaft = useRef<{ points: Point[]; strokeId: string; editId: string; ended: number } | undefined>(
    undefined,
  );
  const canvasId = view.canvas.id;
  const captureGeometry = () => inkGeometry(view.root.current!, { ...view.canvas, view: view.view() });

  const clearPause = loop.clear;
  useEffect(
    () => () => {
      clearTimeout(expiry.current);
    },
    [],
  );

  const reset = () => {
    clearPause();
    clearTimeout(expiry.current);
    shaft.current = undefined;
    setCorrection(undefined);
  };

  const clearPreview = () => {
    layer.current?.preview();
    layer.current?.edit();
  };

  const beginPen = (event: PointerEvent, surface?: HTMLElement): PenStroke => {
    clearPause();
    const geometry = captureGeometry();
    const client = clientPoint(event);
    const zoom = view.view().viewport.zoom;
    const stroke = {
      kind: 'ink' as const,
      points: [geometry.sample(client, event.pressure)],
      surface,
      geometry,
      zoom,
      attachment: geometry.attachment(client) ?? null,
      width: width / zoom,
      color,
    };
    layer.current?.preview(stroke.points, stroke.color, stroke.width);
    return stroke;
  };

  const samplePen = (stroke: PenStroke, event: PointerEvent) => {
    const samples = event.getCoalescedEvents?.();
    const previousLength = stroke.points.length;
    for (const sample of samples?.length ? samples : [event]) {
      const point = stroke.geometry.sample(clientPoint(sample), sample.pressure);
      const prior = stroke.points[stroke.points.length - 1];
      if (distance(point, prior) * stroke.zoom >= 0.45) stroke.points.push(point);
    }
    layer.current?.preview(stroke.points, stroke.color, stroke.width);
    return previousLength !== stroke.points.length;
  };

  const limits = (stroke: PenStroke) =>
    stroke.points.map(({ x, y }) => ({ x: x * stroke.zoom, y: y * stroke.zoom }));
  const world = (point: Point, zoom: number) => ({ x: point.x / zoom, y: point.y / zoom });

  const showCorrection = (id: string, point: Point) => {
    clearTimeout(expiry.current);
    setCorrection({ id, point });
    expiry.current = setTimeout(() => setCorrection(undefined), 10000);
  };

  const commit = (stroke: PenStroke, mergeWith?: string) => {
    const raw = stroke.geometry.anchor(
      {
        id: uid(),
        canvasId,
        points: stroke.points,
        color: stroke.color,
        width: stroke.width,
      },
      stroke.attachment,
    );
    const editId = store.canvas(
      canvasId,
      (canvas) => ({ ...canvas, ink: [...canvas.ink, raw] }),
      'Draw ink',
      mergeWith,
    );
    return { raw, editId };
  };

  const pauseEnclosure = (stroke: PenStroke, point: Point) => {
    if (!pen.hold || stroke.points.length < 5) return;
    const base = view.root.current;
    if (!base) return;
    loop.track(
      point,
      () => {
        const origin = view.toClient({ x: 0, y: 0 });
        return stroke.points.map((p) => ({
          x: origin.x + p.x * stroke.zoom,
          y: origin.y + p.y * stroke.zoom,
        }));
      },
      (polygon, stop) => {
        if (!base.isConnected || store.get().document.workspace.activeCanvasId !== canvasId) return false;
        const origin = view.toClient({ x: 0, y: 0 });
        const points = polygon.map((p) => ({
          x: (p.x - origin.x) / stroke.zoom,
          y: (p.y - origin.y) / stroke.zoom,
        }));
        const rect = bounds(polygon);
        const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        const surface = stroke.surface ?? center?.closest<HTMLElement>('[data-source-surface]') ?? undefined;
        const selected = selection.finishRegion(points, 'lasso', surface, polygon);
        stroke.circled = selected ? 'selection' : 'empty';
        layer.current?.preview();
        shaft.current = undefined;
        if (selected) {
          const { raw } = commit(stroke);
          const recognized = store.canvas(
            canvasId,
            (c) => ({ ...c, ink: c.ink.filter((s) => s.id !== raw.id) }),
            '停笔圈选',
          );
          if (recognized) showCorrection(recognized, view.toWorld(stop));
        }
        return true;
      },
    );
  };

  const releaseLoop = (stroke: PenStroke, client: Point) => {
    const result = loop.finish(client);
    if (!result) return false;
    if (!result.dragged) {
      if (stroke.circled === 'empty') commit(stroke);
      return true;
    }
    setCorrection(undefined);
    const at = view.toWorld(client);
    const { interaction, document } = store.get();
    if (stroke.circled === 'empty') {
      const node = createQuestion(view.canvas, [], at);
      store.canvas(canvasId, (c) => ({ ...c, nodes: [...c.nodes, node] }), '圈选引出空白问题');
      store.interact({ selectedNodeIds: [node.id], selectedInkIds: [] });
      return true;
    }
    const source = interaction.activeSelection;
    const sources = source
      ? [source]
      : interaction.selectedNodeIds.flatMap((id) => {
          const node = document.nodesById[id];
          return node && (node.kind === 'document' || lastAnswered(node)) ? [wholeSource(node)] : [];
        });
    if (sources.length) {
      const target = view.nodeAt(client)?.dataset.nodeId;
      if (
        target &&
        (sources.some((s) => s.sourceId === target) || document.nodesById[target]?.kind === 'document')
      )
        placement.referenceQuestion(sources);
      else
        placement.finish(
          sources,
          at,
          undefined,
          source ? projectPointToNodeEdge(bounds(result.polygon), result.origin) : undefined,
        );
    } else if (interaction.selectedInkIds.length) question(at);
    return true;
  };

  const finishInterrupted = (stroke: PenStroke) => {
    clearPause();
    shaft.current = undefined;
    layer.current?.preview();
    if (stroke.circled !== 'selection') commit(stroke);
  };

  const finishPen = (stroke: PenStroke) => {
    clearPause();
    layer.current?.preview();
    const points = limits(stroke);
    const previous = shaft.current;
    shaft.current = undefined;
    const paired =
      recognize &&
      previous &&
      store.latestEdit(canvasId) === previous.editId &&
      recognizeTwoStrokeArrow(previous.points, points, performance.now() - previous.ended);
    const gesture = !recognize
      ? { kind: 'ink' as const }
      : paired && paired.kind === 'arrow'
        ? paired
        : recognizeGesture(points);
    const pairedArrow = paired && paired.kind === 'arrow';
    const { raw, editId } = commit(stroke, pairedArrow ? previous?.editId : undefined);
    if (!editId) return;
    if (gesture.kind === 'arrow') {
      const from = world(gesture.from, stroke.zoom);
      const to = world(gesture.to, stroke.zoom);
      const startId = view.nodeAt(view.toClient(from))?.dataset.nodeId;
      const { interaction, document } = store.get();
      const source = interaction.activeSelection;
      const ids = startId ? [startId] : interaction.selectedNodeIds;
      const sources =
        source && (!startId || startId === source.sourceId)
          ? [source]
          : ids.flatMap((id) => {
              const node = document.nodesById[id];
              return node && (node.kind === 'document' || lastAnswered(node)) ? [wholeSource(node)] : [];
            });
      if (sources.length)
        placement.finish(sources, to, {
          strokeIds: pairedArrow && previous ? [previous.strokeId, raw.id] : [raw.id],
          editId,
          onRecognized: (id) => showCorrection(id, to),
        });
      return;
    }
    if (recognize && isArrowShaft(points))
      shaft.current = { points, strokeId: raw.id, editId, ended: performance.now() };
  };

  const eraseAt = (stroke: EraserStroke, point: Point) => {
    const radius = 12 / view.view().viewport.zoom;
    for (const { stroke: item, points } of stroke.parts)
      if (!stroke.erased.has(item.id) && hitInk(points, point, radius, stroke.last))
        stroke.erased.add(item.id);
    stroke.last = point;
    layer.current?.edit(stroke.erased);
  };

  const beginErase = (point: Point): EraserStroke => {
    const geometry = captureGeometry();
    const action: EraserStroke = {
      kind: 'erase',
      last: point,
      erased: new Set(),
      parts: view.canvas.ink.map((stroke) => ({ stroke, points: segments(stroke, geometry) })),
    };
    eraseAt(action, point);
    return action;
  };

  const finishErase = (stroke: EraserStroke) => {
    if (stroke.erased.size)
      store.canvas(canvasId, (c) => ({ ...c, ink: c.ink.filter((item) => !stroke.erased.has(item.id)) }));
    layer.current?.edit();
  };

  const selectedStrokes = () => {
    const selected = new Set(store.get().interaction.selectedInkIds);
    return view.canvas.ink.filter((stroke) => selected.has(stroke.id));
  };

  const beginMove = (start: Point, nodes: Map<string, Point>, checkHit: boolean): InkDrag | undefined => {
    const strokes = selectedStrokes();
    if (!strokes.length) return;
    const geometry = captureGeometry();
    if (checkHit) {
      const rect = inkBounds(strokes, geometry);
      if (
        !rect ||
        start.x < rect.x - 6 ||
        start.x > rect.x + rect.width + 6 ||
        start.y < rect.y - 6 ||
        start.y > rect.y + rect.height + 6
      )
        return;
    }
    return { kind: 'inkMove', start, strokes, geometry, nodes };
  };

  const movedStrokes = (drag: InkDrag, delta: Point) =>
    drag.strokes.flatMap((stroke) => {
      if (stroke.anchor && drag.nodes.has(stroke.anchor.sourceId)) return [];
      const raw = freezeStroke(stroke, drag.geometry);
      return raw ? [translateStroke(raw, delta)] : [];
    });

  const previewMove = (drag: InkDrag, delta: Point) => {
    const moved = movedStrokes(drag, delta);
    layer.current?.edit(new Set(moved.map(({ id }) => id)), moved);
  };

  const finishMove = (drag: InkDrag, delta: Point) => {
    if (Math.hypot(delta.x, delta.y) * view.view().viewport.zoom > 3) {
      const geometry = captureGeometry();
      const moved = new Map(movedStrokes(drag, delta).map((stroke) => [stroke.id, geometry.anchor(stroke)]));
      store.canvas(
        canvasId,
        (canvas) => ({
          ...canvas,
          nodes: canvas.nodes.map((node) => {
            const start = drag.nodes.get(node.id);
            return start ? { ...node, x: start.x + delta.x, y: start.y + delta.y } : node;
          }),
          ink: canvas.ink.map((stroke) => moved.get(stroke.id) ?? stroke),
        }),
        'Move objects',
      );
    }
    layer.current?.edit();
  };

  const copy = () => {
    const geometry = captureGeometry();
    const copies = selectedStrokes().flatMap((stroke) => {
      const frozen = freezeStroke(stroke, geometry);
      return frozen ? [{ ...translateStroke(frozen, { x: 24, y: 24 }), id: uid() }] : [];
    });
    if (!copies.length) return;
    store.canvas(canvasId, (canvas) => ({ ...canvas, ink: [...canvas.ink, ...copies] }));
    store.interact({ selectedInkIds: copies.map(({ id }) => id), selectedNodeIds: [] });
  };

  const question = (preferred?: Point) => {
    const geometry = captureGeometry();
    const strokes = selectedStrokes();
    const rect = inkBounds(strokes, geometry);
    if (!rect) return;
    const image = document.createElement('canvas');
    const scale = Math.min(2, 1600 / Math.max(rect.width, rect.height));
    image.width = Math.ceil(rect.width * scale);
    image.height = Math.ceil(rect.height * scale);
    const context = image.getContext('2d')!;
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, image.width, image.height);
    context.setTransform(scale, 0, 0, scale, -rect.x * scale, -rect.y * scale);
    for (const stroke of strokes)
      for (const points of segments(stroke, geometry)) drawInk(context, points, stroke.color, stroke.width);
    window.dispatchEvent(
      new CustomEvent('graphicllm:capture-local', {
        detail: { id: uid(), image: image.toDataURL('image/png'), mode: 'question', question: '', preferred },
      }),
    );
  };

  return {
    pen,
    loop,
    releaseLoop,
    correction,
    reset,
    clearPreview,
    clearPause,
    beginPen,
    samplePen,
    pauseEnclosure,
    finishPen,
    finishInterrupted,
    beginErase,
    eraseAt,
    finishErase,
    beginMove,
    previewMove,
    finishMove,
    copy,
    question,
  };
}

export type InkGestures = ReturnType<typeof useInkGestures>;
