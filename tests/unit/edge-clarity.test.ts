import { describe, expect, it } from 'vitest';
import { curvePointAt, nearestCurveT, rectsOverlap } from '../../src/core/geometry';

describe('edge clarity geometry', () => {
  it('evaluates curvePointAt endpoints and midpoint cleanly', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 200, y: 100 };
    expect(curvePointAt(from, to, 0)).toEqual(from);
    expect(curvePointAt(from, to, 1)).toEqual(to);
    const mid = curvePointAt(from, to, 0.5);
    expect(mid.x).toBeGreaterThan(50);
    expect(mid.x).toBeLessThan(150);
  });

  it('finds nearestCurveT along the curve within [0.1, 0.9]', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 300, y: 0 };
    const tEarly = nearestCurveT(from, to, { x: 60, y: 0 });
    const tLate = nearestCurveT(from, to, { x: 240, y: 0 });
    expect(tEarly).toBeLessThan(0.35);
    expect(tLate).toBeGreaterThan(0.65);
  });

  it('detects rectangle overlaps accurately for crossing-node dimming', () => {
    expect(
      rectsOverlap({ x: 0, y: 0, width: 100, height: 100 }, { x: 50, y: 50, width: 100, height: 100 }),
    ).toBe(true);
    expect(
      rectsOverlap({ x: 0, y: 0, width: 100, height: 100 }, { x: 120, y: 0, width: 100, height: 100 }),
    ).toBe(false);
  });
});
