import { displayRect, dockSide, scrollBindings } from './docking';
import { vacantQuestionPosition } from './graph';
import { NODE_SIZES, type Canvas, type InputSource, type Point, type Rect, type Viewport } from './types';

export function referenceQuestionPlacement(
  canvas: Canvas,
  sources: InputSource[],
  area: Rect,
  anchors: Point[],
): { at: Point; viewport: Viewport } {
  const { width, height } = NODE_SIZES.M;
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
  const preferred = {
    x:
      side === 'right'
        ? visible.x + visible.width - width
        : side === 'left'
          ? visible.x
          : inputs.reduce((right, node) => Math.max(right, node.x + node.width + 24 / zoom), anchor.x),
    y: anchor.y - 92,
  };
  const left = side ? visible.x : Math.max(visible.x, preferred.x);
  const vacancy = vacantQuestionPosition(
    canvas,
    sources,
    { ...visible, x: left, width: visible.x + visible.width - left },
    preferred,
  );
  if (vacancy) return { at: vacancy, viewport };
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
    vacantQuestionPosition(canvas, sources, expanded, preferred) ?? vacantQuestionPosition(canvas, sources);
  return {
    at,
    viewport: {
      zoom,
      x: area.x + area.width / 2 - (at.x + width / 2) * zoom,
      y: area.y + area.height / 2 - (at.y + height / 2) * zoom,
    },
  };
}
