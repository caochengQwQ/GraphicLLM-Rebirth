import { useSyncExternalStore } from 'react';
import { ancestors } from '../core/graph';
import { bounds } from '../core/geometry';
import { uid, type Canvas, type GraphNode, type InkStroke, type Point, type Workspace } from '../core/types';
import { validateWorkspace } from './persistence';

export const NODE_CLIPBOARD_TYPE = 'application/x-graphicllm-nodes';
export interface NodeClipboard {
  format: 'graphicllm-nodes';
  version: 1;
  id: string;
  sourceCanvasId: string;
  selectedIds: string[];
  nodes: GraphNode[];
  ink: InkStroke[];
}
let clipboard: NodeClipboard | undefined;
let cutId: string | undefined;
const listeners = new Set<() => void>();
export const clipboardState = {
  get: () => clipboard,
  cut: () => cutId,
  set(value: NodeClipboard, cut: boolean) {
    clipboard = value;
    cutId = cut ? value.id : undefined;
    listeners.forEach((fn) => fn());
  },
  cancelCut() {
    cutId = undefined;
    listeners.forEach((fn) => fn());
  },
  reset() {
    clipboard = undefined;
    cutId = undefined;
    listeners.forEach((fn) => fn());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
export const useCutClipboard = () => {
  useSyncExternalStore(clipboardState.subscribe, clipboardState.cut);
  return cutId ? clipboard : undefined;
};

export function copyNodes(canvas: Canvas, ids: string[]): NodeClipboard {
  const selectedIds = canvas.nodes
    .filter((n) => ids.includes(n.id) && !n.archivedAt && !n.collapsed)
    .map((n) => n.id);
  if (!selectedIds.length) throw new Error('请先选择节点。');
  const nodes = [
    ...new Map(selectedIds.flatMap((id) => ancestors(canvas, id)).map((n) => [n.id, n])).values(),
  ];
  const included = new Set(nodes.map((n) => n.id));
  return structuredClone({
    format: 'graphicllm-nodes',
    version: 1,
    id: uid(),
    sourceCanvasId: canvas.id,
    selectedIds,
    nodes,
    ink: canvas.ink.filter((s) =>
      s.sourceId
        ? included.has(s.sourceId)
        : s.points.some((p) => p.anchor && included.has(p.anchor.sourceId)),
    ),
  });
}
export function parseNodeClipboard(text: string): NodeClipboard {
  if (text.length > 80 * 1024 * 1024) throw new Error('剪贴板中的节点内容过大。');
  const value = JSON.parse(text) as NodeClipboard;
  if (
    value?.format !== 'graphicllm-nodes' ||
    value.version !== 1 ||
    typeof value.id !== 'string' ||
    typeof value.sourceCanvasId !== 'string' ||
    !Array.isArray(value.selectedIds) ||
    !value.selectedIds.length
  )
    throw new Error('不是有效的节点数据。');
  const w = validateWorkspace({
    version: 1,
    activeCanvasId: value.sourceCanvasId,
    openCanvasIds: [value.sourceCanvasId],
    closedTabs: [],
    provider: { mode: 'demo', protocol: 'responses', baseUrl: '', model: '' },
    canvases: [
      {
        id: value.sourceCanvasId,
        title: 'Clipboard',
        nodes: value.nodes,
        ink: value.ink,
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    ],
  });
  if (
    new Set(value.selectedIds).size !== value.selectedIds.length ||
    !value.selectedIds.every((id) => w.canvases[0].nodes.some((n) => n.id === id))
  )
    throw new Error('剪贴板缺少选中的节点。');
  return { ...value, nodes: w.canvases[0].nodes, ink: w.canvases[0].ink };
}
export function pasteNodes(
  workspace: Workspace,
  payload: NodeClipboard,
  targetId: string,
  at: Point,
  move = false,
) {
  const target = workspace.canvases.find((c) => c.id === targetId);
  if (!target) throw new Error('目标画布已不存在。');
  const source = workspace.canvases.find((c) => c.id === payload.sourceCanvasId);
  const canMove =
    move && !!source && payload.selectedIds.every((id) => source.nodes.some((n) => n.id === id));
  if (canMove)
    payload = copyNodes(
      {
        ...source!,
        nodes: source!.nodes.map((n) =>
          payload.selectedIds.includes(n.id) ? { ...n, archivedAt: undefined, collapsed: false } : n,
        ),
      },
      payload.selectedIds,
    );
  const selected = payload.nodes.filter((n) => payload.selectedIds.includes(n.id));
  const origin = bounds(selected),
    dx = at.x - origin.x,
    dy = at.y - origin.y;
  if (canMove && targetId === source!.id) {
    return {
      workspace: {
        ...workspace,
        canvases: workspace.canvases.map((c) =>
          c.id === targetId
            ? {
                ...c,
                nodes: c.nodes.map((n) =>
                  payload.selectedIds.includes(n.id)
                    ? {
                        ...n,
                        x: n.x + dx,
                        y: n.y + dy,
                        dock: undefined,
                        references: n.references.map(({ route: _route, ...ref }) => ref),
                      }
                    : n,
                ),
              }
            : c,
        ),
      },
      ids: payload.selectedIds,
      supportCount: 0,
      moved: true,
    };
  }
  const needed = new Set(payload.selectedIds);
  for (const n of payload.nodes)
    if (payload.sourceCanvasId !== targetId || !target.nodes.some((existing) => existing.id === n.id))
      needed.add(n.id);
  const mapping = new Map([...needed].map((id) => [id, uid()]));
  const copied = payload.nodes
    .filter((n) => needed.has(n.id))
    .map((n) => ({
      ...structuredClone(n),
      id: mapping.get(n.id)!,
      x: n.x + dx,
      y: n.y + dy,
      dock: undefined,
      collapsed: false,
      createdAt: new Date().toISOString(),
      archivedAt: payload.selectedIds.includes(n.id) ? undefined : new Date().toISOString(),
      ...(n.status === 'generating'
        ? { status: 'error' as const, error: '复制时回答尚未完成，可以重试。' }
        : {}),
      references: n.references.map(({ route: _route, ...ref }) => ({
        ...structuredClone(ref),
        id: uid(),
        sourceId: mapping.get(ref.sourceId) ?? ref.sourceId,
      })),
    }));
  const ink = payload.ink
    .filter((s) =>
      s.sourceId ? needed.has(s.sourceId) : s.points.some((p) => p.anchor && needed.has(p.anchor.sourceId)),
    )
    .map((s) => ({
      ...structuredClone(s),
      id: uid(),
      sourceId: s.sourceId ? mapping.get(s.sourceId) : undefined,
      points: s.points.map((p) => ({
        ...p,
        x: s.sourceId ? p.x : p.x + dx,
        y: s.sourceId ? p.y : p.y + dy,
        anchor:
          p.anchor && mapping.has(p.anchor.sourceId)
            ? { ...p.anchor, sourceId: mapping.get(p.anchor.sourceId)! }
            : undefined,
      })),
    }));
  return {
    workspace: {
      ...workspace,
      canvases: workspace.canvases.map((c) =>
        c.id === targetId
          ? { ...c, nodes: [...c.nodes, ...copied], ink: [...c.ink, ...ink] }
          : canMove && c.id === source!.id
            ? {
                ...c,
                nodes: c.nodes.map((n) =>
                  payload.selectedIds.includes(n.id) ? { ...n, archivedAt: new Date().toISOString() } : n,
                ),
              }
            : c,
      ),
    },
    ids: payload.selectedIds.map((id) => mapping.get(id)!),
    supportCount: copied.length - selected.length,
    moved: canMove,
  };
}
