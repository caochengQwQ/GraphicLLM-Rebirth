import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { Canvas, InkPoint, InkStroke, Point } from '../core/types';
import { drawInk, inkGeometry, inkPath, inkBounds, segments } from '../core/ink';

export interface InkLayerHandle {
  preview: (points?: InkPoint[], color?: string, width?: number) => void;
  edit: (hidden?: Set<string>, replacements?: InkStroke[]) => void;
}
interface Props {
  canvas: Canvas;
  root: React.RefObject<HTMLDivElement | null>;
  revision: number;
  selected: string[];
  width: number;
  height: number;
}
export const InkLayer = forwardRef<InkLayerHandle, Props>(function InkLayer(props, ref) {
  const committed = useRef<HTMLCanvasElement>(null),
    live = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const frame = useRef(0),
    liveFrame = useRef(0);
  const paths = useRef(new WeakMap<InkStroke, { version: number; anchored: boolean; paths: Path2D[] }>());
  const layout = useRef<
    | {
        nodes: Canvas['nodes'];
        viewport: Canvas['viewport'];
        revision: number;
        width: number;
        height: number;
        version: number;
      }
    | undefined
  >(undefined);
  const pending = useRef<{ points: InkPoint[]; color: string; width: number } | undefined>(undefined);
  const edits = useRef<{ hidden: Set<string>; replacements: InkStroke[] }>({
    hidden: new Set(),
    replacements: [],
  });
  const prepare = (element: HTMLCanvasElement, size: Point) => {
    const ratio = Math.min(2, devicePixelRatio || 1);
    if (element.width !== Math.round(size.x * ratio) || element.height !== Math.round(size.y * ratio)) {
      element.width = Math.round(size.x * ratio);
      element.height = Math.round(size.y * ratio);
    }
    const context = element.getContext('2d')!;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, element.width, element.height);
    const v = latest.current.canvas.viewport;
    context.setTransform(ratio * v.zoom, 0, 0, ratio * v.zoom, ratio * v.x, ratio * v.y);
    return context;
  };
  const paint = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const { canvas, root, width, height, selected } = latest.current;
      if (!root.current || !committed.current) return;
      const old = layout.current;
      const version =
        !old ||
        old.nodes !== canvas.nodes ||
        old.viewport !== canvas.viewport ||
        old.revision !== latest.current.revision ||
        old.width !== width ||
        old.height !== height
          ? (old?.version ?? 0) + 1
          : old.version;
      layout.current = {
        nodes: canvas.nodes,
        viewport: canvas.viewport,
        revision: latest.current.revision,
        width,
        height,
        version,
      };
      const context = prepare(committed.current, { x: width, y: height }),
        geometry = inkGeometry(root.current, canvas);
      const visible = [
        ...canvas.ink.filter((s) => !edits.current.hidden.has(s.id)),
        ...edits.current.replacements,
      ];
      for (const stroke of visible) {
        let cached = paths.current.get(stroke);
        if (!cached || (cached.anchored && cached.version !== version)) {
          cached = {
            version,
            anchored: !!stroke.sourceId || stroke.points.some((point) => point.anchor),
            paths: segments(stroke, geometry).map((points) => inkPath(points, stroke.width)),
          };
          paths.current.set(stroke, cached);
        }
        context.fillStyle = selected.includes(stroke.id) ? '#246fe5' : stroke.color;
        cached.paths.forEach((path) => context.fill(path));
      }
      if (selected.length) {
        const rect = inkBounds(
          visible.filter((stroke) => selected.includes(stroke.id)),
          geometry,
        );
        if (rect) {
          context.strokeStyle = '#4385dc';
          context.lineWidth = 1 / canvas.viewport.zoom;
          context.setLineDash([5 / canvas.viewport.zoom, 4 / canvas.viewport.zoom]);
          context.strokeRect(rect.x, rect.y, rect.width, rect.height);
          context.setLineDash([]);
        }
      }
    });
  };
  const preview = (points?: InkPoint[], color = '#367c77', width = 3) => {
    pending.current = points ? { points, color, width } : undefined;
    if (liveFrame.current) return;
    liveFrame.current = requestAnimationFrame(() => {
      liveFrame.current = 0;
      if (!live.current) return;
      const current = latest.current,
        context = prepare(live.current, { x: current.width, y: current.height });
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
    edits.current = { hidden: new Set(), replacements: [] };
    if (live.current) prepare(live.current, { x: props.width, y: props.height });
    paint();
  }, [props.canvas, props.revision, props.selected, props.width, props.height]);
  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      cancelAnimationFrame(liveFrame.current);
    },
    [],
  );
  return (
    <div className="ink-layer" aria-label="画布笔迹" data-ink-count={props.canvas.ink.length}>
      <canvas ref={committed} style={{ width: props.width, height: props.height }} />
      <canvas ref={live} className="ink-live" style={{ width: props.width, height: props.height }} />
    </div>
  );
});
