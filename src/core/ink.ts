import { getStroke } from 'perfect-freehand';
import { bounds, contains, distance, inPolygon, rotatePoint } from './geometry';
import type { Canvas, InkPoint, InkStroke, Point, Rect } from './types';

export interface InkGeometry {
  sample: (point: Point, pressure: number) => InkPoint;
  project: (point: InkPoint, stroke?: InkStroke) => InkPoint | undefined;
  world: (point: Point) => Point;
}

/** Capture layout once per gesture/frame; sampling never queries DOM layout. */
export function inkGeometry(root: HTMLElement, canvas: Canvas): InkGeometry {
  const frame = root.getBoundingClientRect(),
    v = canvas.viewport;
  const nodes = new Map(canvas.nodes.map((node) => [node.id, node]));
  const surfaces = [...root.querySelectorAll<HTMLElement>('[data-source-surface]')]
    .map((element) => ({
      id: element.dataset.sourceSurface!,
      page: element.dataset.pageIndex === undefined ? undefined : Number(element.dataset.pageIndex),
      rotation: Number(element.dataset.rotation ?? 0),
      rect: element.getBoundingClientRect(),
      clip: element.closest('.node-scroll,.pdf-scroll')?.getBoundingClientRect(),
      z: Number(getComputedStyle(element.closest('.node-window')!).zIndex) || 0,
    }))
    .filter((surface) => surface.rect.width > 0 && surface.rect.height > 0)
    .sort((a, b) => b.z - a.z);
  const byId = new Map(surfaces.map((surface) => [`${surface.id}:${surface.page ?? ''}`, surface]));
  const world = (p: Point) => ({ x: (p.x - frame.x - v.x) / v.zoom, y: (p.y - frame.y - v.y) / v.zoom });
  return {
    world,
    sample(p, pressure) {
      const surface = surfaces.find((s) => contains(s.rect, p) && (!s.clip || contains(s.clip, p)));
      return {
        ...world(p),
        pressure: Math.max(0.08, Math.min(1, pressure || 0.5)),
        anchor: surface
          ? {
              sourceId: surface.id,
              pageIndex: surface.page,
              point: rotatePoint(
                {
                  x: (p.x - surface.rect.x) / surface.rect.width,
                  y: (p.y - surface.rect.y) / surface.rect.height,
                },
                -surface.rotation,
              ),
            }
          : undefined,
      };
    },
    project(point, stroke) {
      const anchor =
        point.anchor ??
        (stroke?.sourceId ? { sourceId: stroke.sourceId, pageIndex: stroke.pageIndex, point } : undefined);
      if (!anchor) return point;
      const surface = byId.get(`${anchor.sourceId}:${anchor.pageIndex ?? ''}`),
        node = nodes.get(anchor.sourceId);
      if (
        !surface ||
        !node ||
        node.collapsed ||
        node.archivedAt ||
        (anchor.pageIndex !== undefined && surface.page !== anchor.pageIndex)
      )
        return;
      const rotated = rotatePoint(anchor.point, surface.rotation);
      const screen = {
        x: surface.rect.x + rotated.x * surface.rect.width,
        y: surface.rect.y + rotated.y * surface.rect.height,
      };
      if (surface.clip && !contains(surface.clip, screen)) return;
      return { ...world(screen), pressure: point.pressure };
    },
  };
}
export function segments(stroke: InkStroke, geometry: InkGeometry): InkPoint[][] {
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
export function inkPath(points: InkPoint[], width = 3, complete = true): Path2D {
  const path = new Path2D();
  if (!points.length) return path;
  const outline = getStroke(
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
export function inkBounds(strokes: InkStroke[], geometry: InkGeometry): Rect | undefined {
  const points = strokes.flatMap((stroke) => segments(stroke, geometry).flat());
  if (!points.length) return;
  const r = bounds(points);
  return { x: r.x - 8, y: r.y - 8, width: Math.max(16, r.width + 16), height: Math.max(16, r.height + 16) };
}
