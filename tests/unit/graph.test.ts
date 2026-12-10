import { describe, expect, it } from 'vitest';
import {
  ancestors,
  autoLayout,
  canCollapse,
  createQuestion,
  exclusiveBranch,
  resolveArrow,
  visibleEdges,
} from '../../src/core/graph';
import { WorkspaceStore } from '../../src/core/store';
import { buildContext } from '../../src/core/context';
import { wholeSource } from '../../src/core/types';
import { readingWorkspace } from '../fixtures/reading';

function fixture() {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const [left, right, branch, other, child, joint] = canvas.nodes;
  return { canvas, left, right, branch, other, child, joint };
}

describe('arrow destination semantics', () => {
  it('creates an empty dialog at the release point', () => {
    const { canvas, left } = fixture();
    const at = { x: 850, y: 740 };
    const result = resolveArrow(canvas, [wholeSource(left)], at);
    expect(result).toMatchObject({
      kind: 'created',
      node: { ...at, turns: [], references: [{ sourceId: left.id }] },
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

  it('returns placement for answered destinations without editing the graph', () => {
    const { canvas, branch, child } = fixture();
    const before = structuredClone(canvas);
    const result = resolveArrow(canvas, [wholeSource(child)], child, branch.id);
    expect(result).toMatchObject({
      kind: 'placing',
      viaIds: [branch.id],
      sources: [wholeSource(child), wholeSource(branch)],
    });
    expect(canvas).toEqual(before);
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
