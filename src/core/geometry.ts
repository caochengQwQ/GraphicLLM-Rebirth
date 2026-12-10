import type { Point, Rect } from './types';

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export function bounds(points: Point[]): Rect {
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 };
  let { x: left, y: top } = points[0];
  let right = left;
  let bottom = top;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function clampUnitRect(rect: Rect): Rect {
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const x = clamp(rect.x);
  const y = clamp(rect.y);
  return { x, y, width: clamp(rect.x + rect.width) - x, height: clamp(rect.y + rect.height) - y };
}
export const contains = (rect: Rect, point: Point) =>
  point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
export function inPolygon(point: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}

export function rotatePoint(point: Point, rotation: number): Point {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: 1 - point.y, y: point.x };
    case 180:
      return { x: 1 - point.x, y: 1 - point.y };
    case 270:
      return { x: point.y, y: 1 - point.x };
    default:
      return point;
  }
}
export function rotateRect(rect: Rect, rotation: number): Rect {
  return bounds(
    [
      rect,
      { x: rect.x + rect.width, y: rect.y },
      { x: rect.x + rect.width, y: rect.y + rect.height },
      { x: rect.x, y: rect.y + rect.height },
    ].map((p) => rotatePoint(p, rotation)),
  );
}
export function curve(from: Point, to: Point, route?: Point): string {
  if (route) return `M ${from.x} ${from.y} Q ${route.x} ${route.y} ${to.x} ${to.y}`;
  const bend = Math.max(65, Math.abs(to.x - from.x) * 0.45);
  const direction = from.x <= to.x ? 1 : -1;
  return `M ${from.x} ${from.y} C ${from.x + bend * direction} ${from.y}, ${to.x - bend * direction} ${to.y}, ${to.x} ${to.y}`;
}
export const pathD = (points: Point[]) => points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');

export type RecognizedGesture =
  { kind: 'enclosure'; polygon: Point[] } | { kind: 'arrow'; from: Point; to: Point } | { kind: 'ink' };

/** Conservative single-stroke recognizer: a closed enclosure or shaft + backtracking arrowhead. */
export function recognizeGesture(points: Point[]): RecognizedGesture {
  if (points.length < 5) return { kind: 'ink' };
  const box = bounds(points),
    diagonal = Math.hypot(box.width, box.height);
  const length = points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]), 0);
  if (
    box.width > 25 &&
    box.height > 20 &&
    distance(points[0], points.at(-1)!) < Math.min(34, diagonal * 0.2) &&
    length > diagonal * 2 &&
    length < diagonal * 5
  ) {
    return { kind: 'enclosure', polygon: points };
  }
  const start = points[0];
  let tipIndex = 0;
  points.forEach((p, i) => {
    if (distance(p, start) > distance(points[tipIndex], start)) tipIndex = i;
  });
  const tip = points[tipIndex],
    shaftLength = distance(start, tip);
  if (shaftLength < 65 || tipIndex < 2 || tipIndex >= points.length - 2) return { kind: 'ink' };
  const shaft = points.slice(0, tipIndex + 1);
  const straightLength = shaft.slice(1).reduce((sum, p, i) => sum + distance(p, shaft[i]), 0);
  const tail = points.slice(tipIndex + 1);
  const ux = (tip.x - start.x) / shaftLength,
    uy = (tip.y - start.y) / shaftLength;
  const projections = tail.map((p) => ({
    back: (tip.x - p.x) * ux + (tip.y - p.y) * uy,
    side: (p.x - tip.x) * -uy + (p.y - tip.y) * ux,
  }));
  const head = projections.some((p) => p.back > 8 && p.back < shaftLength * 0.45 && Math.abs(p.side) > 5);
  if (
    head &&
    straightLength / shaftLength < 1.25 &&
    length < shaftLength * 2.5 &&
    projections.every((p) => p.back > -10 && p.back < shaftLength * 0.55)
  ) {
    return { kind: 'arrow', from: start, to: tip };
  }
  return { kind: 'ink' };
}
