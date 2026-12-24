import { expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { scopedWorkspace } from '../../src/services/workspaceExport';
import { workspaceFixture } from '../fixtures/workspace';
import { WorkspaceStore } from '../../src/core/store';
import { closeTab, newTab, reopenTab } from '../../src/core/tabs';
import { copyNodes, parseNodeClipboard, pasteNodes } from '../../src/services/nodeClipboard';
import { buildContext } from '../../src/core/context';
import { shortcutFor } from '../../src/core/shortcuts';
import type { InkPoint, InkStroke, TextInkAnchor } from '../../src/core/types';
import {
  duplicateWorkspace,
  encodeWorkspace,
  prepareImport,
  readWorkspaceFile,
  type ImportMode,
} from '../../src/services/workspaceFile';
import { recordsFromBackup } from '../../src/services/workspaceManagement';
import { validateRecords } from '../../src/services/workspaceRecords';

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
  dialog.references[0].routes = [{ x: 45, y: 72, label: '必要条件' }];
  const payload = parseNodeClipboard(JSON.stringify(copyNodes(source, [doc.id, dialog.id])));
  const result = pasteNodes(payload, source, { x: 32, y: 32 });
  const [copy, branch] = result.target.nodes.slice(-2);
  expect(branch.references[0].sourceId).toBe(copy.id);
  expect(branch.references[0].routes).toEqual([{ x: 77, y: 104, label: '必要条件' }]);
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
  store.moveBetweenCanvases(moved.source!, moved.target);
  expect(store.get().document.nodesById[doc.id].canvasId).toBe(target.id);
  store.browseCanvas(target.id);
  store.executeHistoryCommand('undo');
  expect(store.getCanvas(source.id)?.nodes).toEqual(source.nodes);
  expect(store.getCanvas(target.id)?.nodes).toHaveLength(0);
  store.executeHistoryCommand('redo');
  expect(store.get().document.nodesById[doc.id].canvasId).toBe(target.id);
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
    expect(shortcutFor({ ...base, key: 'f', ctrlKey: true, metaKey: true })).toBeUndefined();
    expect(shortcutFor({ ...base, shiftKey: true })).toBe('reopenTab');
    expect(shortcutFor({ ...base, key: 'w' })).toBe('closeTab');
    expect(shortcutFor({ ...base, key: 'z', shiftKey: true })).toBe('redo');
    expect(shortcutFor({ ...base, isComposing: true })).toBeUndefined();
    expect(shortcutFor({ ...base, altKey: true })).toBeUndefined();
  }
});

it('freezes standalone text ink into world coordinates before cross-canvas copy or cut', () => {
  const { source, target } = fixture();
  const node = source.nodes[2];
  const anchor: TextInkAnchor = {
    kind: 'text',
    sourceId: node.id,
    turnId: node.turns[0].id,
    blockIndex: 1,
    charStart: 10,
    charEnd: 11,
    offsetPx: { x: 2, y: -1 },
  };
  const stroke: InkStroke = {
    id: 'annotation',
    canvasId: source.id,
    anchor,
    color: '#1C1F22',
    width: 3,
    points: [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 15, y: 5, pressure: 0.7 },
    ],
  };
  source.ink = [stroke];
  const project = vi.fn((point: InkPoint) => ({ ...point, x: point.x + 421, y: point.y + 316 }));
  const payload = parseNodeClipboard(JSON.stringify(copyNodes(source, [], [stroke.id], { project })));
  expect(project).toHaveBeenCalledWith(stroke.points[0], stroke, false);
  expect(payload.ink[0].anchor).toBeUndefined();
  expect(payload.ink[0].points[1]).toEqual({ x: 436, y: 321, pressure: 0.7 });
  for (const moving of [false, true]) {
    const result = pasteNodes(payload, target, { x: 32, y: 32 }, moving, source);
    expect(result.target.ink[0].points[0]).toEqual({ x: 453, y: 348, pressure: 0.5 });
    expect(result.target.ink[0].anchor).toBeUndefined();
    if (moving) expect(result.source?.ink).toEqual([]);
  }

  const together = parseNodeClipboard(JSON.stringify(copyNodes(source, [node.id])));
  expect(together.ink[0].anchor).toEqual(anchor);
  const pasted = pasteNodes(together, target, { x: 32, y: 32 }).target;
  expect(pasted.ink[0].anchor).toEqual({
    ...anchor,
    sourceId: pasted.nodes[0].id,
    turnId: pasted.nodes[0].turns[0].id,
  });
  expect(pasted.ink[0].points).toEqual(stroke.points);
});

it('round-trips a text ink anchor through the workspace file', async () => {
  const records = workspaceFixture();
  const node = records.nodes[2];
  const ink: InkStroke = {
    id: 'text-ink',
    canvasId: node.canvasId,
    width: 3,
    color: '#1C1F22',
    points: [{ x: 0, y: 0, pressure: 0.75 }],
    anchor: {
      kind: 'text',
      sourceId: node.id,
      turnId: node.turns[0].id,
      blockIndex: 3,
      charStart: 18,
      charEnd: 19,
      offsetPx: { x: 7.25, y: -4.5 },
    },
  };
  const blob = await encodeWorkspace({ ...records, ink: [ink] });
  const imported = await readWorkspaceFile(new File([blob], 'annotations.gllm'));
  expect(imported.ink).toEqual([ink]);
});

it('remaps reading view IDs across open, merge, replace imports and duplicateWorkspace', async () => {
  const records = workspaceFixture();
  const [doc, , dialog] = records.nodes;
  const reading = {
    nodeId: doc.id,
    popoverSide: 'right' as const,
    zoom: 1.25,
    fit: false,
    scrollTop: 180,
    pins: { [dialog.id]: 2 },
    open: [dialog.id],
    free: { [dialog.id]: { x: 24, y: 48 } },
  };
  const withReading = {
    ...records,
    viewStates: records.viewStates.map((view) => ({ ...view, reading })),
  };
  const blob = await encodeWorkspace(withReading);
  const loaded = await readWorkspaceFile(new File([blob], 'reading.gllm'));
  const current = workspaceFixture();

  for (const mode of ['open', 'merge', 'replace'] as ImportMode[]) {
    const prepared = prepareImport(loaded, current, mode);
    expect(() => validateRecords(prepared)).not.toThrow();
    const targetView = prepared.viewStates.at(-1)!;
    const importedDoc = prepared.nodes.find(
      (node) => node.canvasId === targetView.canvasId && node.kind === 'document' && node.title === doc.title,
    )!;
    const importedDialog = prepared.nodes.find(
      (node) =>
        node.canvasId === targetView.canvasId && node.kind === 'dialog' && node.title === dialog.title,
    )!;
    expect(targetView.reading).toEqual({
      ...reading,
      nodeId: importedDoc.id,
      pins: { [importedDialog.id]: 2 },
      open: [importedDialog.id],
      free: { [importedDialog.id]: { x: 24, y: 48 } },
    });
    expect(importedDoc.id).not.toBe(doc.id);
    expect(importedDialog.id).not.toBe(dialog.id);
  }

  const copy = duplicateWorkspace(withReading);
  expect(() => validateRecords(copy)).not.toThrow();
  expect(copy.viewStates[0].reading?.nodeId).toBe(copy.nodes[0].id);
  expect(copy.viewStates[0].reading?.pins).toEqual({ [copy.nodes[2].id]: 2 });
  expect(copy.viewStates[0].reading?.open).toEqual([copy.nodes[2].id]);
  expect(copy.viewStates[0].reading?.free).toEqual({ [copy.nodes[2].id]: { x: 24, y: 48 } });
});

it('导出的 .gllm 不带未发送的草稿，本地副本和备份保留草稿', async () => {
  const records = {
    ...workspaceFixture(),
    drafts: [
      { nodeId: 'branch', text: '还没发送', imageAssetIds: ['a'.repeat(64)], updatedAt: '2026-12-23' },
    ],
  };
  const file = await encodeWorkspace(records);
  const [json] = Object.values(unzipSync(new Uint8Array(await file.arrayBuffer())));
  expect(strFromU8(json)).not.toContain('还没发送');
  expect((await readWorkspaceFile(new File([file], '导出.gllm'))).drafts).toEqual([]);
  expect(scopedWorkspace(records, 'canvas', []).drafts).toEqual([]);

  expect(duplicateWorkspace(records).drafts).toMatchObject([{ text: '还没发送' }]);
  const backup = { id: 'backup', createdAt: '2026-12-23', records };
  expect(recordsFromBackup(backup).drafts).toMatchObject([{ text: '还没发送' }]);
  const { drafts: _, ...legacy } = records;
  expect(recordsFromBackup({ ...backup, records: legacy }).drafts).toEqual([]);
  await expect(readWorkspaceFile(new File(['普通文字'], '坏.json'))).rejects.toThrow('不是有效的');
});
