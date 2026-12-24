import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { Canvas, InkPoint, InkStroke, Point, Rect } from '../core/types';
import { DocumentInk } from './DocumentInk';
import { dockLayout } from '../core/docking';
import { bounds } from '../core/geometry';
import { drawInk, inkGeometry, inkPath, segments } from '../core/ink';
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
  hiddenId?: string;
  width: number;
  height: number;
}

export const InkLayer = forwardRef<InkLayerHandle, Props>(function InkLayer(props, ref) {
  const committed = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const documents = useRef(new DocumentInk());
  const lastLayout = useRef<Props>(undefined);
  const liveFrame = useRef(0);
  const paths = useRef(new WeakMap<InkStroke, Path2D>());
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

  const paint = (refreshDocuments = true) => {
    const { canvas, root, width, height, selected, hiddenId } = latest.current;
    if (!root.current || !committed.current) return;
    const context = prepare(committed.current, { x: width, y: height });
    const geometry = inkGeometry(root.current, canvas);
    const visible = [
      ...canvas.ink.filter((s) => s.id !== hiddenId && !edits.current.hidden.has(s.id)),
      ...edits.current.replacements,
    ];
    const marked = new Set(selected);
    // 停靠栏盖住的画布笔迹不能画到正文上。写在停靠文档里的笔迹由文档自己绘制。
    const { insets } = dockLayout(canvas, width, height);
    const { viewport } = canvas.view;
    context.save();
    context.beginPath();
    context.rect(
      (insets.left - viewport.x) / viewport.zoom,
      (insets.top - viewport.y) / viewport.zoom,
      Math.max(0, width - insets.left - insets.right) / viewport.zoom,
      Math.max(0, height - insets.top - insets.bottom) / viewport.zoom,
    );
    context.clip();
    if (refreshDocuments) documents.current.sync(visible, geometry, canvas.view.viewport.zoom, marked);
    const corners: Point[] = [];
    for (const stroke of visible) {
      if (!stroke.anchor) {
        let path = paths.current.get(stroke);
        if (!path) {
          path = inkPath(stroke.points, stroke.width);
          paths.current.set(stroke, path);
        }
        context.fillStyle = marked.has(stroke.id) ? SELECTED_INK_COLOR : stroke.color;
        context.fill(path);
      }
      if (marked.has(stroke.id)) {
        for (const part of segments(stroke, geometry)) {
          const box = bounds(part);
          corners.push(box, { x: box.x + box.width, y: box.y + box.height });
        }
      }
    }
    context.restore();
    if (corners.length) {
      const rect = bounds(corners);
      const zoom = canvas.view.viewport.zoom;
      context.strokeStyle = SELECTED_INK_COLOR;
      context.lineWidth = 1 / zoom;
      context.setLineDash([5 / zoom, 4 / zoom]);
      context.strokeRect(rect.x - 8, rect.y - 8, rect.width + 16, rect.height + 16);
      context.setLineDash([]);
    }
  };

  const preview = (points?: InkPoint[], color: string = DEFAULT_INK_COLOR, width = 3) => {
    pending.current = points ? { points, color, width } : undefined;
    if (!points) {
      cancelAnimationFrame(liveFrame.current);
      liveFrame.current = 0;
      if (live.current) prepare(live.current, { x: latest.current.width, y: latest.current.height });
      return;
    }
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
    edits.current = { hidden: new Set(), replacements: [] };
    preview();
    return () => {
      lastLayout.current = undefined;
      documents.current.clear();
      cancelAnimationFrame(liveFrame.current);
      liveFrame.current = 0;
    };
  }, [props.canvas.id]);

  // 与视口变换在同一次布局中提交，避免拖动时先移动卡片再补画笔迹。
  useLayoutEffect(() => {
    const prev = lastLayout.current;
    lastLayout.current = props;
    const old = prev?.canvas.view;
    const view = props.canvas.view;
    // 平移和滚动只改变容器在屏幕上的位置，文档内坐标保持不变。
    const changed =
      !prev ||
      !old ||
      prev.canvas.ink !== props.canvas.ink ||
      prev.hiddenId !== props.hiddenId ||
      prev.selected !== props.selected ||
      old.viewport.zoom !== view.viewport.zoom ||
      old.dock !== view.dock ||
      props.rects.size !== prev.rects.size ||
      [...props.rects].some(([id, rect]) => {
        const last = prev.rects.get(id);
        return (
          rect.width !== last?.width ||
          rect.height !== last.height ||
          old.nodes[id]?.pdfZoom !== view.nodes[id]?.pdfZoom ||
          old.nodes[id]?.rotation !== view.nodes[id]?.rotation
        );
      });
    if (
      changed ||
      old?.viewport !== view.viewport ||
      prev?.width !== props.width ||
      prev.height !== props.height ||
      props.selected.length
    )
      paint(changed);
  }, [
    props.canvas.id,
    props.canvas.ink,
    props.canvas.view,
    props.rects,
    props.selected,
    props.hiddenId,
    props.width,
    props.height,
  ]);

  // 父级的 ref 在子组件的 layout effect 之后才挂上，这里不能用 useLayoutEffect，否则监听永远不会注册。
  useEffect(() => {
    const root = props.root.current;
    if (!root) return;
    const scroll = () => {
      if (latest.current.selected.length) paint();
    };
    const refresh = () => paint();
    refresh();
    root.addEventListener('graphicllm:geometry', refresh);
    root.addEventListener('scroll', scroll, true);
    return () => {
      root.removeEventListener('graphicllm:geometry', refresh);
      root.removeEventListener('scroll', scroll, true);
    };
  }, [props.root]);

  return (
    <div className="ink-layer" aria-hidden="true" data-ink-count={props.canvas.ink.length}>
      <canvas ref={committed} style={{ width: props.width, height: props.height }} />
      <canvas ref={live} className="ink-live" style={{ width: props.width, height: props.height }} />
    </div>
  );
});
