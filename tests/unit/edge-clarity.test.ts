import { describe, expect, it } from 'vitest';
import {
  chooseSelectionSide,
  curvePointAt,
  curveSegments,
  edgeLabelLayout,
  nearestCurveT,
  rectsOverlap,
} from '../../src/core/geometry';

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

  it('可以沿曲线一直拖到首尾', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 300, y: 0 };
    const tEarly = nearestCurveT(from, to, { x: 60, y: 0 });
    const tLate = nearestCurveT(from, to, { x: 240, y: 0 });
    expect(tEarly).toBeLessThan(0.35);
    expect(tLate).toBeGreaterThan(0.65);
    expect(nearestCurveT(from, to, from)).toBe(0);
    expect(nearestCurveT(from, to, to)).toBe(1);
  });

  it('多段曲线两侧独立放置标签，拖得过远时限制间距，兼容旧注释', () => {
    const from = { x: 0, y: 0 },
      to = { x: 440, y: 0 };
    const route = [
      { x: 120, y: 130 },
      { x: 300, y: -80 },
    ];
    const segments = curveSegments(from, to, route);
    const layout = edgeLabelLayout(from, segments);
    for (const t of [0, 0.04, 0.45, 0.79, 0.99, 1]) {
      const p = curvePointAt(from, to, t, route);
      for (const dy of [-42, 42]) {
        const target = { x: p.x, y: p.y + dy };
        const pos = layout.place(target);
        const placed = layout.position(pos);
        expect(placed.x).toBeCloseTo(target.x);
        expect(placed.y).toBeCloseTo(target.y);
      }
    }
    const straight = edgeLabelLayout(from, curveSegments(from, to));
    const far = straight.place({ x: 220, y: 500 });
    expect(straight.position(far)).toEqual({ x: 220, y: 88 });
    const old = straight.position({ labelT: 0.3 });
    expect(old).toEqual({ ...curvePointAt(from, to, 0.3), y: -440 * 0.065 });
    expect(straight.position({ labelT: 0.5, labelOffset: { x: 0, y: 50 } })).toEqual({ x: 220, y: 50 });
  });

  it('弧长比例跨越长短不同的曲线段，调整箭头长度后位置与范围同比例变化', () => {
    const from = { x: 0, y: 0 };
    const make = (width: number) =>
      edgeLabelLayout(
        from,
        curveSegments(from, { x: width, y: 0 }, [
          { x: width * 0.1, y: 0 },
          { x: width * 0.3, y: 0 },
        ]),
      );
    const one = make(1000);
    const label = one.place({ x: 600, y: 120 });
    expect(label.labelPosition.progress).toBeCloseTo(0.6, 3);
    expect(label.labelPosition.offset.y).toBeCloseTo(0.12, 5);
    for (const width of [50, 250, 1000, 3000]) {
      const path = make(width);
      const p = path.position(label);
      expect(p.x / width).toBeCloseTo(0.6, 4);
      expect(p.y / width).toBeCloseTo(0.12, 4);
      expect(path.position(path.place({ x: width / 2, y: 10000 })).y / width).toBeCloseTo(0.2, 5);
    }
    const zero = edgeLabelLayout(from, curveSegments(from, from));
    expect(zero.position(zero.place({ x: 0, y: 0 }))).toEqual(from);
  });

  it('detects rectangle overlaps accurately for crossing-node dimming', () => {
    expect(
      rectsOverlap({ x: 0, y: 0, width: 100, height: 100 }, { x: 50, y: 50, width: 100, height: 100 }),
    ).toBe(true);
    expect(
      rectsOverlap({ x: 0, y: 0, width: 100, height: 100 }, { x: 120, y: 0, width: 100, height: 100 }),
    ).toBe(false);
  });

  it('chooses adaptive 4-side exit on selection highlights', () => {
    const sel = { x: 100, y: 100, width: 200, height: 80 };
    expect(chooseSelectionSide(sel, { x: 500, y: 140 })).toBe('right');
    expect(chooseSelectionSide(sel, { x: 0, y: 140 })).toBe('left');
    expect(chooseSelectionSide(sel, { x: 200, y: 10 })).toBe('top');
    expect(chooseSelectionSide(sel, { x: 200, y: 300 })).toBe('bottom');
  });

  it('扁平选区优先向左右出线，目标明显偏上或偏下时才纵向出线', () => {
    const sel = { x: 100, y: 200, width: 350, height: 30 };
    expect(chooseSelectionSide(sel, { x: 675, y: 115 })).toBe('right');
    expect(chooseSelectionSide(sel, { x: -125, y: 315 })).toBe('left');
    expect(chooseSelectionSide(sel, { x: 460, y: 15 })).toBe('right');
    expect(chooseSelectionSide(sel, { x: 460, y: -200 })).toBe('top');
    expect(chooseSelectionSide(sel, { x: 90, y: 630 })).toBe('bottom');
    expect(chooseSelectionSide(sel, { x: 400, y: 180 })).toBe('top');
  });
});
