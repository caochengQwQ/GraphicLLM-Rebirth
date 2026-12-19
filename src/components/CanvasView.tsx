import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { dockSide } from '../core/docking';
import { visibleEdges } from '../core/graph';
import { referenceColor, referenceColorSlot, type ReferenceHighlight } from '../core/references';
import { ScrollGesture } from '../core/scrollGesture';
import { modalOpen } from '../core/shortcuts';
import type { SearchTarget } from '../core/search';
import { store, useWorkspaceSelector } from '../core/store';
import type { Canvas, GraphNode, InputSource, Point } from '../core/types';
import { InkLayer, type InkLayerHandle } from './InkLayer';
import { NodeWindow, type NodeActions } from './NodeWindow';
import { NodeSearch } from './NodeSearch';
import { CanvasActions, GestureCorrection, ZoomControls } from './canvas/CanvasActions';
import { CanvasMenu } from './canvas/CanvasMenu';
import { CanvasStart } from './canvas/CanvasStart';
import { CanvasToolbar } from './canvas/CanvasToolbar';
import { ArrowPreview, EdgeLayer } from './canvas/EdgeLayer';
import { SelectionOverlay } from './canvas/SelectionOverlay';
import { useCanvasClipboard } from './canvas/useCanvasClipboard';
import { useCanvasListeners } from './canvas/useCanvasListeners';
import { useDockingView } from './canvas/useDockingView';
import type { PenSettings } from './PenOptions';
import { useInkGestures } from './canvas/useInkGestures';
import { usePlacement } from './canvas/usePlacement';
import { usePointerRouter, type CanvasTool } from './canvas/usePointerRouter';
import { useSelection } from './canvas/useSelection';
import './canvas/dockSnap.css';

interface Props {
  canvas: Canvas;
  pen: PenSettings;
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
  openWorkspaceDisabled: boolean;
  onOpenWorkspace: () => void;
  locate?: InputSource & { nonce: number };
  find?: { nodeId: string; nonce: number };
  closeFind: () => void;
  searchTarget?: SearchTarget;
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
  const [fingerInk, setFingerInkState] = useState(() => {
    try {
      return localStorage.getItem('graphicllm:fingerInk') === '1';
    } catch {
      return false;
    }
  });
  const setFingerInk = (next: boolean) => {
    setFingerInkState(next);
    try {
      localStorage.setItem('graphicllm:fingerInk', next ? '1' : '0');
    } catch {
      // ignore storage quota/sandbox errors
    }
  };
  const [preview, setPreview] = useState<Map<string, Partial<GraphNode>>>();
  const [centeredSearch, setCenteredSearch] = useState<number>();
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
  const ink = useInkGestures(view, inkLayer, selection, placement, props.pen);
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
  useEffect(() => {
    const target = props.searchTarget;
    if (!target) return;
    const node = store.get().document.nodesById[target.nodeId];
    if (node?.canvasId !== canvas.id) return;
    view.centerNode(node, () => setCenteredSearch(target.nonce));
    store.interact({ selectedNodeIds: [node.id], selectedInkIds: [], activeSelection: undefined });
  }, [props.searchTarget?.nonce]);

  const edges = useMemo(() => visibleEdges(canvas), [canvas.nodes]);
  const highlights = useRef(new Map<string, ReferenceHighlight[]>());
  const nodeHighlights = useMemo(() => {
    const groups = new Map<string, ReferenceHighlight[]>();
    for (const edge of edges) {
      const group = groups.get(edge.from.id) ?? [];
      group.push({
        id: edge.reference.id,
        color: referenceColor(referenceColorSlot(edge.referenceIndex)),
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
          (value, index) =>
            value.id === prior[index].id &&
            value.selection === prior[index].selection &&
            value.color === prior[index].color,
        )
      )
        groups.set(id, prior);
    }
    highlights.current = groups;
    return groups;
  }, [edges]);

  const currentActions: NodeActions = {
    onDock: view.changeDock,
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
      onDock: (...args) => latestActions.current.onDock(...args),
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

  const { floating, snapTarget } = router;
  const v = canvas.view.viewport;
  const shown = canvas.nodes.filter(
    (node) => (!node.archivedAt && !node.collapsed) || (readOnly && node.id === props.searchTarget?.nodeId),
  );
  const collapsed = canvas.nodes.filter((node) => node.collapsed && !node.archivedAt);
  const selected = new Set(selectedNodeIds);
  const annotatedQuestions = useMemo(() => {
    const turns = new Set<string>();
    for (const { anchor } of canvas.ink) {
      if (anchor?.kind === 'text' && anchor.blockIndex === 0 && anchor.turnId) turns.add(anchor.turnId);
    }
    return turns;
  }, [canvas.ink]);
  const renderNode = (node: GraphNode) => {
    const dock = dockSide(canvas.view, node.id);
    const rect = view.dock.rects.get(node.id) ?? view.display.get(node.id);
    if (!rect) return null;
    const find = props.find?.nodeId === node.id ? props.find : undefined;
    const target =
      props.searchTarget?.nodeId === node.id && props.searchTarget.nonce === centeredSearch
        ? props.searchTarget
        : undefined;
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
        firstQuestionAnnotated={annotatedQuestions.has(node.turns[0]?.id)}
        opacity={canvas.view.referenceOpacity}
        readOnly={readOnly}
        configured={props.configured}
        actions={actions}
        search={
          (find || target) && (
            <NodeSearch
              key={find ? 'find' : target?.nonce}
              assetId={node.assetId}
              readOnly={readOnly}
              target={find ? undefined : target}
              close={find ? props.closeFind : undefined}
              focusNonce={find?.nonce}
              onError={props.onToast}
            />
          )
        }
      />
    );
  };

  return (
    <div
      ref={root}
      className={`canvas tool-${tool} ${arrowState.kind === 'placing' ? 'is-placing' : ''}`}
      data-testid="canvas"
      data-region-selecting={!!selection.drawing}
      data-grid-hidden={v.zoom < 0.45}
      tabIndex={0}
      aria-label="画布"
      onContextMenu={router.contextMenu}
      onPointerDownCapture={router.down}
      onClickCapture={router.click}
      onPointerMove={router.move}
      onPointerUp={(event) => router.up(event.nativeEvent)}
      onPointerCancel={router.cancelPointer}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget && !event.currentTarget.hasPointerCapture(event.pointerId))
          router.finishInterruptedPen(event.pointerId);
      }}
      style={{ '--grid-position': `${v.x}px ${v.y}px`, '--grid-size': `${24 * v.zoom}px` } as CSSProperties}
    >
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
      {!snapTarget && (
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
      )}
      <EdgeLayer
        view={view}
        edges={edges}
        readOnly={readOnly}
        selected={selected}
        startRoute={router.startRoute}
        anchors={arrowState.kind === 'idle' && !readOnly ? router : undefined}
        onArchivedSource={props.onArchivedSource}
      />
      <div
        key={canvas.id}
        className="canvas-world"
        style={
          {
            transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`,
            '--node-scale': v.zoom,
          } as CSSProperties
        }
      >
        {shown.filter((node) => !view.dock.rects.has(node.id)).map(renderNode)}
      </div>
      <div key={`dock-${canvas.id}`} className="dock-layer" data-undocking={floating?.side}>
        {shown.filter((node) => view.dock.rects.has(node.id)).map(renderNode)}
      </div>
      <InkLayer
        ref={inkLayer}
        canvas={canvas}
        root={root}
        rects={view.display}
        selected={ink.loop.ready() ? [] : selectedInkIds}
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
      {ink.loop.overlay}
      <GestureCorrection view={view} correction={ink.correction} />
      <CanvasMenu view={view} anchor={menuAnchor} clipboard={clipboard} {...props} />
      {tool !== 'pen' && tool !== 'eraser' && !shown.length && !collapsed.length && !canvas.ink.length && (
        <CanvasStart view={view} readOnly={readOnly} onError={props.onToast} {...props} />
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
          已折叠 {collapsed.length} 个节点
        </button>
      )}
      <ZoomControls view={view} />
      {floating && !snapTarget && (
        <div
          className="undock-preview"
          style={{
            left: floating.rect.x,
            top: floating.rect.y,
            width: floating.rect.width,
            height: floating.rect.height,
          }}
        />
      )}
      {snapTarget && (
        <div
          className="dock-snap-preview"
          style={{
            left: snapTarget.x,
            top: snapTarget.y,
            width: snapTarget.width,
            height: snapTarget.height,
          }}
        >
          <div className="dock-snap-actions">
            <span className="dock-snap-label">{router.snapSide === 'left' ? '贴左' : '贴右'}</span>
            <button
              className="secondary-button"
              data-controls
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                router.cancelSnap();
              }}
              onClick={router.cancelSnap}
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
