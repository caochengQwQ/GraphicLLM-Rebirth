import {
  MAX_LABEL_OFFSET_RATIO,
  type EdgeLabelPlacement,
  type EdgePort,
  type EdgeSide,
  type Point,
  type Rect,
} from './types';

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

export type EdgeDirection = EdgeDir | EdgeSide | Point;

export function edgeSideNormal(side: EdgeSide): Point {
  switch (side) {
    case 'left':
      return { x: -1, y: 0 };
    case 'right':
      return { x: 1, y: 0 };
    case 'top':
      return { x: 0, y: -1 };
    case 'bottom':
      return { x: 0, y: 1 };
  }
}

export function edgePortPoint(rect: Rect, { side, offset }: EdgePort, outset = 2): Point {
  const { x, y, width, height } = rect;
  switch (side) {
    case 'left':
      return { x: x - outset, y: y + height * offset };
    case 'right':
      return { x: x + width + outset, y: y + height * offset };
    case 'top':
      return { x: x + width * offset, y: y - outset };
    case 'bottom':
      return { x: x + width * offset, y: y + height + outset };
  }
}

const allSides: readonly EdgeSide[] = ['left', 'right', 'top', 'bottom'];

export function projectPointToNodeEdge(
  rect: Rect,
  point: Point,
  allowedSides: readonly EdgeSide[] = allSides,
): EdgePort {
  let nearest: EdgePort | undefined;
  let best = Infinity;
  for (const side of allowedSides.length ? allowedSides : allSides) {
    const vertical = side === 'left' || side === 'right';
    const length = vertical ? rect.height : rect.width;
    const along = vertical ? point.y - rect.y : point.x - rect.x;
    const offset = length ? Math.max(0, Math.min(1, along / length)) : 0.5;
    const gap = distance(point, edgePortPoint(rect, { side, offset }, 0));
    if (!nearest || gap < best) {
      best = gap;
      nearest = { side, offset: Math.max(0.04, Math.min(0.96, offset)) };
    }
  }
  return nearest!;
}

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

export function chooseSelectionSide(sel: Rect, toward: Point): EdgeSide {
  const cx = sel.x + sel.width / 2;
  const cy = sel.y + sel.height / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  // 目标在左右两侧时按实际距离判断，避免扁平高亮放大纵向偏差。
  const outsideX = Math.abs(dx) > sel.width / 2;
  const outsideY = Math.abs(dy) > sel.height / 2;
  if (outsideY && (!outsideX || Math.abs(dy) > Math.abs(dx) * 1.5)) {
    return dy >= 0 ? 'bottom' : 'top';
  }
  return dx >= 0 ? 'right' : 'left';
}

// 在实际高亮轮廓上取端点。多行文字的外接框可能落在行间空白，套索也未必填满外接框。
export function selectionPortPoint(rect: Rect, port: EdgePort, lines: Rect[], polygon?: Point[]): Point {
  const aim = edgePortPoint(rect, port, 0);
  const horizontal = port.side === 'left' || port.side === 'right';
  const axis = horizontal ? 'y' : 'x';
  const candidates: Point[] = [];
  if (polygon?.length) {
    // 和端点所在的水平线或垂直线相交，取靠近出线侧的交点。
    polygon.forEach((p, i) => {
      const q = polygon[(i + 1) % polygon.length];
      const length = q[axis] - p[axis];
      if (!length) return;
      const t = (aim[axis] - p[axis]) / length;
      if (t >= 0 && t <= 1) candidates.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) });
    });
  } else {
    for (const line of lines) {
      const pt = edgePortPoint(line, port, 0);
      pt[axis] = Math.max(
        line[axis],
        Math.min(aim[axis], line[axis] + (horizontal ? line.height : line.width)),
      );
      candidates.push(pt);
    }
  }
  const nearest = candidates.reduce<Point | undefined>(
    (best, pt) => (!best || distance(aim, pt) < distance(aim, best) ? pt : best),
    undefined,
  );
  return nearest
    ? {
        x: Math.max(rect.x, Math.min(rect.x + rect.width, nearest.x)),
        y: Math.max(rect.y, Math.min(rect.y + rect.height, nearest.y)),
      }
    : aim;
}

const normal = (dir: EdgeDirection) =>
  typeof dir === 'number' ? { x: dir, y: 0 } : typeof dir === 'string' ? edgeSideNormal(dir) : dir;
const along = (p: Point, n: Point, length: number): Point => ({
  x: p.x + n.x * length,
  y: p.y + n.y * length,
});
const parallelThreshold = 1 - 1e-6;
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const delta = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y });

function normals(from: Point, to: Point, fromDir?: EdgeDirection, toDir?: EdgeDirection) {
  const a = normal(fromDir ?? (from.x <= to.x ? 1 : -1));
  const b = toDir === undefined ? { x: -a.x, y: -a.y } : normal(toDir);
  return [a, b];
}

export function curveControls(
  from: Point,
  to: Point,
  fromDir?: EdgeDirection,
  toDir?: EdgeDirection,
): [Point, Point] {
  const [a, b] = normals(from, to, fromDir, toDir);
  const span = delta(from, to);
  // 在起点法向和切向构成的局部坐标系内处理平行边。
  const dx = dot(span, a);
  const dy = Math.abs(span.x * a.y - span.y * a.x);
  if (dot(a, b) > parallelThreshold) {
    const reach = Math.max(56, Math.min(120, dy * 0.25 + 48));
    // 左右自动端点保留原有的外侧绕行，顶底端点限制远距离纵向伸长。
    const limit = a.y === 0 ? Infinity : 180;
    return [
      along(from, a, Math.min(limit, reach + Math.max(0, dx))),
      along(to, b, Math.min(limit, reach + Math.max(0, -dx))),
    ];
  }
  if (dot(a, b) < -parallelThreshold) {
    // 窄缝内落差很大时让切线逐渐转向连线方向，避免零间距或轻微交叠时突然折返。
    if (Math.abs(dx) < 48 && dy > 72) {
      const tilt = (1 - Math.abs(dx) / 48) * Math.min(1, (dy - 72) / 96);
      const tangent = { x: a.x * dx, y: a.y * dx };
      const offset = {
        x: tangent.x / 2 + ((span.x - tangent.x) * tilt) / 3,
        y: tangent.y / 2 + ((span.y - tangent.y) * tilt) / 3,
      };
      return [along(from, offset, 1), along(to, offset, -1)];
    }
    const bend =
      dx > 0
        ? Math.min(180, dx * 0.5, Math.max(65, dx * 0.45))
        : dx === 0
          ? 12
          : Math.max(48, Math.min(120, dy * 0.25 + Math.abs(dx) * 0.25 + 40));
    return [along(from, a, bend), along(to, b, bend)];
  }
  const reach = Math.min(180, distance(from, to) * 0.4);
  const limit = (gap: number) => (gap > 0 ? Math.min(reach, gap) : reach);
  return [along(from, a, limit(dx)), along(to, b, limit(-dot(span, b)))];
}

type Cubic = [control1: Point, control2: Point, end: Point];

/**
 * Compute an automatic detour waypoint when a custom anchor points away from the other endpoint,
 * preventing the cubic curve from cutting across the node bodies.
 */
export function autoDetourRoute(
  from: Point,
  to: Point,
  fromDir: EdgeDirection,
  toDir: EdgeDirection,
  fromRect?: Rect,
  toRect?: Rect,
): Point | undefined {
  if (!fromRect || !toRect) return undefined;
  const [a, b] = normals(from, to, fromDir, toDir);
  const span = delta(from, to);
  const fromAway = dot(span, a) < -1;
  const toAway = dot(span, b) > 1;
  if (!fromAway && !toAway) return undefined;
  const pad = 44;
  const minX = Math.min(fromRect.x, toRect.x);
  const maxX = Math.max(fromRect.x + fromRect.width, toRect.x + toRect.width);
  const minY = Math.min(fromRect.y, toRect.y);
  const maxY = Math.max(fromRect.y + fromRect.height, toRect.y + toRect.height);
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;
  const mostlyVertical = Math.abs(a.y) + Math.abs(b.y) > Math.abs(a.x) + Math.abs(b.x);
  if (mostlyVertical) {
    const leftX = minX - pad;
    const rightX = maxX + pad;
    const x = Math.abs(midX - leftX) <= Math.abs(midX - rightX) ? leftX : rightX;
    const y =
      toAway && !fromAway && b.y !== 0
        ? b.y > 0
          ? toRect.y + toRect.height + pad
          : toRect.y - pad
        : fromAway && !toAway && a.y !== 0
          ? a.y > 0
            ? fromRect.y + fromRect.height + pad
            : fromRect.y - pad
          : midY;
    return { x, y };
  }
  const topY = minY - pad;
  const bottomY = maxY + pad;
  const y = Math.abs(midY - topY) <= Math.abs(midY - bottomY) ? topY : bottomY;
  const x =
    toAway && !fromAway && b.x !== 0
      ? b.x > 0
        ? toRect.x + toRect.width + pad
        : toRect.x - pad
      : fromAway && !toAway && a.x !== 0
        ? a.x > 0
          ? fromRect.x + fromRect.width + pad
          : fromRect.x - pad
        : midX;
  return { x, y };
}

export type CurveRoute = Point | Point[];

export function curveSegments(
  from: Point,
  to: Point,
  route?: CurveRoute,
  fromDir?: EdgeDirection,
  toDir?: EdgeDirection,
): Cubic[] {
  const [a, b] = normals(from, to, fromDir, toDir);
  const span = delta(from, to);
  const length = distance(from, to);
  let waypoints: Point[] = Array.isArray(route) ? route : route ? [route] : [];
  // 两端沿同一直线向外时，单段曲线会原路折返，沿切向绕开。
  if (
    !waypoints.length &&
    length &&
    Math.abs(dot(a, b)) > parallelThreshold &&
    Math.abs(span.x * a.y - span.y * a.x) < 1 &&
    (dot(a, b) > 0 || dot(span, a) < 0)
  ) {
    const mid = along(from, span, 0.5);
    waypoints = [along(mid, { x: -a.y, y: a.x }, Math.min(120, length * 0.4))];
  }
  if (!waypoints.length) return [[...curveControls(from, to, a, b), to]];
  if (waypoints.length === 1) {
    const wp = waypoints[0];
    const first = distance(from, wp);
    const last = distance(wp, to);
    if (!first || !last) return [[...curveControls(from, to, a, b), to]];
    const tangent = length ? { x: span.x / length, y: span.y / length } : { x: -a.y, y: a.x };
    const reach = Math.min(120, first * 0.3, last * 0.3);
    return [
      [along(from, a, Math.min(180, first * 0.4)), along(wp, tangent, -reach), wp],
      [along(wp, tangent, reach), along(to, b, Math.min(180, last * 0.4)), to],
    ];
  }
  // 多控制点：Catmull-Rom 切向连续多段三次贝塞尔曲线。
  const pts = [from, ...waypoints, to];
  const tangents: Point[] = pts.map((_, i) => {
    if (i === 0) return a;
    if (i === pts.length - 1) return b;
    const d = delta(pts[i - 1], pts[i + 1]);
    const len = distance(pts[i - 1], pts[i + 1]);
    return len ? { x: d.x / len, y: d.y / len } : { x: 1, y: 0 };
  });
  const segs: Cubic[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const segLen = distance(p0, p1);
    const r0 =
      i === 0 ? Math.min(180, segLen * 0.4) : Math.min(120, segLen * 0.3, distance(pts[i - 1], p0) * 0.3);
    const r1 =
      i === pts.length - 2
        ? Math.min(180, segLen * 0.4)
        : Math.min(120, segLen * 0.3, distance(p1, pts[i + 2]) * 0.3);
    const c1 = along(p0, tangents[i], r0);
    const c2 = i === pts.length - 2 ? along(p1, b, r1) : along(p1, tangents[i + 1], -r1);
    segs.push([c1, c2, p1]);
  }
  return segs;
}

export function curveMidpoint(from: Point, to: Point, fromDir?: EdgeDirection, toDir?: EdgeDirection): Point {
  const segments = curveSegments(from, to, undefined, fromDir, toDir);
  const [c1, c2, end] = segments[0];
  if (segments.length > 1) return end;
  return {
    x: (from.x + 3 * c1.x + 3 * c2.x + to.x) / 8,
    y: (from.y + 3 * c1.y + 3 * c2.y + to.y) / 8,
  };
}

export function curvePointAt(
  from: Point,
  to: Point,
  t: number,
  route?: CurveRoute,
  fromDir?: EdgeDirection,
  toDir?: EdgeDirection,
): Point {
  return pointOnSegments(from, curveSegments(from, to, route, fromDir, toDir), t);
}

function pointOnSegments(from: Point, segments: Cubic[], t: number) {
  const clamped = Math.max(0, Math.min(1, t));
  const segCount = segments.length;
  const scaled = clamped * segCount;
  const idx = Math.min(segCount - 1, Math.floor(scaled));
  const u = scaled - idx;
  const p0 = idx === 0 ? from : segments[idx - 1][2];
  const [c1, c2, p3] = segments[idx];
  const inv = 1 - u;
  return {
    x: inv ** 3 * p0.x + 3 * inv ** 2 * u * c1.x + 3 * inv * u ** 2 * c2.x + u ** 3 * p3.x,
    y: inv ** 3 * p0.y + 3 * inv ** 2 * u * c1.y + 3 * inv * u ** 2 * c2.y + u ** 3 * p3.y,
  };
}

export function nearestCurveT(
  from: Point,
  to: Point,
  target: Point,
  route?: CurveRoute,
  fromDir?: EdgeDirection,
  toDir?: EdgeDirection,
): number {
  return projectCurve(from, curveSegments(from, to, route, fromDir, toDir), target);
}

// 各段分别采样，再细化最近处。保留首尾候选，短曲线段也能贴近落点。
function projectCurve(from: Point, segments: Cubic[], target: Point) {
  const steps = 20 * segments.length;
  let bestT = 0;
  let bestDist = Infinity;
  const sample = (t: number) => {
    const p = pointOnSegments(from, segments, t);
    const d = (p.x - target.x) ** 2 + (p.y - target.y) ** 2;
    if (d < bestDist) {
      bestDist = d;
      bestT = t;
    }
  };
  for (let i = 0; i <= steps; i++) sample(i / steps);
  for (let i = 1; i <= 12; i++) {
    const center = bestT;
    const step = 1 / (steps * 2 ** i);
    sample(Math.max(0, center - step));
    sample(Math.min(1, center + step));
  }
  return bestT;
}

// 每段曲线单独采样后累计长度。拖动、显示和导出共用画布坐标，字号和视口缩放不参与定位。
export function edgeLabelLayout(from: Point, segments: Cubic[]) {
  const steps = 32 * segments.length;
  const lengths = new Float64Array(steps + 1);
  let previous = from;
  for (let i = 1; i <= steps; i++) {
    const point = pointOnSegments(from, segments, i / steps);
    lengths[i] = lengths[i - 1] + distance(previous, point);
    previous = point;
  }
  const length = lengths[steps];

  function atProgress(progress: number) {
    if (!length || progress <= 0) return from;
    if (progress >= 1) return segments[segments.length - 1][2];
    const desired = progress * length;
    let low = 0,
      high = steps;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (lengths[mid] < desired) low = mid;
      else high = mid;
    }
    const fraction = (desired - lengths[low]) / (lengths[high] - lengths[low]);
    return pointOnSegments(from, segments, (low + fraction) / steps);
  }

  function place(target: Point) {
    const t = projectCurve(from, segments, target);
    const anchor = pointOnSegments(from, segments, t);
    const i = Math.min(steps - 1, Math.floor(t * steps));
    const arc = lengths[i] + (t * steps - i) * (lengths[i + 1] - lengths[i]);
    const progress = length ? arc / length : 0;
    const d = delta(anchor, target);
    const divisor = Math.max(length, distance(anchor, target) / MAX_LABEL_OFFSET_RATIO) || 1;
    const offset = { x: d.x / divisor, y: d.y / divisor };
    return { labelPosition: { progress, offset }, labelT: undefined, labelOffset: undefined };
  }

  function position(placement: EdgeLabelPlacement, waypoint?: Point, lineLabel?: Point) {
    if (placement.labelPosition) {
      const { progress, offset } = placement.labelPosition;
      return along(atProgress(progress), offset, length);
    }
    // 旧文件以原来 100% 时的位置为基准。下次拖动自动改存相对位置。
    if (placement.labelT !== undefined) {
      const anchor = pointOnSegments(from, segments, placement.labelT);
      const offset = placement.labelOffset;
      if (!offset) return { x: anchor.x, y: anchor.y - length * 0.065 };
      const size = Math.hypot(offset.x, offset.y);
      return along(anchor, offset, size ? Math.min(1, (length * MAX_LABEL_OFFSET_RATIO) / size) : 0);
    }
    if (waypoint) {
      const below =
        lineLabel &&
        Math.abs(waypoint.x - lineLabel.x) < length * 0.4 &&
        Math.abs(waypoint.y - lineLabel.y) < length * 0.15;
      return { x: waypoint.x, y: waypoint.y + (below ? 1 : -1) * length * 0.085 };
    }
    const mid = atProgress(0.5);
    return { x: mid.x, y: mid.y - length * 0.065 };
  }
  return { length, place, position };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function curve(
  from: Point,
  to: Point,
  route?: CurveRoute,
  fromDir?: EdgeDirection,
  toDir?: EdgeDirection,
): string {
  return (
    `M ${from.x} ${from.y}` +
    curveSegments(from, to, route, fromDir, toDir)
      .map(([c1, c2, end]) => ` C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`)
      .join('')
  );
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
