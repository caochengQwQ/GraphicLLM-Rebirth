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
  const bar = { top: view.dock.insets.top + view.toolbarHeight + 30, left: view.centerX };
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
      <span>
        {[
          nodes.length ? `已选 ${nodes.length} 个节点` : '',
          selectedInkIds.length ? `${selectedInkIds.length} 笔` : '',
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {nodes.length > 0 && (
        <>
          <button
            title="复制节点（Ctrl/Cmd+C）"
            aria-label="复制节点"
            onClick={() => {
              view.root.current?.focus();
              document.execCommand('copy');
            }}
          >
            <Copy size={14} />
          </button>
          <button
            title="剪切节点（Ctrl/Cmd+X）"
            aria-label="剪切节点"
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
            title="归档选中节点"
            onClick={() => {
              onArchive(selectedNodeIds);
              clear();
            }}
          >
            <Archive size={15} />
          </button>
          <button title="折叠中间节点" onClick={() => onCollapse(selectedNodeIds)}>
            <Network size={15} />
          </button>
        </>
      )}
      {selectedInkIds.length > 0 && (
        <>
          <button aria-label="复制笔迹" onClick={ink.copy}>
            <Copy size={16} />
          </button>
          <button onClick={ink.question}>用笔迹提问</button>
        </>
      )}
      <button
        title="删除（Cmd/Ctrl+Backspace / Delete）"
        className="danger-action"
        aria-label={nodes.length ? (selectedInkIds.length ? '删除选中内容' : '删除选中节点') : '删除笔迹'}
        onClick={onDelete}
      >
        <Trash2 size={15} />
      </button>
      <button title="取消选择" aria-label={nodes.length ? '取消选择' : '取消笔迹选择'} onClick={clear}>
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
        fontSize: 12,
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
      style={{ right: view.dock.insets.right + 27, bottom: view.dock.insets.bottom + 20 }}
    >
      <button title="缩小画布" aria-label="缩小画布" onClick={() => zoom(v.zoom / 1.2)}>
        <Minus size={16} />
      </button>
      <span>{Math.round(v.zoom * 100)}%</span>
      <button title="放大画布" aria-label="放大画布" onClick={() => zoom(v.zoom * 1.2)}>
        <Plus size={16} />
      </button>
      <i />
      <button title="适应画布 (F)" aria-label="适应画布" onClick={view.fit}>
        <Maximize size={16} />
      </button>
    </div>
  );
}
