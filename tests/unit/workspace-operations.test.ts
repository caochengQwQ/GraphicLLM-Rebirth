import { describe, expect, it } from 'vitest';
import { initialWorkspace } from '../../src/core/seed';
import { closeTab, newTab, openTab, reopenTab } from '../../src/core/tabs';
import { copyNodes, parseNodeClipboard, pasteNodes } from '../../src/services/nodeClipboard';
import { buildContext, createQuestion, serializeContext } from '../../src/core/graph';
import { makeNode, wholeSource } from '../../src/core/types';
import { dockLayout } from '../../src/core/docking';
import { validateWorkspace } from '../../src/services/persistence';
import { shortcutFor } from '../../src/core/shortcuts';

describe('canvas tabs', () => {
  it('closes without deleting data, restores in order, and keeps a blank tab after the last close', () => {
    const initial = initialWorkspace(),
      first = initial.activeCanvasId;
    let workspace = newTab(initial),
      second = workspace.activeCanvasId;
    workspace = closeTab(workspace, first);
    expect(workspace.canvases[0]).toEqual(initial.canvases[0]);
    expect(workspace.openCanvasIds).toEqual([second]);
    workspace = closeTab(workspace, second);
    expect(workspace.openCanvasIds).toHaveLength(1);
    expect(workspace.canvases.at(-1)!.nodes).toEqual([]);
    workspace = reopenTab(workspace);
    expect(workspace.activeCanvasId).toBe(second);
    workspace = reopenTab(workspace);
    expect(workspace.activeCanvasId).toBe(first);
    expect(workspace.openCanvasIds[0]).toBe(first);
    expect(validateWorkspace(workspace)).toEqual(workspace);
  });
  it('migrates old saved workspaces and reopens a closed canvas through source navigation', () => {
    const legacy = initialWorkspace() as unknown as Record<string, unknown>;
    delete legacy.openCanvasIds;
    delete legacy.closedTabs;
    const migrated = validateWorkspace(legacy);
    expect(migrated.openCanvasIds).toEqual([migrated.activeCanvasId]);
    const closed = closeTab(migrated, migrated.activeCanvasId);
    const opened = openTab(closed, migrated.activeCanvasId);
    expect(opened.closedTabs).toEqual([]);
    expect(opened.activeCanvasId).toBe(migrated.activeCanvasId);
  });
});
describe('node clipboard', () => {
  it('remaps internal edges and keeps external context within the same canvas', () => {
    const w = initialWorkspace(),
      c = w.canvases[0],
      question = c.nodes[2],
      source = c.nodes[0];
    const payload = copyNodes(c, [source.id, question.id]);
    const result = pasteNodes(w, parseNodeClipboard(JSON.stringify(payload)), c.id, { x: 100, y: 100 });
    const [sourceId, questionId] = payload.selectedIds.map(
      (id) => result.ids[payload.selectedIds.indexOf(id)],
    );
    const copied = result.workspace.canvases[0].nodes.find((n) => n.id === questionId)!;
    expect(copied.references[0].sourceId).toBe(sourceId);
    expect(copied.references[0].id).not.toBe(question.references[0].id);
    expect(result.workspace.canvases[0].nodes).toHaveLength(5);
    const single = pasteNodes(w, copyNodes(c, [question.id]), c.id, { x: 500, y: 500 });
    expect(single.workspace.canvases[0].nodes.at(-1)!.references[0].sourceId).toBe(source.id);
  });
  it('carries only required ancestors across tabs and preserves source references on cut', () => {
    const w = newTab(initialWorkspace()),
      sourceCanvas = w.canvases[0],
      q = sourceCanvas.nodes[2];
    const result = pasteNodes(w, copyNodes(sourceCanvas, [q.id]), w.activeCanvasId, { x: 40, y: 50 }, true);
    const destination = result.workspace.canvases[1];
    expect(destination.nodes).toHaveLength(2);
    expect(result.supportCount).toBe(1);
    expect(destination.nodes.filter((n) => !n.archivedAt).map((n) => n.id)).toEqual(result.ids);
    expect(serializeContext(buildContext(destination, result.ids[0]))).toContain(
      sourceCanvas.nodes[0].content.split('\n')[0],
    );
    expect(result.workspace.canvases[0].nodes[2].archivedAt).toBeTruthy();
    expect(validateWorkspace(result.workspace)).toBeTruthy();
  });
  it('moves the original nodes on same-canvas cut and rejects malformed clipboards', () => {
    const w = initialWorkspace(),
      c = w.canvases[0],
      source = c.nodes[0];
    const moved = pasteNodes(w, copyNodes(c, [source.id]), c.id, { x: 900, y: 800 }, true);
    expect(moved.ids).toEqual([source.id]);
    expect(moved.workspace.canvases[0].nodes).toHaveLength(3);
    expect(moved.workspace.canvases[0].nodes[2].references).toEqual(c.nodes[2].references);
    expect(moved.workspace.canvases[0].nodes[0]).toMatchObject({ x: 900, y: 800 });
    expect(() => parseNodeClipboard('{"format":"graphicllm-nodes"}')).toThrow();
  });
});
it('freezes the conversation version inherited by a branch while the base continues', () => {
  const w = initialWorkspace(),
    canvas = w.canvases[0];
  const conversation = makeNode('conversation', { x: 0, y: 0 });
  conversation.content = 'Earlier exchange';
  canvas.nodes.push(conversation);
  const branch = createQuestion(canvas, [wholeSource(conversation)], { x: 200, y: 300 });
  conversation.content += '\nLater exchange must not leak';
  expect(serializeContext(buildContext(branch.canvas, branch.node.id))).toContain('Earlier exchange');
  expect(serializeContext(buildContext(branch.canvas, branch.node.id))).not.toContain('Later exchange');
  const free = createQuestion(canvas, [], { x: 20, y: 30 });
  expect(buildContext(free.canvas, free.node.id).ordered).toEqual([]);
});
it('allocates full-height panels on the left and right edges', () => {
  const canvas = initialWorkspace().canvases[0];
  canvas.nodes = ['left', 'right'].map((side) => ({
    ...makeNode('document', { x: 50, y: 50 }),
    dock: side as 'left',
    dockSize: 200,
  }));
  const result = dockLayout(canvas, 1200, 900);
  expect(result.insets).toEqual({ left: 200, right: 200, top: 0, bottom: 0 });
  expect(result.rects.get(canvas.nodes[0].id)).toEqual({ x: 0, y: 0, width: 200, height: 900 });
  expect(result.rects.get(canvas.nodes[1].id)).toEqual({ x: 1000, y: 0, width: 200, height: 900 });
});
it('maps Ctrl and Cmd commands and ignores IME or Alt combinations', () => {
  for (const modifier of ['ctrlKey', 'metaKey']) {
    const base = {
      key: 't',
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      isComposing: false,
      [modifier]: true,
    };
    expect(shortcutFor(base)).toBe('newTab');
    expect(shortcutFor({ ...base, shiftKey: true })).toBe('reopenTab');
    expect(shortcutFor({ ...base, key: 'w' })).toBe('closeTab');
    expect(shortcutFor({ ...base, key: 'z', shiftKey: true })).toBe('redo');
    expect(shortcutFor({ ...base, isComposing: true })).toBeUndefined();
    expect(shortcutFor({ ...base, altKey: true })).toBeUndefined();
  }
});
