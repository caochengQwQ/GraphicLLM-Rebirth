import {
  makeNode,
  questionDefaultSize,
  uid,
  wholeSource,
  NODE_SIZES,
  lastAnswered,
  type Canvas,
  type GraphNode,
  type InputSource,
  type Point,
  type Reference,
  type Rect,
  type Turn,
} from './types';
import { intersects } from './geometry';
import { canonicalY, displayOffset, displayRect, dockSide, scrollBindings } from './docking';

/** Removed nodes exist only in the store's in-memory undo history. */
export function deleteNodes(canvas: Canvas, nodeIds: string[]): Canvas {
  const removed = new Set(nodeIds);
  return {
    ...canvas,
    nodes: canvas.nodes
      .filter((node) => !removed.has(node.id))
      .map((node) => {
        const references = node.references.filter((ref) => !removed.has(ref.sourceId));
        return references.length === node.references.length ? node : { ...node, references };
      }),
    ink: canvas.ink.filter((stroke) => !stroke.anchor || !removed.has(stroke.anchor.sourceId)),
  };
}

export function floatingRects(canvas: Canvas, excludeId?: string): Array<Rect & { id: string }> {
  const bindings = scrollBindings(canvas);
  return canvas.nodes
    .filter(
      (node) =>
        node.id !== excludeId && !node.archivedAt && !node.collapsed && !dockSide(canvas.view, node.id),
    )
    .map((node) => ({ id: node.id, ...displayRect(node, canvas.view, bindings) }));
}

/** Place a question near its inputs without rearranging existing windows. */
export function vacantQuestionPosition(
  canvas: Canvas,
  sources: InputSource[],
  visible?: undefined,
  preferred?: undefined,
  size?: { width: number; height: number },
): Point;
export function vacantQuestionPosition(
  canvas: Canvas,
  sources: InputSource[],
  visible: Rect,
  preferred?: Point,
  size?: { width: number; height: number },
  avoid?: Rect[],
): Point | undefined;
export function vacantQuestionPosition(
  canvas: Canvas,
  sources: InputSource[],
  visible?: Rect,
  preferred?: Point,
  size = questionDefaultSize(sources),
  avoid: Rect[] = [],
): Point | undefined {
  const nodes = floatingRects(canvas);
  const { width, height } = size;
  if (visible) {
    if (visible.width < width || visible.height < height) return;
    const gap = 20 / canvas.view.viewport.zoom;
    const obstacles = [...nodes, ...avoid].filter((node) =>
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
      const at = {
        x: origin.x + column * (width + 60),
        y: origin.y + (row % 2 ? -1 : 1) * Math.ceil(row / 2) * (height + 60),
      };
      if (
        !nodes.some((node) =>
          intersects({ x: at.x - 24, y: at.y - 24, width: width + 48, height: height + 48 }, node),
        )
      )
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
    node.references.forEach((ref) => {
      if (!ref.inkLink) walk(ref.sourceId);
    });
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

export function sourceProblem(canvas: Canvas, sources: InputSource[], targetId?: string): string | undefined {
  if (!sources.length) return '请先选择一个来源。';
  for (const source of sources) {
    if (source.inkLink) continue;
    const node = canvas.nodes.find((item) => item.id === source.sourceId);
    if (!node || node.archivedAt) return '找不到引用来源。';
    if (
      node.kind === 'dialog' &&
      !node.turns.some((turn) => turn.id === source.selection.turnId && turn.status === 'answered')
    )
      return '请等待来源节点完成回答。';
    if (targetId && ancestors(canvas, source.sourceId).some((item) => item.id === targetId))
      return '不能创建循环引用。';
  }
}

/** Find a non-overlapping canvas position closest to `preferred` for a node of `size`. */
export function vacantPositionNear(
  canvas: Canvas,
  preferred: Point,
  size: { width: number; height: number } = NODE_SIZES.M,
  excludeId?: string,
): Point {
  const nodes = floatingRects(canvas, excludeId);
  const gap = 24;
  const clear = (at: Point) =>
    !nodes.some((node) =>
      intersects(
        { x: at.x - gap, y: at.y - gap, width: size.width + gap * 2, height: size.height + gap * 2 },
        node,
      ),
    );
  if (clear(preferred)) return preferred;
  const stepX = size.width + 60;
  const stepY = size.height + 40;
  const minY = Math.min(preferred.y, 40);
  const slots: { x: number; y: number }[] = [];
  for (let column = 0; column < 8; column++)
    for (let row = -12; row <= 12; row++) slots.push({ x: column * stepX, y: row * stepY });
  // 由近到远找空位，连续新建的卡片才会聚在一起，不会一直往下排到屏幕外。
  slots.sort((a, b) => a.x + Math.abs(a.y) - b.x - Math.abs(b.y) || b.y - a.y);
  for (const slot of slots) {
    const at = { x: preferred.x + slot.x, y: preferred.y + slot.y };
    if (at.y >= minY && clear(at)) return at;
  }
  return { x: Math.max(preferred.x, ...nodes.map((node) => node.x + node.width + 80)), y: preferred.y };
}

export function createQuestion(
  canvas: Canvas,
  sources: InputSource[],
  at: Point,
  { width, height } = questionDefaultSize(sources),
): GraphNode {
  const node = makeNode('dialog', at);
  node.references = uniqueSources(sources).map((source) => ({ ...source, id: uid() }));
  return { ...node, width, height, canvasId: canvas.id };
}

export function editTurnContext(node: GraphNode, turnId: string) {
  const index = node.turns.findIndex((turn) => turn.id === turnId && turn.status === 'answered');
  if (index < 0) return;
  const turn = node.turns[index];
  const previous = node.turns
    .slice(0, index)
    .reverse()
    .find((item) => item.status === 'answered');
  return {
    turn,
    sources: previous
      ? [wholeSource(node, previous.id)]
      : node.references.map(({ sourceId, selection, inkLink }) => ({ sourceId, selection, inkLink })),
    frozenInputs: previous ? undefined : node.frozenInputs,
  };
}

export type ArrowResult =
  | { kind: 'created' | 'added'; node: GraphNode }
  | { kind: 'placing'; sources: InputSource[]; viaIds: string[] }
  | { kind: 'invalid'; message: string };

export function resolveArrow(
  canvas: Canvas,
  sources: InputSource[],
  at: Point,
  targetId?: string,
): ArrowResult {
  const problem = sourceProblem(canvas, sources);
  if (problem) return { kind: 'invalid', message: problem };
  const target = canvas.nodes.find((node) => node.id === targetId);
  if (!target) return { kind: 'created', node: createQuestion(canvas, sources, at) };
  if (target.kind !== 'dialog') return { kind: 'invalid', message: '请将箭头指向空白画布或问题节点。' };
  if (target.archivedAt || target.collapsed) return { kind: 'invalid', message: '找不到引用来源。' };
  if (sources.some((source) => source.sourceId === target.id))
    return { kind: 'invalid', message: '请将箭头指向其他节点或空白处。' };
  if (lastAnswered(target)) {
    return {
      kind: 'placing',
      sources: uniqueSources([...sources, wholeSource(target)]),
      viaIds: [target.id],
    };
  }
  if (target.turns.length) return { kind: 'invalid', message: '请等待回答完成，或先重试失败的问题。' };
  const cycle = sourceProblem(canvas, sources, target.id);
  if (cycle) return { kind: 'invalid', message: cycle };
  const references = uniqueSources([...target.references, ...sources]).map(
    (source) =>
      target.references.find(
        (ref) =>
          ref.sourceId === source.sourceId &&
          JSON.stringify(ref.selection) === JSON.stringify(source.selection),
      ) ?? { ...source, id: uid() },
  );
  return { kind: 'added', node: { ...target, references } };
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
  const bindings = scrollBindings(canvas);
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
    .filter((n) => !n.archivedAt && !n.collapsed && !dockSide(canvas.view, n.id))
    .forEach((n) => {
      const rank = ranks.get(n.id)!;
      widths.set(rank, Math.max(widths.get(rank) ?? 0, n.width));
    });
  const xFor = (rank: number) =>
    64 + [...widths].filter(([r]) => r < rank).reduce((total, [, width]) => total + width + 140, 0);
  for (const node of canvas.nodes.filter(
    (n) => !n.archivedAt && !n.collapsed && !dockSide(canvas.view, n.id),
  )) {
    const rank = ranks.get(node.id)!;
    const top = 95 + (rows.get(rank) ?? 0);
    const view = canvas.view;
    placed.set(node.id, {
      x: xFor(rank),
      y: canonicalY(view.viewport.y + top * view.viewport.zoom, view, displayOffset(view, bindings, node.id)),
    });
    rows.set(rank, (rows.get(rank) ?? 0) + node.height + 70);
  }
  return {
    ...canvas,
    nodes: canvas.nodes.map((n) => {
      const at = placed.get(n.id);
      if (!at) return n;
      return {
        ...n,
        ...at,
        references: n.references.some((ref) => ref.route)
          ? n.references.map(({ route: _route, ...ref }) => ref)
          : n.references,
      };
    }),
  };
}

export interface VisibleEdge {
  id: string;
  from: Pick<GraphNode, 'id'>;
  to: GraphNode;
  reference: Reference;
  referenceIndex: number;
  collapsedIds: string[];
}
export function visibleEdges(canvas: Canvas): VisibleEdge[] {
  const map = new Map(canvas.nodes.map((n) => [n.id, n]));
  const result: VisibleEdge[] = [];
  for (const target of canvas.nodes.filter((n) => !n.archivedAt && !n.collapsed)) {
    const walk = (ref: Reference, hidden: string[], seen: Set<string>, edgeRef: Reference, index: number) => {
      if (seen.has(ref.sourceId)) return;
      const source = ref.inkLink ? undefined : map.get(ref.sourceId);
      if (!ref.inkLink && (!source || source.archivedAt)) return;
      if (source?.collapsed) {
        const next = new Set([...seen, source.id]);
        source.references.forEach((upstream) => walk(upstream, [...hidden, source.id], next, edgeRef, index));
      } else
        result.push({
          id: `${ref.sourceId}-${edgeRef.id}-${hidden.join('-')}`,
          from: source ?? { id: ref.sourceId },
          to: target,
          reference: hidden.length ? { ...edgeRef, selection: ref.selection, inkLink: ref.inkLink } : edgeRef,
          referenceIndex: index,
          collapsedIds: hidden,
        });
    };
    target.references.forEach((ref, index) => walk(ref, [], new Set(), ref, index));
  }
  return result;
}

export function canCollapse(canvas: Canvas, id: string): boolean {
  const node = canvas.nodes.find((n) => n.id === id);
  return (
    !!node &&
    node.kind === 'dialog' &&
    !!lastAnswered(node) &&
    node.references.length > 0 &&
    canvas.nodes.some((n) => !n.archivedAt && n.references.some((ref) => ref.sourceId === id))
  );
}

interface GraphEntry {
  canvasId: string;
  references: { sourceId: string; inkLink?: unknown; selection?: { turnId?: string } }[];
  turns?: Pick<Turn, 'id' | 'status'>[];
}
/** 引用图的共同约束：来源在同一画布、无循环，且引用的轮次已有回答。 */
export function graphError(nodes: ReadonlyMap<string, GraphEntry>, allowInk = false): string | undefined {
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string, node: GraphEntry): string | undefined => {
    if (visited.has(id)) return;
    if (visiting.has(id)) return '引用关系存在循环。';
    visiting.add(id);
    for (const { sourceId, inkLink, selection } of node.references) {
      if (allowInk && inkLink) continue;
      const source = nodes.get(sourceId);
      if (source?.canvasId !== node.canvasId) return '引用来源不在当前画布中。';
      const turnId = selection?.turnId;
      if (
        turnId !== undefined &&
        source.turns &&
        !source.turns.some((turn) => turn.id === turnId && turn.status === 'answered')
      )
        return '引用的对话轮次不存在。';
      const error = visit(sourceId, source);
      if (error) return error;
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const [id, node] of nodes) {
    const error = visit(id, node);
    if (error) return error;
  }
}
