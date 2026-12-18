import { displayRect, dockSide, scrollBindings } from './docking';
import { vacantQuestionPosition } from './graph';
import {
  NODE_MIN_SIZE,
  NODE_SIZES,
  type Canvas,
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
): { at: Point; width: number; viewport: Viewport } {
  const { height } = NODE_SIZES.M;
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
  const bindings = scrollBindings(canvas);
  const floating = canvas.nodes
    .filter((node) => !node.archivedAt && !node.collapsed && !dockSide(canvas.view, node.id))
    .map((node) => ({ id: node.id, ...displayRect(node, canvas.view, bindings) }));
  const inputs = floating.filter((node) => ids.has(node.id));
  // 停靠区不随画布缩放。先留出固定屏幕间距，窄分屏只收窄新卡片。
  const dockGap = side ? 64 / zoom : 0;
  const available = visible.width - dockGap;
  // 整卡引用在连最小卡片都放不下时，保留原有的居中浏览行为。
  const alignDock = side && (sources[0].selection.kind !== 'whole' || available >= NODE_MIN_SIZE.width);
  const width = alignDock
    ? Math.max(NODE_MIN_SIZE.width, Math.min(NODE_SIZES.M.width, Math.floor(available)))
    : NODE_SIZES.M.width;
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
    width,
  );
  if (vacancy) return { at: vacancy, width, viewport };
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
    vacantQuestionPosition(canvas, sources, expanded, preferred, width) ??
    vacantQuestionPosition(canvas, sources);
  // 扩区搜索后仍以停靠侧为基准，避免居中平移吃掉连线间距。
  const screenX = alignDock ? (preferred.x - visible.x) * zoom : (area.width - width * zoom) / 2;
  return {
    at,
    width,
    viewport: {
      zoom,
      x: area.x + screenX - at.x * zoom,
      y: area.y + area.height / 2 - (at.y + height / 2) * zoom,
    },
  };
}
