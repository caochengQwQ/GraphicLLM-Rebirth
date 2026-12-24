import { store } from '../core/store';
import { canCollapse, createQuestion, deleteNodes, exclusiveBranch } from '../core/graph';
import { lastAnswered, type Canvas, type GraphNode, type Point } from '../core/types';
import type { CanvasNavigation } from './useCanvasNavigation';
import type { PendingDelete } from './DeleteDialog';

export const addNode = (canvasId: string, node: GraphNode, reveal = true) => {
  store.canvas(canvasId, (current) => ({ ...current, nodes: [...current.nodes, node] }), 'Add node');
  if (reveal) store.interact({ revealNodeIds: [node.id] });
};

export function createNodeActions({
  canvas,
  readOnly,
  navigation,
  setPendingDelete,
  showToast,
}: {
  canvas: Canvas;
  readOnly: boolean;
  navigation: CanvasNavigation;
  setPendingDelete: (request: PendingDelete) => void;
  showToast: (message: string) => void;
}) {
  const { setFocusId, setContextId, setLocate } = navigation;
  const newQuestion = (at: Point) => {
    if (readOnly) return;
    const node = createQuestion(canvas, [], at);
    addNode(canvas.id, node);
    setFocusId(node.id);
  };
  const archive = (ids: string[], branch = false) => {
    const affected = branch ? exclusiveBranch(canvas, ids) : ids;
    affected.forEach((id) => store.abortRun(id));
    store.canvas(canvas.id, (c) => ({
      ...c,
      nodes: c.nodes.map((n) =>
        affected.includes(n.id) ? { ...n, archivedAt: new Date().toISOString() } : n,
      ),
    }));
    setFocusId(undefined);
    showToast(`已归档 ${affected.length} 个节点`);
  };
  const collapse = (ids: string[]) => {
    const eligible = ids.filter((id) => canCollapse(canvas, id));
    if (!eligible.length) return;
    store.canvas(canvas.id, (c) => ({
      ...c,
      nodes: c.nodes.map((n) => (eligible.includes(n.id) ? { ...n, collapsed: true } : n)),
    }));
    setFocusId(undefined);
  };
  const removeNodes = (ids: string[], canvasId = canvas.id, inkIds: string[] = []) => {
    if (readOnly) return;
    const remove = () => {
      ids.forEach((id) => store.abortRun(id));
      store.canvas(
        canvasId,
        (current) => {
          const removed = deleteNodes(current, ids);
          return { ...removed, ink: removed.ink.filter((stroke) => !inkIds.includes(stroke.id)) };
        },
        'Delete objects',
      );
      setFocusId(undefined);
      setContextId(undefined);
      setLocate(undefined);
      if (ids.length) showToast(`已删除 ${ids.length} 个节点`);
    };
    const current = store.getCanvas(canvasId);
    const downstream = current && exclusiveBranch(current, ids);
    const reachable = new Set(downstream ?? []);
    for (let changed = true; changed;) {
      changed = false;
      for (const node of current?.nodes ?? []) {
        if (!reachable.has(node.id) && node.references.some((ref) => reachable.has(ref.sourceId))) {
          reachable.add(node.id);
          changed = true;
        }
      }
    }
    if (current?.nodes.some((node) => reachable.has(node.id) && !ids.includes(node.id) && lastAnswered(node)))
      setPendingDelete({ execute: remove, downstream: true });
    else remove();
  };
  return { newQuestion, archive, collapse, removeNodes };
}
