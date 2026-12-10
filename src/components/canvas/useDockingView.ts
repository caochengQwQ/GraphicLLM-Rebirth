import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  applyReadingScroll,
  displayRect,
  dockLayout,
  dockSide,
  dockSides,
  scrollBindings,
} from '../../core/docking';
import { bounds } from '../../core/geometry';
import { store } from '../../core/store';
import { defaultNodeView, type Canvas, type InputSource, type Point, type Viewport } from '../../core/types';
import { readingPosition } from '../../services/readingPosition';
import { findSurface, selectionRect } from '../../services/selection';

export const clientPoint = (event: { clientX: number; clientY: number }): Point => ({
  x: event.clientX,
  y: event.clientY,
});

export function useDockingView(
  canvas: Canvas,
  root: RefObject<HTMLDivElement | null>,
  toolbar: RefObject<HTMLDivElement | null>,
) {
  const [size, setSize] = useState({ width: 1200, height: 800 });
  const [toolbarHeight, setToolbarHeight] = useState(40);
  const [revision, setRevision] = useState(0);
  const frame = useRef(0);
  const reveal = useRef<InputSource | undefined>(undefined);
  const dock = useMemo(
    () => dockLayout(canvas, size.width, size.height),
    [canvas.view.dock, canvas.view.dockSize, size],
  );
  const bindings = useMemo(() => scrollBindings(canvas), [canvas.nodes, canvas.view.dock]);
  const display = useMemo(
    () =>
      new Map(
        canvas.nodes.map((node) => [
          node.id,
          displayRect(node, canvas.view, bindings, dock.rects.get(node.id)),
        ]),
      ),
    [canvas.nodes, canvas.view, bindings, dock],
  );
  const view = () => store.get().viewStateByCanvasId[canvas.id] ?? canvas.view;
  const updateViewport = (viewport: Viewport) => store.view(canvas.id, (state) => ({ ...state, viewport }));

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    const tools = toolbar.current;
    const toolbarObserver = new ResizeObserver(() => {
      if (tools) setToolbarHeight(tools.offsetHeight);
    });
    if (tools) toolbarObserver.observe(tools);
    return () => {
      observer.disconnect();
      toolbarObserver.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, [root, toolbar]);

  const toWorld = (point: Point): Point => {
    const area = root.current!.getBoundingClientRect();
    const v = view().viewport;
    return { x: (point.x - area.x - v.x) / v.zoom, y: (point.y - area.y - v.y) / v.zoom };
  };

  const toClient = (point: Point): Point => {
    const area = root.current!.getBoundingClientRect();
    const v = view().viewport;
    return { x: point.x * v.zoom + v.x + area.x, y: point.y * v.zoom + v.y + area.y };
  };

  const nodeAt = (point: Point) =>
    document
      .elementsFromPoint(point.x, point.y)
      .map((element) => element.closest<HTMLElement>('.node-window[data-node-id]'))
      .find((element) => element && root.current?.contains(element));

  const panReading = (pan: Point) => {
    const positions = new Map<string, ReturnType<typeof readingPosition>>();
    const state = view();
    for (const side of dockSides) {
      const id = state.dock[side];
      if (!id) continue;
      const scroll = root.current?.querySelector<HTMLElement>(
        `[data-node-id="${CSS.escape(id)}"] :is(.node-scroll,.pdf-scroll)`,
      );
      if (!scroll || scroll.dataset.readingReady !== 'true') continue;
      scroll.scrollTop = readingPosition(scroll).top - pan.y;
      positions.set(id, readingPosition(scroll));
    }
    store.view(canvas.id, (state) => applyReadingScroll(state, positions, pan));
  };

  const zoomAt = (zoom: number, client: Point) => {
    const point = toWorld(client);
    const area = root.current!.getBoundingClientRect();
    const clamped = Math.min(3, Math.max(0.15, zoom));
    updateViewport({
      zoom: clamped,
      x: client.x - area.x - point.x * clamped,
      y: client.y - area.y - point.y * clamped,
    });
  };

  const fit = () => {
    const points = canvas.nodes.flatMap((node) => {
      const rect = display.get(node.id);
      return rect && !node.archivedAt && !node.collapsed && !dock.rects.has(node.id)
        ? [rect, { x: rect.x + rect.width, y: rect.y + rect.height }]
        : [];
    });
    if (!points.length) {
      updateViewport({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const box = bounds(points);
    const { insets } = dock;
    const width = size.width - insets.left - insets.right;
    const height = size.height - insets.top - insets.bottom;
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

  const scrollToSelection = (source: InputSource) => {
    const surface = findSurface(source.sourceId, source.selection.pageIndex, source.selection.turnId);
    const scroll = surface?.closest<HTMLElement>('.node-scroll,.pdf-scroll');
    if (!surface || !scroll) return;
    reveal.current = undefined;
    const rect = selectionRect(surface, source.selection);
    if (!rect) return;
    const body = scroll.getBoundingClientRect();
    const zoom = body.width / scroll.offsetWidth;
    if (rect.y < body.y + 20 || rect.y + rect.height > body.bottom - 20)
      scroll.scrollTop += (rect.y - body.y) / zoom - 40;
    if (rect.x < body.x || rect.x + rect.width > body.right)
      scroll.scrollLeft += (rect.x - body.x) / zoom - 20;
  };

  const locate = (source: InputSource) => {
    const node = store.get().document.nodesById[source.sourceId];
    if (node?.canvasId !== canvas.id) return;
    if (node.archivedAt || node.collapsed) {
      if (store.get().interaction.readOnly) return;
      store.node(canvas.id, node.id, { archivedAt: undefined, collapsed: false });
    }
    const rect = display.get(node.id) ?? node;
    if (!dockSide(view(), node.id)) {
      const zoom = Math.min(1, view().viewport.zoom);
      updateViewport({
        zoom,
        x: centerX - (rect.x + rect.width / 2) * zoom,
        y: size.height / 2 - (rect.y + rect.height / 2) * zoom,
      });
    }
    reveal.current = source;
    store.interact({ activeSelection: source, selectedNodeIds: [node.id] });
    requestAnimationFrame(() => scrollToSelection(source));
  };

  const geometryChanged = (event: Event) => {
    const scroll = event.target;
    if (
      event.type === 'scroll' &&
      scroll instanceof HTMLElement &&
      scroll.matches('.node-scroll,.pdf-scroll') &&
      scroll.dataset.readingReady === 'true'
    ) {
      const id = scroll.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
      if (id && store.get().document.nodesById[id]?.canvasId === canvas.id) {
        const position = readingPosition(scroll);
        store.view(canvas.id, (state) => {
          const prior = state.nodes[id] ?? defaultNodeView;
          return prior.scrollTop === position.top && prior.scrollLeft === position.left
            ? state
            : applyReadingScroll(state, new Map([[id, position]]));
        });
      }
    }
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (reveal.current) scrollToSelection(reveal.current);
      setRevision((value) => value + 1);
    });
  };

  const revealEditor = () => {
    if (!matchMedia('(pointer: coarse)').matches) return;
    const editor = document.activeElement;
    const element = root.current;
    if (
      !element ||
      !(editor instanceof HTMLElement) ||
      !editor.matches('textarea,input') ||
      !element.contains(editor) ||
      editor.closest('.docked-node')
    )
      return;
    const area = element.getBoundingClientRect();
    const box = editor.getBoundingClientRect();
    const left = area.left + dock.insets.left + 24;
    const right = area.right - dock.insets.right - 24;
    const dx = box.right > right ? right - box.right : Math.max(0, left - box.left);
    const visibleHeight = Math.min(box.height, Math.max(40, area.height - 144));
    const dy =
      box.top < area.top + 80
        ? area.top + 80 - box.top
        : Math.min(0, area.bottom - 64 - box.top - visibleHeight);
    if (dx || dy) {
      const v = view().viewport;
      updateViewport({ ...v, x: v.x + dx, y: v.y + dy });
    }
  };

  const centerX = dock.insets.left + (size.width - dock.insets.left - dock.insets.right) / 2;
  return {
    canvas,
    root,
    size,
    dock,
    bindings,
    display,
    view,
    revision,
    centerX,
    toolbarHeight,
    updateViewport,
    toWorld,
    toClient,
    nodeAt,
    panReading,
    zoomAt,
    fit,
    locate,
    geometryChanged,
    revealEditor,
  };
}

export type DockingView = ReturnType<typeof useDockingView>;
