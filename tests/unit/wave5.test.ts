import { expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { searchWorkspace } from '../../src/core/search';
import { WorkspaceStore } from '../../src/core/store';
import { closeTab, newTab } from '../../src/core/tabs';
import { emptyWorkspace, makeCanvas, makeNode, type WorkspaceRecords } from '../../src/core/types';
import { duplicateWorkspace } from '../../src/services/workspaceFile';
import {
  encodeMarkdown,
  exportContent,
  markdownExport,
  scopedWorkspace,
} from '../../src/services/workspaceExport';
import {
  distinctName,
  planWorkspaceDeletion,
  recordsFromBackup,
} from '../../src/services/workspaceManagement';
import { validateRecords } from '../../src/services/workspaceRecords';
import { embeddedPng } from '../fixtures/markdown';
import { workspaceFixture } from '../fixtures/workspace';

it('exports upstream nodes before their dependents and preserves every turn and page citation', () => {
  const records = workspaceFixture();
  const [source, , branch] = records.nodes;
  source.seq = 20;
  branch.references[0].selection.pageIndex = 3;
  branch.references[0].selection.quote = 'Independent branches\nshare background.';
  branch.turns.push({
    ...branch.turns[0],
    id: 'follow-up',
    seq: 21,
    question: 'Compare the two',
    answer: 'Second answer',
  });
  const markdown = markdownExport(exportContent(records, 'canvas', []), new Map(), (hash) => hash);
  expect(markdown.indexOf('## Reading notes')).toBeLessThan(markdown.indexOf('## Branch reasoning'));
  expect(markdown).toContain('> 引用自《Reading notes》p.4\n>\n> Independent branches\n> share background.');
  expect(markdown).toContain('**Compare the two**\n\nSecond answer');
});

it('packages embedded Markdown images and emits plain text Markdown without a ZIP', async () => {
  const records = workspaceFixture();
  const source = records.nodes[0];
  const content = exportContent(records, 'selection', [source.id]);
  const text = await encodeMarkdown(content, new Map());
  expect(text.extension).toBe('md');
  expect(await text.blob.text()).toContain('Reading evidence');
  source.content = `![Evidence](${embeddedPng})`;
  const bundled = await encodeMarkdown(content, new Map());
  expect(bundled.extension).toBe('zip');
  const files = unzipSync(new Uint8Array(await bundled.blob.arrayBuffer()));
  expect(strFromU8(files['index.md'])).toContain('![Evidence](assets/embedded-1.png)');
  expect(files['assets/embedded-1.png'].slice(0, 4)).toEqual(new Uint8Array([137, 80, 78, 71]));
});

it('freezes unselected upstream references in a valid selected-node workspace bundle', () => {
  const records = workspaceFixture();
  const branchId = records.nodes[2].id;
  const scoped = validateRecords(scopedWorkspace(records, 'selection', [branchId]));
  expect(scoped.nodes.map(({ id }) => id)).toEqual([branchId]);
  expect(scoped.nodes[0].references).toEqual([]);
  expect(scoped.nodes[0].frozenInputs).toMatchObject([
    { sourceTitle: 'Reading notes', selection: { quote: 'Independent branches' } },
  ]);
});

it('searches closed canvases, PDF text by page and turn, reference, and archived content', () => {
  const records = workspaceFixture();
  const closed = makeCanvas(records.workspace.id, 'Closed canvas');
  records.canvases.push(closed);
  records.workspace.closedTabs = [{ canvasId: closed.id, index: 1 }];
  const pdf = {
    ...makeNode('document', { x: 0, y: 0 }, 'Paper'),
    id: 'pdf',
    canvasId: closed.id,
    assetId: 'a'.repeat(64),
    seq: records.workspace.nextSeq++,
    archivedAt: '2026-12-10T11:00:00Z',
  };
  records.nodes.push(pdf);
  const graph = new WorkspaceStore(records).get().document;
  const pages = new Map([
    [
      pdf.assetId,
      [
        { hash: pdf.assetId, pageIndex: 0, text: 'Background before the evidence.' },
        { hash: pdf.assetId, pageIndex: 1, text: 'UNIQUE\n(page marker)' },
      ],
    ],
  ]);
  const query = 'unique (page marker)';
  expect(searchWorkspace(graph, pages, query, 'all')).toMatchObject([
    { canvasId: closed.id, nodeId: pdf.id, location: { kind: 'pdf', pageIndex: 1 } },
  ]);
  expect(searchWorkspace(graph, pages, query, 'canvas')).toEqual([]);
  expect(searchWorkspace(graph, pages, query, 'archived')).toHaveLength(1);
  expect(searchWorkspace(graph, pages, query, 'documents')).toHaveLength(1);
  expect(searchWorkspace(graph, pages, 'Independent branches', 'dialogs')).toMatchObject([
    { nodeId: 'branch', location: { kind: 'reference', referenceId: 'evidence' } },
  ]);
  expect(
    searchWorkspace(graph, pages, 'separate observations', 'dialogs').map((hit) => hit.location.kind),
  ).toEqual(['answer', 'answer']);
});

it('copies graph, closed canvases, drafts and view state with independent IDs and shared assets', () => {
  const records = workspaceFixture();
  const originalCanvas = records.canvases[0];
  const closed = makeCanvas(records.workspace.id, 'Closed canvas');
  const assetId = 'a'.repeat(64);
  records.canvases.push(closed);
  records.workspace.closedTabs.push({ canvasId: closed.id, index: 0 });
  records.nodes[0].assetId = assetId;
  records.nodes[0].content = '';
  const branch = records.nodes[2];
  records.drafts = [
    { nodeId: branch.id, text: 'An unsent question', imageAssetIds: [], updatedAt: branch.createdAt },
  ];
  records.viewStates[0].dock.left = records.nodes[0].id;
  const copy = validateRecords(duplicateWorkspace(records));
  expect(copy.workspace.id).not.toBe(records.workspace.id);
  expect(copy.workspace.name).toBe('工作区（复制副本）');
  expect(copy.workspace.closedTabs[0].canvasId).toBe(copy.canvases[1].id);
  expect(copy.canvases[0].id).not.toBe(originalCanvas.id);
  expect(copy.nodes[0].assetId).toBe(assetId);
  expect(copy.nodes[0].id).not.toBe(records.nodes[0].id);
  expect(copy.nodes[2].references[0].sourceId).toBe(copy.nodes[0].id);
  expect(copy.nodes[2].turns[0].id).not.toBe(branch.turns[0].id);
  expect(copy.drafts[0].nodeId).toBe(copy.nodes[2].id);
  expect(copy.viewStates[0].dock.left).toBe(copy.nodes[0].id);
});

it('deletes every workspace-owned row and requires an empty successor for the final workspace', () => {
  const records = workspaceFixture();
  records.drafts = [{ nodeId: records.nodes[2].id, text: 'draft', imageAssetIds: [], updatedAt: '' }];
  records.ink = [{ id: 'ink', canvasId: records.canvases[0].id, points: [], color: '#1C1F22', width: 3 }];
  const other = emptyWorkspace();
  const deletion = planWorkspaceDeletion(records, [records.workspace, other.workspace]);
  expect(deletion.nextId).toBe(other.workspace.id);
  expect(new Set(deletion.writes.map(({ table }) => table))).toEqual(
    new Set(['workspaces', 'canvases', 'nodes', 'drafts', 'ink', 'view_state']),
  );
  expect(deletion.writes.every((write) => write.value === undefined)).toBe(true);
  const final = planWorkspaceDeletion(records, [records.workspace]);
  const replacement = validateRecords(final.replacement);
  expect(replacement.workspace.id).toBe(final.nextId);
  expect(replacement.workspace.id).not.toBe(records.workspace.id);
  expect(replacement.nodes).toEqual([]);
});

it('restores a backup into its original workspace with graph IDs and reading position intact', () => {
  const records = workspaceFixture();
  const { drafts: _drafts, ...snapshot } = records;
  const node = snapshot.nodes[2];
  node.turns[0].status = 'streaming';
  snapshot.viewStates[0].nodes[node.id] = {
    scrollTop: 42,
    scrollLeft: 0,
    pageIndex: 0,
    pdfZoom: 1,
    rotation: 0,
  };
  const restored = validateRecords(recordsFromBackup({ id: 'backup', createdAt: '', records: snapshot }));
  expect(restored.workspace.id).toBe(records.workspace.id);
  expect(restored.viewStates[0].nodes[node.id].scrollTop).toBe(42);
  expect(restored.nodes[2].turns[0].status).toBe('error');
  expect(restored.drafts).toEqual([]);
  expect(snapshot.nodes[2].turns[0].status).toBe('streaming');
});

it('permanently deletes a closed canvas and writes all corresponding row deletions without undo', () => {
  const records: WorkspaceRecords = workspaceFixture();
  const deleted = records.workspace.activeCanvasId;
  const writes: { id: string; table: string; value?: unknown }[] = [];
  const store = new WorkspaceStore(records, false, (batch) => writes.push(...batch));
  store.updateWorkspace(newTab);
  store.updateWorkspace((doc) => closeTab(doc, deleted));
  store.deleteCanvas(deleted);
  expect(store.getCanvas(deleted)).toBeUndefined();
  expect(store.get().document.workspace.closedTabs).toEqual([]);
  expect(writes).toContainEqual({ table: 'view_state', id: deleted });
  expect(writes).toContainEqual({ table: 'nodes', id: 'reading-notes' });
  expect(store.canUndo()).toBe(false);
  expect(validateRecords(store.records()).canvases).toHaveLength(1);
});

it('keeps line breaks and indentation of plain-text documents in Markdown exports', () => {
  const records = workspaceFixture();
  const [source] = records.nodes;
  const render = (content: string) => {
    source.documentFormat = 'text';
    source.content = content;
    return markdownExport(exportContent(records, 'selection', [source.id]), new Map(), (hash) => hash);
  };
  expect(render('{\n  "a": {\n    "b": "```"\n  }\n}')).toContain(
    '````\n{\n  "a": {\n    "b": "```"\n  }\n}\n````',
  );
  expect(render('first\nsecond\n\nthird')).toMatch(/first(?: {2}|\\)\nsecond\n\nthird/);
});

it('未完成的回答导出后有标记，停在代码块里也不影响后面的内容', () => {
  const records = workspaceFixture();
  const branch = records.nodes[2];
  const [turn] = branch.turns;
  branch.turns = [
    { ...turn, answer: 'Partial\n\n```js\nconst a = 1;', status: 'error', error: 'stopped' },
    { ...turn, id: 'empty', answer: '', status: 'error', error: 'failed' },
    { ...turn, id: 'done', answer: 'Finished' },
  ];
  const markdown = markdownExport(exportContent(records, 'canvas', []), new Map(), (hash) => hash);
  expect(markdown).toContain('const a = 1;\n```\n\n（回答未完成）');
  expect(markdown.match(/（回答未完成）/g)).toHaveLength(2);
  expect(markdown).toMatch(/Finished\n\n> /);
});

it('工作区重名时取下一个没用过的编号', () => {
  expect(distinctName('论文', ['工作区'])).toBe('论文');
  expect(distinctName('工作区', ['工作区', '工作区 2'])).toBe('工作区 3');
  expect(distinctName('工作区 2', ['工作区', '工作区 2'])).toBe('工作区 3');
});
