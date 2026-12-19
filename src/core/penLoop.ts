import { distanceToSegment, freezeStroke, type InkGeometry } from './ink';
import { bounds, distance, inPolygon } from './geometry';
import type { InkStroke, InkAnchor, Point } from './types';

// 再次按下后允许笔尖轻微抖动，离开该范围就只当作新笔画。
export const HOLD_RADIUS = 7;
export const HOLD_DELAY = 130;
export const HOLD_TRANSITION = 170;
export const PULL_DISTANCE = 16;

// 以包围盒归一化后检查环绕角和面积，长椭圆与圆形适用同一阈值。
export function closePenLoop(samples: Point[]): Point[] | undefined {
  const points: Point[] = [];
  for (const p of samples) {
    if (!points.length || distance(points.at(-1)!, p) >= 1.5) points.push(p);
  }
  if (points.length < 5) return;
  const box = bounds(points);
  if (box.width < 23 || box.height < 17) return;
  const relative = points.map((p) => ({
    x: (p.x - box.x) / box.width - 0.5,
    y: (p.y - box.y) / box.height - 0.5,
  }));
  let angle = 0,
    area = 0,
    length = 0;
  for (let i = 0; i < points.length; i++) {
    const a = relative[i],
      b = relative[(i + 1) % points.length];
    const cross = a.x * b.y - a.y * b.x;
    area += cross;
    if (i + 1 < points.length) {
      angle += Math.atan2(cross, a.x * b.x + a.y * b.y);
      length += distance(a, b);
    }
  }
  const first = points[0],
    last = points.at(-1)!;
  if (
    Math.abs(angle) < Math.PI * 1.32 ||
    Math.abs(angle) > Math.PI * 2.7 ||
    Math.abs(area) < 0.66 ||
    length > 5.7 ||
    distance(relative[0], relative.at(-1)!) > 0.89
  )
    return;
  // 沿末端和起点的切线补齐缺口，避免斜切掉圈内的字。
  const gap = distance(first, last);
  if (gap > 5 && Math.abs(angle) < 2 * Math.PI) {
    const tangent = (end: Point, other: Point) => {
      const d = (gap * 0.36) / Math.max(1, distance(end, other));
      return { x: end.x + (end.x - other.x) * d, y: end.y + (end.y - other.y) * d };
    };
    const a = tangent(
      last,
      points
        .slice()
        .reverse()
        .find((p) => distance(last, p) > 10) ?? points.at(-2)!,
    );
    const b = tangent(first, points.find((p) => distance(first, p) > 10) ?? points[1]);
    for (let i = 1; i < 12; i++) {
      const t = i / 12,
        u = 1 - t;
      const at = (k: 'x' | 'y') =>
        u ** 3 * last[k] + 3 * u * u * t * a[k] + 3 * u * t * t * b[k] + t ** 3 * first[k];
      points.push({ x: at('x'), y: at('y') });
    }
  }
  points.push(first);
  return points;
}

// 只在第二次按住时检查已提交的笔迹。使用当前视图的投影，滚动或缩放后依然能命中。
export function findPressedLoop(
  ink: InkStroke[],
  geometry: InkGeometry,
  anchor: InkAnchor | undefined,
  point: Point,
  zoom: number,
) {
  const down = geometry.sample(point, 1);
  for (let i = ink.length - 1; i >= 0; i--) {
    const stroke = ink[i];
    const source = stroke.anchor;
    if (stroke.points.length < 5 || source?.sourceId !== anchor?.sourceId || source?.kind !== anchor?.kind)
      continue;
    if (source?.kind === 'page' && anchor?.kind === 'page' && source.pageIndex !== anchor.pageIndex) continue;
    if (source?.kind === 'text' && anchor?.kind === 'text' && source.turnId !== anchor.turnId) continue;
    const body = freezeStroke(stroke, geometry);
    if (!body) continue;
    const box = bounds(body.points);
    const radius = 12 / zoom + stroke.width / 2;
    if (
      down.x < box.x - radius ||
      down.y < box.y - radius ||
      down.x > box.x + box.width + radius ||
      down.y > box.y + box.height + radius
    )
      continue;
    const polygon = closePenLoop(
      body.points.map((p) => ({ x: point.x + (p.x - down.x) * zoom, y: point.y + (p.y - down.y) * zoom })),
    );
    if (!polygon) continue;
    if (
      polygon.some((p, k) => k > 0 && distanceToSegment(point, polygon[k - 1], p) <= radius * zoom) ||
      (i === ink.length - 1 && inPolygon(point, polygon))
    )
      return { id: stroke.id, polygon };
  }
}
