import { expect, it } from 'vitest';
import {
  applyReadingScroll,
  canonicalY,
  displayOffset,
  displayRect,
  dockLayout,
  scrollBindings,
} from '../../src/core/docking';
import { WorkspaceStore } from '../../src/core/store';
import { readingWorkspace } from '../fixtures/reading';

const at = (top: number) => ({ top, left: 0 });
function fixture() {
  const records = readingWorkspace();
  const store = new WorkspaceStore(records);
  return { store, canvas: store.getCanvas(records.workspace.activeCanvasId)! };
}

it('increments F in world space, following only uniquely bound regions and retaining canonical coordinates', () => {
  const { canvas } = fixture();
  const bindings = scrollBindings(canvas);
  expect([...bindings.get('left-child')!]).toEqual(['left']);
  expect([...bindings.get('whole')!]).toEqual([]);
  expect([...bindings.get('joint-child')!].sort()).toEqual(['left', 'right']);
  const [, , branch] = canvas.nodes;
  branch.references[0].route = { x: 30, y: 200 };
  const initial = { ...canvas.view, viewport: { x: 0, y: 0, zoom: 2 } };
  const moved = applyReadingScroll(initial, new Map([['left', at(90)]]));
  expect(moved.dockOffsets.left).toBe(-45);
  expect(displayRect(branch, moved, bindings).y).toBe(branch.y - 45);
  expect(branch.y).toBe(130);
  expect(branch.references[0].route?.y).toBe(200);
  expect(displayOffset(moved, bindings, 'joint')).toBe(0);
  expect(displayOffset(moved, bindings, 'whole')).toBe(0);
});

it('uses independently clamped scroll distances for both edges and keeps F through zoom and pause', () => {
  const { canvas } = fixture();
  const bindings = scrollBindings(canvas);
  const view = { ...canvas.view, viewport: { x: 0, y: 0, zoom: 2 } };
  let next = applyReadingScroll(
    view,
    new Map([
      ['left', at(0)],
      ['right', at(60)],
    ]),
    { x: 10, y: -100 },
  );
  const delta = (id: string) => displayOffset(next, bindings, id) * next.viewport.zoom + next.viewport.y;
  expect(delta('left-branch')).toBe(0);
  expect(delta('right-branch')).toBe(-60);
  expect(delta('whole')).toBe(-100);
  expect(delta('joint')).toBe(-100);
  next = { ...next, viewport: { ...next.viewport, zoom: 0.5 } };
  expect(displayOffset(next, bindings, 'left-branch')).toBe(50);
  next = applyReadingScroll(
    { ...next, dockFollowPaused: { left: true, right: false } },
    new Map([
      ['left', at(20)],
      ['right', at(60)],
    ]),
  );
  expect(next.dockOffsets).toEqual({ left: 50, right: 20 });
  next = applyReadingScroll(
    { ...next, dockFollowPaused: { left: false, right: false } },
    new Map([
      ['left', at(25)],
      ['right', at(60)],
    ]),
  );
  expect(next.dockOffsets.left).toBe(40);
  const y = canonicalY(120, next, displayOffset(next, bindings, 'left-branch'));
  expect(next.viewport.y + next.viewport.zoom * (y + 40)).toBe(120);
});

it('records the current baseline when a node binds and clears offsets when a dock is released', () => {
  const { store, canvas } = fixture();
  const branch = canvas.nodes[2];
  store.view(canvas.id, (view) => applyReadingScroll(view, new Map([['left', at(80)]])));
  expect(store.getCanvas(canvas.id)?.view.dockOffsets.left).toBe(-80);
  store.canvas(canvas.id, (current) => ({
    ...current,
    nodes: [...current.nodes, { ...branch, id: 'new-bound', turns: [], references: branch.references }],
  }));
  let next = store.getCanvas(canvas.id)!;
  expect(next.view.dockBaselines['new-bound']).toBe(-80);
  expect(displayOffset(next.view, scrollBindings(next), 'new-bound')).toBe(0);
  store.dock(canvas.id, 'left');
  next = store.getCanvas(canvas.id)!;
  expect(displayOffset(next.view, scrollBindings(next), branch.id)).toBe(0);
  expect(next.view.dockOffsets.left).toBe(0);
});

it('replaces an occupied dock, retains its floating rectangle, and does not create undo history', () => {
  const { store, canvas } = fixture();
  expect(dockLayout(canvas, 1200, 900).insets).toEqual({ left: 240, right: 240, top: 0, bottom: 0 });
  store.dock(canvas.id, 'right', 'left');
  const next = store.getCanvas(canvas.id)!;
  expect(next.view.dock).toEqual({ left: 'right' });
  expect(next.nodes).toEqual(canvas.nodes);
  expect(store.canUndo()).toBe(false);
});
