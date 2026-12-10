import {
  makeNode,
  uid,
  wholeSource,
  QUESTION_SIZE,
  type Canvas,
  type GraphNode,
  type InputSource,
  type Point,
  type Reference,
  type Rect,
} from './types';
import { intersects } from './geometry';

/** Removed nodes exist only in the store's in-memory undo history. */
export function deleteNodes(canvas: Canvas, nodeIds: string[]): Canvas {
  const removed = new Set(nodeIds);
  return {
    ...canvas,
    nodes: canvas.nodes
      .filter((node) => !removed.has(node.id))
      .map((node) => ({
        ...node,
        references: node.references.filter((reference) => !removed.has(reference.sourceId)),
      })),
    ink: canvas.ink.filter(
      (stroke) =>
        !removed.has(stroke.sourceId ?? '') &&
        !stroke.points.some((point) => point.anchor && removed.has(point.anchor.sourceId)),
    ),
  };
}

/** Place a question near its inputs without rearranging existing windows. */
export function vacantQuestionPosition(canvas: Canvas, sources: InputSource[]): Point;
export function vacantQuestionPosition(
  canvas: Canvas,
  sources: InputSource[],
  visible: Rect,
  preferred?: Point,
): Point | undefined;
export function vacantQuestionPosition(
  canvas: Canvas,
  sources: InputSource[],
  visible?: Rect,
  preferred?: Point,
): Point | undefined {
  const nodes = canvas.nodes.filter((node) => !node.archivedAt && !node.collapsed);
  if (visible) {
    const { width, height } = QUESTION_SIZE;
    if (visible.width < width || visible.height < height) return;
    const gap = 20 / canvas.viewport.zoom;
    const obstacles = nodes.filter(
      (node) =>
        !node.dock &&
        intersects(node, {
          x: visible.x - gap,
          y: visible.y - gap,
          width: visible.width + gap * 2,
          height: visible.height + gap * 2,
        }),
    );
    const near = preferred ?? {
      x: visible.x + (visible.width - width) / 2,
      y: visible.y + (visible.height - height) / 2,
    };
    const axis = (low: number, high: number, preferred: number, values: number[]) => {
      const clamped = Math.max(low, Math.min(high, preferred));
      const candidates = [...new Set(values.filter((value) => value >= low && value <= high))].sort(
        (a, b) => Math.abs(a - clamped) - Math.abs(b - clamped),
      );
      return [...new Set([clamped, low, high, ...candidates.slice(0, 45)])];
    };
    const xs = axis(
      visible.x,
      visible.x + visible.width - width,
      near.x,
      obstacles.flatMap((node) => [node.x - width - gap, node.x + node.width + gap]),
    );
    const ys = axis(
      visible.y,
      visible.y + visible.height - height,
      near.y,
      obstacles.flatMap((node) => [node.y - height - gap, node.y + node.height + gap]),
    );
    const candidates = xs
      .flatMap((x) => ys.map((y) => ({ x, y })))
      .sort((a, b) => Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y));
    return candidates.find(
      (at) =>
        !obstacles.some((node) =>
          intersects(node, {
            x: at.x - gap,
            y: at.y - gap,
            width: width + gap * 2,
            height: height + gap * 2,
          }),
        ),
    );
  }
  const inputs = nodes.filter((node) => sources.some((source) => source.sourceId === node.id));
  const origin = {
    x: inputs.length ? Math.max(...inputs.map((node) => node.x + node.width)) + 80 : 80,
    y: inputs.length ? Math.min(...inputs.map((node) => node.y)) : 115,
  };
  for (let column = 0; column < 8; column++) {
    for (let row = 0; row < 17; row++) {
      const at = { x: origin.x + column * 430, y: origin.y + (row % 2 ? -1 : 1) * Math.ceil(row / 2) * 400 };
      if (!nodes.some((node) => intersects({ x: at.x - 24, y: at.y - 24, width: 418, height: 388 }, node)))
        return at;
    }
  }
  return { x: Math.max(origin.x, ...nodes.map((node) => node.x + node.width + 80)), y: origin.y };
}

export function ancestors(canvas: Canvas, id: string): GraphNode[] {
  const map = new Map(canvas.nodes.map((n) => [n.id, n]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const result: GraphNode[] = [];
  const walk = (nodeId: string) => {
    if (visiting.has(nodeId)) throw new Error('引用关系存在循环。');
    if (visited.has(nodeId)) return;
    const node = map.get(nodeId);
    if (!node) throw new Error('找不到引用来源。');
    visiting.add(nodeId);
    node.references.forEach((ref) => walk(ref.sourceId));
    visiting.delete(nodeId);
    visited.add(nodeId);
    result.push(node);
  };
  walk(id);
  return result;
}

export function uniqueSources(sources: InputSource[]): InputSource[] {
  const keys = new Set<string>();
  return sources.filter((source) => {
    const key = JSON.stringify([source.sourceId, source.selection]);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

function validateSources(canvas: Canvas, sources: InputSource[], targetId?: string) {
  if (!sources.length) throw new Error('请先选择一个来源。');
  for (const source of sources) {
    const path = ancestors(canvas, source.sourceId);
    const node = path.at(-1)!;
    if (node.kind === 'question' && node.status !== 'answered') throw new Error('请等待来源节点完成回答。');
    if (targetId && path.some((n) => n.id === targetId)) throw new Error('不能创建循环引用。');
  }
}

function freezeSources(canvas: Canvas, sources: InputSource[]): InputSource[] {
  return sources.map((source) => {
    const node = canvas.nodes.find((n) => n.id === source.sourceId);
    return node?.kind === 'conversation'
      ? {
          ...source,
          selection: {
            ...source.selection,
            conversationSnapshot: source.selection.conversationSnapshot ?? node.content,
          },
        }
      : source;
  });
}

export function createQuestion(
  canvas: Canvas,
  sources: InputSource[],
  at: Point,
): { canvas: Canvas; node: GraphNode } {
  if (sources.length) validateSources(canvas, sources);
  const node = makeNode('question', at);
  node.references = uniqueSources(freezeSources(canvas, sources)).map((source) => ({ ...source, id: uid() }));
  return { canvas: { ...canvas, nodes: [...canvas.nodes, node] }, node };
}

export type ArrowResult =
  | { kind: 'created' | 'added'; canvas: Canvas; nodeId: string }
  | { kind: 'placing'; sources: InputSource[]; viaId: string };

/** An answered destination never changes the graph before a later placement press. */
export function resolveArrow(
  canvas: Canvas,
  sources: InputSource[],
  at: Point,
  targetId?: string,
): ArrowResult {
  validateSources(canvas, sources);
  sources = freezeSources(canvas, sources);
  const target = targetId ? canvas.nodes.find((n) => n.id === targetId) : undefined;
  if (!target) {
    const result = createQuestion(canvas, sources, at);
    return { kind: 'created', canvas: result.canvas, nodeId: result.node.id };
  }
  if (target.kind !== 'question') throw new Error('请将箭头指向空白画布或问题节点。');
  if (sources.some((s) => s.sourceId === target.id)) throw new Error('请将箭头指向其他节点或空白处。');
  if (target.status === 'answered') {
    return { kind: 'placing', sources: uniqueSources([...sources, wholeSource(target)]), viaId: target.id };
  }
  if (target.status !== 'draft') throw new Error('请等待回答完成，或先重试失败的问题。');
  validateSources(canvas, sources, target.id);
  const additions = uniqueSources([...target.references, ...sources]);
  const references: Reference[] = additions.map((source) => {
    const existing = target.references.find(
      (ref) =>
        ref.sourceId === source.sourceId &&
        JSON.stringify(ref.selection) === JSON.stringify(source.selection),
    );
    return existing ?? { ...source, id: uid() };
  });
  return {
    kind: 'added',
    nodeId: target.id,
    canvas: { ...canvas, nodes: canvas.nodes.map((n) => (n.id === target.id ? { ...n, references } : n)) },
  };
}

export interface ContextPlan {
  attachments?: { sourceId: string; image: string }[];
  shared: GraphNode[];
  branches: { reference: Reference; nodes: GraphNode[]; pathIds: string[] }[];
  ordered: GraphNode[];
}

export function buildContext(canvas: Canvas, nodeId: string): ContextPlan {
  const target = canvas.nodes.find((n) => n.id === nodeId);
  if (!target) throw new Error('找不到问题节点。');
  const nodeKey = (n: GraphNode) => JSON.stringify([n.id, n.kind === 'conversation' ? n.content : null]);
  const paths = target.references.map((ref) => {
    const path: GraphNode[] = [],
      seen = new Set<string>();
    const walk = (input: InputSource) => {
      const source = canvas.nodes.find((n) => n.id === input.sourceId)!;
      if (!source) throw new Error('找不到引用来源。');
      const node =
        source.kind === 'conversation' && input.selection.conversationSnapshot !== undefined
          ? { ...source, content: input.selection.conversationSnapshot }
          : source;
      const key = nodeKey(node);
      if (seen.has(key)) return;
      seen.add(key);
      node.references.forEach(walk);
      path.push(node);
    };
    ancestors(canvas, ref.sourceId);
    walk(ref);
    return path;
  });
  const counts = new Map<string, number>();
  paths.forEach((path) =>
    path.forEach((node) => counts.set(nodeKey(node), (counts.get(nodeKey(node)) ?? 0) + 1)),
  );
  const ordered = [...new Map(paths.flat().map((n) => [nodeKey(n), n])).values()];
  return {
    ordered,
    attachments: [...ordered, target]
      .filter((node) => node.image)
      .map((node) => ({ sourceId: node.id, image: node.image! })),
    shared: ordered.filter((n) => (counts.get(nodeKey(n)) ?? 0) > 1),
    branches: paths.map((path, i) => ({
      reference: target.references[i],
      nodes: path.filter((n) => counts.get(nodeKey(n)) === 1),
      pathIds: path.map((n) => n.id),
    })),
  };
}

export function serializeContext(plan: ContextPlan): string {
  const entry = (n: GraphNode) => ({
    id: n.id,
    title: n.title,
    kind: n.kind,
    attachedImage: n.image ? true : undefined,
    ...(n.kind === 'question'
      ? { question: n.question, answer: n.answer, answerMode: n.answerMode }
      : { content: n.content }),
    references: n.references.map((ref) => ({
      sourceId: ref.sourceId,
      selection: { ...ref.selection, image: ref.selection.image ? '[attached image]' : undefined },
    })),
  });
  return JSON.stringify(
    {
      contextScope:
        'Full referenced nodes and their explicit upstream paths; selections indicate question focus.',
      sharedBackground: plan.shared.map(entry),
      selectedBranches: plan.branches.map((branch) => ({
        focus: {
          sourceId: branch.reference.sourceId,
          ...branch.reference.selection,
          image: branch.reference.selection.image ? '[attached image]' : undefined,
        },
        upstreamPath: branch.pathIds,
        contribution: branch.nodes.map(entry),
      })),
    },
    null,
    2,
  );
}

/** Stop at a junction if any incoming source lies outside the selected branch. */
export function exclusiveBranch(canvas: Canvas, rootIds: string[]): string[] {
  const included = new Set(rootIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of canvas.nodes) {
      if (
        !included.has(node.id) &&
        node.references.length &&
        node.references.every((ref) => included.has(ref.sourceId))
      ) {
        included.add(node.id);
        changed = true;
      }
    }
  }
  return [...included];
}

export function autoLayout(canvas: Canvas): Canvas {
  const ranks = new Map<string, number>();
  const rows = new Map<number, number>();
  const placed = new Map<string, Point>();
  for (const node of canvas.nodes) {
    for (const n of ancestors(canvas, node.id)) {
      if (ranks.has(n.id)) continue;
      ranks.set(
        n.id,
        n.references.length ? 1 + Math.max(...n.references.map((r) => ranks.get(r.sourceId) ?? 0)) : 0,
      );
    }
  }
  const widths = new Map<number, number>();
  canvas.nodes
    .filter((n) => !n.archivedAt && !n.collapsed && !n.dock)
    .forEach((n) => {
      const rank = ranks.get(n.id)!;
      widths.set(rank, Math.max(widths.get(rank) ?? 0, n.width));
    });
  const xFor = (rank: number) =>
    64 + [...widths].filter(([r]) => r < rank).reduce((total, [, width]) => total + width + 140, 0);
  for (const node of canvas.nodes.filter((n) => !n.archivedAt && !n.collapsed && !n.dock)) {
    const rank = ranks.get(node.id)!;
    placed.set(node.id, { x: xFor(rank), y: 95 + (rows.get(rank) ?? 0) });
    rows.set(rank, (rows.get(rank) ?? 0) + node.height + 70);
  }
  return {
    ...canvas,
    nodes: canvas.nodes.map((n) => ({
      ...n,
      ...placed.get(n.id),
      references: n.references.map(({ route: _route, ...ref }) => ref),
    })),
  };
}

export interface VisibleEdge {
  id: string;
  from: GraphNode;
  to: GraphNode;
  reference: Reference;
  collapsedIds: string[];
}
export function visibleEdges(canvas: Canvas): VisibleEdge[] {
  const map = new Map(canvas.nodes.map((n) => [n.id, n]));
  const result: VisibleEdge[] = [];
  for (const target of canvas.nodes.filter((n) => !n.archivedAt && !n.collapsed)) {
    const walk = (ref: Reference, hidden: string[], seen: Set<string>, edgeRef: Reference) => {
      if (seen.has(ref.sourceId)) return;
      const source = map.get(ref.sourceId);
      if (!source || source.archivedAt) return;
      if (source.collapsed) {
        const next = new Set([...seen, source.id]);
        source.references.forEach((upstream) => walk(upstream, [...hidden, source.id], next, edgeRef));
      } else
        result.push({
          id: `${source.id}-${edgeRef.id}-${hidden.join('-')}`,
          from: source,
          to: target,
          reference: hidden.length ? { ...edgeRef, selection: ref.selection } : edgeRef,
          collapsedIds: hidden,
        });
    };
    target.references.forEach((ref) => walk(ref, [], new Set(), ref));
  }
  return result;
}

export function canCollapse(canvas: Canvas, id: string): boolean {
  const node = canvas.nodes.find((n) => n.id === id);
  return (
    !!node &&
    node.kind === 'question' &&
    node.status === 'answered' &&
    node.references.length > 0 &&
    canvas.nodes.some((n) => !n.archivedAt && n.references.some((ref) => ref.sourceId === id))
  );
}
