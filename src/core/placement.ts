import { vacantQuestionPosition } from './graph';
import { QUESTION_SIZE, type Canvas, type InputSource, type Point, type Rect } from './types';

/** Preserve the camera whenever a visible vacancy exists; only widen it when the view is full. */
export function referenceQuestionPlacement(
  canvas: Canvas,
  sources: InputSource[],
  area: Rect,
  anchors: Point[],
): { at: Point; viewport: Canvas['viewport'] } {
  const { width, height } = QUESTION_SIZE;
  const center = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  const original = canvas.viewport;
  const worldCenter = {
    x: (center.x - original.x) / original.zoom,
    y: (center.y - original.y) / original.zoom,
  };
  let zoom = Math.max(0.15, Math.min(original.zoom, area.width / width, area.height / height));
  let viewport = original;
  let visible: Rect;
  let preferred: Point;
  while (true) {
    viewport =
      zoom === original.zoom
        ? original
        : { zoom, x: center.x - worldCenter.x * zoom, y: center.y - worldCenter.y * zoom };
    visible = {
      x: (area.x - viewport.x) / zoom,
      y: (area.y - viewport.y) / zoom,
      width: area.width / zoom,
      height: area.height / zoom,
    };
    const points = anchors.map((point, index) =>
      canvas.nodes.find((node) => node.id === sources[index]?.sourceId)?.dock
        ? {
            x: (point.x * original.zoom + original.x - viewport.x) / zoom,
            y: (point.y * original.zoom + original.y - viewport.y) / zoom,
          }
        : point,
    );
    const anchor = points.length
      ? {
          x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
          y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
        }
      : worldCenter;
    const source =
      sources.length === 1 ? canvas.nodes.find((node) => node.id === sources[0].sourceId) : undefined;
    preferred = {
      x:
        source?.dock === 'right'
          ? visible.x + visible.width - width
          : source?.dock === 'left'
            ? visible.x
            : sources.length > 1
              ? anchor.x - width / 2
              : anchor.x + 24 / zoom,
      y: anchor.y - 92,
    };
    const at = vacantQuestionPosition({ ...canvas, viewport }, sources, visible, preferred);
    if (at) return { at, viewport };
    if (zoom === 0.15) break;
    zoom = Math.max(0.15, zoom * 0.8);
  }
  const expanded = {
    x: visible.x - visible.width,
    y: visible.y - visible.height,
    width: visible.width * 3,
    height: visible.height * 3,
  };
  const at =
    vacantQuestionPosition({ ...canvas, viewport }, sources, expanded, preferred) ??
    vacantQuestionPosition(canvas, sources);
  return {
    at,
    viewport: { zoom, x: center.x - (at.x + width / 2) * zoom, y: center.y - (at.y + height / 2) * zoom },
  };
}
