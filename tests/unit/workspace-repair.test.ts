import { expect, it } from 'vitest';
import { newTab } from '../../src/core/tabs';
import { emptyWorkspace, type WorkspaceRecords } from '../../src/core/types';
import { validateRecords } from '../../src/services/workspaceRecords';
import { describeRepair, repairRecords, resetInvalidViews } from '../../src/services/workspaceRepair';
import { encodeWorkspace } from '../../src/services/workspaceFile';
import { workspaceFixture } from '../fixtures/workspace';

const nothing = { nodes: 0, turns: 0, references: 0, ink: 0, drafts: 0, fields: 0 };
function fixture(): WorkspaceRecords {
  const records = workspaceFixture();
  const canvasId = records.workspace.activeCanvasId;
  records.ink = [{ id: 'line', canvasId, points: [{ x: 1, y: 2, pressure: 0.5 }], color: '#000', width: 2 }];
  records.drafts = [{ nodeId: 'branch', text: 'Unsent', imageAssetIds: [], updatedAt: '2026-01-01' }];
  return validateRecords(records);
}

it('opens a workspace with more than 200 canvases', () => {
  const records = emptyWorkspace();
  let doc = {
    workspace: records.workspace,
    canvasesById: { [records.canvases[0].id]: records.canvases[0] },
    nodesById: {},
    inkById: {},
  } as Parameters<typeof newTab>[0];
  for (let index = 0; index < 250; index++) doc = newTab(doc);
  const canvases = Object.values(doc.canvasesById);
  expect(canvases).toHaveLength(251);
  expect(() => validateRecords({ ...records, workspace: doc.workspace, canvases })).not.toThrow();
});

it('leaves valid records unchanged', () => {
  const records = fixture();
  const repaired = repairRecords(structuredClone(records))!;
  expect(repaired.report).toEqual(nothing);
  expect(repaired.records).toEqual(records);
});

it('repairs any single damaged field and keeps every other node', () => {
  const junk = [undefined, null, 'junk', -1, NaN, {}, [], [null]];
  let damagedCount = 0;
  const attempt = (path: string, damage: (records: WorkspaceRecords) => void, target?: string) => {
    const records = fixture();
    damage(records);
    try {
      validateRecords(records);
      return;
    } catch {
      damagedCount++;
    }
    const repaired = repairRecords(records);
    expect(repaired, path).toBeDefined();
    expect(() => validateRecords(repaired!.records), path).not.toThrow();
    for (const node of fixture().nodes.filter(({ id }) => id !== target)) {
      const kept = repaired!.records.nodes.find(({ id }) => id === node.id);
      expect(kept, `${path}: ${node.id}`).toBeDefined();
      expect([kept!.content, kept!.turns.map(({ answer }) => answer)], path).toEqual([
        node.content,
        node.turns.map(({ answer }) => answer),
      ]);
    }
  };
  const sample = fixture();
  const set = (target: object, key: string, value: unknown) => Object.assign(target, { [key]: value });
  for (const value of junk) {
    sample.nodes.forEach((node, index) => {
      // id 和 canvasId 是数据库键，读取时已按它们查找。
      for (const key of Object.keys(node).filter((key) => !['id', 'canvasId'].includes(key)))
        attempt(`${node.id}.${key}=${String(value)}`, (r) => set(r.nodes[index], key, value), node.id);
      for (const key of Object.keys(node.turns[0] ?? {}))
        attempt(`${node.id}.turn.${key}`, (r) => set(r.nodes[index].turns[0], key, value), node.id);
      for (const key of Object.keys(node.references[0] ?? {}))
        attempt(`${node.id}.ref.${key}`, (r) => set(r.nodes[index].references[0], key, value));
    });
    for (const key of Object.keys(sample.workspace).filter((key) => !['id', 'version'].includes(key)))
      attempt(`workspace.${key}`, (r) => set(r.workspace, key, value));
    for (const key of ['title', 'createdAt']) attempt(`canvas.${key}`, (r) => set(r.canvases[0], key, value));
    for (const key of Object.keys(sample.ink[0])) attempt(`ink.${key}`, (r) => set(r.ink[0], key, value));
    for (const key of Object.keys(sample.drafts[0]))
      attempt(`draft.${key}`, (r) => set(r.drafts[0], key, value));
    for (const key of Object.keys(sample.viewStates[0]))
      attempt(`view.${key}`, (r) => set(r.viewStates[0], key, value));
  }
  expect(damagedCount).toBeGreaterThan(150);
});

it('removes dangling and cyclic references but keeps both nodes', () => {
  const records = fixture();
  records.nodes[1].references = [
    { id: 'back', sourceId: 'branch', selection: { kind: 'whole', quote: '' } },
    { id: 'gone', sourceId: 'deleted-node', selection: { kind: 'whole', quote: '' } },
  ];
  records.nodes[2].references.push({
    id: 'forward',
    sourceId: 'related',
    selection: { kind: 'whole', quote: '' },
  });
  const { records: repaired, report } = repairRecords(records)!;
  expect(report).toEqual({ ...nothing, references: 2 });
  expect(repaired.nodes).toHaveLength(3);
  expect(describeRepair(report)).toBe('可以修复：移除损坏的 2 条引用，保留其余内容。');
});

it('resets a damaged view without asking, but not damaged content', () => {
  const records = fixture();
  Object.assign(records.viewStates[0], { viewport: null });
  expect(resetInvalidViews(records)).toEqual({ ...records, viewStates: [] });
  records.nodes[0].width = NaN;
  expect(resetInvalidViews(records)).toBeUndefined();
});

it('refuses to export content that could not be opened again', async () => {
  const records = fixture();
  records.nodes[0].content = 'a'.repeat(151 * 1024 * 1024);
  await expect(encodeWorkspace(records)).rejects.toThrow('将无法重新打开');
});
