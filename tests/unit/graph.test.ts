import { describe, expect, it } from 'vitest';
import {
  ancestors,
  autoLayout,
  canCollapse,
  createQuestion,
  editTurnContext,
  exclusiveBranch,
  resolveArrow,
  vacantPositionNear,
  visibleEdges,
} from '../../src/core/graph';
import { WorkspaceStore } from '../../src/core/store';
import { buildContext } from '../../src/core/context';
import { makeNode, wholeSource } from '../../src/core/types';
import { restoreNode } from '../../src/services/migrations';
import { validateRecords } from '../../src/services/workspaceRecords';
import { prepareImport } from '../../src/services/workspaceFile';
import { inkRegion } from '../../src/core/references';
import { readingWorkspace } from '../fixtures/reading';

function fixture() {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const [left, right, branch, other, child, joint] = canvas.nodes;
  return { canvas, left, right, branch, other, child, joint };
}

describe('arrow destination semantics', () => {
  it('空白新建对话保持 M 尺寸', () => {
    const { canvas } = fixture();
    const at = { x: 0, y: 0 };
    expect(makeNode('dialog', at)).toMatchObject({ width: 520, height: 480 });
    expect(createQuestion(canvas, [], at)).toMatchObject({ width: 520, height: 480 });
  });

  it('单来源拖拽在释放位置创建 S 尺寸的对话', () => {
    const { canvas, left } = fixture();
    const at = { x: 850, y: 740 };
    const result = resolveArrow(canvas, [wholeSource(left)], at);
    expect(result).toMatchObject({
      kind: 'created',
      node: { ...at, width: 360, height: 260, turns: [], references: [{ sourceId: left.id }] },
    });
  });

  it('accepts distinct selections from one source and leaves existing draft references intact', () => {
    const { canvas, left } = fixture();
    const draft = createQuestion(canvas, [wholeSource(left)], left);
    const withDraft = { ...canvas, nodes: [...canvas.nodes, draft] };
    expect(resolveArrow(withDraft, [wholeSource(left)], left, draft.id)).toMatchObject({
      kind: 'added',
      node: { references: draft.references },
    });
    const result = resolveArrow(
      withDraft,
      [{ sourceId: left.id, selection: { kind: 'text', quote: 'A quote' } }],
      left,
      draft.id,
    );
    expect(result).toMatchObject({
      kind: 'added',
      node: { references: [draft.references[0], { sourceId: left.id }] },
    });
  });

  it('combines a dialog with its answered ancestor without a cycle or a duplicated turn', () => {
    const { canvas, branch, child } = fixture();
    const before = structuredClone(canvas);
    const result = resolveArrow(canvas, [wholeSource(child)], child, branch.id);
    expect(result).toMatchObject({
      kind: 'placing',
      viaIds: [branch.id],
      sources: [wholeSource(child), wholeSource(branch)],
    });
    expect(canvas).toEqual(before);
    if (result.kind !== 'placing') throw new Error('Expected joint placement');
    const placed = resolveArrow(canvas, result.sources, { x: 1100, y: 130 });
    if (placed.kind !== 'created') throw new Error('Expected a new dialog');
    expect(placed.node).toMatchObject({ width: 520, height: 480 });
    const nodes = Object.fromEntries(canvas.nodes.map((node) => [node.id, node]));
    const context = buildContext(nodes, placed.node, 'Compare the sources');
    expect(context.ordered.filter(({ id }) => id === branch.turns[0].id)).toHaveLength(1);
    expect(context.ordered.map(({ id }) => id)).toContain(child.turns[0].id);
  });

  it('uses only the preceding answered turns when editing a later question', () => {
    const { canvas, branch } = fixture();
    const first = branch.turns[0];
    const later = {
      ...first,
      id: 'later-turn',
      seq: first.seq + 1,
      question: 'Change this?',
      answer: 'Later answer',
    };
    const node = { ...branch, turns: [first, later] };
    const edit = editTurnContext(node, later.id);
    expect(edit?.turn.question).toBe(later.question);
    expect(edit?.sources).toEqual([wholeSource(node, first.id)]);
    const nodes = Object.fromEntries(
      canvas.nodes.map((item) => [item.id, item.id === node.id ? node : item]),
    );
    const edited = createQuestion(canvas, edit?.sources ?? [], { x: 900, y: 300 });
    const context = buildContext(nodes, edited, 'Updated question');
    expect(context.ordered.map(({ id }) => id)).toContain(first.id);
    expect(context.ordered.map(({ id }) => id)).not.toContain(later.id);
    expect(editTurnContext(node, first.id)?.sources).toEqual(
      branch.references.map(({ sourceId, selection }) => ({ sourceId, selection })),
    );
    expect(node.turns).toEqual([first, later]);
  });

  it('rejects dangling sources, unfinished sources, self references and document destinations', () => {
    const { canvas, left, branch } = fixture();
    const draft = createQuestion(canvas, [], left);
    const withDraft = { ...canvas, nodes: [...canvas.nodes, draft] };
    expect(resolveArrow(withDraft, [wholeSource(draft)], left).kind).toBe('invalid');
    expect(resolveArrow(canvas, [wholeSource(branch)], left, branch.id).kind).toBe('invalid');
    expect(resolveArrow(canvas, [wholeSource(branch)], left, left.id).kind).toBe('invalid');
    expect(resolveArrow(canvas, [], left).kind).toBe('invalid');
    expect(resolveArrow(canvas, [{ ...wholeSource(left), sourceId: 'missing' }], left).kind).toBe('invalid');
    const cyclic = {
      ...canvas,
      nodes: canvas.nodes.map((node) =>
        node.id === left.id ? { ...node, references: [{ id: 'loop', ...wholeSource(branch) }] } : node,
      ),
    };
    expect(() => ancestors(cyclic, left.id)).toThrow(/循环/);
  });
});

describe('visual organization', () => {
  it('fills the nearest free cells instead of stacking one long column', () => {
    const { canvas } = fixture();
    const size = { width: 400, height: 300 };
    const start = { x: 100, y: 100 };
    const nodes: typeof canvas.nodes = [];
    for (let index = 0; index < 6; index++) {
      const at = vacantPositionNear({ ...canvas, nodes }, start, size);
      nodes.push({ ...makeNode('document', at), ...size, id: `card-${index}` });
    }
    expect(new Set(nodes.map(({ x, y }) => `${x},${y}`)).size).toBe(6);
    expect(Math.max(...nodes.map(({ x }) => x))).toBeLessThanOrEqual(100 + 2 * 460);
    expect(Math.max(...nodes.map(({ y }) => y))).toBeLessThanOrEqual(100 + 2 * 340);
  });

  it('stops branch archive at junctions with external inputs', () => {
    const { canvas, branch, child, other, joint } = fixture();
    expect(exclusiveBranch(canvas, [branch.id])).toEqual([branch.id, child.id]);
    expect(exclusiveBranch(canvas, [branch.id, other.id])).toContain(joint.id);
  });

  it('projects collapsed chains onto their visible ancestors', () => {
    const { canvas, left, branch, child } = fixture();
    const hidden = {
      ...canvas,
      nodes: canvas.nodes.map((node) => (node.id === branch.id ? { ...node, collapsed: true } : node)),
    };
    expect(
      visibleEdges(hidden).find((edge) => edge.from.id === left.id && edge.to.id === child.id)?.collapsedIds,
    ).toEqual([branch.id]);
    expect(canCollapse(canvas, branch.id)).toBe(true);
    expect(autoLayout(canvas).nodes.find((node) => node.id === left.id)).toEqual(left);
  });

  it('keeps archived material in context while removing its visible edges', () => {
    const { canvas, branch, child } = fixture();
    const nodes = canvas.nodes.map((node) =>
      node.id === branch.id ? { ...node, archivedAt: 'today' } : node,
    );
    expect(visibleEdges({ ...canvas, nodes }).some((edge) => edge.from.id === branch.id)).toBe(false);
    const context = buildContext(
      Object.fromEntries(nodes.map((node) => [node.id, node])),
      { ...child, turns: [] },
      'Next',
    );
    expect(context.ordered.some((block) => block.id === branch.turns[0].id)).toBe(true);
  });
});

it('构建 13 的手写快照打开后成为原版引用，反复打开与导入都只保留一条连线', () => {
  const records = readingWorkspace();
  const canvasId = records.workspace.activeCanvasId;
  const at = { x: 25, y: 30 };
  const link = { strokeId: 'stroke-1', at, from: { x: 80, y: 45 } };
  const selection = {
    kind: 'lasso' as const,
    quote: '',
    rects: [{ x: 10, y: 15, width: 70, height: 60 }],
    imageAssetId: 'a'.repeat(64),
  };
  const old = makeNode('dialog', { x: 460, y: 100 });
  old.seq = records.workspace.nextSeq++;
  old.canvasId = canvasId;
  old.frozenInputs = [
    {
      id: 'ink-source',
      seq: 0,
      kind: 'image',
      parentIds: [],
      text: '',
      sourceTitle: '手写选区',
      selection,
      inkLink: link,
    },
  ];
  records.nodes.push(old);
  records.ink.push({
    id: link.strokeId,
    canvasId,
    width: 3,
    color: '#000000',
    points: [{ ...at, pressure: 0.6 }],
  });
  const restored = restoreNode(validateRecords(records).nodes.at(-1)!);
  expect(restored.frozenInputs).toBeUndefined();
  expect(restored.references).toHaveLength(1);
  expect(restoreNode(restored)).toBe(restored);
  const ref = restored.references[0];
  expect(ref).toMatchObject({ selection, inkLink: link });
  ref.route = { x: 180, y: 140 };
  ref.toAnchor = { side: 'top', offset: 0.7 };
  records.nodes[records.nodes.length - 1] = restored;
  const imported = prepareImport({ ...validateRecords(records), assets: [] }, records, 'open');
  const canvas = new WorkspaceStore(imported).getCanvas(imported.workspace.activeCanvasId)!;
  const edges = visibleEdges(canvas).filter((edge) => edge.reference.inkLink);
  expect(edges).toHaveLength(1);
  const copy = edges[0].reference;
  expect(copy).toMatchObject({ route: ref.route, toAnchor: ref.toAnchor, selection });
  expect(inkRegion(copy, canvas.ink)?.point).toEqual(link.from);
  expect(buildContext({}, edges[0].to, '解释一下').turnImages).toEqual([selection.imageAssetId]);
});
