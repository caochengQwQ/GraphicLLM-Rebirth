import { describe, expect, it } from 'vitest';
import {
  buildContext,
  createQuestion,
  deleteNodes,
  serializeContext,
  vacantQuestionPosition,
} from '../../src/core/graph';
import { initialWorkspace } from '../../src/core/seed';
import { store } from '../../src/core/store';
import { closeTab, newTab, openTab, reopenTab } from '../../src/core/tabs';
import { makeCanvas, makeNode, wholeSource } from '../../src/core/types';
import { intersects } from '../../src/core/geometry';
import { validateWorkspace } from '../../src/services/persistence';

describe('permanent node deletion', () => {
  it('removes nodes, incoming references and anchored ink, while undo exists only in memory', () => {
    const workspace = initialWorkspace();
    const canvas = workspace.canvases[0],
      source = canvas.nodes[0];
    canvas.ink = [
      {
        id: 'attached',
        color: '#123456',
        points: [{ x: 10, y: 20, pressure: 0.5, anchor: { sourceId: source.id, point: { x: 0.2, y: 0.2 } } }],
      },
      { id: 'independent', color: '#123456', points: [{ x: 800, y: 800, pressure: 0.5 }] },
    ];
    store.initialize(workspace);
    store.canvas(canvas.id, (current) => deleteNodes(current, [source.id]));
    const removed = store.get().canvases[0];
    expect(removed.nodes.some((node) => node.id === source.id)).toBe(false);
    expect(removed.nodes.flatMap((node) => node.references)).toEqual([]);
    expect(removed.ink.map((stroke) => stroke.id)).toEqual(['independent']);
    expect(JSON.stringify(validateWorkspace(store.get()))).not.toContain(source.id);
    store.undo();
    expect(store.get().canvases[0]).toEqual(canvas);
    store.redo();
    expect(store.get().canvases[0]).toEqual(removed);
    store.initialize(validateWorkspace(JSON.parse(JSON.stringify(store.get()))));
    expect(store.canUndo()).toBe(false);
    store.undo();
    expect(store.get().canvases[0].nodes).toHaveLength(2);
  });
});

describe('reference questions', () => {
  it('places a new question in unoccupied space without moving source windows', () => {
    const canvas = makeCanvas();
    const source = makeNode('document', { x: 0, y: 0 });
    const obstruction = makeNode('document', { x: 520, y: 0 });
    canvas.nodes = [source, obstruction];
    const at = vacantQuestionPosition(canvas, [wholeSource(source)]);
    const question = { ...at, width: 370, height: 340 };
    expect(canvas.nodes.every((node) => !intersects(node, question))).toBe(true);
    expect(source.x).toBe(0);
    expect(obstruction.y).toBe(0);
  });
  it('keeps the selected passage as focus while including all text of its node and upstream path', () => {
    const canvas = makeCanvas();
    const source = makeNode('document', { x: 0, y: 0 });
    source.content = 'Background before. Selected passage. Explanation afterward.';
    const sibling = makeNode('document', { x: 0, y: 0 });
    sibling.content = 'Unrelated sibling material';
    canvas.nodes = [source, sibling];
    const result = createQuestion(
      canvas,
      [{ sourceId: source.id, selection: { kind: 'text', quote: 'Selected passage.' } }],
      { x: 500, y: 0 },
    );
    const context = serializeContext(buildContext(result.canvas, result.node.id));
    expect(context).toContain(source.content);
    expect(context).toContain('Selected passage.');
    expect(context).toContain('selections indicate question focus');
    expect(context).not.toContain(sibling.content);
  });
});

describe('available canvas numbers', () => {
  it('uses the smallest free positive number among open default names, including after reopening', () => {
    let workspace = newTab(initialWorkspace());
    const first = workspace.activeCanvasId;
    expect(workspace.canvases.at(-1)!.title).toBe('新画布 1');
    workspace = newTab(workspace);
    expect(workspace.canvases.at(-1)!.title).toBe('新画布 2');
    workspace = closeTab(workspace, first);
    workspace = newTab(workspace);
    expect(workspace.canvases.at(-1)!.title).toBe('新画布 1');
    workspace = reopenTab(workspace);
    expect(workspace.canvases.find((canvas) => canvas.id === first)!.title).toBe('新画布 3');
    workspace = closeTab(workspace, first);
    workspace = openTab(workspace, first);
    expect(workspace.canvases.find((canvas) => canvas.id === first)!.title).toBe('新画布 3');
    for (let index = 0; index < 20; index++) {
      workspace = closeTab(workspace, workspace.activeCanvasId);
      workspace = newTab(workspace);
      expect(workspace.canvases.at(-1)!.title).toBe('新画布 3');
    }
  });
});
