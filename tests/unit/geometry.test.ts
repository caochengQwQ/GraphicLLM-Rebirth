import { describe, expect, it } from 'vitest';
import { inPolygon, recognizeGesture, rotatePoint, rotateRect } from '../../src/core/geometry';

describe('page geometry and pen recognition', () => {
  it('round-trips page locations under all supported rotations', () => {
    for (const rotation of [0, 90, 180, 270]) {
      const point = rotatePoint(rotatePoint({ x: 0.23, y: 0.72 }, rotation), -rotation);
      expect(point.x).toBeCloseTo(0.23);
      expect(point.y).toBeCloseTo(0.72);
      const rect = rotateRect(rotateRect({ x: 0.2, y: 0.3, width: 0.15, height: 0.25 }, rotation), -rotation);
      expect(rect.x).toBeCloseTo(0.2);
      expect(rect.y).toBeCloseTo(0.3);
      expect(rect.width).toBeCloseTo(0.15);
      expect(rect.height).toBeCloseTo(0.25);
    }
  });
  it('recognizes a deliberate closed enclosure', () => {
    const points = Array.from({ length: 61 }, (_, i) => ({
      x: 150 + 100 * Math.cos((i / 60) * Math.PI * 2),
      y: 120 + 65 * Math.sin((i / 60) * Math.PI * 2),
    }));
    expect(recognizeGesture(points).kind).toBe('enclosure');
    expect(inPolygon({ x: 150, y: 120 }, points)).toBe(true);
  });
  it('recognizes a single-stroke arrow with a backtracking arrowhead', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 50, y: 1 },
      { x: 100, y: 0 },
      { x: 150, y: 0 },
      { x: 200, y: 0 },
      { x: 175, y: -17 },
      { x: 200, y: 0 },
      { x: 175, y: 17 },
    ];
    expect(recognizeGesture(points)).toEqual({ kind: 'arrow', from: points[0], to: points[4] });
  });
  it('keeps straight lines, taps, short strokes, and scribbles as ink', () => {
    expect(recognizeGesture([{ x: 1, y: 1 }]).kind).toBe('ink');
    expect(recognizeGesture(Array.from({ length: 10 }, (_, x) => ({ x: x * 10, y: 1 }))).kind).toBe('ink');
    expect(
      recognizeGesture([
        { x: 0, y: 0 },
        { x: 10, y: 20 },
        { x: 80, y: 0 },
        { x: 20, y: 60 },
        { x: 100, y: 80 },
      ]).kind,
    ).toBe('ink');
  });
});
