import { describe, expect, it } from 'vitest';
import {
  autoDetourRoute,
  curve,
  curveControls,
  curveMidpoint,
  curveSegments,
  edgePortPoint,
  edgeSideNormal,
  projectPointToNodeEdge,
} from '../../src/core/geometry';
import type { EdgeSide, Point } from '../../src/core/types';
import { validateRecords } from '../../src/services/workspaceRecords';
import { readingWorkspace } from '../fixtures/reading';

const rect = { x: 20, y: 30, width: 400, height: 200 };
const sides: [EdgeSide, Point, Point][] = [
  ['left', { x: -1, y: 0 }, { x: 18, y: 80 }],
  ['right', { x: 1, y: 0 }, { x: 422, y: 80 }],
  ['top', { x: 0, y: -1 }, { x: 120, y: 28 }],
  ['bottom', { x: 0, y: 1 }, { x: 120, y: 232 }],
];

describe('节点四边端点', () => {
  it.each(sides)('%s 边坐标、外法向和投影一致', (side, normal, point) => {
    const port = { side, offset: 0.25 };
    expect(edgeSideNormal(side)).toEqual(normal);
    expect(edgePortPoint(rect, port)).toEqual(point);
    expect(edgePortPoint(rect, port, 0)).toEqual({ x: point.x - normal.x * 2, y: point.y - normal.y * 2 });
    expect(projectPointToNodeEdge(rect, point)).toEqual(port);
    expect(projectPointToNodeEdge(rect, edgePortPoint(rect, port, -12))).toEqual(port);
  });

  it('停靠时只投影到允许的边，并避开圆角', () => {
    expect(projectPointToNodeEdge(rect, { x: 20, y: 0 }, ['right'])).toEqual({ side: 'right', offset: 0.04 });
    expect(projectPointToNodeEdge(rect, { x: 520, y: 260 }, ['left'])).toEqual({
      side: 'left',
      offset: 0.96,
    });
    expect(projectPointToNodeEdge(rect, { x: 418, y: 40 }, ['top', 'bottom'])).toEqual({
      side: 'top',
      offset: 0.96,
    });
  });

  const start = { x: 50, y: 70 };
  const end = { x: 270, y: 510 };
  it.each(sides)('从 %s 边接到任意边时，两端控制点沿外法向', (side, n) => {
    for (const [other, m] of sides) {
      const [a, b] = curveControls(start, end, side, other);
      for (const [p, c, dir] of [
        [start, a, n],
        [end, b, m],
      ]) {
        expect((c.x - p.x) * dir.x + (c.y - p.y) * dir.y).toBeGreaterThan(0);
        expect((c.x - p.x) * dir.y - (c.y - p.y) * dir.x).toBeCloseTo(0);
      }
      expect(curve(start, end, undefined, n, m)).toBe(`M 50 70 C ${a.x} ${a.y}, ${b.x} ${b.y}, 270 510`);
      expect(curveMidpoint(start, end, n, m)).toEqual({
        x: (320 + 3 * (a.x + b.x)) / 8,
        y: (580 + 3 * (a.y + b.y)) / 8,
      });
    }
  });

  it('保留旧水平方向，垂直窄缝不越过中线，同侧和反向共线时绕行', () => {
    expect(curveControls(start, end, 1, -1)).toEqual(curveControls(start, end, 'right', 'left'));
    const near = { x: 50, y: 74 };
    const [a, b] = curveControls(start, near, 'bottom', 'top');
    expect(a.y).toBeLessThanOrEqual(72);
    expect(b.y).toBeGreaterThanOrEqual(72);
    for (const side of ['top', 'bottom'] as const) {
      expect(curveMidpoint(start, near, 'top', side).x).toBeGreaterThan(50);
    }
  });

  it('同侧顶边相距很远时控制柄保持有限长度', () => {
    const far = { x: 100, y: 4000 };
    const [a, b] = curveControls(start, far, 'top', 'top');
    expect(start.y - a.y).toBeLessThanOrEqual(180);
    expect(far.y - b.y).toBeLessThanOrEqual(180);
  });

  it('手动中点处两段曲线导数相等，保留端点方向', () => {
    const route = { x: 380, y: 200 };
    const [[a, b, mid], [c, d, last]] = curveSegments(start, end, route, 'top', 'bottom');
    expect(mid).toEqual(route);
    expect(last).toEqual(end);
    expect(a.x).toBe(start.x);
    expect(a.y).toBeLessThan(start.y);
    expect(d.x).toBe(end.x);
    expect(d.y).toBeGreaterThan(end.y);
    expect(b.x + c.x).toBeCloseTo(route.x * 2);
    expect(b.y + c.y).toBeCloseTo(route.y * 2);
    expect(curve(start, end, route, 'top', 'bottom')).toContain('380 200 C');
  });

  it('自定义端点指向背对侧时生成节点外侧绕行点，面对面时不生成多余绕行', () => {
    const fromRect = { x: 0, y: 100, width: 300, height: 200 };
    const toRect = { x: 400, y: 100, width: 300, height: 200 };
    expect(
      autoDetourRoute({ x: 302, y: 200 }, { x: 398, y: 200 }, 'right', 'left', fromRect, toRect),
    ).toBeUndefined();
    const detour = autoDetourRoute(
      { x: 302, y: 200 },
      { x: 702, y: 200 },
      'right',
      'right',
      fromRect,
      toRect,
    );
    expect(detour).toBeDefined();
    expect(detour!.x).toBeGreaterThanOrEqual(toRect.x + toRect.width + 44);
    expect(detour!.y <= fromRect.y - 44 || detour!.y >= fromRect.y + fromRect.height + 44).toBe(true);
  });
});

describe('V2 引用端点校验', () => {
  it('兼容没有端点的旧记录，允许四边和比例边界', () => {
    const records = readingWorkspace();
    const ref = records.nodes[2].references[0];
    expect(validateRecords(records)).toBe(records);
    for (const [side] of sides) {
      ref.fromAnchor = { side, offset: 0 };
      ref.toAnchor = { side, offset: 1 };
      expect(validateRecords(records)).toBe(records);
    }
  });

  it.each(['fromAnchor', 'toAnchor'])('严格拒绝非法的 %s', (field) => {
    const records = readingWorkspace();
    const ref = records.nodes[2].references[0];
    for (const port of [
      null,
      {},
      { side: 'left' },
      { side: 'center', offset: 0.5 },
      { side: ['right'], offset: 0.5 },
      { side: 'top', offset: 0.2, x: 1 },
      ...[-0.01, 1.01, NaN, Infinity, '0.5', null].map((offset) => ({ side: 'bottom', offset })),
    ]) {
      Object.assign(ref, { [field]: port });
      expect(() => validateRecords(records)).toThrow();
    }
  });
});
