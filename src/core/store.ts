import { useSyncExternalStore } from 'react';
import type { Canvas, GraphNode, Workspace } from './types';
import { applyReadingScroll, dockNode, normalizeDocking } from './docking';

let workspace: Workspace;
const listeners = new Set<() => void>();
let past: Workspace[] = [];
let future: Workspace[] = [];
const emit = () => listeners.forEach((listener) => listener());
const recoverHistory = (value: Workspace): Workspace => ({
  ...workspace,
  canvases: workspace.canvases.map((currentCanvas) => {
    const canvas = value.canvases.find((c) => c.id === currentCanvas.id) ?? currentCanvas;
    const restored = {
      ...canvas,
      viewport: currentCanvas.viewport,
      nodes: canvas.nodes.map((node) =>
        node.status === 'generating'
          ? { ...node, status: 'error' as const, error: '历史中的生成已中断，可以重试。' }
          : node,
      ),
    };
    return {
      ...applyReadingScroll(
        restored,
        new Map(
          currentCanvas.nodes
            .filter((node) => node.scrollTop !== undefined)
            .map((node) => [node.id, { top: node.scrollTop!, left: node.scrollLeft ?? 0 }]),
        ),
        { x: 0, y: currentCanvas.viewport.y - canvas.viewport.y },
      ),
      viewport: currentCanvas.viewport,
    };
  }),
});
export const store = {
  initialize(value: Workspace) {
    workspace = value;
    past = [];
    future = [];
    emit();
  },
  get: () => workspace,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  checkpoint() {
    past = [...past.slice(-49), workspace];
    future = [];
  },
  update(update: (value: Workspace) => Workspace, history = true) {
    if (history) store.checkpoint();
    workspace = update(workspace);
    emit();
  },
  canvas(id: string, update: (canvas: Canvas) => Canvas, history = true) {
    store.update(
      (w) => ({
        ...w,
        canvases: w.canvases.map((c) => {
          if (c.id !== id) return c;
          const next = update(c);
          return { ...next, nodes: normalizeDocking(next.nodes) };
        }),
      }),
      history,
    );
  },
  node(canvasId: string, id: string, patch: Partial<GraphNode>, history = true) {
    if ('question' in patch) future = [];
    store.canvas(
      canvasId,
      (c) =>
        'dock' in patch
          ? dockNode(c, id, patch)
          : { ...c, nodes: c.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) },
      history,
    );
  },
  undo() {
    if (!past.length) return;
    future = [workspace, ...future];
    workspace = recoverHistory(past.at(-1)!);
    past = past.slice(0, -1);
    emit();
  },
  redo() {
    if (!future.length) return;
    past = [...past, workspace];
    workspace = recoverHistory(future[0]);
    future = future.slice(1);
    emit();
  },
  canUndo: () => past.length > 0,
  canRedo: () => future.length > 0,
};
export const useWorkspace = () => useSyncExternalStore(store.subscribe, store.get);
