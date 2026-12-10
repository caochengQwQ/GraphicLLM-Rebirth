import { describe, expect, it } from 'vitest';
import { applyReadingScroll, dockNode, scrollBindings } from '../../src/core/docking';
import { deleteNodes } from '../../src/core/graph';
import { store } from '../../src/core/store';
import { validateWorkspace } from '../../src/services/persistence';
import { readingWorkspace } from '../fixtures/reading';

const at = (top: number) => ({ top, left: 0 });

describe('reading scroll ownership', () => {
  it('binds selected-region branches and descendants while joint branches remain in the center', () => {
    const canvas = readingWorkspace().canvases[0];
    const owners = scrollBindings(canvas);
    expect([...owners.get('left-child')!]).toEqual(['left']);
    expect([...owners.get('whole')!]).toEqual([]);
    expect([...owners.get('joint-child')!].sort()).toEqual(['left', 'right']);
    canvas.viewport.zoom = 2;
    canvas.nodes.find((node) => node.id === 'left-branch')!.references[0].route = { x: 30, y: 200 };
    const moved = applyReadingScroll(canvas, new Map([['left', at(90)]]));
    for (const id of ['left-branch', 'left-child']) {
      expect(moved.nodes.find((node) => node.id === id)!.y).toBe(
        canvas.nodes.find((node) => node.id === id)!.y - 45,
      );
    }
    for (const id of ['right-branch', 'joint', 'joint-child', 'whole']) {
      expect(moved.nodes.find((node) => node.id === id)!.y).toBe(
        canvas.nodes.find((node) => node.id === id)!.y,
      );
    }
    expect(moved.nodes.find((node) => node.id === 'left-branch')!.references[0].route!.y).toBe(155);
  });

  it('uses each side actual scroll distance, including independently clamped edges', () => {
    const canvas = readingWorkspace().canvases[0];
    canvas.viewport.zoom = 2;
    const moved = applyReadingScroll(
      canvas,
      new Map([
        ['left', at(0)],
        ['right', at(60)],
      ]),
      { x: -10, y: -100 },
    );
    const screenDelta = (id: string) =>
      (moved.nodes.find((node) => node.id === id)!.y - canvas.nodes.find((node) => node.id === id)!.y) * 2 +
      moved.viewport.y;
    expect(screenDelta('left-branch')).toBe(0);
    expect(screenDelta('right-branch')).toBe(-60);
    expect(screenDelta('whole')).toBe(-100);
    expect(screenDelta('joint')).toBe(-100);
  });

  it('restores a deleted branch at the current reading position without undoing navigation', () => {
    const workspace = readingWorkspace();
    store.initialize(workspace);
    store.canvas('reading', (canvas) => deleteNodes(canvas, ['left-child']));
    store.canvas('reading', (canvas) => applyReadingScroll(canvas, new Map([['left', at(100)]])), false);
    store.undo();
    const restored = store.get().canvases[0];
    expect(restored.nodes.find((node) => node.id === 'left')!.scrollTop).toBe(100);
    expect(restored.nodes.find((node) => node.id === 'left-child')!.y).toBe(300);
  });

  it('replaces an occupied dock and migrates older top/bottom or duplicate panels to windows', () => {
    const workspace = readingWorkspace();
    const canvas = dockNode(workspace.canvases[0], 'right', { dock: 'left' });
    expect(canvas.nodes.find((node) => node.id === 'left')!.dock).toBeUndefined();
    expect(canvas.nodes.find((node) => node.id === 'right')!.dock).toBe('left');
    const legacy = JSON.parse(JSON.stringify(workspace));
    legacy.canvases[0].nodes[1].dock = 'left';
    legacy.canvases[0].nodes[2].kind = 'document';
    legacy.canvases[0].nodes[2].references = [];
    legacy.canvases[0].nodes[2].dock = 'top';
    const migrated = validateWorkspace(legacy).canvases[0];
    expect(migrated.nodes.filter((node) => node.dock)).toHaveLength(1);
    expect(migrated.nodes[2].dock).toBeUndefined();
    expect(migrated.nodes[2].answer).toBe(legacy.canvases[0].nodes[2].answer);
  });

  it('keeps a clamped bound branch in place when undo preserves a later center pan', () => {
    const workspace = readingWorkspace();
    store.initialize(workspace);
    store.canvas('reading', (canvas) => deleteNodes(canvas, ['left-child']));
    store.canvas(
      'reading',
      (canvas) =>
        applyReadingScroll(
          canvas,
          new Map([
            ['left', at(0)],
            ['right', at(100)],
          ]),
          { x: 0, y: -100 },
        ),
      false,
    );
    store.undo();
    const restored = store.get().canvases[0];
    expect(restored.viewport.y).toBe(-100);
    expect(restored.nodes.find((node) => node.id === 'left-child')!.y + restored.viewport.y).toBe(400);
  });
});
