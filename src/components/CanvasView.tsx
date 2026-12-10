import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Network, Plus } from 'lucide-react';
import { dockSide } from '../core/docking';
import { visibleEdges } from '../core/graph';
import { referenceColor, type ReferenceHighlight } from '../core/references';
import { ScrollGesture } from '../core/scrollGesture';
import { modalOpen } from '../core/shortcuts';
import { store, useWorkspaceSelector } from '../core/store';
import { NODE_SIZES, type Canvas, type GraphNode, type InputSource, type Point } from '../core/types';
import { InkLayer, type InkLayerHandle } from './InkLayer';
import { NodeWindow, type NodeActions } from './NodeWindow';
import { CanvasActions, GestureCorrection, ZoomControls } from './canvas/CanvasActions';
import { CanvasMenu } from './canvas/CanvasMenu';
import { CanvasToolbar } from './canvas/CanvasToolbar';
import { ArrowPreview, EdgeLayer } from './canvas/EdgeLayer';
import { SelectionOverlay } from './canvas/SelectionOverlay';
import { useCanvasClipboard } from './canvas/useCanvasClipboard';
import { useCanvasListeners } from './canvas/useCanvasListeners';
import { useDockingView } from './canvas/useDockingView';
import { useInkGestures } from './canvas/useInkGestures';
import { usePlacement } from './canvas/usePlacement';
import { usePointerRouter, type CanvasTool } from './canvas/usePointerRouter';
import { useSelection } from './canvas/useSelection';

interface Props {
  canvas: Canvas;
  focusId?: string;
  onFocus: (id?: string) => void;
  onArchive: (ids: string[], branch?: boolean) => void;
  onArchivedSource: (id: string) => void;
  onDelete: (ids: string[], inkIds?: string[]) => void;
  onCollapse: (ids: string[]) => void;
  onContext: (id: string) => void;
  onSend: (id: string, retry?: string) => void;
  configured: boolean;
  onCancel: (id: string) => void;
  onToast: (message: string) => void;
  onAdd: (at?: Point) => void;
  onNewQuestion: (at: Point) => void;
  onPasteContent: (text: string, at: Point) => void;
  onPasteFiles: (files: File[], at: Point) => void;
  onConfigure: () => void;
  onNewCanvas: () => void;
  onFiles: () => void;
  locate?: InputSource & { nonce: number };
}

const noHighlights: ReferenceHighlight[] = [];

export function CanvasView(props: Props) {
  const interaction = useWorkspaceSelector((state) => state.interaction);
  const { readOnly, cutState, arrowState, activeSelection, selectedNodeIds, selectedInkIds } = interaction;
  const root = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const inkLayer = useRef<InkLayerHandle>(null);
  const wheelGesture = useRef(new ScrollGesture<HTMLElement | 'canvas'>());
  const [tool, setToolState] = useState<CanvasTool>('select');
  const lastTool = useRef<CanvasTool>('pen');
  const [palette, setPalette] = useState(false);
  const [fingerInk, setFingerInk] = useState(false);
  const [preview, setPreview] = useState<Map<string, Partial<GraphNode>>>();
  const canvas = useMemo(
    () =>
      preview
        ? {
            ...props.canvas,
            nodes: props.canvas.nodes.map((node) =>
              preview.has(node.id) ? { ...node, ...preview.get(node.id) } : node,
            ),
          }
        : props.canvas,
    [props.canvas, preview],
  );

  const setTool = (next: CanvasTool) => {
    if (tool === next) return;
    lastTool.current = tool;
    setToolState(next);
    if (next === 'pen' || next === 'eraser') {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.matches('textarea,input')) active.blur();
    }
  };

  const focus = (id?: string) => {
    props.onFocus(id);
    if (id) {
      store.interact({ selectedNodeIds: [id], selectedInkIds: [], activeSelection: undefined });
      setTool('select');
    }
  };

  const view = useDockingView(canvas, root, toolbar);
  const selection = useSelection(view, props.onFocus);
  const placement = usePlacement(view, focus, props.onToast);
  const ink = useInkGestures(view, inkLayer, selection, placement);
  const router = usePointerRouter({
    view,
    placement,
    selection,
    ink,
    tool,
    fingerInk,
    setPreview,
    resetWheel: () => wheelGesture.current.reset(),
  });
  const clipboard = useCanvasClipboard(view, {
    ...props,
    onPasteObjects: () => {
      props.onFocus(undefined);
      setTool('select');
    },
  });

  const deleteSelection = () => {
    const { selectedNodeIds, selectedInkIds } = store.get().interaction;
    if (selectedNodeIds.length) props.onDelete(selectedNodeIds, selectedInkIds);
    else if (selectedInkIds.length) {
      const ids = new Set(selectedInkIds);
      store.canvas(canvas.id, (current) => ({
        ...current,
        ink: current.ink.filter(({ id }) => !ids.has(id)),
      }));
    }
  };

  useCanvasListeners({
    view,
    router,
    tool,
    setTool,
    wheelGesture: wheelGesture.current,
    placement,
    selection,
    clipboard,
    deleteSelection,
    pencilAction: (command) => {
      if (readOnly || modalOpen() || router.action.current) return;
      if (command === 'eraser') setTool(tool === 'eraser' ? 'pen' : 'eraser');
      else if (command === 'previous') setTool(lastTool.current);
      else if (command === 'palette') setPalette((open) => !open);
    },
  });

  const mountedCanvas = useRef(canvas.id);
  useLayoutEffect(() => {
    if (mountedCanvas.current === canvas.id) return;
    mountedCanvas.current = canvas.id;
    router.reset();
    placement.cancel();
    ink.reset();
    wheelGesture.current.reset();
    window.getSelection()?.removeAllRanges();
    setPalette(false);
    selection.setMenuOpen(false);
    setTool('select');
  }, [canvas.id]);
  useEffect(() => {
    if (props.locate) view.locate(props.locate);
  }, [props.locate?.nonce]);

  const edges = useMemo(() => visibleEdges(canvas), [canvas.nodes]);
  const highlights = useRef(new Map<string, ReferenceHighlight[]>());
  const nodeHighlights = useMemo(() => {
    const groups = new Map<string, ReferenceHighlight[]>();
    for (const edge of edges) {
      const group = groups.get(edge.from.id) ?? [];
      group.push({
        id: edge.reference.id,
        color: referenceColor(edge.reference.id),
        selection: edge.reference.selection,
      });
      groups.set(edge.from.id, group);
    }
    for (const [id, values] of groups) {
      const prior = highlights.current.get(id);
      if (
        prior &&
        values.length === prior.length &&
        values.every(
          (value, index) => value.id === prior[index].id && value.selection === prior[index].selection,
        )
      )
        groups.set(id, prior);
    }
    highlights.current = groups;
    return groups;
  }, [edges]);

  const currentActions: NodeActions = {
    onResize: router.startResize,
    onArrow: router.startArrow,
    onReference: placement.referenceQuestion,
    onEditTurn: placement.editTurn,
    onArchivedSource: props.onArchivedSource,
    onArchive: props.onArchive,
    onDelete: props.onDelete,
    onCollapse: (id) => props.onCollapse([id]),
    onContext: props.onContext,
    onLocate: view.locate,
    onSend: props.onSend,
    onCancel: props.onCancel,
    onError: props.onToast,
  };
  const latestActions = useRef(currentActions);
  latestActions.current = currentActions;
  const actions = useMemo<NodeActions>(
    () => ({
      onResize: (...args) => latestActions.current.onResize(...args),
      onArrow: (...args) => latestActions.current.onArrow(...args),
      onReference: (...args) => latestActions.current.onReference(...args),
      onEditTurn: (...args) => latestActions.current.onEditTurn(...args),
      onArchivedSource: (...args) => latestActions.current.onArchivedSource(...args),
      onArchive: (...args) => latestActions.current.onArchive(...args),
      onDelete: (...args) => latestActions.current.onDelete(...args),
      onCollapse: (...args) => latestActions.current.onCollapse(...args),
      onContext: (...args) => latestActions.current.onContext(...args),
      onLocate: (...args) => latestActions.current.onLocate(...args),
      onSend: (...args) => latestActions.current.onSend(...args),
      onCancel: (...args) => latestActions.current.onCancel(...args),
      onError: (...args) => latestActions.current.onError(...args),
    }),
    [],
  );

  const v = canvas.view.viewport;
  const shown = canvas.nodes.filter((node) => !node.archivedAt && !node.collapsed);
  const collapsed = canvas.nodes.filter((node) => node.collapsed && !node.archivedAt);
  const selected = new Set(selectedNodeIds);
  const renderNode = (node: GraphNode) => {
    const dock = dockSide(canvas.view, node.id);
    const rect = view.dock.rects.get(node.id) ?? view.display.get(node.id);
    if (!rect) return null;
    return (
      <NodeWindow
        key={node.id}
        nodeId={node.id}
        canvasId={canvas.id}
        {...rect}
        dock={dock}
        followPaused={dock ? canvas.view.dockFollowPaused[dock] : false}
        selected={selected.has(node.id)}
        cut={cutState?.canvasId === canvas.id && cutState.nodeIds.includes(node.id)}
        focus={props.focusId === node.id}
        selection={activeSelection?.sourceId === node.id ? activeSelection.selection : undefined}
        highlights={nodeHighlights.get(node.id) ?? noHighlights}
        joint={(view.bindings.get(node.id)?.size ?? 0) > 1}
        opacity={canvas.view.referenceOpacity}
        readOnly={readOnly}
        configured={props.configured}
        actions={actions}
      />
    );
  };

  return (
    <div
      ref={root}
      className={`canvas tool-${tool} ${arrowState.kind === 'placing' ? 'is-placing' : ''}`}
      data-testid="canvas"
      data-region-selecting={!!selection.drawing}
      tabIndex={0}
      aria-label="工作画布"
      onContextMenu={router.contextMenu}
      onPointerDownCapture={router.down}
      onClickCapture={router.click}
      onPointerMove={router.move}
      onPointerUp={(event) => router.up(event.nativeEvent)}
      onPointerCancel={router.cancelPointer}
      style={{ backgroundPosition: `${v.x}px ${v.y}px`, backgroundSize: `${24 * v.zoom}px ${24 * v.zoom}px` }}
    >
      <div className="canvas-breadcrumb">
        工作空间 <span>/</span> {canvas.title}
        <small>{canvas.nodes.filter((node) => !node.archivedAt).length} 个窗口</small>
      </div>
      <CanvasToolbar
        view={view}
        toolbar={toolbar}
        menuAnchor={menuAnchor}
        tool={tool}
        setTool={setTool}
        fingerInk={fingerInk}
        setFingerInk={setFingerInk}
        palette={palette}
        setPalette={setPalette}
        ink={ink}
        selection={selection}
      />
      <CanvasActions
        view={view}
        placement={placement}
        router={router}
        ink={ink}
        nodes={shown.filter((node) => selected.has(node.id))}
        onArchive={props.onArchive}
        onCollapse={props.onCollapse}
        onDelete={deleteSelection}
      />
      <EdgeLayer
        view={view}
        edges={edges}
        readOnly={readOnly}
        startRoute={router.startRoute}
        onArchivedSource={props.onArchivedSource}
      />
      <div
        key={canvas.id}
        className="canvas-world"
        style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`, zIndex: 1 }}
      >
        {shown.filter((node) => !view.dock.rects.has(node.id)).map(renderNode)}
      </div>
      <div key={`dock-${canvas.id}`} className="dock-layer">
        {shown.filter((node) => view.dock.rects.has(node.id)).map(renderNode)}
      </div>
      <InkLayer
        ref={inkLayer}
        canvas={canvas}
        root={root}
        rects={view.display}
        selected={selectedInkIds}
        width={view.size.width}
        height={view.size.height}
      />
      <ArrowPreview view={view} arrow={arrowState} />
      <SelectionOverlay
        view={view}
        selection={arrowState.kind === 'placing' ? undefined : activeSelection}
        drawing={selection.drawing}
        startArrow={router.startArrow}
        referenceQuestion={placement.referenceQuestion}
      />
      <GestureCorrection view={view} correction={ink.correction} />
      <CanvasMenu view={view} anchor={menuAnchor} clipboard={clipboard} {...props} />
      {!canvas.nodes.some((node) => !node.archivedAt) && !canvas.ink.length && (
        <div className="empty-canvas">
          <div className="empty-symbol">
            <Network size={33} />
          </div>
          {!props.configured && <h2>尚未连接 AI 模型</h2>}
          {!readOnly && (
            <>
              {!props.configured && (
                <button className="secondary-button" onClick={props.onConfigure}>
                  去配置
                </button>
              )}
              <button className="primary-button" onClick={() => props.onAdd()}>
                <Plus size={16} />
                导入文档
              </button>
              <button
                className="secondary-button"
                onClick={() =>
                  props.onNewQuestion({
                    x: (view.size.width / 2 - v.x) / v.zoom - NODE_SIZES.M.width / 2,
                    y: (180 - v.y) / v.zoom,
                  })
                }
              >
                新建对话
              </button>
            </>
          )}
        </div>
      )}
      {!readOnly && collapsed.length > 0 && (
        <button
          className="collapsed-summary"
          data-controls
          onClick={() =>
            store.canvas(canvas.id, (current) => ({
              ...current,
              nodes: current.nodes.map((node) => ({ ...node, collapsed: false })),
            }))
          }
        >
          已折叠 {collapsed.length} 个节点 · 全部展开
        </button>
      )}
      <div
        className="canvas-hint"
        style={{ left: view.dock.insets.left + 30, bottom: view.dock.insets.bottom + 24 }}
      >
        {tool === 'pen' && !ink.recognize ? '自由书写 · 开启「识别手势」可将圈选与箭头转为操作' : ''}
      </div>
      <ZoomControls view={view} />
    </div>
  );
}
