import { describe, expect, it } from 'vitest';
import {
  ancestors,
  autoLayout,
  buildContext,
  canCollapse,
  createQuestion,
  exclusiveBranch,
  resolveArrow,
  serializeContext,
  visibleEdges,
} from '../../src/core/graph';
import { makeCanvas, makeNode, wholeSource, type Canvas, type GraphNode } from '../../src/core/types';

function fixture() {
  let canvas = makeCanvas('Test');
  const root = makeNode('document', { x: 0, y: 0 }, 'Root');
  root.content = 'Common source';
  const unrelated = makeNode('document', { x: 10, y: 10 }, 'Unrelated');
  unrelated.content = 'Never included';
  canvas.nodes = [root, unrelated];
  const add = (sources: GraphNode[], title: string) => {
    const result = createQuestion(canvas, sources.map(wholeSource), { x: 600, y: 0 });
    result.node.question = title;
    result.node.title = title;
    result.node.answer = title + ' answer';
    result.node.status = 'answered';
    canvas = result.canvas;
    return result.node;
  };
  const a = add([root], 'Branch A');
  const b = add([root], 'Branch B');
  const follow = add([a], 'Follow A');
  const joint = add([follow, b], 'Joint');
  return { canvas, root, unrelated, a, b, follow, joint };
}

describe('context graph invariants', () => {
  it('inherits the selected branch and common source, excluding siblings and colocated bases', () => {
    const { canvas, root, a, follow, b, unrelated } = fixture();
    const context = buildContext(canvas, follow.id);
    expect(context.ordered.map((n) => n.id)).toEqual([root.id, a.id]);
    expect(context.ordered).not.toContain(b);
    expect(context.ordered).not.toContain(unrelated);
  });
  it('deduplicates shared ancestors while retaining the distinct paths of a joint question', () => {
    const { canvas, root, a, b, follow, joint } = fixture();
    const plan = buildContext(canvas, joint.id);
    expect(plan.shared.map((n) => n.id)).toEqual([root.id]);
    expect(plan.branches[0].nodes.map((n) => n.id)).toEqual([a.id, follow.id]);
    expect(plan.branches[1].nodes.map((n) => n.id)).toEqual([b.id]);
    expect(plan.branches[0].pathIds).toEqual([root.id, a.id, follow.id]);
    expect(plan.ordered.map((n) => n.id)).toEqual([root.id, a.id, follow.id, b.id]);
  });
  it('preserves the complete context under archive, collapse, resize, routing, and layout changes', () => {
    const { canvas, joint } = fixture();
    const original = serializeContext(buildContext(canvas, joint.id));
    const changed = autoLayout({
      ...canvas,
      nodes: canvas.nodes.map((n) => ({
        ...n,
        archivedAt: new Date().toISOString(),
        collapsed: true,
        width: 900,
        references: n.references.map((r) => ({ ...r, route: { x: 999, y: -200 } })),
      })),
    });
    expect(serializeContext(buildContext(changed, joint.id))).toBe(original);
  });
  it('retains separate focused passages from the same source and stores common background once', () => {
    const { canvas, root } = fixture();
    const selections = ['first passage', 'second passage'].map((quote) => ({
      sourceId: root.id,
      selection: { kind: 'text' as const, quote },
    }));
    const result = createQuestion(canvas, selections, { x: 20, y: 20 });
    const plan = buildContext(result.canvas, result.node.id);
    expect(plan.shared.map((n) => n.id)).toEqual([root.id]);
    expect(plan.branches).toHaveLength(2);
    expect(
      JSON.parse(serializeContext(plan)).selectedBranches.map(
        (b: { focus: { quote: string } }) => b.focus.quote,
      ),
    ).toEqual(['first passage', 'second passage']);
  });
  it('rejects dangling inputs, unfinished sources, and cyclic imported graphs', () => {
    const { canvas, root } = fixture();
    expect(() =>
      createQuestion(canvas, [{ sourceId: 'missing', selection: { kind: 'whole', quote: '' } }], root),
    ).toThrow();
    const draft = createQuestion(canvas, [wholeSource(root)], root);
    expect(() => createQuestion(draft.canvas, [wholeSource(draft.node)], root)).toThrow();
    const cyclic: Canvas = {
      ...canvas,
      nodes: canvas.nodes.map((n) =>
        n.id === root.id
          ? { ...n, references: [{ id: 'loop', sourceId: root.id, selection: { kind: 'whole', quote: '' } }] }
          : n,
      ),
    };
    expect(() => ancestors(cyclic, root.id)).toThrow(/循环/);
  });
});

describe('arrow destination state machine', () => {
  it('creates a blank node exactly at the release point without submitting', () => {
    const { canvas, root } = fixture();
    const at = { x: 850, y: 740 };
    const result = resolveArrow(canvas, [wholeSource(root)], at);
    expect(result.kind).toBe('created');
    if (result.kind === 'placing') throw new Error();
    const node = result.canvas.nodes.at(-1)!;
    expect(node).toMatchObject({ ...at, question: '', answer: '', status: 'draft' });
    expect(node.references[0].sourceId).toBe(root.id);
  });
  it('adds references to an existing draft without replacing text or creating another node', () => {
    const { canvas, root, unrelated } = fixture();
    const draft = createQuestion(canvas, [wholeSource(root)], root);
    draft.node.question = 'An unfinished question';
    const result = resolveArrow(draft.canvas, [wholeSource(unrelated)], root, draft.node.id);
    if (result.kind === 'placing') throw new Error();
    expect(result.kind).toBe('added');
    expect(result.canvas.nodes.length).toBe(draft.canvas.nodes.length);
    expect(result.canvas.nodes.at(-1)).toMatchObject({
      question: 'An unfinished question',
      references: [{ sourceId: root.id }, { sourceId: unrelated.id }],
    });
  });
  it('ignores duplicate references but allows distinct passages', () => {
    const { canvas, root } = fixture();
    const draft = createQuestion(canvas, [wholeSource(root)], root);
    const result = resolveArrow(draft.canvas, [wholeSource(root)], root, draft.node.id);
    if (result.kind === 'placing') throw new Error();
    expect(result.canvas.nodes.at(-1)!.references).toHaveLength(1);
  });
  it('does not mutate or create a node when an answered destination is confirmed', () => {
    const { canvas, a, unrelated } = fixture();
    const before = JSON.stringify(canvas);
    const result = resolveArrow(canvas, [wholeSource(unrelated)], { x: 2, y: 3 }, a.id);
    expect(result.kind).toBe('placing');
    expect(JSON.stringify(canvas)).toBe(before);
    if (result.kind !== 'placing') throw new Error();
    expect(result.sources.map((s) => s.sourceId)).toEqual([unrelated.id, a.id]);
    const placed = createQuestion(canvas, result.sources, { x: 999, y: 888 });
    expect(placed.node).toMatchObject({ x: 999, y: 888, status: 'draft' });
    expect(placed.canvas.nodes.find((n) => n.id === a.id)).toEqual(a);
  });
  it('rejects self references, base destinations, generating destinations, and empty inputs', () => {
    const { canvas, root, a } = fixture();
    expect(() => resolveArrow(canvas, [wholeSource(a)], root, a.id)).toThrow();
    expect(() => resolveArrow(canvas, [wholeSource(a)], root, root.id)).toThrow();
    expect(() => resolveArrow(canvas, [], root)).toThrow();
    expect(createQuestion(canvas, [], root).node.references).toEqual([]);
    const busy = {
      ...canvas,
      nodes: canvas.nodes.map((n) => (n.id === a.id ? { ...n, status: 'generating' as const } : n)),
    };
    expect(() => resolveArrow(busy, [wholeSource(root)], root, a.id)).toThrow();
  });
});

describe('visual organization', () => {
  it('stops branch archive at junctions with external upstream inputs', () => {
    const { canvas, a, follow, b, joint } = fixture();
    expect(exclusiveBranch(canvas, [a.id])).toEqual([a.id, follow.id]);
    expect(exclusiveBranch(canvas, [a.id, b.id])).toContain(joint.id);
  });
  it('projects a collapsed chain onto the connecting arrow and preserves recoverable node IDs', () => {
    const { canvas, root, a, follow, joint } = fixture();
    const hidden = {
      ...canvas,
      nodes: canvas.nodes.map((n) => ([a.id, follow.id].includes(n.id) ? { ...n, collapsed: true } : n)),
    };
    const edge = visibleEdges(hidden).find((e) => e.from.id === root.id && e.to.id === joint.id)!;
    expect(edge.collapsedIds).toEqual([follow.id, a.id]);
    expect(canCollapse(canvas, a.id)).toBe(true);
    expect(canCollapse(canvas, joint.id)).toBe(false);
  });
  it('does not render edges from archived sources and does not mutate logical references', () => {
    const { canvas, a, follow } = fixture();
    const before = JSON.stringify(follow.references);
    const archived = {
      ...canvas,
      nodes: canvas.nodes.map((n) => (n.id === a.id ? { ...n, archivedAt: new Date().toISOString() } : n)),
    };
    expect(visibleEdges(archived).some((e) => e.from.id === a.id)).toBe(false);
    expect(JSON.stringify(archived.nodes.find((n) => n.id === follow.id)!.references)).toBe(before);
    expect(buildContext(archived, follow.id).ordered.some((n) => n.id === a.id)).toBe(true);
  });
});
