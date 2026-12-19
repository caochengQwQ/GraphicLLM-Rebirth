import { describe, it, expect } from 'vitest';
import { closePenLoop } from '../../src/core/penLoop';
import { inPolygon } from '../../src/core/geometry';

const arc = (turns: number, start = 0) =>
  Array.from({ length: 81 }, (_, i) => {
    const angle = start + (turns * i * Math.PI) / 40;
    return { x: 155 + Math.cos(angle) * 128, y: 78 + Math.sin(angle) * 24 };
  });

describe('停笔圈选', () => {
  it('顺时针和逆时针的大半圈都能补齐并选中中心', () => {
    for (const turns of [1, -1, 0.75, -0.75]) {
      for (let i = 0; i < 8; i++) {
        const points = arc(turns, (i * Math.PI) / 4);
        const polygon = closePenLoop(points);
        expect(polygon).toBeDefined();
        expect(polygon!.at(-1)).toEqual(points[0]);
        expect(inPolygon({ x: 155, y: 78 }, polygon!)).toBe(true);
      }
    }
  });
  it('短点、直线、半圆和反复涂写不触发', () => {
    expect(closePenLoop([{ x: 1, y: 1 }])).toBeUndefined();
    expect(closePenLoop(arc(1).map((p) => ({ x: p.x, y: p.x })))).toBeUndefined();
    expect(closePenLoop(arc(0.5))).toBeUndefined();
    expect(closePenLoop(arc(2))).toBeUndefined();
  });
});
