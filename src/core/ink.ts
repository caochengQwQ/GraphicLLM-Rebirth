import { getStroke } from 'perfect-freehand';
import { bounds, contains, distance, inPolygon, rotatePoint } from './geometry';
import { projectTextInkOrigin, textInkAnchor, textInkOrigin } from './textInk';
import type { Canvas, InkAnchor, InkPoint, InkStroke, Point, Rect } from './types';

type InkSurface = {
  element: HTMLElement;
  sourceId: string;
  pageIndex?: number;
  turnId?: string;
};

type SurfaceLayout = InkSurface & { rect: DOMRect; clip: DOMRect; unit: number; rotation: number };

export interface InkAttachment {
  anchor: InkAnchor;
  start: Point;
  surface: SurfaceLayout;
}

export interface InkGeometry {
  projection: (anchor: InkAnchor) => { origin: Point; surface: SurfaceLayout } | undefined;
  sample: (point: Point, pressure: number) => InkPoint;
  project: (point: InkPoint, stroke?: InkStroke, clipped?: boolean) => InkPoint | undefined;
  attachment: (point: Point) => InkAttachment | undefined;
  anchor: (stroke: InkStroke, attachment?: InkAttachment | null) => InkStroke;
}

export const inkSurfaceKey = (sourceId: string, pageIndex?: number) => JSON.stringify([sourceId, pageIndex]);

export interface InkWindow {
  id: string;
  rect: Rect;
  layerZ: number;
  z: number;
  order: number;
}

export function inkWindowAt(windows: InkWindow[], point: Point) {
  let top: InkWindow | undefined;
  for (const candidate of windows) {
    if (!contains(candidate.rect, point)) continue;
    if (
      !top ||
      candidate.layerZ > top.layerZ ||
      (candidate.layerZ === top.layerZ &&
        (candidate.z > top.z || (candidate.z === top.z && candidate.order > top.order)))
    )
      top = candidate;
  }
  return top?.id;
}

function rotateVector(point: Point, rotation: number): Point {
  const moved = rotatePoint(point, rotation);
  const origin = rotatePoint({ x: 0, y: 0 }, rotation);
  return { x: moved.x - origin.x, y: moved.y - origin.y };
}

export function projectInkOffset(point: InkPoint, origin: Point, unit: number, rotation: number): InkPoint {
  const offset = rotateVector(point, rotation);
  return { x: origin.x + offset.x * unit, y: origin.y + offset.y * unit, pressure: point.pressure };
}

export function inkGeometry(root: HTMLElement, canvas: Canvas): InkGeometry {
  const frame = root.getBoundingClientRect();
  const v = canvas.view.viewport;
  const world = (p: Point) => ({ x: (p.x - frame.x - v.x) / v.zoom, y: (p.y - frame.y - v.y) / v.zoom });
  const client = (p: Point) => ({ x: frame.x + v.x + p.x * v.zoom, y: frame.y + v.y + p.y * v.zoom });
  const layouts = new Map<HTMLElement, SurfaceLayout>();
  const projections = new Map<InkAnchor, { origin: Point; surface: SurfaceLayout } | undefined>();
  let surfaces: Map<string, InkSurface[]> | undefined;
  let windows: InkWindow[] | undefined;

  const surfaceIndex = () => {
    if (surfaces) return surfaces;
    surfaces = new Map();
    for (const element of root.querySelectorAll<HTMLElement>(
      '[data-ink-source], [data-source-surface][data-page-index]',
    )) {
      const { inkSource, sourceSurface, turnId, pageIndex } = element.dataset;
      const sourceId = inkSource ?? sourceSurface;
      if (!sourceId) continue;
      const page = pageIndex === undefined ? undefined : Number(pageIndex);
      const key = inkSurfaceKey(sourceId, page);
      const group = surfaces.get(key) ?? [];
      group.push({ element, sourceId, pageIndex: page, turnId });
      surfaces.set(key, group);
    }
    return surfaces;
  };

  const layout = (surface: InkSurface): SurfaceLayout | undefined => {
    const { element } = surface;
    const saved = layouts.get(element);
    if (saved) return saved;
    const clip = element.closest('.node-scroll,.pdf-scroll,.reading-paper')?.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    if (!clip || !rect.width || !rect.height) return;
    const scale =
      element instanceof HTMLImageElement
        ? element.offsetWidth / element.naturalWidth
        : Number(element.dataset.inkScale ?? 1);
    const unit = (element.closest('.docked-node') ? 1 : v.zoom) * scale;
    const value = { ...surface, rect, clip, unit, rotation: Number(element.dataset.rotation ?? 0) };
    layouts.set(element, value);
    return value;
  };

  const windowAt = (point: Point) => {
    if (root.dataset.readingSource) return root.dataset.readingSource;
    windows ??= [...root.querySelectorAll<HTMLElement>('.node-window[data-node-id]')].flatMap(
      (element, order) => {
        const id = element.dataset.nodeId;
        if (!id || !element.parentElement) return [];
        return [
          {
            id,
            rect: element.getBoundingClientRect(),
            layerZ: Number(getComputedStyle(element.parentElement).zIndex) || 0,
            z: Number(getComputedStyle(element).zIndex) || 0,
            order,
          },
        ];
      },
    );
    return inkWindowAt(windows, point);
  };

  const attachment = (start: Point): InkAttachment | undefined => {
    const id = windowAt(start);
    if (!id) return;
    const textSurfaces: SurfaceLayout[] = [];
    for (const group of surfaceIndex().values()) {
      for (const entry of group) {
        if (entry.sourceId !== id) continue;
        const surface = layout(entry);
        if (!surface || !contains(surface.clip, start)) continue;
        const { pageIndex, rect, rotation } = surface;
        if (pageIndex !== undefined) {
          if (!contains(rect, start)) continue;
          const point = rotatePoint(
            { x: (start.x - rect.x) / rect.width, y: (start.y - rect.y) / rect.height },
            -rotation,
          );
          return { start, surface, anchor: { kind: 'page', sourceId: id, pageIndex, point } };
        }
        if (rect.bottom > surface.clip.top && rect.top < surface.clip.bottom) textSurfaces.push(surface);
      }
    }
    const gap = (rect: DOMRect) => Math.max(rect.top - start.y, start.y - rect.bottom, 0);
    for (const surface of textSurfaces.sort((a, b) => gap(a.rect) - gap(b.rect))) {
      const { element, unit, clip, turnId } = surface;
      const text = textInkAnchor(element, start, unit, clip);
      if (text) return { start, surface, anchor: { ...text, kind: 'text', sourceId: id, turnId } };
    }
  };

  const projection = (anchor: InkAnchor) => {
    if (projections.has(anchor)) return projections.get(anchor);
    const group = surfaceIndex().get(
      inkSurfaceKey(anchor.sourceId, anchor.kind === 'page' ? anchor.pageIndex : undefined),
    );
    const entry = group?.find((surface) => anchor.kind === 'page' || surface.turnId === anchor.turnId);
    const surface = entry && layout(entry);
    let origin: Point | undefined;
    if (surface) {
      const { rect, unit, rotation, element } = surface;
      if (anchor.kind === 'page') {
        const point = rotatePoint(anchor.point, rotation);
        origin = { x: rect.x + point.x * rect.width, y: rect.y + point.y * rect.height };
      } else {
        const character = textInkOrigin(element, anchor);
        if (character) origin = projectTextInkOrigin(character, anchor.offsetPx, unit);
      }
    }
    const result = surface && origin ? { origin, surface } : undefined;
    projections.set(anchor, result);
    return result;
  };

  return {
    sample(p, pressure) {
      return { ...world(p), pressure: Math.max(0.08, Math.min(1, pressure || 0.5)) };
    },
    attachment,
    projection,
    anchor(stroke, attached = stroke.points[0] ? attachment(client(stroke.points[0])) : undefined) {
      if (!attached) return stroke;
      const { anchor, start, surface } = attached;
      const screen = stroke.points.map(client);
      if (
        screen.some(
          (point) =>
            (anchor.kind === 'page' && !contains(surface.rect, point)) ||
            !contains(surface.clip, point) ||
            windowAt(point) !== surface.sourceId,
        )
      )
        return stroke;
      const points = screen.map((point, index) => ({
        ...rotateVector(
          { x: (point.x - start.x) / surface.unit, y: (point.y - start.y) / surface.unit },
          -surface.rotation,
        ),
        pressure: stroke.points[index].pressure,
      }));
      return { ...stroke, anchor, points };
    },
    project(point, stroke, clipped = true) {
      if (!stroke?.anchor) return point;
      const projected = projection(stroke.anchor);
      if (!projected) return;
      const { origin, surface } = projected;
      const screen = projectInkOffset(point, origin, surface.unit, surface.rotation);
      if (clipped && !contains(surface.clip, screen)) return;
      return { ...world(screen), pressure: point.pressure };
    },
  };
}

export function freezeStroke(
  stroke: InkStroke,
  geometry: Pick<InkGeometry, 'project'>,
): InkStroke | undefined {
  if (!stroke.anchor) return stroke;
  const points = stroke.points.flatMap((point) => geometry.project(point, stroke, false) ?? []);
  if (points.length === stroke.points.length) return { ...stroke, anchor: undefined, points };
}

export function translateStroke(stroke: InkStroke, offset: Point): InkStroke {
  return {
    ...stroke,
    points: stroke.points.map((point) => ({ ...point, x: point.x + offset.x, y: point.y + offset.y })),
  };
}

export function segments(stroke: InkStroke, geometry: Pick<InkGeometry, 'project'>): InkPoint[][] {
  const result: InkPoint[][] = [];
  let current: InkPoint[] = [];
  for (const point of stroke.points) {
    const p = geometry.project(point, stroke);
    if (p) current.push(p);
    else if (current.length) {
      result.push(current);
      current = [];
    }
  }
  if (current.length) result.push(current);
  return result;
}
function inkOutline(points: InkPoint[], width: number, complete: boolean) {
  if (!points.length) return [];
  return getStroke(
    points.map((p) => [p.x, p.y, p.pressure]),
    {
      size: width,
      thinning: 0.45,
      smoothing: 0.65,
      streamline: 0.35,
      simulatePressure: false,
      last: complete,
    },
  );
}
export function inkVector(points: InkPoint[], width: number) {
  const outline = inkOutline(points, width, true);
  if (!outline.length) return '';
  let d = `M${outline[0][0]} ${outline[0][1]}`;
  for (let i = 1; i < outline.length; i++) {
    const a = outline[i],
      b = outline[(i + 1) % outline.length];
    d += `Q${a[0]} ${a[1]} ${(a[0] + b[0]) / 2} ${(a[1] + b[1]) / 2}`;
  }
  return d + 'Z';
}
export function inkPath(points: InkPoint[], width = 3, complete = true): Path2D {
  const path = new Path2D();
  const outline = inkOutline(points, width, complete);
  if (!outline.length) return path;
  path.moveTo(outline[0][0], outline[0][1]);
  for (let i = 1; i < outline.length; i++) {
    const next = outline[(i + 1) % outline.length];
    path.quadraticCurveTo(
      outline[i][0],
      outline[i][1],
      (outline[i][0] + next[0]) / 2,
      (outline[i][1] + next[1]) / 2,
    );
  }
  path.closePath();
  return path;
}
export function drawInk(
  context: CanvasRenderingContext2D,
  points: InkPoint[],
  color: string,
  width = 3,
  complete = true,
) {
  context.fillStyle = color;
  context.fill(inkPath(points, width, complete));
}
export function distanceToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return distance(p, { x: a.x + t * dx, y: a.y + t * dy });
}
export function hitInk(parts: InkPoint[][], p: Point, radius: number, from = p) {
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return parts.some((points) =>
    points.some((b, index) => {
      const a = points[Math.max(0, index - 1)];
      const intersect = cross(a, b, from) * cross(a, b, p) < 0 && cross(from, p, a) * cross(from, p, b) < 0;
      return (
        intersect ||
        Math.min(
          distanceToSegment(p, a, b),
          distanceToSegment(from, a, b),
          distanceToSegment(a, from, p),
          distanceToSegment(b, from, p),
        ) <= radius
      );
    }),
  );
}
export function selectInk(parts: InkPoint[][], polygon: Point[], shape: 'rect' | 'lasso') {
  const rect = bounds(polygon);
  return parts.some((points) =>
    points.some((p, index) => {
      const a = points[Math.max(0, index - 1)];
      const samples = Math.max(1, Math.ceil(distance(a, p) / 3));
      for (let i = 0; i <= samples; i++) {
        const q = { x: a.x + ((p.x - a.x) * i) / samples, y: a.y + ((p.y - a.y) * i) / samples };
        if (shape === 'rect' ? contains(rect, q) : inPolygon(q, polygon)) return true;
      }
      return false;
    }),
  );
}
export function inkBounds(strokes: InkStroke[], geometry: Pick<InkGeometry, 'project'>): Rect | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const stroke of strokes) {
    for (const point of stroke.points) {
      const projected = geometry.project(point, stroke);
      if (!projected) continue;
      left = Math.min(left, projected.x);
      top = Math.min(top, projected.y);
      right = Math.max(right, projected.x);
      bottom = Math.max(bottom, projected.y);
    }
  }
  if (left === Infinity) return;
  return { x: left - 8, y: top - 8, width: right - left + 16, height: bottom - top + 16 };
}
