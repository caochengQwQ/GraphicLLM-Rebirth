import { expect, it } from 'vitest';
import { deleteNodes, createQuestion } from '../../src/core/graph';
import { buildContext } from '../../src/core/context';
import { WorkspaceStore } from '../../src/core/store';
import { closeTab, newTab, openTab, reopenTab } from '../../src/core/tabs';
import { workspaceFixture } from '../fixtures/workspace';

it('deletes inbound references and restores them through the same history command as the deleted node', () => {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const id = records.workspace.activeCanvasId;
  const canvas = store.getCanvas(id)!;
  const [source, , branch] = canvas.nodes;
  store.canvas(id, (current) => deleteNodes(current, [source.id]));
  expect(store.get().document.nodesById[source.id]).toBeUndefined();
  expect(store.get().document.nodesById[branch.id].references).toEqual([]);
  store.executeHistoryCommand('undo');
  expect(store.get().document.nodesById[branch.id].references).toEqual(branch.references);
});

it('keeps full node text and the focused quote while excluding unrelated material', () => {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const canvas = store.getCanvas(records.workspace.activeCanvasId)!;
  const [source, sibling] = canvas.nodes;
  const node = createQuestion(
    canvas,
    [{ sourceId: source.id, selection: { kind: 'text', quote: 'Selected passage.' } }],
    { x: 500, y: 0 },
  );
  const context = buildContext(store.get().document.nodesById, node, 'Question');
  expect(context.materials).toContain(source.content);
  expect(context.tail).toContain('Selected passage.');
  expect(context.materials).not.toContain(sibling.turns[0].answer);
});

it('reuses the smallest available default canvas number and avoids collisions when reopening', () => {
  let doc = newTab(new WorkspaceStore(workspaceFixture()).get().document);
  const first = doc.workspace.activeCanvasId;
  expect(doc.canvasesById[first].title).toBe('新画布 1');
  doc = newTab(doc);
  expect(doc.canvasesById[doc.workspace.activeCanvasId].title).toBe('新画布 2');
  doc = newTab(closeTab(doc, first));
  expect(doc.canvasesById[doc.workspace.activeCanvasId].title).toBe('新画布 1');
  doc = reopenTab(doc);
  expect(doc.canvasesById[first].title).toBe('新画布 3');
  doc = openTab(closeTab(doc, first), first);
  expect(doc.canvasesById[first].title).toBe('新画布 3');
});
