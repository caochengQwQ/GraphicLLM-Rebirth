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
