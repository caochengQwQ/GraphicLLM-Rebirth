import { expect, it } from 'vitest';
import { buildContext, contextBranches, freezeReference, orderedBlocks } from '../../src/core/context';
import { createQuestion } from '../../src/core/graph';
import { WorkspaceStore } from '../../src/core/store';
import { wholeSource, type GraphNode } from '../../src/core/types';
import { readingWorkspace } from '../fixtures/reading';

const index = (nodes: GraphNode[]) => Object.fromEntries(nodes.map((node) => [node.id, node]));
function fixture() {
  const records = readingWorkspace();
  return new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
}

it('orders parent blocks before children and uses seq then ID independently of route order', () => {
  const canvas = fixture();
  const [left, right, branch, other, child, joint] = canvas.nodes;
  const target = { ...joint, turns: [] };
  const original = buildContext(index(canvas.nodes), target, 'Compare');
  expect(original.ordered.map((block) => block.id)).toEqual([
    left.id,
    right.id,
    branch.turns[0].id,
    other.turns[0].id,
  ]);
  expect(original.materials).toContain(`[BLOCK id=${branch.turns[0].id} type=turn parents=${left.id}]`);
  expect(original.materials).not.toContain(child.turns[0].question);
  const changed = canvas.nodes.map((node) => ({
    ...node,
    title: `Renamed ${node.id}`,
    y: 300,
    references: [...node.references].reverse().map((ref) => ({ ...ref, route: { x: 2, y: 3 } })),
  }));
  const reordered = buildContext(
    index(changed),
    { ...target, references: [...target.references].reverse() },
    'Compare',
  );
  expect(reordered.materials).toBe(original.materials);
  expect(reordered.tail).toContain('Renamed');
  const equalSeq = original.ordered
    .slice(0, 2)
    .map((block) => ({ ...block, seq: 1 }))
    .reverse();
  expect(orderedBlocks(new Map(equalSeq.map((block) => [block.id, block]))).map((block) => block.id)).toEqual(
    [left.id, right.id],
  );
});

it('deduplicates shared background and keeps sibling branches separate', () => {
  const canvas = fixture();
  const [left, , branch, other, child] = canvas.nodes;
  const target = createQuestion(canvas, [wholeSource(child), wholeSource(branch)], { x: 0, y: 0 });
  const plan = contextBranches(index(canvas.nodes), target.references);
  expect(plan.shared.map((block) => block.id)).toEqual([left.id, branch.turns[0].id]);
  expect(plan.branches[0].blocks.map((block) => block.id)).toEqual([child.turns[0].id]);
  expect(buildContext(index(canvas.nodes), target, 'Why?').materials).not.toContain(other.turns[0].id);
});

it('includes only the referenced turn prefix and omits errors and repeat focus', () => {
  const canvas = fixture();
  const branch = canvas.nodes[2];
  const [first] = branch.turns;
  const target = createQuestion(canvas, [wholeSource(branch)], { x: 0, y: 0 });
  const failed = {
    ...first,
    id: 'failed-turn',
    seq: 30,
    status: 'error' as const,
    answer: 'Partial',
    question: 'Failed',
  };
  const later = { ...first, id: 'later-turn', seq: 31, answer: 'Later only', question: 'Continue' };
  const continued = { ...branch, turns: [first, failed, later] };
  const context = buildContext(index([...canvas.nodes, continued]), continued, 'Another question');
  expect(context.materials).toContain('Later only');
  expect(context.materials).toContain(`type=turn parents=${first.id}`);
  expect(context.materials).not.toContain('Partial');
  expect(context.tail).not.toContain('[FOCUS]');
  const frozenAtFirst = buildContext(index([...canvas.nodes, continued]), target, 'Branch question');
  expect(frozenAtFirst.materials).not.toContain('Later only');
  expect(frozenAtFirst.tail).toContain('[FOCUS]');
});

it('preserves opaque frozen IDs, parent dependencies and immutable block text across canvases', () => {
  const canvas = fixture();
  const branch = canvas.nodes[2];
  const sources = index(canvas.nodes);
  const target = createQuestion(canvas, [wholeSource(branch)], { x: 0, y: 0 });
  const frozenInputs = freezeReference(sources, target.references[0]);
  const copied = buildContext({}, { ...target, references: [], frozenInputs }, 'Question');
  const original = buildContext(sources, target, 'Question');
  expect(copied.materials).toBe(original.materials);
  expect(copied.ordered.map(({ id, seq }) => [id, seq])).toEqual(
    original.ordered.map(({ id, seq }) => [id, seq]),
  );
});

it('inherits all answered turns when a whole dialog reference omits turnId', () => {
  const canvas = fixture();
  const [left, , branch, other] = canvas.nodes;
  const joint = {
    ...createQuestion(canvas, [wholeSource(branch), wholeSource(other)], { x: 0, y: 0 }),
    references: [
      { id: 'r1', sourceId: branch.id, selection: { kind: 'whole' as const, quote: '' } },
      { id: 'r2', sourceId: other.id, selection: { kind: 'whole' as const, quote: '' } },
    ],
  };
  const sources = index(canvas.nodes);
  const ctx = buildContext(sources, joint, 'Compare both');
  expect(ctx.ordered.map((block) => block.id)).toContain(left.id);
  expect(ctx.ordered.map((block) => block.id)).toContain(branch.turns[0].id);
  expect(ctx.ordered.map((block) => block.id)).toContain(other.turns[0].id);
  const plan = contextBranches(sources, joint.references);
  expect(plan.branches.flatMap((item) => item.blocks.map((block) => block.id))).toEqual(
    expect.arrayContaining([branch.turns[0].id, other.turns[0].id]),
  );
});
