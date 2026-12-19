import { canonicalY, displayOffset, dockSide, type SnapGesture } from '../../core/docking';
import { inkRegion } from '../../core/references';
import { distance, projectPointToNodeEdge } from '../../core/geometry';
import { store } from '../../core/store';
import { NODE_MIN_SIZE, type DockSide, type GraphNode, type Point, type Viewport } from '../../core/types';
import { selectionAnchorClientRect } from './EdgeLayer';
import type { DockingView } from './useDockingView';

export type AnchorField = 'fromAnchor' | 'toAnchor';
export type NodeDrag =
  | {
      kind: 'anchor';
      start: Point;
      targetId: string;
      referenceId: string;
      field: AnchorField;
      dragging: boolean;
    }
  | {
      kind: 'move';
      snap?: SnapGesture;
      start: Point;
      viewport: Viewport;
      nodes: Map<string, Point>;
      clickedId: string;
      shift: boolean;
    }
  | { kind: 'resize'; start: Point; node: GraphNode }
  | { kind: 'route'; start: Point; targetId: string; referenceId: string; index: number; dragging: boolean };
export type DockDrag = { kind: 'dockResize'; start: Point; side: DockSide; width: number };

export function useLayoutDrag(
  view: DockingView,
  setPreview: (changes?: Map<string, Partial<GraphNode>>) => void,
) {
  const changesAt = (drag: NodeDrag, client: Point) => {
    const changes = new Map<string, Partial<GraphNode>>();
    const state = view.view();
    const point = view.toWorld(client);
    if (drag.kind === 'move') {
      const dx = client.x - drag.start.x;
      const dy = client.y - drag.start.y;
      const zoom = state.viewport.zoom;
      for (const [id, start] of drag.nodes) {
        const initial = drag.viewport;
        changes.set(id, {
          x: (initial.x + start.x * initial.zoom + dx - state.viewport.x) / zoom,
          y: canonicalY(
            initial.y + start.y * initial.zoom + dy,
            state,
            displayOffset(state, view.bindings, id),
          ),
        });
      }
    } else if (drag.kind === 'resize') {
      const { node, start } = drag;
      changes.set(node.id, {
        width: Math.min(2000, Math.max(NODE_MIN_SIZE.width, node.width + point.x - start.x)),
        height: Math.min(3000, Math.max(NODE_MIN_SIZE.height, node.height + point.y - start.y)),
      });
    } else {
      const node = store.get().document.nodesById[drag.targetId];
      if (!node) return changes;
      const references = node.references.map((ref) => {
        if (ref.id !== drag.referenceId) return ref;
        if (drag.kind === 'route') {
          const offset = displayOffset(state, view.bindings, drag.targetId);
          const route = { x: point.x, y: point.y - offset };
          if (ref.routes?.length)
            return { ...ref, routes: ref.routes.map((p, i) => (i === drag.index ? { ...p, ...route } : p)) };
          return { ...ref, route: { ...ref.route, ...route } };
        }
        const id = drag.field === 'fromAnchor' ? ref.sourceId : node.id;
        if (drag.field === 'fromAnchor' && ref.selection.kind !== 'whole') {
          const ink = inkRegion(ref, view.canvas.ink);
          if (ink) return { ...ref, fromAnchor: projectPointToNodeEdge(ink.box, point) };
          const sel = selectionAnchorClientRect(
            { root: view.root, pageIndexOf: (nid) => state.nodes[nid]?.pageIndex },
            { sourceId: ref.sourceId, selection: ref.selection },
            ref.id,
          );
          if (sel?.clipped) return ref;
          if (sel) return { ...ref, fromAnchor: projectPointToNodeEdge(sel.rect, client) };
        }
        const rect = view.display.get(id);
        const side = dockSide(state, id);
        const allowedSides: ('left' | 'right')[] | undefined = side
          ? [side === 'left' ? 'right' : 'left']
          : undefined;
        if (!rect) return ref;
        const port = projectPointToNodeEdge(rect, point, allowedSides);
        return { ...ref, [drag.field]: port };
      });
      changes.set(node.id, { references });
    }
    return changes;
  };

  const move = (drag: NodeDrag, client: Point) => setPreview(changesAt(drag, client));

  const finish = (drag: NodeDrag, client: Point) => {
    const zoom = view.view().viewport.zoom;
    const travel =
      drag.kind === 'resize'
        ? distance(drag.start, view.toWorld(client)) * zoom
        : distance(drag.start, client);
    if (drag.kind === 'anchor' || drag.kind === 'route' ? !drag.dragging : travel <= 3) return false;
    const changes = changesAt(drag, client);
    if (drag.kind === 'resize') {
      const size = changes.get(drag.node.id);
      if (
        !size ||
        Math.hypot(
          (size.width ?? drag.node.width) - drag.node.width,
          (size.height ?? drag.node.height) - drag.node.height,
        ) *
          zoom <=
          3
      )
        return false;
    }
    store.canvas(
      view.canvas.id,
      (canvas) => ({
        ...canvas,
        nodes: canvas.nodes.map((node) =>
          changes.has(node.id) ? { ...node, ...changes.get(node.id) } : node,
        ),
      }),
      { anchor: '调整连线端点', route: '调整曲线控制点', resize: 'Resize node', move: 'Move nodes' }[
        drag.kind
      ],
    );
    return true;
  };

  const clearAnchor = (targetId: string, referenceId: string, field: AnchorField) => {
    const node = store.get().document.nodesById[targetId];
    if (!node?.references.some((ref) => ref.id === referenceId && ref[field])) return;
    const references = node.references.map((ref) => {
      if (ref.id !== referenceId) return ref;
      const next = { ...ref };
      delete next[field];
      return next;
    });
    store.node(view.canvas.id, targetId, { references }, '恢复自动连线端点');
  };

  const resizeDock = (drag: DockDrag, point: Point) => {
    const delta = (point.x - drag.start.x) * (drag.side === 'right' ? -1 : 1);
    const amount = Math.max(160, Math.min(view.size.width * 0.7, drag.width + delta));
    store.view(view.canvas.id, (current) =>
      current.dockSize[drag.side] === amount
        ? current
        : {
            ...current,
            dockSize: { ...current.dockSize, [drag.side]: amount },
          },
    );
  };
  return { move, finish, resizeDock, clearAnchor };
}
