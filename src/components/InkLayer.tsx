import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { Canvas, InkPoint, InkStroke, Point, Rect } from '../core/types';
import { bounds } from '../core/geometry';
import { drawInk, inkGeometry, inkPath, inkSurfaceKey, segments } from '../core/ink';
import { DEFAULT_INK_COLOR, SELECTED_INK_COLOR } from '../core/inkColors';

export interface InkLayerHandle {
  preview: (points?: InkPoint[], color?: string, width?: number) => void;
  edit: (hidden?: Set<string>, replacements?: InkStroke[]) => void;
}

interface Props {
  canvas: Canvas;
  root: React.RefObject<HTMLDivElement | null>;
  rects: Map<string, Rect>;
  selected: string[];
  width: number;
  height: number;
}

const strokeKey = ({ anchor }: InkStroke) =>
  anchor && inkSurfaceKey(anchor.sourceId, anchor.kind === 'page' ? anchor.pageIndex : undefined);

const sameRect = (a: Rect | undefined, b: Rect) =>
  a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export const InkLayer = forwardRef<InkLayerHandle, Props>(function InkLayer(props, ref) {
  const committed = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const frame = useRef(0);
  const liveFrame = useRef(0);
  const paths = useRef(new WeakMap<InkStroke, { version: number; paths: Path2D[]; bounds?: Rect }>());
  const versions = useRef(new Map<string, number>());
  const revision = useRef(0);
  const dirty = useRef({ all: true, sources: new Set<string>(), keys: new Set<string>() });
  const previous = useRef<Props | undefined>(undefined);
  const pending = useRef<{ points: InkPoint[]; color: string; width: number } | undefined>(undefined);
  const edits = useRef<{ hidden: Set<string>; replacements: InkStroke[] }>({
    hidden: new Set(),
    replacements: [],
  });

  const prepare = (element: HTMLCanvasElement, size: Point) => {
    const ratio = Math.min(2, devicePixelRatio || 1);
    const width = Math.round(size.x * ratio);
    const height = Math.round(size.y * ratio);
    if (element.width !== width || element.height !== height) {
      element.width = width;
      element.height = height;
    }
    const context = element.getContext('2d')!;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    const v = latest.current.canvas.view.viewport;
    context.setTransform(ratio * v.zoom, 0, 0, ratio * v.zoom, ratio * v.x, ratio * v.y);
    return context;
  };

  const paint = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const { canvas, root, width, height, selected } = latest.current;
      if (!root.current || !committed.current) return;
      const layout = dirty.current;
      const next = new Map<string, number>();
      for (const stroke of [...canvas.ink, ...edits.current.replacements]) {
        const key = strokeKey(stroke);
        if (!key || next.has(key) || !stroke.anchor) continue;
        const changed = layout.all || layout.keys.has(key) || layout.sources.has(stroke.anchor.sourceId);
        next.set(key, changed ? ++revision.current : (versions.current.get(key) ?? ++revision.current));
      }
      versions.current = next;
      dirty.current = { all: false, sources: new Set(), keys: new Set() };
      const context = prepare(committed.current, { x: width, y: height });
      const geometry = inkGeometry(root.current, canvas);
      const visible = [
        ...canvas.ink.filter((stroke) => !edits.current.hidden.has(stroke.id)),
        ...edits.current.replacements,
      ];
      const selectedIds = new Set(selected);
      const selectionCorners: Point[] = [];
      for (const stroke of visible) {
        const key = strokeKey(stroke);
        const version = key ? (next.get(key) ?? 0) : 0;
        let cached = paths.current.get(stroke);
        if (!cached || cached.version !== version) {
          const parts = segments(stroke, geometry);
          cached = {
            version,
            paths: parts.map((points) => inkPath(points, stroke.width)),
            bounds: parts.length ? bounds(parts.flat()) : undefined,
          };
          paths.current.set(stroke, cached);
        }
        const marked = selectedIds.has(stroke.id);
        context.fillStyle = marked ? SELECTED_INK_COLOR : stroke.color;
        cached.paths.forEach((path) => context.fill(path));
        if (marked && cached.bounds) {
          const box = cached.bounds;
          selectionCorners.push(box, { x: box.x + box.width, y: box.y + box.height });
        }
      }
      if (selectionCorners.length) {
        const rect = bounds(selectionCorners);
        const zoom = canvas.view.viewport.zoom;
        context.strokeStyle = SELECTED_INK_COLOR;
        context.lineWidth = 1 / zoom;
        context.setLineDash([5 / zoom, 4 / zoom]);
        context.strokeRect(rect.x - 8, rect.y - 8, rect.width + 16, rect.height + 16);
        context.setLineDash([]);
      }
    });
  };

  const preview = (points?: InkPoint[], color: string = DEFAULT_INK_COLOR, width = 3) => {
    pending.current = points ? { points, color, width } : undefined;
    if (liveFrame.current) return;
    liveFrame.current = requestAnimationFrame(() => {
      liveFrame.current = 0;
      if (!live.current) return;
      const { width, height } = latest.current;
      const context = prepare(live.current, { x: width, y: height });
      if (pending.current)
        drawInk(context, pending.current.points, pending.current.color, pending.current.width, true);
    });
  };

  useImperativeHandle(ref, () => ({
    preview,
    edit: (hidden = new Set(), replacements = []) => {
      edits.current = { hidden, replacements };
      paint();
    },
  }));

  useLayoutEffect(() => {
    const old = previous.current;
    if (old?.canvas.id !== props.canvas.id) {
      versions.current.clear();
      paths.current = new WeakMap();
      edits.current = { hidden: new Set(), replacements: [] };
      pending.current = undefined;
      dirty.current.all = true;
    } else {
      if (old.canvas.view.viewport.zoom !== props.canvas.view.viewport.zoom) dirty.current.all = true;
      for (const [id, rect] of props.rects)
        if (!sameRect(old.rects.get(id), rect)) dirty.current.sources.add(id);
      for (const id of old.rects.keys()) if (!props.rects.has(id)) dirty.current.sources.add(id);
      const priorNodes = new Map(old.canvas.nodes.map((node) => [node.id, node]));
      for (const node of props.canvas.nodes) {
        const prior = priorNodes.get(node.id);
        if (
          prior?.archivedAt !== node.archivedAt ||
          prior?.collapsed !== node.collapsed ||
          old.canvas.view.nodes[node.id] !== props.canvas.view.nodes[node.id]
        )
          dirty.current.sources.add(node.id);
      }
    }
    previous.current = props;
    if (live.current && (old?.width !== props.width || old?.height !== props.height))
      prepare(live.current, { x: props.width, y: props.height });
    paint();
  }, [
    props.canvas.id,
    props.canvas.ink,
    props.canvas.view,
    props.rects,
    props.selected,
    props.width,
    props.height,
  ]);

  useEffect(() => {
    const element = props.root.current;
    if (!element) return;
    const invalidate = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      const id = event.target.closest<HTMLElement>('.node-window')?.dataset.nodeId;
      if (!id) return;
      const page =
        event.type === 'scroll'
          ? undefined
          : event.target.closest<HTMLElement>('[data-page-index]')?.dataset.pageIndex;
      if (page === undefined) dirty.current.sources.add(id);
      else dirty.current.keys.add(inkSurfaceKey(id, Number(page)));
      paint();
    };
    element.addEventListener('scroll', invalidate, true);
    element.addEventListener('graphicllm:geometry', invalidate);
    return () => {
      element.removeEventListener('scroll', invalidate, true);
      element.removeEventListener('graphicllm:geometry', invalidate);
      cancelAnimationFrame(frame.current);
      cancelAnimationFrame(liveFrame.current);
      frame.current = 0;
      liveFrame.current = 0;
    };
  }, [props.root]);

  return (
    <div className="ink-layer" aria-hidden="true" data-ink-count={props.canvas.ink.length}>
      <canvas ref={committed} style={{ width: props.width, height: props.height }} />
      <canvas ref={live} className="ink-live" style={{ width: props.width, height: props.height }} />
    </div>
  );
});
