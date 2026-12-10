import { getStroke } from 'perfect-freehand';
import { bounds, contains, distance, inPolygon, rotatePoint } from './geometry';
import type { Canvas, InkPoint, InkStroke, Point, Rect } from './types';

export interface InkGeometry {
  sample: (point: Point, pressure: number) => InkPoint;
  project: (point: InkPoint, stroke?: InkStroke) => InkPoint | undefined;
  world: (point: Point) => Point;
  anchor: (stroke: InkStroke) => InkStroke;
}

function rotateVector(point: Point, rotation: number): Point {
  const moved = rotatePoint(point, rotation);
  const origin = rotatePoint({ x: 0, y: 0 }, rotation);
  return { x: moved.x - origin.x, y: moved.y - origin.y };
}

/** Capture layout once per gesture or frame. */
export function inkGeometry(root: HTMLElement, canvas: Canvas): InkGeometry {
  const frame = root.getBoundingClientRect();
  const v = canvas.view.viewport;
  const surfaces = [...root.querySelectorAll<HTMLElement>('[data-source-surface]')]
    .flatMap((element) => {
      const id = element.dataset.sourceSurface;
      const rect = element.getBoundingClientRect();
      if (!id || !rect.width || !rect.height) return [];
      const { pageIndex, turnId, inkScale } = element.dataset;
      const rotation = Number(element.dataset.rotation ?? 0);
      const width = rotation % 180 ? rect.height : rect.width;
      return [
        {
          id,
          turnId,
          page: pageIndex === undefined ? undefined : Number(pageIndex),
          rotation,
          rect,
          unit: (width / element.offsetWidth) * Number(inkScale ?? 1),
          clip: element.closest('.node-scroll,.pdf-scroll')?.getBoundingClientRect(),
          z: Number(getComputedStyle(element.closest('.node-window') ?? element).zIndex) || 0,
        },
      ];
    })
    .sort((a, b) => b.z - a.z);
  const key = (id: string, page?: number, turnId?: string) => JSON.stringify([id, page, turnId]);
  const byId = new Map(surfaces.map((surface) => [key(surface.id, surface.page, surface.turnId), surface]));
  const world = (p: Point) => ({ x: (p.x - frame.x - v.x) / v.zoom, y: (p.y - frame.y - v.y) / v.zoom });
  const client = (p: Point) => ({ x: frame.x + v.x + p.x * v.zoom, y: frame.y + v.y + p.y * v.zoom });
  return {
    world,
    sample(p, pressure) {
      return { ...world(p), pressure: Math.max(0.08, Math.min(1, pressure || 0.5)) };
    },
    anchor(stroke) {
      const first = stroke.points[0];
      if (!first) return stroke;
      const start = client(first);
      const surface = surfaces.find((s) => contains(s.rect, start) && (!s.clip || contains(s.clip, start)));
      if (
        !surface ||
        stroke.points.some((point) => {
          const screen = client(point);
          return !contains(surface.rect, screen) || (surface.clip && !contains(surface.clip, screen));
        })
      )
        return stroke;
      const { rect, id, page, rotation, unit, turnId } = surface;
      const anchor =
        page === undefined
          ? {
              kind: 'text' as const,
              sourceId: id,
              turnId,
              blockIndex: 0,
              charStart: 0,
              charEnd: 0,
              offsetPx: { x: (start.x - rect.x) / unit, y: (start.y - rect.y) / unit },
            }
          : {
              kind: 'page' as const,
              sourceId: id,
              pageIndex: page,
              point: rotatePoint(
                {
                  x: (start.x - rect.x) / rect.width,
                  y: (start.y - rect.y) / rect.height,
                },
                -rotation,
              ),
            };
      const points = stroke.points.map((p) => {
        const screen = client(p);
        return {
          ...rotateVector({ x: (screen.x - start.x) / unit, y: (screen.y - start.y) / unit }, -rotation),
          pressure: p.pressure,
        };
      });
      return { ...stroke, anchor, points };
    },
    project(point, stroke) {
      const anchor = stroke?.anchor;
      if (!anchor) return point;
      const surface = byId.get(
        anchor.kind === 'page'
          ? key(anchor.sourceId, anchor.pageIndex)
          : key(anchor.sourceId, undefined, anchor.turnId),
      );
      if (!surface) return;
      const { rect, rotation, unit, clip } = surface;
      const offset = rotateVector(point, rotation);
      const origin = anchor.kind === 'page' ? rotatePoint(anchor.point, rotation) : undefined;
      const screen = origin
        ? {
            x: rect.x + origin.x * rect.width + offset.x * unit,
            y: rect.y + origin.y * rect.height + offset.y * unit,
          }
        : {
            x: rect.x + (point.x + (anchor.kind === 'text' ? anchor.offsetPx.x : 0)) * unit,
            y: rect.y + (point.y + (anchor.kind === 'text' ? anchor.offsetPx.y : 0)) * unit,
          };
      if (clip && !contains(clip, screen)) return;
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
