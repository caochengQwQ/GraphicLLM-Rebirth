import { expect, it } from 'vitest';
import { workspaceFixture } from '../fixtures/workspace';
import { WorkspaceStore } from '../../src/core/store';
import { closeTab, newTab, reopenTab } from '../../src/core/tabs';
import { copyNodes, parseNodeClipboard, pasteNodes } from '../../src/services/nodeClipboard';
import { buildContext } from '../../src/core/context';
import { shortcutFor } from '../../src/core/shortcuts';

function fixture() {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const source = store.getCanvas(records.workspace.activeCanvasId)!;
  store.updateWorkspace(newTab);
  const target = store.getCanvas(store.get().document.workspace.activeCanvasId)!;
  return { store, source, target };
}

it('closes and reopens canvases without deleting their records or adding history', () => {
  const { store, source, target } = fixture();
  store.updateWorkspace((doc) => closeTab(doc, source.id));
  expect(store.getCanvas(source.id)?.nodes).toEqual(source.nodes);
  expect(store.get().document.workspace.openCanvasIds).toEqual([target.id]);
  store.updateWorkspace((doc) => closeTab(doc, target.id));
  const workspace = store.get().document.workspace;
  expect(workspace.openCanvasIds).toHaveLength(1);
  expect(store.getCanvas(workspace.activeCanvasId)?.nodes).toEqual([]);
  store.updateWorkspace(reopenTab);
  expect(store.get().document.workspace.activeCanvasId).toBe(target.id);
  store.updateWorkspace(reopenTab);
  expect(store.get().document.workspace.activeCanvasId).toBe(source.id);
  expect(store.canUndo()).toBe(false);
});

it('remaps internal edges and keeps same-canvas external references live', () => {
  const { source } = fixture();
  const [doc, , dialog] = source.nodes;
  const payload = parseNodeClipboard(JSON.stringify(copyNodes(source, [doc.id, dialog.id])));
  const result = pasteNodes(payload, source, { x: 32, y: 32 });
  const [copy, branch] = result.target.nodes.slice(-2);
  expect(branch.references[0].sourceId).toBe(copy.id);
  expect(branch.references[0].id).not.toBe(dialog.references[0].id);
  expect(copy.x).toBe(doc.x + 32);
  const single = pasteNodes(copyNodes(source, [dialog.id]), source, { x: 32, y: 32 });
  expect(single.target.nodes.at(-1)?.references[0].sourceId).toBe(doc.id);
});

it('keeps cross-canvas sources as frozen blocks with the original IDs and seq without hidden nodes', () => {
  const { store, source, target } = fixture();
  const [doc, , dialog] = source.nodes;
  const copied = pasteNodes(copyNodes(source, [dialog.id]), target, { x: 32, y: 32 });
  expect(copied.target.nodes).toHaveLength(1);
  const [node] = copied.target.nodes;
  expect(node.references).toEqual([]);
  expect(node.frozenInputs).toMatchObject([{ id: doc.id, seq: doc.seq, text: doc.content }]);
  expect(buildContext({}, { ...node, turns: [] }, 'Why?').materials).toContain(doc.content);

  const moved = pasteNodes(copyNodes(source, [doc.id]), target, { x: 32, y: 32 }, true, source);
  expect(moved.source?.nodes.some((node) => node.id === doc.id)).toBe(false);
  expect(moved.source?.nodes.find((node) => node.id === dialog.id)?.frozenInputs).toMatchObject([
    { id: doc.id },
  ]);
  expect(moved.target.nodes[0].id).toBe(doc.id);
  store.replaceCanvases([moved.source!, moved.target]);
  expect(store.get().document.nodesById[doc.id].canvasId).toBe(target.id);
  expect(store.canUndo()).toBe(false);
});

it('moves objects in place for a same-canvas cut and rejects malformed clipboard data', () => {
  const { source } = fixture();
  const doc = source.nodes[0];
  const result = pasteNodes(copyNodes(source, [doc.id]), source, { x: 32, y: 32 }, true, source);
  expect(result.target.nodes).toHaveLength(3);
  expect(result.target.nodes[0]).toMatchObject({ id: doc.id, x: doc.x + 32, y: doc.y + 32 });
  expect(() => parseNodeClipboard('{"format":"graphicllm-nodes"}')).toThrow();
});

it('maps Ctrl and Cmd history and tabs and ignores IME or Alt combinations', () => {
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
