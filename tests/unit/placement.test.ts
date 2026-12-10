import { describe, expect, it } from 'vitest';
import { referenceQuestionPlacement } from '../../src/core/placement';
import { vacantQuestionPosition } from '../../src/core/graph';
import { intersects } from '../../src/core/geometry';
import { makeCanvas, makeNode, QUESTION_SIZE, wholeSource, type Rect } from '../../src/core/types';

function expectVisible(
  at: { x: number; y: number },
  viewport: { x: number; y: number; zoom: number },
  area: Rect,
) {
  expect(at.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(area.x - 0.001);
  expect(at.y * viewport.zoom + viewport.y).toBeGreaterThanOrEqual(area.y - 0.001);
  expect((at.x + QUESTION_SIZE.width) * viewport.zoom + viewport.x).toBeLessThanOrEqual(
    area.x + area.width + 0.001,
  );
  expect((at.y + QUESTION_SIZE.height) * viewport.zoom + viewport.y).toBeLessThanOrEqual(
    area.y + area.height + 0.001,
  );
}

describe('visible reference placement', () => {
  it('finds a visible gap after pan and zoom without treating stored dock rectangles as floating obstacles', () => {
    const canvas = makeCanvas();
    canvas.viewport = { x: -1400, y: -4200, zoom: 1.5 };
    const source = { ...makeNode('document', { x: 0, y: 0 }), dock: 'right' as const };
    const area = { x: 250, y: 130, width: 1400, height: 750 };
    const obstacle = makeNode('question', {
      x: (area.x + 100 - canvas.viewport.x) / 1.5,
      y: (area.y - canvas.viewport.y) / 1.5,
    });
    canvas.nodes = [source, obstacle];
    const before = structuredClone(canvas);
    const { at, viewport } = referenceQuestionPlacement(canvas, [wholeSource(source)], area, [
      { x: 1700, y: 3000 },
    ]);
    expectVisible(at, viewport, area);
    expect(intersects({ ...at, ...QUESTION_SIZE }, obstacle)).toBe(false);
    expect(viewport).toEqual(before.viewport);
    expect(canvas).toEqual(before);
  });

  it('keeps every candidate inside the visible rectangle when earlier rows are obstructed', () => {
    const canvas = makeCanvas();
    const source = { ...makeNode('document', { x: 40, y: 80 }), dock: 'left' as const };
    canvas.nodes = [
      source,
      makeNode('question', { x: 310, y: 100 }),
      makeNode('question', { x: 310, y: 500 }),
    ];
    const visible = { x: 260, y: 130, width: 850, height: 750 };
    const at = vacantQuestionPosition(canvas, [wholeSource(source)], visible, { x: 320, y: 0 })!;
    expect(at).toBeDefined();
    expectVisible(at, canvas.viewport, visible);
    expect(
      canvas.nodes
        .filter((node) => !node.dock)
        .every((node) => !intersects(node, { ...at, ...QUESTION_SIZE })),
    ).toBe(true);
  });

  it('fits a question between two docks in a narrow window', () => {
    const canvas = makeCanvas();
    const source = { ...makeNode('document', { x: 0, y: 0 }), dock: 'left' as const };
    canvas.nodes = [source];
    const area = { x: 250, y: 130, width: 240, height: 650 };
    const result = referenceQuestionPlacement(canvas, [wholeSource(source)], area, [{ x: 240, y: 400 }]);
    expect(result.viewport.zoom).toBeLessThan(1);
    expectVisible(result.at, result.viewport, area);
  });

  it('widens a full view to reveal a vacancy without rearranging existing nodes', () => {
    const canvas = makeCanvas();
    const area = { x: 0, y: 0, ...QUESTION_SIZE };
    const obstacle = makeNode('question', { x: 0, y: 0 });
    canvas.nodes = [obstacle];
    const result = referenceQuestionPlacement(canvas, [], area, []);
    expectVisible(result.at, result.viewport, area);
    expect(intersects(obstacle, { ...result.at, ...QUESTION_SIZE })).toBe(false);
    expect(obstacle).toMatchObject({ x: 0, y: 0, ...QUESTION_SIZE });
  });
});
