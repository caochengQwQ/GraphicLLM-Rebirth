import { freezeReference } from '../core/context';
import { bounds } from '../core/geometry';
import { freezeStroke, translateStroke, type InkGeometry } from '../core/ink';
import {
  uid,
  type Canvas,
  type FrozenContextBlock,
  type GraphNode,
  type InkStroke,
  type Point,
  type Reference,
} from '../core/types';
import { resetStreaming } from './migrations';
import { validateRecords } from './workspaceRecords';

export const NODE_CLIPBOARD_TYPE = 'application/x-graphicllm-nodes';
interface ExternalReference {
  reference: Reference;
  blocks: FrozenContextBlock[];
}
export interface NodeClipboard {
  format: 'graphicllm-nodes';
  version: 2;
  id: string;
  sourceCanvasId: string;
  nodes: GraphNode[];
  ink: InkStroke[];
  external: Record<string, ExternalReference[]>;
}

let clipboard: NodeClipboard | undefined;
export const clipboardState = {
  get: () => clipboard,
  set(value: NodeClipboard) {
    clipboard = value;
  },
  reset() {
    clipboard = undefined;
  },
};

const index = <T extends { id: string }>(values: T[]): Record<string, T> =>
  Object.fromEntries(values.map((value) => [value.id, value]));

function combineFrozen(node: GraphNode, entries: ExternalReference[]) {
  const blocks = new Map((node.frozenInputs ?? []).map((block) => [block.id, block]));
  for (const { blocks: inputs } of entries) {
    for (const block of inputs) {
      if (!blocks.has(block.id) || block.selection) blocks.set(block.id, block);
    }
  }
  return blocks.size ? [...blocks.values()] : undefined;
}

export function copyNodes(
  canvas: Canvas,
  nodeIds: string[],
  inkIds: string[] = [],
  geometry?: Pick<InkGeometry, 'project'>,
): NodeClipboard {
  const selected = new Set(nodeIds);
  const nodes = index(canvas.nodes);
  const external: NodeClipboard['external'] = {};
  const copied = canvas.nodes
    .filter((node) => selected.has(node.id))
    .map((node) => {
      external[node.id] = node.references
        .filter((ref) => !ref.inkLink && !selected.has(ref.sourceId))
        .map((reference) => ({ reference, blocks: freezeReference(nodes, reference) }));
      return {
        ...resetStreaming(node),
        references: node.references.filter((ref) => ref.inkLink || selected.has(ref.sourceId)),
      };
    });
  const selectedInk = new Set(inkIds);
  const ink = canvas.ink.flatMap((stroke) => {
    if (stroke.anchor && selected.has(stroke.anchor.sourceId)) return [stroke];
    if (!selectedInk.has(stroke.id)) return [];
    if (!stroke.anchor) return [stroke];
    const frozen = geometry && freezeStroke(stroke, geometry);
    return frozen ? [frozen] : [];
  });
  return structuredClone({
    format: 'graphicllm-nodes',
    version: 2,
    id: uid(),
    sourceCanvasId: canvas.id,
    nodes: copied,
    ink,
    external,
  });
}

export function parseNodeClipboard(text: string): NodeClipboard {
  if (text.length > 80 * 1024 * 1024) throw new Error('剪贴板中的节点内容过大。');
  const value = JSON.parse(text) as NodeClipboard;
  if (
    value?.format !== 'graphicllm-nodes' ||
    value.version !== 2 ||
    typeof value.id !== 'string' ||
    typeof value.sourceCanvasId !== 'string' ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.ink) ||
    (!value.nodes.length && !value.ink.length) ||
    !value.external ||
    typeof value.external !== 'object'
  )
    throw new Error('不是有效的节点数据。');
  let nextSeq = 1;
  for (const node of value.nodes) {
    if (!Array.isArray(node?.turns)) throw new Error('不是有效的节点数据。');
    nextSeq = Math.max(nextSeq, node.seq + 1, ...node.turns.map((turn) => turn.seq + 1));
  }
  const id = value.sourceCanvasId;
  const nodes = value.nodes.map((node) => ({
    ...node,
    frozenInputs: combineFrozen(node, value.external[node.id] ?? []),
  }));
  validateRecords({
    workspace: {
      id,
      version: 2,
      name: '',
      activeCanvasId: id,
      openCanvasIds: [id],
      closedTabs: [],
      provider: { protocol: 'responses', baseUrl: '', model: '' },
      updatedAt: '',
      nextSeq,
    },
    canvases: [{ id, workspaceId: id, title: '', createdAt: '' }],
    nodes,
    ink: value.ink,
    viewStates: [],
    drafts: [],
  });
  return value;
}

export function pasteNodes(
  payload: NodeClipboard,
  target: Canvas,
  offset: Point,
  moving = false,
  source?: Canvas,
) {
  const moves =
    moving &&
    source?.id === payload.sourceCanvasId &&
    payload.nodes.every(({ id }) => source.nodes.some((node) => node.id === id)) &&
    payload.ink.every(({ id }) => source.ink.some((stroke) => stroke.id === id));
  if (moves && source) {
    const current = copyNodes(
      source,
      payload.nodes.map(({ id }) => id),
      payload.ink.map(({ id }) => id),
    );
    const ink = new Map(payload.ink.map((stroke) => [stroke.id, stroke]));
    current.ink.forEach((stroke) => ink.set(stroke.id, stroke));
    payload = { ...current, ink: [...ink.values()] };
  }

  const nodeIds = new Map(payload.nodes.map((node) => [node.id, moves ? node.id : uid()]));
  const turnIds = new Map(
    payload.nodes.flatMap((node) => node.turns.map((turn) => [turn.id, moves ? turn.id : uid()] as const)),
  );
  const strokeIds = new Map(payload.ink.map((s) => [s.id, moves ? s.id : uid()]));
  const movedStrokeIds = new Set(strokeIds.keys());
  const fromSameCanvas = payload.sourceCanvasId === target.id;
  const targetNodes = index(target.nodes);
  const movePoint = <T extends Point>(point: T) => ({
    ...point,
    x: point.x + offset.x,
    y: point.y + offset.y,
  });
  const copied = payload.nodes.map((node) => {
    const external = payload.external[node.id] ?? [];
    const keep = fromSameCanvas ? external.filter(({ reference }) => targetNodes[reference.sourceId]) : [];
    return {
      ...node,
      ...movePoint(node),
      id: nodeIds.get(node.id) ?? node.id,
      canvasId: target.id,
      turns: node.turns.map((turn) => ({ ...turn, id: turnIds.get(turn.id) ?? turn.id })),
      references: [...node.references, ...keep.map(({ reference }) => reference)].map((ref) => {
        const turnId = ref.selection.turnId;
        return {
          ...ref,
          id: moves ? ref.id : uid(),
          sourceId: nodeIds.get(ref.sourceId) ?? ref.sourceId,
          route: ref.route ? movePoint(ref.route) : undefined,
          routes: ref.routes?.map(movePoint),
          inkLink: ref.inkLink && {
            ...ref.inkLink,
            strokeId: strokeIds.get(ref.inkLink.strokeId) ?? ref.inkLink.strokeId,
          },
          selection: { ...ref.selection, turnId: turnId ? (turnIds.get(turnId) ?? turnId) : undefined },
        };
      }),
      frozenInputs: combineFrozen(
        node,
        external.filter((entry) => !keep.includes(entry)),
      ),
    };
  });
  const ink = payload.ink.map((stroke) => {
    const anchor = stroke.anchor;
    const sourceId = anchor && nodeIds.get(anchor.sourceId);
    const movedAnchor =
      anchor && sourceId
        ? {
            ...anchor,
            sourceId,
            ...(anchor.kind === 'text' && anchor.turnId
              ? { turnId: turnIds.get(anchor.turnId) ?? anchor.turnId }
              : {}),
          }
        : undefined;
    const moved = {
      ...stroke,
      id: strokeIds.get(stroke.id)!,
      canvasId: target.id,
      anchor: movedAnchor,
    };
    return movedAnchor ? moved : translateStroke(moved, offset);
  });
  const copyById = index(copied);
  const inkById = index(ink);
  const sameCanvasMove = moves && fromSameCanvas;
  const nextTarget = {
    ...target,
    nodes: sameCanvasMove
      ? target.nodes.map((node) => copyById[node.id] ?? node)
      : [...target.nodes, ...copied],
    ink: sameCanvasMove ? target.ink.map((stroke) => inkById[stroke.id] ?? stroke) : [...target.ink, ...ink],
  };
  const sourceNodes = source ? index(source.nodes) : {};
  const nextSource =
    moves && source && !fromSameCanvas
      ? {
          ...source,
          nodes: source.nodes
            .filter((node) => !nodeIds.has(node.id))
            .map((node) => {
              const lost = node.references.filter((ref) => nodeIds.has(ref.sourceId));
              if (!lost.length) return node;
              return {
                ...node,
                references: node.references.filter((ref) => !nodeIds.has(ref.sourceId)),
                frozenInputs: combineFrozen(
                  node,
                  lost.map((reference) => ({ reference, blocks: freezeReference(sourceNodes, reference) })),
                ),
              };
            }),
          ink: source.ink.filter((stroke) => !movedStrokeIds.has(stroke.id)),
        }
      : undefined;
  return {
    target: nextTarget,
    source: nextSource,
    ids: copied.map(({ id }) => id),
    inkIds: ink.map(({ id }) => id),
    moved: Boolean(moves),
  };
}

export function pasteOffset(payload: NodeClipboard, at?: Point, count = 1): Point {
  if (!at) return { x: 32 * count, y: 32 * count };
  const origin = bounds([
    ...payload.nodes,
    ...payload.ink.filter((stroke) => !stroke.anchor).flatMap((stroke) => stroke.points),
  ]);
  return { x: at.x - origin.x, y: at.y - origin.y };
}
