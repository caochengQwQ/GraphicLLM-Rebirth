import { dockSide } from './docking';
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
  const preferred = {
    x:
      side === 'right'
        ? visible.x + visible.width - width
        : side === 'left'
          ? visible.x
          : sources.length > 1
            ? anchor.x - width / 2
            : anchor.x + 24 / zoom,
    y: anchor.y - 92,
  };
  const vacancy = vacantQuestionPosition(canvas, sources, visible, preferred);
  if (vacancy) return { at: vacancy, viewport };
  const expanded = {
    x: visible.x - visible.width,
    y: visible.y - visible.height,
    width: visible.width * 3,
    height: visible.height * 3,
  };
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
