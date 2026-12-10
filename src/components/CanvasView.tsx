import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Archive,
  ArrowUpRight,
  ChevronDown,
  Hand,
  Maximize,
  Minus,
  MousePointer2,
  Network,
  PenLine,
  Plus,
  Redo2,
  Scan,
  Undo2,
  X,
  MoreHorizontal,
  MessageSquare,
  FileText,
  LayoutTemplate,
  Copy,
  Scissors,
  ClipboardPaste,
  Download,
  Eraser,
  Trash2,
  Palette,
} from 'lucide-react';
import type {
  ArrowState,
  Canvas,
  GraphNode,
  InkPoint,
  InkStroke,
  InputSource,
  Point,
  Viewport,
} from '../core/types';
import {
  defaultNodeView,
  lastAnswered,
  NODE_MIN_SIZE,
  NODE_SIZES,
  nodeText,
  uid,
  wholeSource,
} from '../core/types';
import { autoLayout, createQuestion, resolveArrow, sourceProblem, visibleEdges } from '../core/graph';
import {
  applyReadingScroll,
  canonicalY,
  displayOffset,
  displayRect,
  dockLayout,
  dockSide,
  dockSides,
  scrollBindings,
  type ReadingPosition,
} from '../core/docking';
import { referenceColor, REFERENCE_COLORS, type ReferenceHighlight } from '../core/references';
import type { SelectionShape, SelectionTargets } from '../core/selection';
import { resolveFocusScope, modalOpen } from '../core/shortcuts';
import {
  clipboardState,
  copyNodes,
  NODE_CLIPBOARD_TYPE,
  parseNodeClipboard,
  pasteNodes,
  pasteOffset,
  type NodeClipboard,
} from '../services/nodeClipboard';
import { getAsset, referencedAssets } from '../services/persistence';
import { readingPosition } from '../services/readingPosition';
import { referenceQuestionPlacement } from '../core/placement';
import { ScrollGesture } from '../core/scrollGesture';
import {
  bounds,
  contains,
  curve,
  distance,
  inPolygon,
  intersects,
  pathD,
  recognizeGesture,
} from '../core/geometry';
import { executeHistoryCommand, store, useWorkspace } from '../core/store';
import {
  findSurface,
  persistSelectionSources,
  regionSource,
  selectedTextSource,
  selectionRect,
  textAtPoint,
  visibleSelectionRect,
} from '../services/selection';
import { NodeWindow } from './NodeWindow';
import { InkLayer, type InkLayerHandle } from './InkLayer';
import { FloatingMenu } from './FloatingMenu';
import { SelectionOptions } from './SelectionOptions';
import { inkGeometry, segments, hitInk, selectInk, inkBounds, drawInk, type InkGeometry } from '../core/ink';

type Tool = 'select' | 'hand' | 'pen' | 'eraser';
type StrokePoint = InkPoint;
type Action =
  | { kind: 'pan'; start: Point; last: Point }
  | {
      kind: 'scroll';
      moved: boolean;
      start: Point;
      element: HTMLElement;
      left: number;
      top: number;
      scale: number;
      horizontal?: { element: HTMLElement; left: number };
    }
  | { kind: 'move'; start: Point; viewport: Viewport; nodes: GraphNode[] }
  | { kind: 'resize'; start: Point; node: GraphNode }
  | { kind: 'dockResize'; start: Point; side: 'left' | 'right'; width: number }
  | { kind: 'route'; start: Point; targetId: string; referenceId: string }
  | { kind: 'text'; surface: HTMLElement; start: Point; last: Point; pointerId: number }
  | {
      kind: 'selection';
      points: Point[];
      shape: 'rect' | 'lasso';
      surface?: HTMLElement;
      targets: SelectionTargets;
      geometry?: InkGeometry;
    }
  | {
      kind: 'ink';
      points: StrokePoint[];
      surface?: HTMLElement;
      geometry: InkGeometry;
      width: number;
      color: string;
    }
  | {
      kind: 'erase';
      last: Point;
      geometry: InkGeometry;
      erased: Set<string>;
      parts: { stroke: InkStroke; points: InkPoint[][] }[];
    }
  | {
      kind: 'inkMove';
      start: Point;
      strokes: InkStroke[];
      geometry: InkGeometry;
      delta: Point;
      nodes?: GraphNode[];
    };

interface Props {
  canvas: Canvas;
  focusId?: string;
  onFocus: (id?: string) => void;
  onArchive: (ids: string[], branch?: boolean) => void;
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

export function CanvasView(props: Props) {
  const { onToast } = props;
  const { interaction, draftsByNodeId, runtime } = useWorkspace();
  const {
    readOnly,
    cutState,
    arrowState: arrowView,
    activeSelection: selection,
    contextMenu,
    selectedNodeIds: selected,
    selectedInkIds: selectedInk,
  } = interaction;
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
  const root = useRef<HTMLDivElement>(null);
  const current = useRef(canvas);
  current.current = canvas;
  const action = useRef<Action | null>(null);
  const inkLayer = useRef<InkLayerHandle>(null);
  const shapeAnchor = useRef<HTMLButtonElement>(null),
    canvasMenuAnchor = useRef<HTMLButtonElement>(null),
    paletteAnchor = useRef<HTMLButtonElement>(null);
  const [palette, setPalette] = useState(false);
  const [inkColor, setInkColor] = useState('#1C1F22'),
    [inkWidth, setInkWidth] = useState(3);

  const toolAction = useRef<(action: string) => void>(() => {});
  const lastTool = useRef<Tool>('pen');
  const lastPointerType = useRef('mouse');
  const owner = useRef<{ id: number; type: string } | undefined>(undefined);
  const longPress = useRef<{ timer: ReturnType<typeof setTimeout>; point: Point } | undefined>(undefined);
  const cancelLongPress = () => {
    if (longPress.current) clearTimeout(longPress.current.timer);
    longPress.current = undefined;
  };
  const [fingerInk, setFingerInk] = useState(false);
  const arrow = {
    get current() {
      return store.get().interaction.arrowState;
    },
  };
  const arrowPress = useRef<{ start: Point; moved: boolean } | undefined>(undefined);
  const deleteSelection = useRef<() => void>(() => {});
  const refreshTextSelection = useRef<() => void>(() => {});
  const releaseTextPointer = useRef<(event: PointerEvent) => void>(() => {});

  const [tool, setTool] = useState<Tool>('select');
  const previousTool = useRef<Tool>(tool);
  useEffect(() => {
    if (previousTool.current !== tool) {
      lastTool.current = previousTool.current;
      previousTool.current = tool;
    }
  }, [tool]);
  const toolbar = useRef<HTMLDivElement>(null);
  const [toolbarHeight, setToolbarHeight] = useState(46);
  useEffect(() => {
    if (tool === 'pen' || tool === 'eraser') {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.matches('textarea,input')) active.blur();
    }
  }, [tool]);
  const [shape, setShape] = useState<SelectionShape>('text');
  const [selectionTargets, setSelectionTargets] = useState<SelectionTargets>({ nodes: true, ink: false });
  const textFallbackFrame = useRef(0);
  const [shapeMenu, setShapeMenu] = useState(false);
  const [recognize, setRecognize] = useState(false);
  const setSelected = (value: string[] | ((old: string[]) => string[])) =>
    store.interact({
      selectedNodeIds: typeof value === 'function' ? value(store.get().interaction.selectedNodeIds) : value,
    });
  const setSelectedInk = (value: string[]) => store.interact({ selectedInkIds: value });
  const setSelection = (value?: InputSource) => store.interact({ activeSelection: value });

  const [drawing, setDrawing] = useState<Point[]>([]);
  const [size, setSize] = useState({ width: 1200, height: 800 });
  const setContextMenu = (value?: typeof contextMenu) => store.interact({ contextMenu: value });
  const clipboardHandlers = useRef<{
    copy: (e: ClipboardEvent, cut: boolean) => void;
    paste: (e: ClipboardEvent) => void;
  }>({ copy: () => {}, paste: () => {} });
  const pasteSequence = useRef({ id: '', count: 0 });
  const dock = dockLayout(canvas, size.width, size.height);
  const bindings = useMemo(() => scrollBindings(canvas), [canvas.nodes, canvas.view.dock]);
  const edges = useMemo(() => visibleEdges(canvas), [canvas.nodes]);
  const highlightCache = useRef(new Map<string, ReferenceHighlight[]>());
  const highlights = useMemo(() => {
    const result = new Map<string, ReferenceHighlight[]>(canvas.nodes.map((node) => [node.id, []]));
    for (const edge of edges)
      result.get(edge.from.id)?.push({
        id: edge.reference.id,
        selection: edge.reference.selection,
        color: referenceColor(edge.reference.id),
      });
    for (const [id, values] of result) {
      const previous = highlightCache.current.get(id);
      if (
        previous &&
        values.length === previous.length &&
        values.every(
          (value, index) => value.id === previous[index].id && value.selection === previous[index].selection,
        )
      )
        result.set(id, previous);
    }
    highlightCache.current = result;
    return result;
  }, [edges]);
  const displayNodes = useRef<GraphNode[]>([]);
  displayNodes.current = canvas.nodes.map((node) => ({
    ...node,
    ...displayRect(node, canvas.view, bindings, dock.rects.get(node.id)),
  }));
  const [geometryRevision, redraw] = useState(0);
  const space = useRef(false);
  const pinch = useRef<{ distance: number; zoom: number; center: Point; world: Point } | undefined>(
    undefined,
  );
  const touches = useRef(new Map<number, Point>());
  const wheelGesture = useRef(new ScrollGesture<HTMLElement | 'canvas'>());
  const pendingReveal = useRef<InputSource | undefined>(undefined);
  const pendingQuestionPlacement = useRef<{ id: string; until: number } | undefined>(undefined);
  const setArrow = (value: ArrowState) => store.interact({ arrowState: value });

  const toWorld = (point: Point): Point => {
    const rect = root.current!.getBoundingClientRect(),
      v = current.current.view.viewport;
    return { x: (point.x - rect.x - v.x) / v.zoom, y: (point.y - rect.y - v.y) / v.zoom };
  };
  const toClient = (point: Point): Point => {
    const rect = root.current!.getBoundingClientRect(),
      v = current.current.view.viewport;
    return { x: point.x * v.zoom + v.x + rect.x, y: point.y * v.zoom + v.y + rect.y };
  };
  const eventPoint = (e: { clientX: number; clientY: number }) => ({ x: e.clientX, y: e.clientY });
  const hit = (p: Point) =>
    [...displayNodes.current]
      .reverse()
      .sort((a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id)))
      .find((n) => !n.archivedAt && !n.collapsed && contains(n, p));
  const sourceAnchor = (source: InputSource, toward?: Point): Point => {
    const node = displayNodes.current.find((n) => n.id === source.sourceId);
    if (!node) return { x: 0, y: 0 };
    const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
    const direction = toward ? { x: toward.x - center.x, y: toward.y - center.y } : { x: 1, y: 0 };
    const ratio = Math.min(
      node.width / 2 / (Math.abs(direction.x) || 1e-6),
      node.height / 2 / (Math.abs(direction.y) || 1e-6),
    );
    const side = dockSide(current.current.view, node.id);
    const fallback = side
      ? { x: side === 'right' ? node.x : node.x + node.width, y: center.y }
      : { x: center.x + direction.x * ratio, y: center.y + direction.y * ratio };
    if (source.selection.kind === 'whole') return fallback;
    const surface = findSurface(node.id, source.selection.pageIndex, source.selection.turnId),
      r =
        surface &&
        (side ? selectionRect(surface, source.selection) : visibleSelectionRect(surface, source.selection));
    if (!r) return fallback;
    const right = side ? side === 'left' : !toward || toward.x >= center.x;
    const point = toWorld({ x: right ? r.x + r.width : r.x, y: r.y + r.height / 2 });
    return {
      x: Math.min(node.x + node.width, Math.max(node.x, point.x)),
      y: side ? point.y : Math.min(node.y + node.height - 30, Math.max(node.y + 70, point.y)),
    };
  };
  const updateViewport = (viewport: Viewport) => store.view(canvas.id, (view) => ({ ...view, viewport }));
  const panReading = (pan: Point) => {
    const positions = new Map<string, ReadingPosition>();
    const view = store.get().viewStateByCanvasId[canvas.id] ?? current.current.view;
    for (const side of dockSides) {
      const id = view.dock[side];
      if (!id) continue;
      const article = [...(root.current?.querySelectorAll<HTMLElement>('[data-node-id]') ?? [])].find(
        (element) => element.dataset.nodeId === id,
      );
      const scroll = article?.querySelector<HTMLElement>('.node-scroll,.pdf-scroll');
      if (!scroll || scroll.dataset.readingReady !== 'true') continue;
      scroll.scrollTop = readingPosition(scroll).top - pan.y;
      positions.set(id, readingPosition(scroll));
    }
    store.view(canvas.id, (view) => applyReadingScroll(view, positions, pan));
  };
  const zoomAt = (zoom: number, client: Point) => {
    const p = toWorld(client),
      rect = root.current!.getBoundingClientRect();
    const clamped = Math.min(3, Math.max(0.15, zoom));
    updateViewport({
      zoom: clamped,
      x: client.x - rect.x - p.x * clamped,
      y: client.y - rect.y - p.y * clamped,
    });
  };
  const fit = () => {
    const nodes = displayNodes.current.filter(
      (n) => !n.archivedAt && !n.collapsed && !dockSide(current.current.view, n.id),
    );
    if (!nodes.length) {
      updateViewport({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const box = bounds(nodes.flatMap((n) => [n, { x: n.x + n.width, y: n.y + n.height }]));
    const rect = root.current!.getBoundingClientRect();
    const insets = dockLayout(current.current, rect.width, rect.height).insets;
    const width = rect.width - insets.left - insets.right,
      height = rect.height - insets.top - insets.bottom;
    const zoom = Math.min(
      1.2,
      Math.max(0.15, Math.min((width - 120) / box.width, (height - 170) / box.height)),
    );
    updateViewport({
      zoom,
      x: insets.left + (width - box.width * zoom) / 2 - box.x * zoom,
      y: insets.top + 100 - box.y * zoom,
    });
  };
  const scrollToSelection = (source: InputSource): boolean => {
    const surface = findSurface(source.sourceId, source.selection.pageIndex, source.selection.turnId),
      scroll = surface?.closest('.node-scroll,.pdf-scroll');
    if (!surface || !scroll) return false;
    if (
      source.selection.pageIndex !== undefined &&
      Number(surface.dataset.pageIndex) !== source.selection.pageIndex
    )
      return false;
    const r = selectionRect(surface, source.selection);
    pendingReveal.current = undefined;
    if (r) {
      const container = scroll.getBoundingClientRect(),
        zoom = container.width / (scroll as HTMLElement).offsetWidth;
      if (r.y < container.y + 20 || r.y + r.height > container.bottom - 20)
        scroll.scrollTop += (r.y - container.y) / zoom - 40;
      if (r.x < container.x || r.x + r.width > container.right)
        scroll.scrollLeft += (r.x - container.x) / zoom - 20;
    }
    return true;
  };
  const locateReference = (source: InputSource) => {
    const node = current.current.nodes.find((n) => n.id === source.sourceId);
    if (!node) return;
    const rect = root.current!.getBoundingClientRect();
    pendingReveal.current = source;
    if (node.archivedAt || node.collapsed) {
      if (readOnly) return;
      store.node(canvas.id, node.id, { archivedAt: undefined, collapsed: false });
    }
    const display = displayNodes.current.find((item) => item.id === node.id) ?? node;
    if (!dockSide(canvas.view, node.id))
      updateViewport({
        zoom: Math.min(1, canvas.view.viewport.zoom),
        x: rect.width / 2 - (display.x + display.width / 2) * Math.min(1, canvas.view.viewport.zoom),
        y: rect.height / 2 - (display.y + display.height / 2) * Math.min(1, canvas.view.viewport.zoom),
      });
    setSelection(source);
    setSelected([node.id]);
    requestAnimationFrame(() => scrollToSelection(source));
  };
  useEffect(() => {
    if (props.locate) locateReference(props.locate);
  }, [props.locate?.nonce]);
  useEffect(() => {
    const element = root.current!;
    let revealFrame = 0;
    const revealEditor = () => {
      cancelAnimationFrame(revealFrame);
      revealFrame = requestAnimationFrame(() => {
        if (!matchMedia('(pointer: coarse)').matches) return;
        const editor = document.activeElement as HTMLElement | null;
        if (!editor?.matches('textarea,input') || !element.contains(editor) || editor.closest('.docked-node'))
          return;
        const pending = pendingQuestionPlacement.current;
        if (
          pending &&
          pending.until >= performance.now() &&
          editor.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId === pending.id
        ) {
          const node = current.current.nodes.find((node) => node.id === pending.id);
          if (node) {
            const { at, viewport } = questionPlacement(node.references, node.id);
            const currentViewport = current.current.view.viewport;
            if (at.x !== node.x || at.y !== node.y || viewport !== currentViewport) {
              updateViewport({
                ...viewport,
                x: viewport.x + (at.x - node.x) * viewport.zoom,
                y: viewport.y + (at.y - node.y) * viewport.zoom,
              });
            }
            return;
          }
        }
        const frame = element.getBoundingClientRect(),
          box = editor.getBoundingClientRect();
        const dx =
          box.right > frame.right - 24
            ? frame.right - 24 - box.right
            : box.left < frame.left + 24
              ? frame.left + 24 - box.left
              : 0;
        const visibleHeight = Math.min(box.height, Math.max(40, frame.height - 144));
        const dy =
          box.top < frame.top + 80
            ? frame.top + 80 - box.top
            : box.top + visibleHeight > frame.bottom - 64
              ? frame.bottom - 64 - box.top - visibleHeight
              : 0;
        if (dx || dy) {
          const v = current.current.view.viewport;
          updateViewport({ ...v, x: v.x + dx, y: v.y + dy });
        }
      });
    };
    const wheel = (e: WheelEvent) => {
      pendingQuestionPlacement.current = undefined;
      if (modalOpen()) return;
      if (e.ctrlKey || e.metaKey) {
        wheelGesture.current.reset();
        e.preventDefault();
        zoomAt(current.current.view.viewport.zoom * Math.exp(-e.deltaY * 0.006), eventPoint(e));
      } else {
        const target = e.target as Element;
        const scroller = target.closest<HTMLElement>('.node-scroll,.pdf-scroll');
        const next =
          !scroller && target.closest('[data-controls],button,input,textarea,.canvas-context-menu')
            ? undefined
            : (scroller ?? 'canvas');
        const owner = wheelGesture.current.owner(next, e.timeStamp, eventPoint(e));
        if (owner === undefined) return;
        const unit = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? element.clientHeight : 1;
        if (owner !== 'canvas') {
          if (owner.contains(target)) return;
          e.preventDefault();
          if (owner.isConnected) {
            const scale = owner.getBoundingClientRect().width / owner.offsetWidth;
            owner.scrollTop += (e.deltaY * unit) / scale;
            owner.scrollLeft += (e.deltaX * unit) / scale;
          }
          return;
        }
        e.preventDefault();
        panReading({ x: -e.deltaX * unit, y: -e.deltaY * unit });
      }
    };
    const keydown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || modalOpen()) return;
      if (e.key === 'Escape') {
        pendingQuestionPlacement.current = undefined;
        cancelAnimationFrame(textFallbackFrame.current);
        owner.current = undefined;
        action.current = null;
        setPreview(undefined);
        setArrow({ kind: 'idle' });
        setDrawing([]);
        setSelection(undefined);
        setSelected([]);
        setSelectedInk([]);
        setShapeMenu(false);
        setContextMenu(undefined);
        store.interact({ cutState: undefined });
        window.getSelection()?.removeAllRanges();
      }
      const state = store.get().interaction;
      const scope = resolveFocusScope(
        e.target,
        !!(state.activeSelection || window.getSelection()?.toString()),
        !!(state.selectedNodeIds.length || state.selectedInkIds.length),
      );
      if ((e.key === 'Delete' || e.key === 'Backspace') && scope !== 'input') {
        if (scope !== 'canvas') e.preventDefault();
        if (scope === 'objects' && !e.repeat && !state.readOnly) deleteSelection.current();
        return;
      }
      if (scope === 'input' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        space.current = true;
      }
      if (e.key.toLowerCase() === 'v') setTool('select');
      if (e.key.toLowerCase() === 'h') setTool('hand');
      if (!readOnly && e.key.toLowerCase() === 'p') setTool('pen');
      if (!readOnly && e.key.toLowerCase() === 'e') setTool('eraser');
      if (e.key.toLowerCase() === 'f') fit();
    };
    const keyup = (e: KeyboardEvent) => {
      if (e.code === 'Space') space.current = false;
    };
    const blur = () => {
      cancelAnimationFrame(textFallbackFrame.current);
      space.current = false;
      pendingQuestionPlacement.current = undefined;
      wheelGesture.current.reset();
      cancelLongPress();
      inkLayer.current?.preview();
      inkLayer.current?.edit();
      owner.current = undefined;
      touches.current.clear();
      pinch.current = undefined;
      action.current = null;
      setPreview(undefined);
      setDrawing([]);
    };
    const scroll = (event?: Event) => {
      const scroller =
        event?.type === 'scroll' &&
        event.target instanceof HTMLElement &&
        event.target.matches('.node-scroll,.pdf-scroll')
          ? event.target
          : undefined;
      if (scroller?.dataset.readingReady === 'true') {
        const id = scroller.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
        if (id && store.get().document.nodesById[id]?.canvasId === canvas.id) {
          const position = readingPosition(scroller);
          store.view(canvas.id, (view) => {
            const prior = view.nodes[id] ?? defaultNodeView;
            return prior.scrollTop === position.top && prior.scrollLeft === position.left
              ? view
              : applyReadingScroll(view, new Map([[id, position]]));
          });
        }
      }
      if (pendingReveal.current) scrollToSelection(pendingReveal.current);
      redraw((n) => n + 1);
    };
    const cancelInteraction = () => {
      blur();
      action.current = null;
      setArrow({ kind: 'idle' });
      arrowPress.current = undefined;
      setDrawing([]);
      setSelected([]);
      setSelectedInk([]);
      setSelection(undefined);
      setContextMenu(undefined);
    };
    let selectionFrame = 0;
    const selectionChanged = () => {
      cancelAnimationFrame(selectionFrame);
      selectionFrame = requestAnimationFrame(() => refreshTextSelection.current());
    };
    const outsideTextRelease = (event: PointerEvent) => {
      if (action.current?.kind === 'text' && !element.contains(event.target as Node))
        releaseTextPointer.current(event);
    };
    const pencilAction = (event: Event) => toolAction.current(String((event as CustomEvent).detail));
    window.addEventListener('graphicllm:pencil', pencilAction);
    const copy = (event: ClipboardEvent) => clipboardHandlers.current.copy(event, false);
    const cut = (event: ClipboardEvent) => clipboardHandlers.current.copy(event, true);
    const paste = (event: ClipboardEvent) => clipboardHandlers.current.paste(event);
    element.addEventListener('focusin', revealEditor);
    window.addEventListener('graphicllm:viewport', revealEditor);
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('scroll', scroll, true);
    element.addEventListener('graphicllm:geometry', scroll);
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', blur);
    window.addEventListener('graphicllm:cancel-interaction', cancelInteraction);
    document.addEventListener('selectionchange', selectionChanged);
    window.addEventListener('pointerup', outsideTextRelease);
    window.addEventListener('copy', copy);
    window.addEventListener('cut', cut);
    window.addEventListener('paste', paste);
    const observer = new ResizeObserver(() => {
      setSize({ width: element.clientWidth, height: element.clientHeight });
      scroll();
      revealEditor();
    });
    observer.observe(element);
    const toolbarObserver = new ResizeObserver(() => setToolbarHeight(toolbar.current?.offsetHeight ?? 46));
    if (toolbar.current) toolbarObserver.observe(toolbar.current);
    return () => {
      wheelGesture.current.reset();
      cancelLongPress();
      cancelAnimationFrame(revealFrame);
      element.removeEventListener('focusin', revealEditor);
      window.removeEventListener('graphicllm:viewport', revealEditor);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('scroll', scroll, true);
      element.removeEventListener('graphicllm:geometry', scroll);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
      window.removeEventListener('graphicllm:cancel-interaction', cancelInteraction);
      document.removeEventListener('selectionchange', selectionChanged);
      window.removeEventListener('pointerup', outsideTextRelease);
      cancelAnimationFrame(selectionFrame);
      window.removeEventListener('graphicllm:pencil', pencilAction);
      window.removeEventListener('copy', copy);
      window.removeEventListener('cut', cut);
      window.removeEventListener('paste', paste);
      observer.disconnect();
      toolbarObserver.disconnect();
    };
  }, [canvas.id, readOnly]);

  const applyPaste = async (payload: NodeClipboard, at?: Point) => {
    if (readOnly) return;
    const assetIds = referencedAssets({
      nodes: payload.nodes.map((node) => ({
        ...node,
        frozenInputs: [
          ...(node.frozenInputs ?? []),
          ...(payload.external[node.id] ?? []).flatMap((entry) => entry.blocks),
        ],
      })),
    });
    try {
      if ((await Promise.all([...assetIds].map(getAsset))).some((asset) => !asset))
        throw new Error('剪贴板引用的 PDF 不在本工作区，请先打开原 .gllm 文件。');
    } catch (error) {
      onToast((error as Error).message);
      return;
    }
    const target = store.getCanvas(canvas.id);
    if (!target || store.get().document.workspace.activeCanvasId !== target.id) return;
    const source = store.getCanvas(payload.sourceCanvasId);
    const moving = store.get().interaction.cutState?.clipboardId === payload.id;
    if (moving && source && source.id !== target.id)
      for (const node of payload.nodes) store.abortRun(node.id);
    if (pasteSequence.current.id !== payload.id) pasteSequence.current = { id: payload.id, count: 0 };
    const result = pasteNodes(
      payload,
      target,
      pasteOffset(payload, at, ++pasteSequence.current.count),
      moving,
      store.getCanvas(payload.sourceCanvasId),
    );
    if (result.source) store.replaceCanvases([result.source, result.target]);
    else store.canvas(canvas.id, () => result.target, result.moved ? 'Move objects' : 'Paste objects');
    store.interact({
      cutState: undefined,
      selectedNodeIds: result.ids,
      selectedInkIds: result.inkIds,
      activeSelection: undefined,
      contextMenu: undefined,
    });
    props.onFocus(undefined);
    setTool('select');
    root.current?.focus({ preventScroll: true });
    if (result.ids.length) onToast(`已粘贴 ${result.ids.length} 个节点`);
  };
  const focusScope = (target: EventTarget | null) =>
    resolveFocusScope(
      target,
      !!(selection || window.getSelection()?.toString()),
      !!(selected.length || selectedInk.length),
    );
  clipboardHandlers.current = {
    copy(event, cut) {
      if (modalOpen() || !event.clipboardData) return;
      const scope = focusScope(document.activeElement);
      if (scope === 'text') {
        if (cut || selection?.selection.quote) {
          event.preventDefault();
          if (!cut) event.clipboardData.setData('text/plain', selection?.selection.quote ?? '');
        }
        return;
      }
      if (scope !== 'objects' || (cut && readOnly)) return;
      const payload = copyNodes(current.current, selected, selectedInk);
      try {
        event.clipboardData.setData(NODE_CLIPBOARD_TYPE, JSON.stringify(payload));
        event.clipboardData.setData(
          'text/plain',
          payload.nodes
            .map(
              (node) => `${node.title}
${nodeText(node)}`,
            )
            .join('\n\n'),
        );
      } catch (error) {
        onToast((error as Error).message);
        return;
      }
      event.preventDefault();
      clipboardState.set(payload);
      store.interact({
        cutState: cut ? { clipboardId: payload.id, canvasId: canvas.id, nodeIds: selected } : undefined,
      });
    },
    paste(event) {
      if (modalOpen() || readOnly || focusScope(document.activeElement) === 'input' || !event.clipboardData)
        return;
      const data = event.clipboardData;
      const content = data.getData(NODE_CLIPBOARD_TYPE);
      const files = [...data.files];
      const text = data.getData('text/plain');
      if (!content && !files.length && !text.trim()) return;
      event.preventDefault();
      setSelection(undefined);
      window.getSelection()?.removeAllRanges();
      if (content) {
        let payload: NodeClipboard;
        try {
          payload = parseNodeClipboard(content);
        } catch (error) {
          onToast((error as Error).message);
          return;
        }
        void applyPaste(payload);
      } else {
        const v = current.current.view.viewport;
        const at = { x: (dock.insets.left + 80 - v.x) / v.zoom, y: (130 - v.y) / v.zoom };
        if (files.length) props.onPasteFiles(files, at);
        else props.onPasteContent(text, at);
      }
    },
  };
  toolAction.current = (command) => {
    if (readOnly || modalOpen() || action.current) return;
    if (command === 'eraser') {
      lastTool.current = tool === 'eraser' ? lastTool.current : tool;
      setTool(tool === 'eraser' ? 'pen' : 'eraser');
    } else if (command === 'previous') {
      const next = lastTool.current;
      lastTool.current = tool;
      setTool(next);
    } else if (command === 'palette') setPalette((value) => !value);
  };
  const deleteInk = () => {
    store.canvas(canvas.id, (c) => ({ ...c, ink: c.ink.filter((s) => !selectedInk.includes(s.id)) }));
    setSelectedInk([]);
  };
  const moveStrokes = (
    strokes: InkStroke[],
    geometry: InkGeometry,
    delta: Point,
    anchor = false,
    targetGeometry = geometry,
  ) =>
    strokes.map((stroke) => {
      const points = stroke.points.flatMap((point) => {
        const projected = geometry.project(point, stroke);
        return projected ? [{ ...projected, x: projected.x + delta.x, y: projected.y + delta.y }] : [];
      });
      if (!points.length) return stroke;
      const moved = { ...stroke, anchor: undefined, points };
      return anchor ? targetGeometry.anchor(moved) : moved;
    });
  const questionFromInk = () => {
    const geometry = inkGeometry(root.current!, current.current),
      strokes = current.current.ink.filter((s) => selectedInk.includes(s.id)),
      rect = inkBounds(strokes, geometry);
    if (!rect) return;
    const image = document.createElement('canvas'),
      scale = Math.min(2, 1600 / Math.max(rect.width, rect.height));
    image.width = Math.ceil(rect.width * scale);
    image.height = Math.ceil(rect.height * scale);
    const context = image.getContext('2d')!;
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, image.width, image.height);
    context.setTransform(scale, 0, 0, scale, -rect.x * scale, -rect.y * scale);
    for (const stroke of strokes)
      for (const points of segments(stroke, geometry)) drawInk(context, points, stroke.color, stroke.width);
    window.dispatchEvent(
      new CustomEvent('graphicllm:capture-local', {
        detail: { id: uid(), image: image.toDataURL('image/png'), mode: 'question', question: '' },
      }),
    );
  };

  const focusNode = (id: string) => {
    setSelected([id]);
    setSelection(undefined);
    props.onFocus(id);
    setTool('select');
  };
  deleteSelection.current = () => {
    if (selected.length) props.onDelete(selected, selectedInk);
    else if (selectedInk.length) deleteInk();
  };
  const changeSelectionOptions = (nextShape: SelectionShape, targets = selectionTargets) => {
    setShape(nextShape);
    setSelectionTargets(targets);
    setTool('select');
    setSelection(undefined);
    setSelected([]);
    setSelectedInk([]);
    window.getSelection()?.removeAllRanges();
  };
  refreshTextSelection.current = () => {
    if (
      tool !== 'select' ||
      shape !== 'text' ||
      arrow.current.kind !== 'idle' ||
      owner.current ||
      modalOpen() ||
      resolveFocusScope(document.activeElement) === 'input'
    )
      return;
    const source = selectedTextSource();
    if (source) {
      setSelection(source);
      setSelected([]);
      setSelectedInk([]);
      props.onFocus(undefined);
    }
  };
  const questionPlacement = (sources: InputSource[], omitId?: string) => {
    const element = root.current!;
    const insets = dockLayout(current.current, element.clientWidth, element.clientHeight).insets;
    const middleWidth = element.clientWidth - insets.left - insets.right;
    const margin = Math.min(16, middleWidth * 0.04);
    const top = Math.min(21 + (toolbar.current?.offsetHeight ?? 46) + 64, element.clientHeight * 0.4);
    const area = {
      x: insets.left + margin,
      y: top,
      width: middleWidth - margin * 2,
      height: Math.max(1, element.clientHeight - top - 64),
    };
    const canvas = current.current;
    return referenceQuestionPlacement(
      omitId ? { ...canvas, nodes: canvas.nodes.filter((node) => node.id !== omitId) } : canvas,
      sources,
      area,
      sources.map((source) => sourceAnchor(source)),
    );
  };
  const referenceQuestion = (sources: InputSource[]) => {
    const problem = sourceProblem(current.current, sources);
    if (readOnly || problem) {
      if (problem) onToast(problem);
      setArrow({ kind: 'idle' });
      return;
    }
    const { at, viewport } = questionPlacement(sources);
    setArrow({ kind: 'idle' });
    arrowPress.current = undefined;
    void persistSelectionSources(sources).then(
      (saved) => {
        const latest = store.getCanvas(canvas.id);
        if (
          !latest ||
          store.get().document.workspace.activeCanvasId !== canvas.id ||
          sourceProblem(latest, saved)
        )
          return;
        const node = createQuestion(latest, saved, at);
        pendingQuestionPlacement.current = { id: node.id, until: performance.now() + 3000 };
        store.canvas(canvas.id, (current) => ({ ...current, nodes: [...current.nodes, node] }));
        if (viewport !== latest.view.viewport) updateViewport(viewport);
        window.getSelection()?.removeAllRanges();
        focusNode(node.id);
      },
      (error: Error) => onToast(error.message),
    );
  };
  const applyArrow = (result: ReturnType<typeof resolveArrow>, point: Point, viaIds: string[] = []) => {
    if (result.kind === 'invalid') {
      setArrow({ kind: 'idle' });
      onToast(result.message);
      return;
    }
    if (result.kind === 'placing') {
      setArrow({ ...result, viaIds: [...viaIds, ...result.viaIds], to: point });
      props.onFocus(undefined);
      return;
    }
    const { node } = result;
    store.canvas(canvas.id, (current) => ({
      ...current,
      nodes:
        result.kind === 'created'
          ? [...current.nodes, node]
          : current.nodes.map((item) => (item.id === node.id ? node : item)),
    }));
    setArrow({ kind: 'idle' });
    focusNode(node.id);
  };
  const finishArrow = (sources: InputSource[], point: Point) => {
    if (readOnly) return;
    const target = hit(point)?.id;
    setArrow({ kind: 'idle' });
    void persistSelectionSources(sources).then(
      (saved) => {
        const latest = store.getCanvas(canvas.id);
        if (!latest || store.get().document.workspace.activeCanvasId !== canvas.id) return;
        applyArrow(resolveArrow(latest, saved, point, target), point);
      },
      (error: Error) => onToast(error.message),
    );
  };
  const startArrow = (e: ReactPointerEvent, sources: InputSource[]) => {
    if (readOnly || e.button !== 0 || !sources.length) return;
    cancelLongPress();
    owner.current = { id: e.pointerId, type: e.pointerType };
    e.preventDefault();
    e.stopPropagation();
    root.current!.setPointerCapture(e.pointerId);
    arrowPress.current = { start: eventPoint(e), moved: false };
    setArrow({ kind: 'dragging', sources, from: sourceAnchor(sources[0]), to: toWorld(eventPoint(e)) });
    props.onFocus(undefined);
  };
  const beginCapture = (e: ReactPointerEvent, next: Action) => {
    owner.current = { id: e.pointerId, type: e.pointerType };
    e.preventDefault();
    e.stopPropagation();
    root.current!.setPointerCapture(e.pointerId);
    action.current = next;
  };
  const regionAction = (
    surface: HTMLElement | undefined,
    regionShape: 'rect' | 'lasso',
    start: Point,
    end = start,
  ): Extract<Action, { kind: 'selection' }> => ({
    kind: 'selection',
    surface,
    shape: regionShape,
    points: [toWorld(start), toWorld(end)],
    targets: { ...selectionTargets },
    geometry: selectionTargets.ink ? inkGeometry(root.current!, current.current) : undefined,
  });
  const pointerDown = (e: ReactPointerEvent) => {
    pendingQuestionPlacement.current = undefined;
    wheelGesture.current.reset();
    const target = e.target as Element;
    if (owner.current?.type === 'pen' && e.pointerId !== owner.current.id) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    lastPointerType.current = e.pointerType;
    if (e.pointerType === 'pen') {
      touches.current.clear();
      pinch.current = undefined;
      cancelLongPress();
    }
    if (
      target.closest(
        '.canvas-toolbar,.zoom-controls,.selection-actions,.selection-popover,.placement-banner,.canvas-context-menu',
      )
    )
      return;
    if (arrow.current.kind !== 'placing' && target.closest('[data-controls],.collapsed-marker,.route-handle'))
      return;
    if (e.pointerType === 'touch') {
      if (touches.current.size >= 2 && !touches.current.has(e.pointerId)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      touches.current.set(e.pointerId, eventPoint(e));
      if (touches.current.size === 2) {
        cancelLongPress();
        owner.current = undefined;
        const [a, b] = [...touches.current.values()],
          center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        pinch.current = {
          distance: distance(a, b),
          zoom: current.current.view.viewport.zoom,
          center,
          world: toWorld(center),
        };
        action.current = null;
        setPreview(undefined);
        inkLayer.current?.preview();
        inkLayer.current?.edit();
        if (arrow.current.kind === 'dragging') setArrow({ kind: 'idle' });
        setDrawing([]);
        e.preventDefault();
        e.stopPropagation();
        root.current!.setPointerCapture(e.pointerId);
        return;
      }
    }
    if (e.button !== 0 && e.button !== 1) return;
    const p = toWorld(eventPoint(e));
    const placing = arrow.current;
    if (placing.kind === 'placing') {
      e.preventDefault();
      e.stopPropagation();
      const target = hit(p);
      if (!target)
        applyArrow({ kind: 'created', node: createQuestion(current.current, placing.sources, p) }, p);
      else if (!placing.viaIds.includes(target.id)) {
        const result = resolveArrow(current.current, placing.sources, p, target.id);
        if (result.kind !== 'invalid') applyArrow(result, p, placing.viaIds);
      }
      return;
    }
    if (target.closest('button,input,textarea,a,.node-menu')) return;
    if (e.pointerType === 'touch' && target.closest('.node-header')) return;
    if (tool === 'hand' || space.current || e.button === 1) {
      const scroll = target.closest<HTMLElement>('.node-scroll,.pdf-scroll');
      if (scroll) {
        beginCapture(e, {
          kind: 'scroll',
          moved: false,
          start: eventPoint(e),
          element: scroll,
          left: scroll.scrollLeft,
          top: scroll.scrollTop,
          scale: scroll.getBoundingClientRect().width / scroll.offsetWidth,
        });
        return;
      }
      beginCapture(e, { kind: 'pan', start: eventPoint(e), last: eventPoint(e) });
      return;
    }
    const surface = target.closest<HTMLElement>('[data-source-surface]') ?? undefined;
    if (e.pointerType === 'touch' && !((tool === 'pen' || tool === 'eraser') && fingerInk)) {
      const scroll = target.closest<HTMLElement>('.node-scroll,.pdf-scroll');
      if (scroll) {
        const horizontal = target.closest<HTMLElement>('.markdown-table-scroll,pre,.katex-display');
        owner.current = { id: e.pointerId, type: 'touch' };
        action.current = {
          kind: 'scroll',
          moved: false,
          element: scroll,
          start: eventPoint(e),
          left: scroll.scrollLeft,
          top: scroll.scrollTop,
          scale: scroll.getBoundingClientRect().width / scroll.offsetWidth,
          horizontal:
            horizontal && horizontal.scrollWidth > horizontal.clientWidth
              ? { element: horizontal, left: horizontal.scrollLeft }
              : undefined,
        };
        return;
      }
      if (!target.closest('.node-window')) {
        const client = eventPoint(e);
        beginCapture(e, { kind: 'pan', start: client, last: client });
        cancelLongPress();
        if (tool === 'select' && shape === 'text')
          longPress.current = {
            point: client,
            timer: setTimeout(() => {
              action.current = null;
              owner.current = undefined;
              setContextMenu({
                screen: client,
                world: toWorld(client),
              });
              cancelLongPress();
            }, 550),
          };
        return;
      }
      return;
    }
    if (!readOnly && (tool === 'pen' || tool === 'eraser')) {
      const geometry = inkGeometry(root.current!, current.current);
      setSelectedInk([]);
      if (tool === 'eraser') {
        const parts = current.current.ink.map((stroke) => ({ stroke, points: segments(stroke, geometry) }));
        const erased = new Set(
          parts
            .filter((item) => hitInk(item.points, p, 12 / current.current.view.viewport.zoom))
            .map((item) => item.stroke.id),
        );
        beginCapture(e, { kind: 'erase', last: p, geometry, erased, parts });
        inkLayer.current?.edit(erased);
      } else {
        const points = [geometry.sample(eventPoint(e), e.pressure)],
          width = inkWidth / current.current.view.viewport.zoom;
        beginCapture(e, { kind: 'ink', surface, geometry, points, width, color: inkColor });
        inkLayer.current?.preview(points, inkColor, width);
      }
      return;
    }
    if (target.closest('.node-header,.node-footer,.reference-list')) return;
    if (surface && shape === 'text' && !e.altKey && textAtPoint(surface, eventPoint(e))) {
      setSelected([]);
      setSelectedInk([]);
      setSelection(undefined);
      owner.current = { id: e.pointerId, type: e.pointerType };
      action.current = {
        kind: 'text',
        surface,
        start: eventPoint(e),
        last: eventPoint(e),
        pointerId: e.pointerId,
      };
      return;
    }
    if (!readOnly && selectionTargets.ink && selectedInk.length) {
      const geometry = inkGeometry(root.current!, current.current),
        strokes = current.current.ink.filter((stroke) => selectedInk.includes(stroke.id));
      const rect = inkBounds(strokes, geometry);
      if (
        rect &&
        contains({ x: rect.x - 6, y: rect.y - 6, width: rect.width + 12, height: rect.height + 12 }, p)
      ) {
        const nodes = current.current.nodes.filter(
          (node) => selected.includes(node.id) && !dockSide(current.current.view, node.id),
        );
        beginCapture(e, { kind: 'inkMove', start: p, strokes, geometry, nodes, delta: { x: 0, y: 0 } });
        return;
      }
    }
    const selectionShape = shape === 'lasso' || e.altKey ? 'lasso' : 'rect';
    setSelected([]);
    setSelectedInk([]);
    setSelection(undefined);
    props.onFocus(undefined);
    window.getSelection()?.removeAllRanges();
    beginCapture(e, regionAction(surface, selectionShape, eventPoint(e)));
    setDrawing([p]);
  };
  const layoutChanges = (gesture: Extract<Action, { kind: 'move' | 'resize' | 'route' }>, client: Point) => {
    const changes = new Map<string, Partial<GraphNode>>();
    const latest = store.getCanvas(canvas.id);
    if (!latest) return changes;
    const view = latest.view;
    const p = toWorld(client);
    if (gesture.kind === 'move') {
      const dx = client.x - gesture.start.x;
      const dy = client.y - gesture.start.y;
      const binding = scrollBindings(latest);
      for (const node of gesture.nodes) {
        const initial = gesture.viewport;
        changes.set(node.id, {
          x: (initial.x + node.x * initial.zoom + dx - view.viewport.x) / view.viewport.zoom,
          y: canonicalY(initial.y + node.y * initial.zoom + dy, view, displayOffset(view, binding, node.id)),
        });
      }
    } else if (gesture.kind === 'resize') {
      const { node, start } = gesture;
      changes.set(node.id, {
        width: Math.min(2000, Math.max(NODE_MIN_SIZE.width, node.width + p.x - start.x)),
        height: Math.min(3000, Math.max(NODE_MIN_SIZE.height, node.height + p.y - start.y)),
      });
    } else {
      const node = latest.nodes.find((item) => item.id === gesture.targetId);
      const offset = displayOffset(view, scrollBindings(latest), gesture.targetId);
      if (node)
        changes.set(node.id, {
          references: node.references.map((ref) =>
            ref.id === gesture.referenceId ? { ...ref, route: { x: p.x, y: p.y - offset } } : ref,
          ),
        });
    }
    return changes;
  };
  const pointerMove = (e: ReactPointerEvent) => {
    if (longPress.current && distance(longPress.current.point, eventPoint(e)) > 8) cancelLongPress();
    if (owner.current && owner.current.id !== e.pointerId) return;
    const active = action.current;
    if (active?.kind === 'text') {
      active.last = eventPoint(e);
      cancelAnimationFrame(textFallbackFrame.current);
      if (distance(active.start, active.last) > 6)
        textFallbackFrame.current = requestAnimationFrame(() => {
          if (action.current !== active || selectedTextSource()) return;
          const region = regionAction(active.surface, 'rect', active.start, active.last);
          action.current = region;
          root.current?.setPointerCapture(active.pointerId);
          window.getSelection()?.removeAllRanges();
          setDrawing(region.points);
        });
      return;
    }
    if (active?.kind === 'ink') {
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const sample of events.length ? events : [e.nativeEvent]) {
        const point = active.geometry.sample(eventPoint(sample), sample.pressure),
          previous = active.points.at(-1)!;
        if (distance(point, previous) * current.current.view.viewport.zoom >= 0.45) active.points.push(point);
      }
      inkLayer.current?.preview(active.points, active.color, active.width);
      return;
    }
    const p = toWorld(eventPoint(e));
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, eventPoint(e));
    if (pinch.current && touches.current.size >= 2) {
      const [a, b] = [...touches.current.values()],
        rect = root.current!.getBoundingClientRect();
      const zoom = Math.max(
        0.15,
        Math.min(3, (pinch.current.zoom * distance(a, b)) / pinch.current.distance),
      );
      updateViewport({
        zoom,
        x: (a.x + b.x) / 2 - rect.x - pinch.current.world.x * zoom,
        y: (a.y + b.y) / 2 - rect.y - pinch.current.world.y * zoom,
      });
      return;
    }
    if (arrow.current.kind !== 'idle') {
      if (arrowPress.current && distance(arrowPress.current.start, eventPoint(e)) > 7)
        arrowPress.current.moved = true;
      setArrow({ ...arrow.current, to: p });
      return;
    }
    const a = action.current;
    if (!a) return;
    if (a.kind === 'pan') {
      panReading({ x: e.clientX - a.last.x, y: e.clientY - a.last.y });
      a.last = eventPoint(e);
    } else if (a.kind === 'scroll') {
      if (distance(a.start, eventPoint(e)) < 6) return;
      a.moved = true;
      e.preventDefault();
      root.current!.setPointerCapture(e.pointerId);
      a.element.scrollTop = a.top - (e.clientY - a.start.y) / a.scale;
      if (a.horizontal)
        a.horizontal.element.scrollLeft = a.horizontal.left - (e.clientX - a.start.x) / a.scale;
      else a.element.scrollLeft = a.left - (e.clientX - a.start.x) / a.scale;
    } else if (a.kind === 'move' || a.kind === 'resize' || a.kind === 'route') {
      setPreview(layoutChanges(a, eventPoint(e)));
    } else if (a.kind === 'dockResize') {
      const delta = (e.clientX - a.start.x) * (a.side === 'right' ? -1 : 1);
      store.view(canvas.id, (view) => ({
        ...view,
        dockSize: { ...view.dockSize, [a.side]: Math.max(160, Math.min(size.width * 0.4, a.width + delta)) },
      }));
    } else if (a.kind === 'erase') {
      for (const item of a.parts)
        if (
          !a.erased.has(item.stroke.id) &&
          hitInk(item.points, p, 12 / current.current.view.viewport.zoom, a.last)
        )
          a.erased.add(item.stroke.id);
      a.last = p;
      inkLayer.current?.edit(a.erased);
    } else if (a.kind === 'inkMove') {
      a.delta = { x: p.x - a.start.x, y: p.y - a.start.y };
      if (a.nodes?.length)
        setPreview(
          new Map(a.nodes.map((node) => [node.id, { x: node.x + a.delta.x, y: node.y + a.delta.y }])),
        );
      inkLayer.current?.edit(
        new Set(a.strokes.map((s) => s.id)),
        moveStrokes(a.strokes, a.geometry, a.delta),
      );
    } else if (a.kind === 'selection') {
      e.preventDefault();
      a.points = a.shape === 'rect' ? [a.points[0], p] : [...a.points, p];
      setDrawing([...a.points]);
    }
  };
  const finishRegion = (
    points: Point[],
    regionShape: 'rect' | 'lasso',
    surface?: HTMLElement,
    targets = selectionTargets,
    geometry?: InkGeometry,
  ) => {
    if (points.length < 2 || (distance(points[0], points[1]) < 2 && points.length === 2)) {
      setSelected([]);
      setSelectedInk([]);
      return;
    }
    const box = bounds(points);
    const nodes = targets.nodes
      ? displayNodes.current
          .filter(
            (node) =>
              !node.archivedAt &&
              !node.collapsed &&
              (regionShape === 'rect'
                ? surface
                  ? contains(box, { x: node.x + node.width / 2, y: node.y + node.height / 2 })
                  : intersects(node, box)
                : inPolygon({ x: node.x + node.width / 2, y: node.y + node.height / 2 }, points)),
          )
          .map((node) => node.id)
      : [];
    const inkLayout = targets.ink ? (geometry ?? inkGeometry(root.current!, current.current)) : undefined;
    const ink = inkLayout
      ? current.current.ink
          .filter((stroke) => selectInk(segments(stroke, inkLayout), points, regionShape))
          .map((stroke) => stroke.id)
      : [];
    setSelected(nodes);
    setSelectedInk(ink);
    if (surface && !nodes.length && !targets.ink) {
      const source = regionSource(surface, points.map(toClient), regionShape);
      if (!source) return;
      setSelection(source);
      window.getSelection()?.removeAllRanges();
    } else {
      setSelection(undefined);
      root.current?.focus({ preventScroll: true });
    }
  };
  const pointerUp = (e: Pick<ReactPointerEvent, 'pointerId' | 'clientX' | 'clientY'>) => {
    if (owner.current && owner.current.id !== e.pointerId) return;
    cancelLongPress();
    cancelAnimationFrame(textFallbackFrame.current);
    owner.current = undefined;
    touches.current.delete(e.pointerId);
    if (pinch.current) {
      if (touches.current.size < 2) pinch.current = undefined;
      action.current = null;
      return;
    }
    if (root.current?.hasPointerCapture(e.pointerId)) root.current.releasePointerCapture(e.pointerId);
    if (arrow.current.kind === 'dragging') {
      const state = arrow.current;
      if (
        arrowPress.current &&
        !arrowPress.current.moved &&
        distance(arrowPress.current.start, eventPoint(e)) <= 7
      )
        referenceQuestion(state.sources);
      else finishArrow(state.sources, toWorld(eventPoint(e)));
      arrowPress.current = undefined;
      return;
    }
    const a = action.current;
    action.current = null;
    setDrawing([]);
    inkLayer.current?.preview();
    setPreview(undefined);
    if (a?.kind === 'move' || a?.kind === 'resize' || a?.kind === 'route') {
      const client = eventPoint(e);
      const travel =
        a.kind === 'resize'
          ? distance(a.start, toWorld(client)) * current.current.view.viewport.zoom
          : distance(a.start, client);
      if (travel > 3) {
        const changes = layoutChanges(a, client);
        if (a.kind === 'resize') {
          const size = changes.get(a.node.id);
          const actual = Math.hypot(
            (size?.width ?? a.node.width) - a.node.width,
            (size?.height ?? a.node.height) - a.node.height,
          );
          if (actual * current.current.view.viewport.zoom <= 3) changes.clear();
        }
        store.canvas(
          canvas.id,
          (current) => ({
            ...current,
            nodes: current.nodes.map((node) =>
              changes.has(node.id) ? { ...node, ...changes.get(node.id) } : node,
            ),
          }),
          a.kind === 'route' ? 'Adjust route' : a.kind === 'resize' ? 'Resize node' : 'Move nodes',
        );
      }
      return;
    }
    if (a?.kind === 'erase') {
      if (a.erased.size)
        store.canvas(canvas.id, (c) => ({ ...c, ink: c.ink.filter((stroke) => !a.erased.has(stroke.id)) }));
      inkLayer.current?.edit();
      return;
    }
    if (a?.kind === 'text') {
      const source = selectedTextSource();
      if (source && source.sourceId === a.surface.dataset.sourceSurface) {
        setSelection(source);
        setSelected([]);
        setSelectedInk([]);
        props.onFocus(undefined);
      } else if (distance(a.start, eventPoint(e)) > 6) {
        const region = regionAction(a.surface, 'rect', a.start, eventPoint(e));
        finishRegion(region.points, region.shape, region.surface, region.targets, region.geometry);
      }
      return;
    }
    if (a?.kind === 'inkMove') {
      if (distance(a.delta, { x: 0, y: 0 }) * current.current.view.viewport.zoom > 3) {
        const moved = new Map(
          moveStrokes(a.strokes, a.geometry, a.delta, true, inkGeometry(root.current!, current.current)).map(
            (stroke) => [stroke.id, stroke],
          ),
        );
        const nodes = new Set(a.nodes?.map((node) => node.id));
        store.canvas(
          canvas.id,
          (c) => ({
            ...c,
            nodes: c.nodes.map((node) =>
              nodes.has(node.id) ? { ...node, x: node.x + a.delta.x, y: node.y + a.delta.y } : node,
            ),
            ink: c.ink.map((stroke) => moved.get(stroke.id) ?? stroke),
          }),
          'Move objects',
        );
      }
      inkLayer.current?.edit();
      return;
    }
    if (a?.kind === 'selection') {
      finishRegion(a.points, a.shape, a.surface, a.targets, a.geometry);
      return;
    }
    if (a?.kind === 'ink' && a.points.length) {
      if (recognize) {
        const gesture = recognizeGesture(a.points);
        if (gesture.kind === 'enclosure') {
          finishRegion(gesture.polygon, 'lasso', a.surface);
          onToast('已识别圈选 · 从选区拖出引用，或继续画箭头');
          return;
        }
        if (gesture.kind === 'arrow') {
          const startNode = hit(gesture.from);
          const sources =
            selection && (!startNode || startNode.id === selection.sourceId)
              ? [selection]
              : startNode
                ? [wholeSource(startNode)]
                : selected
                    .map((id) => current.current.nodes.find((n) => n.id === id))
                    .filter((n): n is GraphNode => !!n)
                    .map(wholeSource);
          if (sources.length) {
            finishArrow(sources, gesture.to);
            onToast('已识别手绘箭头 · 可撤销，或关闭手势识别以保留普通笔迹');
            return;
          }
        }
      }
      const stroke = a.geometry.anchor({
        id: uid(),
        canvasId: canvas.id,
        points: a.points,
        color: a.color,
        width: a.width,
      });
      store.canvas(canvas.id, (c) => ({ ...c, ink: [...c.ink, stroke] }));
      return;
    }
    if (a?.kind === 'scroll' && !a.moved && window.getSelection()?.isCollapsed) {
      const id = a.element.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
      if (id) {
        setSelected([id]);
        setSelectedInk([]);
        setSelection(undefined);
        props.onFocus(undefined);
      }
    }
    if ((!a || a.kind === 'scroll') && tool === 'select' && arrow.current.kind === 'idle') {
      requestAnimationFrame(() => {
        const source = selectedTextSource();
        if (source) {
          setSelection(source);
          setSelected([]);
          setSelectedInk([]);
          props.onFocus(undefined);
        }
      });
    }
  };
  releaseTextPointer.current = pointerUp;
  const selectedNodes = canvas.nodes.filter((n) => selected.includes(n.id) && !n.archivedAt && !n.collapsed);
  const selectedSources = selectedNodes
    .filter((n) => n.kind === 'document' || lastAnswered(n))
    .map(wholeSource);
  const selectionAnchor = selection ? sourceAnchor(selection) : undefined;
  const selectionSurface =
    selection && findSurface(selection.sourceId, selection.selection.pageIndex, selection.selection.turnId);
  const selectionScreenRect =
    selectionSurface && selection && visibleSelectionRect(selectionSurface, selection.selection);
  const selectionOutline = selectionScreenRect
    ? {
        ...toWorld(selectionScreenRect),
        width: selectionScreenRect.width / canvas.view.viewport.zoom,
        height: selectionScreenRect.height / canvas.view.viewport.zoom,
      }
    : undefined;
  const box = drawing.length ? bounds(drawing) : undefined;
  const v = canvas.view.viewport;
  const collapsed = canvas.nodes.filter((n) => n.collapsed && !n.archivedAt);
  const renderNode = (node: GraphNode) => (
    <NodeWindow
      key={node.id}
      canvas={canvas}
      node={node}
      focus={props.focusId === node.id}
      selected={selected.includes(node.id)}
      cut={cutState?.canvasId === canvas.id && cutState.nodeIds.includes(node.id)}
      selection={selection?.sourceId === node.id ? selection.selection : undefined}
      highlights={highlights.get(node.id) ?? []}
      joint={(bindings.get(node.id)?.size ?? 0) > 1}
      readOnly={readOnly}
      configured={props.configured}
      draft={draftsByNodeId[node.id]}
      run={runtime.runsByNodeId[node.id]}
      update={(patch) => store.node(canvas.id, node.id, patch)}
      updateView={(patch) => store.nodeView(canvas.id, node.id, patch)}
      onDraft={(text, images) => store.draft(node.id, text, images)}
      onAttach={(hash) => {
        const draft = store.get().draftsByNodeId[node.id];
        store.draft(node.id, draft?.text ?? '', [...new Set([...(draft?.imageAssetIds ?? []), hash])]);
        onToast('已添加图片');
      }}
      onDock={(side) => store.dock(canvas.id, node.id, side)}
      onFollow={(side) =>
        store.view(canvas.id, (view) => ({
          ...view,
          dockFollowPaused: { ...view.dockFollowPaused, [side]: !view.dockFollowPaused[side] },
        }))
      }
      onError={onToast}
      onSelect={(e, id) => {
        setSelection(undefined);
        props.onFocus(undefined);
        if (!e.shiftKey && !selected.includes(id)) setSelectedInk([]);
        window.getSelection()?.removeAllRanges();
        root.current?.focus({ preventScroll: true });
        setSelected((old) =>
          e.shiftKey
            ? old.includes(id)
              ? old.filter((x) => x !== id)
              : [...old, id]
            : old.includes(id)
              ? old
              : [id],
        );
      }}
      onMove={(e, n) => {
        if (selected.includes(n.id) && selectedInk.length) {
          beginCapture(e, {
            kind: 'inkMove',
            start: toWorld(eventPoint(e)),
            nodes: selectedNodes.filter((node) => !dockSide(canvas.view, node.id)),
            strokes: current.current.ink.filter((stroke) => selectedInk.includes(stroke.id)),
            geometry: inkGeometry(root.current!, current.current),
            delta: { x: 0, y: 0 },
          });
          return;
        }
        beginCapture(e, {
          kind: 'move',
          start: eventPoint(e),
          viewport: current.current.view.viewport,
          nodes: displayNodes.current.filter(
            (node) =>
              (selected.includes(n.id) ? selected.includes(node.id) : node.id === n.id) &&
              !dockSide(canvas.view, node.id),
          ),
        });
      }}
      onResize={(e, n) => {
        const side = dockSide(canvas.view, n.id);
        beginCapture(
          e,
          side
            ? { kind: 'dockResize', start: eventPoint(e), side, width: canvas.view.dockSize[side] }
            : { kind: 'resize', start: toWorld(eventPoint(e)), node: n },
        );
      }}
      onArrow={startArrow}
      onArchive={props.onArchive}
      onDelete={props.onDelete}
      onReference={referenceQuestion}
      onCollapse={(id) => props.onCollapse([id])}
      onContext={props.onContext}
      onLocate={locateReference}
      onSend={props.onSend}
      onCancel={props.onCancel}
    />
  );
  return (
    <div
      ref={root}
      className={`canvas tool-${tool} ${arrowView.kind === 'placing' ? 'is-placing' : ''}`}
      data-testid="canvas"
      data-selection-shape={shape}
      data-select-nodes={selectionTargets.nodes}
      data-select-ink={selectionTargets.ink}
      data-region-selecting={action.current?.kind === 'selection' && drawing.length > 0}
      tabIndex={0}
      aria-label="工作画布"
      onContextMenu={(e) => {
        if (arrow.current.kind === 'placing') {
          e.preventDefault();
          setArrow({ kind: 'idle' });
          return;
        }
        if (lastPointerType.current !== 'mouse') {
          if (
            tool !== 'select' ||
            shape !== 'text' ||
            !(e.target as Element).closest('[data-source-surface]')
          )
            e.preventDefault();
          return;
        }
        if ((e.target as Element).closest('.node-window,.canvas-toolbar,.selection-popover,.zoom-controls'))
          return;
        e.preventDefault();
        setContextMenu({
          screen: eventPoint(e),
          world: toWorld(eventPoint(e)),
        });
        root.current!.focus({ preventScroll: true });
      }}
      onPointerDownCapture={pointerDown}
      onClickCapture={(e) => {
        if (arrow.current.kind === 'placing' && (e.target as Element).closest('.canvas-world')) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={(e) => {
        if (owner.current && owner.current.id !== e.pointerId) return;
        cancelLongPress();
        cancelAnimationFrame(textFallbackFrame.current);
        owner.current = undefined;
        touches.current.delete(e.pointerId);
        pinch.current = undefined;
        action.current = null;
        setPreview(undefined);
        inkLayer.current?.preview();
        inkLayer.current?.edit();
        setDrawing([]);
        if (arrow.current.kind === 'dragging') setArrow({ kind: 'idle' });
      }}
      style={{ backgroundPosition: `${v.x}px ${v.y}px`, backgroundSize: `${24 * v.zoom}px ${24 * v.zoom}px` }}
    >
      <div className="canvas-breadcrumb">
        工作空间 <span>/</span> {canvas.title}
        <small>{canvas.nodes.filter((n) => !n.archivedAt).length} 个窗口</small>
      </div>
      <div
        ref={toolbar}
        className="canvas-toolbar"
        data-controls
        style={{
          left: dock.insets.left + (size.width - dock.insets.left - dock.insets.right) / 2,
          top: dock.insets.top + 21,
        }}
      >
        <button
          ref={canvasMenuAnchor}
          aria-expanded={!!contextMenu}
          aria-label="画布菜单"
          title="画布菜单（也可在空白处右键或长按）"
          onClick={() =>
            setContextMenu(
              contextMenu
                ? undefined
                : {
                    screen: {
                      x: canvasMenuAnchor.current!.getBoundingClientRect().left,
                      y: canvasMenuAnchor.current!.getBoundingClientRect().bottom,
                    },
                    world: {
                      x: (dock.insets.left + 70 - v.x) / v.zoom,
                      y: (dock.insets.top + 120 - v.y) / v.zoom,
                    },
                  },
            )
          }
        >
          <MoreHorizontal size={18} />
        </button>
        <button
          title="选择 (V)"
          aria-label="选择"
          className={tool === 'select' ? 'active' : ''}
          onClick={() => setTool('select')}
        >
          <MousePointer2 size={18} />
          <span>选择</span>
        </button>
        <button
          ref={shapeAnchor}
          aria-expanded={shapeMenu}
          className="shape-menu-button"
          aria-label="选择方式"
          onClick={() => setShapeMenu(!shapeMenu)}
        >
          <ChevronDown size={13} />
        </button>
        {shapeMenu && (
          <FloatingMenu
            open={shapeMenu}
            close={() => setShapeMenu(false)}
            anchor={shapeAnchor}
            className="shape-menu"
            label="选择方式菜单"
          >
            <SelectionOptions
              shape={shape}
              targets={selectionTargets}
              onShape={(value) => changeSelectionOptions(value)}
              onTargets={(targets) => changeSelectionOptions(shape, targets)}
            />
          </FloatingMenu>
        )}
        <button
          title="平移 (H / 按住空格)"
          aria-label="平移"
          className={tool === 'hand' ? 'active' : ''}
          onClick={() => setTool('hand')}
        >
          <Hand size={18} />
        </button>
        <span className="tool-divider" />
        <button
          title="手写 (P)"
          aria-label="手写"
          disabled={readOnly}
          className={tool === 'pen' ? 'active' : ''}
          onClick={() => setTool('pen')}
        >
          <PenLine size={18} />
          <span>手写</span>
        </button>
        {(tool === 'pen' || tool === 'eraser') && (
          <button
            className={`touch-only ${fingerInk ? 'active' : ''}`}
            aria-label="手指书写"
            aria-pressed={fingerInk}
            onClick={() => setFingerInk(!fingerInk)}
          >
            手指
          </button>
        )}
        <button
          title="橡皮擦 · 整笔擦除 (E)"
          aria-label="橡皮擦"
          disabled={readOnly}
          className={tool === 'eraser' ? 'active' : ''}
          onClick={() => setTool('eraser')}
        >
          <Eraser size={18} />
        </button>
        <button
          ref={paletteAnchor}
          title="画笔选项"
          aria-label="画笔选项"
          disabled={readOnly}
          aria-expanded={palette}
          onClick={() => setPalette(!palette)}
        >
          <Palette size={18} />
        </button>
        <FloatingMenu
          open={palette}
          close={() => setPalette(false)}
          anchor={paletteAnchor}
          label="画笔选项"
          className="pen-palette"
        >
          <div className="palette-tools">
            <button
              onClick={() => {
                setTool('pen');
                setPalette(false);
              }}
            >
              画笔
            </button>
            <button
              onClick={() => {
                setTool('eraser');
                setPalette(false);
              }}
            >
              橡皮擦
            </button>
          </div>
          <SelectionOptions
            shape={shape}
            targets={selectionTargets}
            onShape={(value) => changeSelectionOptions(value)}
            onTargets={(targets) => changeSelectionOptions(shape, targets)}
          />
          <div className="palette-colors">
            {['#1C1F22', '#0F766E', '#DC2626', '#2563EB', '#D97706', '#7C3AED'].map((color) => (
              <button
                key={color}
                aria-label={`笔色 ${color}`}
                aria-pressed={color === inkColor}
                style={{ background: color }}
                onClick={() => setInkColor(color)}
              />
            ))}
          </div>
          <div className="palette-widths">
            {[2, 3, 6, 10].map((width) => (
              <button key={width} aria-pressed={inkWidth === width} onClick={() => setInkWidth(width)}>
                {width} px
              </button>
            ))}
          </div>
        </FloatingMenu>
        {tool === 'pen' && (
          <button
            className={`gesture-toggle ${recognize ? 'active' : ''}`}
            aria-pressed={recognize}
            onClick={() => setRecognize(!recognize)}
          >
            <Scan size={15} />
            识别手势
          </button>
        )}
        <span className="tool-divider" />
        <button
          title="撤销 (⌘Z)"
          aria-label="撤销"
          disabled={!store.canUndo()}
          onClick={() => executeHistoryCommand('undo')}
        >
          <Undo2 size={17} />
        </button>
        <button
          title="重做 (⇧⌘Z)"
          aria-label="重做"
          disabled={!store.canRedo()}
          onClick={() => executeHistoryCommand('redo')}
        >
          <Redo2 size={17} />
        </button>
      </div>
      {!readOnly && (selectedNodes.length > 0 || selectedInk.length > 0) && (
        <div
          className={`selection-actions ${selectedInk.length ? 'ink-selection-actions' : ''}`}
          data-controls
          style={{
            top: dock.insets.top + toolbarHeight + 30,
            left: dock.insets.left + (size.width - dock.insets.left - dock.insets.right) / 2,
          }}
        >
          <span>
            {[
              selectedNodes.length ? `已选 ${selectedNodes.length} 个节点` : '',
              selectedInk.length ? `${selectedInk.length} 笔` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {selectedNodes.length > 0 && (
            <>
              <button
                title="复制节点（Ctrl/Cmd+C）"
                aria-label="复制节点"
                onClick={() => {
                  root.current?.focus();
                  document.execCommand('copy');
                }}
              >
                <Copy size={14} />
              </button>
              <button
                title="剪切节点（Ctrl/Cmd+X）"
                aria-label="剪切节点"
                onClick={() => {
                  root.current?.focus();
                  document.execCommand('cut');
                }}
              >
                <Scissors size={14} />
              </button>
              <button
                disabled={!selectedSources.length}
                onPointerDown={(e) => startArrow(e, selectedSources)}
                onClick={(event) => {
                  if (event.detail === 0) referenceQuestion(selectedSources);
                }}
              >
                <ArrowUpRight size={15} />
                引用提问
              </button>
              <button
                title="归档选中节点"
                onClick={() => {
                  props.onArchive(selected);
                  setSelected([]);
                  setSelectedInk([]);
                }}
              >
                <Archive size={15} />
              </button>
              <button title="折叠中间节点" onClick={() => props.onCollapse(selected)}>
                <Network size={15} />
              </button>
            </>
          )}
          {selectedInk.length > 0 && (
            <>
              <button
                aria-label="复制笔迹"
                onClick={() => {
                  const geometry = inkGeometry(root.current!, current.current);
                  const copies = moveStrokes(
                    current.current.ink.filter((stroke) => selectedInk.includes(stroke.id)),
                    geometry,
                    { x: 24, y: 24 },
                    true,
                  ).map((stroke) => ({ ...stroke, id: uid() }));
                  store.canvas(canvas.id, (canvas) => ({ ...canvas, ink: [...canvas.ink, ...copies] }));
                  setSelectedInk(copies.map((stroke) => stroke.id));
                  setSelected([]);
                }}
              >
                <Copy size={16} />
              </button>
              <button onClick={questionFromInk}>用笔迹提问</button>
            </>
          )}
          <button
            title="删除（Cmd/Ctrl+Backspace / Delete）"
            aria-label={
              selectedNodes.length ? (selectedInk.length ? '删除选中内容' : '删除选中节点') : '删除笔迹'
            }
            className="danger-action"
            onClick={() => deleteSelection.current()}
          >
            <Trash2 size={15} />
          </button>
          <button
            title="取消选择"
            aria-label={selectedNodes.length ? '取消选择' : '取消笔迹选择'}
            onClick={() => {
              setSelected([]);
              setSelectedInk([]);
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {arrowView.kind === 'placing' && (
        <div
          className="placement-banner"
          role="status"
          style={{
            top: dock.insets.top + toolbarHeight + 30,
            left: dock.insets.left + (size.width - dock.insets.left - dock.insets.right) / 2,
          }}
        >
          <span className="pulse-dot" />
          点击画布放置联合提问<span>Esc 取消</span>
          <button aria-label="取消放置" onClick={() => setArrow({ kind: 'idle' })}>
            <X size={15} />
          </button>
        </div>
      )}
      <div className="canvas-world" style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})` }}>
        {displayNodes.current
          .filter((n) => !n.archivedAt && !n.collapsed && !dock.rects.has(n.id))
          .map(renderNode)}
      </div>
      <div className="dock-layer">
        {canvas.nodes.flatMap((node) => {
          const rect = dock.rects.get(node.id);
          return rect && !node.archivedAt && !node.collapsed ? [renderNode({ ...node, ...rect })] : [];
        })}
      </div>
      <InkLayer
        ref={inkLayer}
        canvas={canvas}
        root={root}
        revision={geometryRevision}
        selected={selectedInk}
        width={size.width}
        height={size.height}
      />
      <svg
        className="edges-layer"
        style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`, transformOrigin: '0 0' }}
        width="1"
        height="1"
      >
        <defs>
          {REFERENCE_COLORS.map((color, index) => (
            <marker
              key={color}
              id={`reference-arrow-${index}`}
              markerWidth="9"
              markerHeight="9"
              refX="8"
              refY="4.5"
              orient="auto"
            >
              <path d="M0 1 L8 4.5 L0 8" fill="none" stroke={color} strokeWidth="1.5" />
            </marker>
          ))}
          <marker id="arrowhead" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto">
            <path d="M0 1 L8 4.5 L0 8" fill="none" stroke="#0F766E" strokeWidth="1.5" />
          </marker>
        </defs>
        {edges.map((edge) => {
          const target = displayNodes.current.find((node) => node.id === edge.to.id);
          if (!target) return null;
          const color = referenceColor(edge.reference.id);
          const offset = displayOffset(canvas.view, bindings, target.id);
          const route = edge.reference.route
            ? { ...edge.reference.route, y: edge.reference.route.y + offset }
            : undefined;
          const from = sourceAnchor(
            { sourceId: edge.from.id, selection: edge.reference.selection },
            { x: target.x + target.width / 2, y: target.y + target.height / 2 },
          );
          const to = {
            x: from.x > target.x + target.width / 2 ? target.x + target.width : target.x,
            y:
              target.y +
              92 +
              Math.min(
                2,
                edge.to.references.findIndex((r) => r.id === edge.reference.id),
              ) *
                42,
          };
          const mid = route ?? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
          return (
            <g
              key={edge.id}
              className="reference-edge"
              data-edge-id={edge.id}
              data-reference-id={edge.reference.id}
            >
              <path
                d={curve(from, to, route)}
                fill="none"
                style={{ stroke: color }}
                strokeWidth="1.7"
                markerEnd={`url(#reference-arrow-${REFERENCE_COLORS.indexOf(color)})`}
              />
              {!readOnly && (
                <circle
                  className="route-handle"
                  fill="#FFFFFF"
                  stroke="#B8B3A6"
                  strokeWidth="1.4"
                  opacity="0.25"
                  cx={mid.x}
                  cy={mid.y}
                  r={5}
                  onPointerDown={(event) =>
                    beginCapture(event, {
                      kind: 'route',
                      start: eventPoint(event),
                      targetId: target.id,
                      referenceId: edge.reference.id,
                    })
                  }
                >
                  <title>拖动调整箭头走向</title>
                </circle>
              )}
              {!readOnly && edge.collapsedIds.length > 0 && (
                <g
                  className="collapsed-marker"
                  role="button"
                  tabIndex={0}
                  aria-label={`展开 ${edge.collapsedIds.length} 个折叠节点`}
                  onClick={() =>
                    store.canvas(canvas.id, (c) => ({
                      ...c,
                      nodes: c.nodes.map((n) =>
                        edge.collapsedIds.includes(n.id) ? { ...n, collapsed: false } : n,
                      ),
                    }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter')
                      store.canvas(canvas.id, (c) => ({
                        ...c,
                        nodes: c.nodes.map((n) =>
                          edge.collapsedIds.includes(n.id) ? { ...n, collapsed: false } : n,
                        ),
                      }));
                  }}
                >
                  <rect
                    x={mid.x - 45}
                    y={mid.y - 14}
                    width="90"
                    height="28"
                    rx="12"
                    fill="#FFFFFF"
                    stroke="#D7D3C9"
                    strokeWidth="1.2"
                  />
                  <text x={mid.x} y={mid.y + 4} textAnchor="middle" fill="#525860" fontSize="12">
                    展开 {edge.collapsedIds.length} 步
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
      {selection && selectionAnchor && (
        <div
          className="selection-popover"
          data-controls
          style={{ left: selectionAnchor.x * v.zoom + v.x + 16, top: selectionAnchor.y * v.zoom + v.y - 21 }}
        >
          <span>
            {selection.selection.kind === 'text' ? '文字片段' : '区域选区'}
            <small>{selection.selection.quote ? `${selection.selection.quote.length} 字` : '图像'}</small>
          </span>
          <button
            aria-label="从选区引出引用"
            title="点击创建问题，或拖到空白画布／问题节点 · 附带完整上下文"
            onPointerDown={(e) => startArrow(e, [selection])}
            onClick={(event) => {
              if (event.detail === 0) referenceQuestion([selection]);
            }}
          >
            <ArrowUpRight size={17} />
            引用提问
          </button>
          <button
            aria-label="清除选区"
            onClick={() => {
              setSelection(undefined);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}
      <svg
        className="gesture-layer"
        style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`, transformOrigin: '0 0' }}
        width="1"
        height="1"
      >
        {selectionOutline && (
          <rect
            className="source-selection-outline"
            {...selectionOutline}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {drawing.length > 1 &&
          (action.current?.kind === 'selection' && action.current.shape === 'rect' ? (
            box && <rect className="marquee" {...box} />
          ) : (
            <path
              className={action.current?.kind === 'ink' ? 'ink-preview' : 'lasso-preview'}
              d={pathD(drawing)}
            />
          ))}
        {arrowView.kind !== 'idle' && (
          <>
            {arrowView.kind === 'placing' &&
              arrowView.viaIds.flatMap((id) => {
                const via = displayNodes.current.find((node) => node.id === id);
                if (!via) return [];
                return arrowView.sources
                  .filter((source) => !arrowView.viaIds.includes(source.sourceId))
                  .map((source, index) => (
                    <path
                      key={`${id}-${index}`}
                      className="pending-input"
                      d={curve(sourceAnchor(source), { x: via.x, y: via.y + 100 })}
                      markerEnd="url(#arrowhead)"
                    />
                  ));
              })}
            {(arrowView.kind === 'dragging'
              ? [arrowView.from]
              : arrowView.viaIds.flatMap((id) => {
                  const via = current.current.nodes.find((node) => node.id === id);
                  return via ? [sourceAnchor(wholeSource(via))] : [];
                })
            ).map((start, index) => (
              <path
                key={index}
                className="arrow-preview"
                d={curve(start, arrowView.to)}
                markerEnd="url(#arrowhead)"
              />
            ))}
            <circle cx={arrowView.to.x} cy={arrowView.to.y} r="5" fill="#0F766E" />
          </>
        )}
      </svg>
      {contextMenu && (
        <FloatingMenu
          open
          close={() => setContextMenu(undefined)}
          anchor={canvasMenuAnchor}
          point={contextMenu.screen}
          label="画布右键菜单"
          className="canvas-context-menu"
        >
          {!readOnly && (
            <button
              role="menuitem"
              onClick={() => {
                props.onNewQuestion(contextMenu.world);
                setContextMenu(undefined);
              }}
            >
              <MessageSquare size={16} />
              新建对话
            </button>
          )}
          <button
            role="menuitem"
            disabled={readOnly}
            onClick={() => {
              props.onAdd(contextMenu.world);
              setContextMenu(undefined);
            }}
          >
            <FileText size={16} />
            导入文档
          </button>
          <button
            role="menuitem"
            disabled={readOnly}
            onClick={() => {
              store.canvas(canvas.id, autoLayout);
              setContextMenu(undefined);
            }}
          >
            <LayoutTemplate size={16} />
            自动布局
          </button>
          <hr />
          <button
            role="menuitem"
            disabled={readOnly || !clipboardState.get()}
            onClick={() => {
              const payload = clipboardState.get();
              if (payload) void applyPaste(payload, contextMenu.world);
            }}
          >
            <ClipboardPaste size={16} />
            粘贴内容
          </button>
          <button
            role="menuitem"
            disabled={readOnly}
            onClick={() => {
              props.onNewCanvas();
              setContextMenu(undefined);
            }}
          >
            <Plus size={16} />
            新建空白画布
          </button>
          <button
            role="menuitem"
            onClick={() => {
              props.onFiles();
              setContextMenu(undefined);
            }}
          >
            <Download size={16} />
            保存与导出
          </button>
          <hr />
          <label className="reference-opacity" data-controls>
            <span>
              引用高亮透明度 <output>{Math.round((1 - canvas.view.referenceOpacity) * 100)}%</output>
            </span>
            <input
              type="range"
              disabled={readOnly}
              aria-label="引用高亮透明度"
              min="0"
              max="100"
              value={Math.round((1 - canvas.view.referenceOpacity) * 100)}
              onChange={(event) =>
                store.view(canvas.id, (view) => ({
                  ...view,
                  referenceOpacity: 1 - Number(event.target.value) / 100,
                }))
              }
            />
          </label>
        </FloatingMenu>
      )}
      {!canvas.nodes.some((n) => !n.archivedAt) && !canvas.ink.length && (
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
                    x: (size.width / 2 - NODE_SIZES.M.width / 2 - v.x) / v.zoom,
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
            store.canvas(canvas.id, (c) => ({
              ...c,
              nodes: c.nodes.map((n) => ({ ...n, collapsed: false })),
            }))
          }
        >
          已折叠 {collapsed.length} 个节点 · 全部展开
        </button>
      )}
      <div className="canvas-hint" style={{ left: dock.insets.left + 30, bottom: dock.insets.bottom + 24 }}>
        {tool === 'pen'
          ? recognize
            ? '圈选内容，再画带回折箭头尖的单笔箭头 · 未识别笔画保留为墨迹'
            : '自由书写 · 开启「识别手势」可将圈选与箭头转为操作'
          : ''}
      </div>
      <div
        className="zoom-controls"
        data-controls
        style={{ right: dock.insets.right + 27, bottom: dock.insets.bottom + 20 }}
      >
        <button
          title="缩小画布"
          aria-label="缩小画布"
          onClick={() => {
            const r = root.current!.getBoundingClientRect();
            zoomAt(v.zoom / 1.2, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
          }}
        >
          <Minus size={16} />
        </button>
        <span>{Math.round(v.zoom * 100)}%</span>
        <button
          title="放大画布"
          aria-label="放大画布"
          onClick={() => {
            const r = root.current!.getBoundingClientRect();
            zoomAt(v.zoom * 1.2, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
          }}
        >
          <Plus size={16} />
        </button>
        <i />
        <button title="适应画布 (F)" aria-label="适应画布" onClick={fit}>
          <Maximize size={16} />
        </button>
      </div>
    </div>
  );
}
