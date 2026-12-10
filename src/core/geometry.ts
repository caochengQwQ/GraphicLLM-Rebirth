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

export function edgeAnchor(node: Rect, body: Rect, highlight: Rect, right: boolean) {
  const bottom = body.y + body.height;
  return {
    x: right ? node.x + node.width + 2 : node.x - 2,
    y: Math.max(body.y, Math.min(bottom, highlight.y + highlight.height / 2)),
    clipped: highlight.y + highlight.height <= body.y || highlight.y >= bottom,
  };
}

export function selectionToolbarPosition(
  first: Rect,
  last: Rect,
  toolbar: Rect,
  stage: Rect,
): Point | undefined {
  const gap = 8;
  const above = first.y - gap - toolbar.height;
  const below = last.y + last.height + gap;
  const y = above >= stage.y ? above : below;
  if (y + toolbar.height > stage.y + stage.height) return;
  return {
    x: Math.max(stage.x, Math.min(first.x, stage.x + stage.width - toolbar.width)),
    y,
  };
}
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
export type EdgeDir = -1 | 1;

export function chooseEdgeSides(
  from: Rect,
  to: Rect,
  fromDock?: 'left' | 'right',
  toDock?: 'left' | 'right',
): { fromRight: boolean; toRight: boolean } {
  const overlap = from.x < to.x + to.width && to.x < from.x + from.width;
  if (fromDock) {
    const fromRight = fromDock === 'left';
    const toRight = toDock
      ? toDock === 'left'
      : overlap
        ? fromRight
        : to.x + to.width / 2 < from.x + from.width / 2;
    return { fromRight, toRight };
  }
  if (toDock) {
    const toRight = toDock === 'left';
    const fromRight = overlap ? toRight : from.x + from.width / 2 < to.x + to.width / 2;
    return { fromRight, toRight };
  }
  if (overlap) {
    const right = to.x + to.width / 2 >= from.x + from.width / 2;
    return { fromRight: right, toRight: right };
  }
  const fromRight = from.x + from.width <= to.x;
  return { fromRight, toRight: !fromRight };
}

export function curveControls(from: Point, to: Point, fromDir?: EdgeDir, toDir?: EdgeDir): [Point, Point] {
  const d1: EdgeDir = fromDir ?? (from.x <= to.x ? 1 : -1);
  const d2: EdgeDir = toDir ?? (d1 === 1 ? -1 : 1);
  if (d1 === d2) {
    const outerX = d1 > 0 ? Math.max(from.x, to.x) : Math.min(from.x, to.x);
    const reach = Math.max(56, Math.min(120, Math.abs(to.y - from.y) * 0.25 + 48));
    const cx = outerX + reach * d1;
    return [
      { x: cx, y: from.y },
      { x: cx, y: to.y },
    ];
  }
  const dx = (to.x - from.x) * d1;
  const bend =
    dx > 0
      ? Math.min(180, Math.max(8, Math.min(dx * 0.5, Math.max(65, dx * 0.45))))
      : dx === 0
        ? 12
        : Math.max(48, Math.min(120, Math.abs(to.y - from.y) * 0.25 + Math.abs(dx) * 0.25 + 40));
  return [
    { x: from.x + bend * d1, y: from.y },
    { x: to.x + bend * d2, y: to.y },
  ];
}

export function curveMidpoint(from: Point, to: Point, fromDir?: EdgeDir, toDir?: EdgeDir): Point {
  const [c1, c2] = curveControls(from, to, fromDir, toDir);
  return {
    x: (from.x + 3 * c1.x + 3 * c2.x + to.x) / 8,
    y: (from.y + 3 * c1.y + 3 * c2.y + to.y) / 8,
  };
}

export function curve(
  from: Point,
  to: Point,
  route?: Point,
  fromDir?: EdgeDir,
  toDir?: EdgeDir,
): string {
  if (route) return `M ${from.x} ${from.y} Q ${route.x} ${route.y} ${to.x} ${to.y}`;
  const [c1, c2] = curveControls(from, to, fromDir, toDir);
  return `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`;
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

export const ARROW_HEAD_DELAY_MS = 600;
export const ENCLOSURE_PAUSE_MS = 220;

const strokeLength = (points: Point[]) =>
  points.slice(1).reduce((sum, point, index) => sum + distance(point, points[index]), 0);

export function isArrowShaft(points: Point[]) {
  const start = points[0];
  const end = points.at(-1);
  if (!start || !end) return false;
  const length = distance(start, end);
  return length >= 65 && strokeLength(points) < length * 1.25;
}

export function recognizeTwoStrokeArrow(shaft: Point[], head: Point[], elapsed: number): RecognizedGesture {
  const from = shaft[0];
  const to = shaft.at(-1);
  const left = head[0];
  const right = head.at(-1);
  if (
    elapsed > ARROW_HEAD_DELAY_MS ||
    !from ||
    !to ||
    !left ||
    !right ||
    head.length < 3 ||
    !isArrowShaft(shaft)
  )
    return { kind: 'ink' };
  const length = distance(from, to);
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;
  const back = (p: Point) => (to.x - p.x) * ux + (to.y - p.y) * uy;
  const side = (p: Point) => (p.x - to.x) * -uy + (p.y - to.y) * ux;
  const tip = head.reduce((best, point) => (distance(point, to) < distance(best, to) ? point : best), left);
  const wing = (p: Point) =>
    back(p) > 7 && back(p) < Math.min(65, length * 0.5) && Math.abs(side(p)) > 5 && distance(to, p) < 75;
  if (
    tip !== left &&
    tip !== right &&
    distance(tip, to) < 14 &&
    wing(left) &&
    wing(right) &&
    side(left) * side(right) < 0 &&
    strokeLength(head) < 1.4 * (distance(left, tip) + distance(tip, right))
  )
    return { kind: 'arrow', from, to };
  return { kind: 'ink' };
}
