import { describe, expect, it } from 'vitest';
import {
  chooseEdgeSides,
  curveControls,
  curveMidpoint,
  edgeAnchor,
  inPolygon,
  recognizeGesture,
  recognizeTwoStrokeArrow,
  rotatePoint,
  rotateRect,
  selectionToolbarPosition,
} from '../../src/core/geometry';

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

  it('recognizes a separate V near the shaft tip within 600 ms', () => {
    const shaft = [
      { x: 20, y: 100 },
      { x: 100, y: 101 },
      { x: 210, y: 100 },
    ];
    const head = [
      { x: 185, y: 81 },
      { x: 210, y: 100 },
      { x: 181, y: 119 },
    ];
    expect(recognizeTwoStrokeArrow(shaft, head, 600)).toEqual({
      kind: 'arrow',
      from: shaft[0],
      to: shaft[2],
    });
    expect(recognizeTwoStrokeArrow(shaft, [...head].reverse(), 320).kind).toBe('arrow');
    expect(recognizeTwoStrokeArrow(shaft, head, 601).kind).toBe('ink');
    expect(
      recognizeTwoStrokeArrow(
        shaft,
        head.map(({ x, y }) => ({ x: x - 65, y })),
        100,
      ).kind,
    ).toBe('ink');
    expect(recognizeTwoStrokeArrow(shaft, [...head.slice(0, 2), { x: 180, y: 85 }], 100).kind).toBe('ink');
  });
});

it('projects edge anchors outside the card and clamps them to the body edges', () => {
  const card = { x: 30, y: 40, width: 380, height: 600 };
  const body = { x: 31, y: 120, width: 378, height: 464 };
  const highlight = { x: 60, y: 190, width: 110, height: 20 };
  expect(edgeAnchor(card, body, highlight, true)).toEqual({ x: 412, y: 200, clipped: false });
  expect(edgeAnchor(card, body, { ...highlight, y: 63 }, true)).toEqual({ x: 412, y: 120, clipped: true });
  expect(edgeAnchor(card, body, { ...highlight, y: 630 }, false)).toEqual({ x: 28, y: 584, clipped: true });
});

it('positions the selection toolbar eight CSS pixels from the first or last selected line', () => {
  const toolbar = { x: 0, y: 0, width: 160, height: 32 };
  const stage = { x: 50, y: 60, width: 600, height: 500 };
  const first = { x: 75, y: 130, width: 140, height: 18 };
  const last = { ...first, y: 160 };
  expect(selectionToolbarPosition(first, last, toolbar, stage)).toEqual({ x: 75, y: 90 });
  expect(selectionToolbarPosition({ ...first, y: 80 }, last, toolbar, stage)).toEqual({ x: 75, y: 186 });
});

it('chooses outer-normal sides and non-reversing curve controls for facing, narrow, and overlapping cards', () => {
  const left = { x: 100, y: 100, width: 300, height: 200 };
  const right = { x: 460, y: 120, width: 300, height: 200 };
  expect(chooseEdgeSides(left, right)).toEqual({ fromRight: true, toRight: false });
  expect(chooseEdgeSides(right, left)).toEqual({ fromRight: false, toRight: true });

  // Narrow 16px facing gap must not overshoot past the opposite card.
  const [n1, n2] = curveControls({ x: 402, y: 200 }, { x: 418, y: 240 }, 1, -1);
  expect(n1.x).toBeGreaterThan(402);
  expect(n1.x).toBeLessThanOrEqual(410);
  expect(n2.x).toBeLessThan(418);
  expect(n2.x).toBeGreaterThanOrEqual(410);

  // Horizontally overlapping / vertically stacked cards route out on the same outer side (C-curve).
  const lower = { x: 140, y: 420, width: 300, height: 200 };
  expect(chooseEdgeSides(left, lower)).toEqual({ fromRight: true, toRight: true });
  const from = { x: 402, y: 200 };
  const to = { x: 442, y: 480 };
  const [c1, c2] = curveControls(from, to, 1, 1);
  expect(c1.x).toBeGreaterThan(442);
  expect(c2.x).toBeGreaterThan(442);
  const mid = curveMidpoint(from, to, 1, 1);
  expect(mid.x).toBeGreaterThan(442);
  expect(mid.y).toBeCloseTo(340, 0);

  // Docked sources always exit toward the canvas.
  expect(chooseEdgeSides(left, lower, 'left')).toEqual({ fromRight: true, toRight: true });
  expect(chooseEdgeSides(right, left, 'right')).toEqual({ fromRight: false, toRight: true });
});
