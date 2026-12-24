import { dockLayout, dockSide } from './docking';
import { bounds, intersects } from './geometry';
import { floatingRects, vacantPositionNear, vacantQuestionPosition } from './graph';
import {
  NODE_MIN_SIZE,
  questionDefaultSize,
  type Canvas,
  type DockSide,
  type InputSource,
  type Point,
  type Rect,
  type Viewport,
} from './types';

export function referenceQuestionPlacement(
  canvas: Canvas,
  sources: InputSource[],
  area: Rect,
  anchors: Point[],
  baseSize = questionDefaultSize(sources),
  drop?: Point,
): { at: Point; width: number; height: number; viewport: Viewport } {
  const { height } = baseSize;
  const viewport = canvas.view.viewport;
  const zoom = viewport.zoom;
  const visible = {
    x: (area.x - viewport.x) / zoom,
    y: (area.y - viewport.y) / zoom,
    width: area.width / zoom,
    height: area.height / zoom,
  };
  const anchor = anchors.length
    ? {
        x: anchors.reduce((sum, point) => sum + point.x, 0) / anchors.length,
        y: anchors.reduce((sum, point) => sum + point.y, 0) / anchors.length,
      }
    : { x: visible.x + visible.width / 2, y: visible.y + visible.height / 2 };
  const side = sources.length === 1 ? dockSide(canvas.view, sources[0].sourceId) : undefined;
  const ids = new Set(sources.map(({ sourceId }) => sourceId));
  const floating = floatingRects(canvas);
  const inputs = floating.filter((node) => ids.has(node.id));
  // 停靠区不随画布缩放。先留出固定屏幕间距，窄分屏只收窄新卡片。
  const dockGap = side ? 64 / zoom : 0;
  const available = visible.width - dockGap;
  // 整卡引用在连最小卡片都放不下时，保留原有的居中浏览行为。
  const alignDock = side && (sources[0].selection.kind !== 'whole' || available >= NODE_MIN_SIZE.width);
  const width = alignDock
    ? Math.max(NODE_MIN_SIZE.width, Math.min(baseSize.width, Math.floor(available)))
    : baseSize.width;
  const size = { width, height };
  const ink = sources.flatMap((s) => (s.inkLink ? (s.selection.rects ?? []) : []));
  if (ink.length) {
    const near = drop ?? { x: anchor.x + 24 / zoom, y: anchor.y - 92 };
    for (const w of [size.width, NODE_MIN_SIZE.width]) {
      const at = vacantQuestionPosition(canvas, sources, visible, near, { width: w, height }, ink);
      if (at) return { at, width: w, height, viewport };
    }
  }
  const preferred = {
    x:
      side === 'right'
        ? visible.x + visible.width - width - dockGap
        : side === 'left'
          ? visible.x + dockGap
          : inputs.reduce((right, node) => Math.max(right, node.x + node.width + 24 / zoom), anchor.x),
    y: anchor.y - 92,
  };
  const left = side === 'left' ? visible.x + dockGap : side ? visible.x : Math.max(visible.x, preferred.x);
  const availWidth = side ? available : Math.max(width, visible.x + visible.width - left);
  const vacancy = vacantQuestionPosition(
    canvas,
    sources,
    { ...visible, x: left, width: availWidth },
    preferred,
    size,
  );
  if (vacancy)
    return { at: vacancy, ...size, viewport: revealInViewport(viewport, area, { ...vacancy, ...size }) };
  const expanded = {
    x: side ? visible.x - visible.width : preferred.x,
    y: visible.y - visible.height,
    width: visible.width * 3,
    height: visible.height * 3,
  };
  expanded.width = floating.reduce(
    (current, node) => Math.max(current, node.x + node.width + 24 / zoom + width - expanded.x),
    Math.max(expanded.width, width),
  );
  const at =
    vacantQuestionPosition(canvas, sources, expanded, preferred, size) ??
    vacantQuestionPosition(canvas, sources, undefined, undefined, size);
  // 扩区后只平移溢出的部分，卡片过高时将标题贴齐可用区顶边。
  const revealed = revealInViewport(viewport, area, { ...at, ...size });
  if (!alignDock && width * zoom <= area.width) return { at, ...size, viewport: revealed };
  // 停靠侧保留连线间距，过窄的整卡引用仍水平居中。
  const screenX = alignDock ? (preferred.x - visible.x) * zoom : (area.width - width * zoom) / 2;
  return {
    at,
    ...size,
    viewport: {
      ...revealed,
      x: area.x + screenX - at.x * zoom,
    },
  };
}

function directReferences(canvas: Canvas, nodeId: string) {
  return new Set(
    canvas.nodes
      .filter((node) => node.references.some((ref) => ref.sourceId === nodeId))
      .map((node) => node.id),
  );
}

function enclosingRect(rects: Rect[]) {
  return bounds(rects.flatMap((r) => [r, { x: r.x + r.width, y: r.y + r.height }]));
}

export function undockPosition(after: Canvas, nodeId: string, previousSide: DockSide): Point | undefined {
  const node = after.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  const floating = floatingRects(after, nodeId);
  const conflicts = floating.filter((rect) => intersects(node, rect));
  if (!conflicts.length) return;

  const references = directReferences(after, nodeId);
  const cards = conflicts.filter((rect) => references.has(rect.id));
  const group = enclosingRect(cards.length ? cards : conflicts);
  const { zoom } = after.view.viewport;
  const left = group.x - node.width - 64 / zoom;
  const right = group.x + group.width + 64 / zoom;
  const sides = previousSide === 'left' ? [left, right] : [right, left];
  // 原位贴边无需移动，主动避让时则为周围卡片保留屏幕间距。
  const gap = 20 / zoom;
  for (const x of sides) {
    for (const dy of [0, -32, 32, -64, 64]) {
      const y = node.y + dy / zoom;
      const padded = { x: x - gap, y: y - gap, width: node.width + 2 * gap, height: node.height + 2 * gap };
      if (!floating.some((rect) => intersects(padded, rect))) return { x, y };
    }
  }
  return vacantPositionNear(after, { x: sides[0], y: node.y }, node, nodeId);
}

export function revealInViewport(viewport: Viewport, area: Rect, target: Rect): Viewport {
  const { zoom } = viewport;
  // 目标过大时只要求从左上角开始的可容纳部分可见。
  const shift = (start: number, length: number, pos: number, extent: number) => {
    const scaled = extent * zoom;
    if (pos < start || scaled > length) return start - pos;
    return Math.min(0, start + length - (pos + scaled));
  };
  const dx = shift(area.x, area.width, target.x * zoom + viewport.x, target.width);
  const dy = shift(area.y, area.height, target.y * zoom + viewport.y, target.height);
  return dx || dy ? { x: viewport.x + dx, y: viewport.y + dy, zoom } : viewport;
}

export function undockRevealViewport(canvas: Canvas, nodeId: string, area: Rect): Viewport {
  const viewport = canvas.view.viewport;
  const floating = floatingRects(canvas);
  const doc = floating.find((rect) => rect.id === nodeId);
  if (!doc) return viewport;
  const references = directReferences(canvas, nodeId);
  const group = enclosingRect([doc, ...floating.filter((rect) => references.has(rect.id))]);
  const fitX = group.width * viewport.zoom <= area.width;
  const fitY = group.height * viewport.zoom <= area.height;
  return revealInViewport(viewport, area, {
    x: fitX ? group.x : doc.x,
    width: fitX ? group.width : doc.width,
    y: fitY ? group.y : doc.y,
    height: fitY ? group.height : doc.height,
  });
}

export function dockRevealViewport(
  before: Canvas,
  after: Canvas,
  nodeId: string,
  side: DockSide,
  { width, height }: { width: number; height: number },
): Viewport | undefined {
  const old = dockLayout(before, width, height).insets;
  const next = dockLayout(after, width, height).insets;
  if (next[side] <= old[side]) return;

  const visible = { x: old.left, y: 0, width: width - old.left - old.right, height };
  if (visible.width <= 0 || height <= 0) return;
  const screen = (r: Rect, v: Viewport) => ({
    x: r.x * v.zoom + v.x,
    y: r.y * v.zoom + v.y,
    width: r.width * v.zoom,
    height: r.height * v.zoom,
  });
  const references = directReferences(before, nodeId);
  const candidates = new Set(
    floatingRects(before)
      .filter((r) => references.has(r.id) && intersects(visible, screen(r, before.view.viewport)))
      .map((r) => r.id),
  );
  if (!candidates.size) return;

  // 只检查面板新增的覆盖范围，忽略原先就藏在面板下的卡片。
  const strip = {
    x: side === 'left' ? old.left : width - next.right,
    y: 0,
    width: next[side] - old[side],
    height,
  };
  const viewport = after.view.viewport;
  const covered = floatingRects(after)
    .filter((r) => candidates.has(r.id))
    .map((r) => screen(r, viewport))
    .filter((r) => intersects(strip, r));
  if (!covered.length) return;
  const group = enclosingRect(covered);
  const margin = Math.max(0, Math.min(16, width - next.left - next.right - group.width));
  const dx =
    side === 'left' ? next.left + margin - group.x : width - next.right - margin - (group.x + group.width);
  return { ...viewport, x: viewport.x + dx };
}
