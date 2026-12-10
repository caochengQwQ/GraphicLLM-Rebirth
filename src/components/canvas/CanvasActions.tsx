import {
  Archive,
  ArrowUpRight,
  Copy,
  Maximize,
  Minus,
  Network,
  Plus,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import { store } from '../../core/store';
import { canCollapse } from '../../core/graph';
import { lastAnswered, wholeSource, type GraphNode } from '../../core/types';
import type { DockingView } from './useDockingView';
import type { InkGestures } from './useInkGestures';
import type { Placement } from './usePlacement';
import type { PointerRouter } from './usePointerRouter';

export function CanvasActions({
  view,
  placement,
  router,
  ink,
  nodes,
  onArchive,
  onCollapse,
  onDelete,
}: {
  view: DockingView;
  placement: Placement;
  router: PointerRouter;
  ink: InkGestures;
  nodes: GraphNode[];
  onArchive: (ids: string[]) => void;
  onCollapse: (ids: string[]) => void;
  onDelete: () => void;
}) {
  const { arrowState, readOnly, selectedInkIds, selectedNodeIds } = store.get().interaction;
  const bar = { top: view.dock.insets.top + view.toolbarHeight + 32, left: view.centerX };
  if (arrowState.kind === 'placing')
    return (
      <div className="placement-banner" role="status" data-controls style={bar}>
        点击画布放置联合提问
        <button onClick={placement.cancel}>Esc 取消</button>
      </div>
    );
  if (readOnly || (!nodes.length && !selectedInkIds.length)) return null;
  const sources = nodes
    .filter((node) => node.kind === 'document' || lastAnswered(node))
    .map((node) => wholeSource(node));

  const clear = () => store.interact({ selectedNodeIds: [], selectedInkIds: [] });
  return (
    <div
      className={`selection-actions ${selectedInkIds.length ? 'ink-selection-actions' : ''}`}
      data-controls
      style={bar}
    >
      {nodes.length > 0 && (
        <>
          <button
            title="复制"
            aria-label="复制"
            onClick={() => {
              view.root.current?.focus();
              document.execCommand('copy');
            }}
          >
            <Copy size={14} />
          </button>
          <button
            title="Cut (⌘X / Ctrl+X)"
            aria-label="Cut"
            onClick={() => {
              view.root.current?.focus();
              document.execCommand('cut');
            }}
          >
            <Scissors size={14} />
          </button>
          <button
            disabled={!sources.length}
            onPointerDown={(event) => router.startArrow(event, sources)}
            onClick={(event) => {
              if (event.detail === 0) placement.referenceQuestion(sources);
            }}
          >
            <ArrowUpRight size={15} />
            引出提问
          </button>
          <button
            title="归档"
            aria-label="归档"
            onClick={() => {
              onArchive(selectedNodeIds);
              clear();
            }}
          >
            <Archive size={15} />
          </button>
          <button
            title="折叠"
            aria-label="折叠"
            disabled={!nodes.some((node) => canCollapse(view.canvas, node.id))}
            onClick={() => onCollapse(selectedNodeIds)}
          >
            <Network size={15} />
          </button>
        </>
      )}
      {selectedInkIds.length > 0 && (
        <>
          <button title="复制" aria-label={nodes.length ? 'Copy ink' : '复制'} onClick={ink.copy}>
            <Copy size={16} />
          </button>
          <button
            title="引出提问"
            aria-label={nodes.length ? 'Ask about ink' : '引出提问'}
            onClick={ink.question}
          >
            <ArrowUpRight size={15} />
          </button>
        </>
      )}
      <button title="删除" className="danger-action" aria-label="删除" onClick={onDelete}>
        <Trash2 size={15} />
      </button>
      <button title="取消" aria-label="取消" onClick={clear}>
        <X size={14} />
      </button>
    </div>
  );
}

export function GestureCorrection({
  view,
  correction,
}: {
  view: DockingView;
  correction: InkGestures['correction'];
}) {
  if (!correction || !store.canCorrectGesture(view.canvas.id, correction.id)) return null;
  const { x, y, zoom } = view.canvas.view.viewport;
  return (
    <button
      className="secondary-button"
      data-controls
      style={{
        position: 'absolute',
        zIndex: 18,
        left: Math.max(8, Math.min(view.size.width - 100, x + correction.point.x * zoom + 8)),
        top: Math.max(8, Math.min(view.size.height - 36, y + correction.point.y * zoom + 8)),
      }}
      onClick={() => {
        view.root.current?.focus({ preventScroll: true });
        store.correctGesture(view.canvas.id, correction.id);
      }}
    >
      保留为笔迹
    </button>
  );
}

export function ZoomControls({ view }: { view: DockingView }) {
  const v = view.canvas.view.viewport;
  const zoom = (value: number) => {
    const rect = view.root.current!.getBoundingClientRect();
    view.zoomAt(value, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  };
  return (
    <div
      className="zoom-controls"
      data-controls
      style={{ right: view.dock.insets.right + 24, bottom: view.dock.insets.bottom + 16 }}
    >
      <button title="Zoom out" aria-label="Zoom out" onClick={() => zoom(v.zoom / 1.2)}>
        <Minus size={16} />
      </button>
      <span>{Math.round(v.zoom * 100)}%</span>
      <button title="Zoom in" aria-label="Zoom in" onClick={() => zoom(v.zoom * 1.2)}>
        <Plus size={16} />
      </button>
      <i />
      <button title="Fit canvas (F)" aria-label="Fit canvas" onClick={view.fit}>
        <Maximize size={16} />
      </button>
    </div>
  );
}
