import { expect, it } from 'vitest';
import { referenceQuestionPlacement } from '../../src/core/placement';
import { intersects } from '../../src/core/geometry';
import { WorkspaceStore } from '../../src/core/store';
import { createQuestion } from '../../src/core/graph';
import { NODE_SIZES, wholeSource } from '../../src/core/types';
import { readingWorkspace } from '../fixtures/reading';

it('avoids visible floating windows and keeps the camera when there is room', () => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const [source, right] = canvas.nodes;
  const obstacle = { ...createQuestion(canvas, [], { x: 300, y: 100 }), width: 300, height: 220 };
  canvas.nodes = [source, right, obstacle];
  const area = { x: 265, y: 90, width: 970, height: 800 };
  const before = structuredClone(canvas);
  const { at, viewport } = referenceQuestionPlacement(canvas, [wholeSource(source)], area, [
    { x: 230, y: 170 },
  ]);
  expect(viewport).toEqual(before.view.viewport);
  expect(intersects({ ...at, ...NODE_SIZES.M }, obstacle)).toBe(false);
  expect(at.x).toBeGreaterThanOrEqual(area.x);
  expect(at.x + NODE_SIZES.M.width).toBeLessThanOrEqual(area.x + area.width);
  expect(canvas).toEqual(before);
});

it('pans to a vacancy at the existing zoom when the center is too narrow', () => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const area = { x: 250, y: 130, width: 240, height: 650 };
  const { at, viewport } = referenceQuestionPlacement(canvas, [wholeSource(canvas.nodes[0])], area, [
    { x: 240, y: 400 },
  ]);
  expect(viewport.zoom).toBe(1);
  expect(viewport.x + (at.x + NODE_SIZES.M.width / 2) * viewport.zoom).toBe(370);
});

it('locates a gap to the right of a floating source without changing zoom', () => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const [source] = canvas.nodes;
  canvas.nodes = [source];
  canvas.view.dock = {};
  canvas.view.viewport = { x: -30, y: 5, zoom: 1.6 };
  const area = { x: 24, y: 100, width: 1100, height: 800 };
  const result = referenceQuestionPlacement(canvas, [wholeSource(source)], area, [
    { x: source.x + source.width + 2 / 1.6, y: source.y + 180 },
  ]);
  expect(result.at.x).toBeCloseTo(source.x + source.width + 24 / 1.6);
  expect(result.viewport.zoom).toBe(1.6);
});

it.each(['left', 'right'] as const)('114%% 缩放下 %s 停靠选区在窄分屏和扩区平移后都留出 64px', (side) => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const source = canvas.nodes[0];
  canvas.view.dock = { [side]: source.id };
  canvas.view.viewport = { x: -91, y: 23, zoom: 1.14 };
  const area = { x: 390, y: 130, width: 610, height: 680 };
  const obstacle = { ...createQuestion(canvas, [], { x: 400, y: 50 }), width: 600, height: 700 };
  for (const blocked of [false, true]) {
    canvas.nodes = blocked ? [source, obstacle] : [source];
    const { at, width, viewport } = referenceQuestionPlacement(
      canvas,
      [{ sourceId: source.id, selection: { kind: 'rect', quote: '', pageIndex: 0 } }],
      area,
      [{ x: 300, y: 300 }],
    );
    const left = at.x * viewport.zoom + viewport.x;
    const right = left + width * viewport.zoom;
    expect(viewport.zoom).toBe(1.14);
    expect(side === 'left' ? left - area.x : area.x + area.width - right).toBeCloseTo(64);
    expect(left).toBeGreaterThanOrEqual(area.x - 0.01);
    expect(right).toBeLessThanOrEqual(area.x + area.width + 0.01);
    if (blocked) {
      expect(viewport).not.toEqual(canvas.view.viewport);
      expect(intersects({ ...at, width, height: NODE_SIZES.M.height }, obstacle)).toBe(false);
    } else expect(viewport).toEqual(canvas.view.viewport);
  }
});
