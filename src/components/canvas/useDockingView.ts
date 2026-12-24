import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  applyReadingScroll,
  displayRect,
  dockLayout,
  dockSide,
  panViewport as panView,
  scrollBindings,
} from '../../core/docking';
import { autoLayout, floatingRects } from '../../core/graph';
import { inkRegion } from '../../core/references';
import { bounds, intersects } from '../../core/geometry';
import {
  dockRevealViewport,
  revealInViewport,
  undockPosition,
  undockRevealViewport,
} from '../../core/placement';
import { store } from '../../core/store';
import {
  defaultNodeView,
  type Canvas,
  type DockSide,
  type InputSource,
  type Point,
  type Rect,
  type Viewport,
} from '../../core/types';
import { readingPosition } from '../../services/readingPosition';
import { findSurface, selectionRect } from '../../services/selection';

export const clientPoint = (event: { clientX: number; clientY: number }): Point => ({
  x: event.clientX,
  y: event.clientY,
});

const rectBounds = (rects: Rect[]) =>
  bounds(rects.flatMap((rect) => [rect, { x: rect.x + rect.width, y: rect.y + rect.height }]));

/** 停靠区、工具栏和缩放控件之外，能完整显示一张卡片的区域。 */
export function cardArea({
  dock: { insets },
  size,
  toolbarHeight,
  root,
}: Pick<DockingView, 'dock' | 'size' | 'toolbarHeight' | 'root'>) {
  const middle = size.width - insets.left - insets.right;
  const margin = Math.min(16, middle * 0.04);
  // 快捷条在主工具栏下方 8px，高度比主栏多 2px。选中新卡片时两行都要留出。
  const actionsTop = insets.top + 24 + toolbarHeight + 8;
  const actionsHeight = toolbarHeight + 2;
  const top = actionsTop + actionsHeight + 16;
  const controls = root.current?.querySelector<HTMLElement>('.zoom-controls')?.offsetHeight || 40;
  return {
    x: insets.left + margin,
    y: top,
    width: middle - margin * 2,
    height: Math.max(1, size.height - top - controls - 26),
  };
}

export function useDockingView(
  canvas: Canvas,
  root: RefObject<HTMLDivElement | null>,
  toolbar: RefObject<HTMLDivElement | null>,
) {
  const [size, setSize] = useState({ width: 1200, height: 800 });
  const [toolbarHeight, setToolbarHeight] = useState(40);
  const [revision, setRevision] = useState(0);
  const frame = useRef(0);
  const centerFrame = useRef(0);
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

  const changeDock = (nodeId: string, side?: DockSide): void => {
    const before = store.getCanvas(canvas.id);
    if (!before || store.get().interaction.readOnly) return;
    const previousSide = dockSide(before.view, nodeId);
    if (previousSide === side) return;

    store.dock(canvas.id, nodeId, side);
    const after = store.getCanvas(canvas.id);
    if (!after || dockSide(after.view, nodeId) !== side) return;
    if (side) {
      const viewport = dockRevealViewport(before, after, nodeId, side, size);
      if (viewport) updateViewport(viewport);
    } else if (previousSide) {
      const at = undockPosition(after, nodeId, previousSide);
      if (at) store.node(canvas.id, nodeId, at, '浮动文档避让');
      const { insets } = dockLayout(after, size.width, size.height);
      const top = insets.top + 24 + toolbarHeight + 8;
      const viewport = undockRevealViewport(store.getCanvas(canvas.id)!, nodeId, {
        x: insets.left,
        y: top,
        width: size.width - insets.left - insets.right,
        height: Math.max(1, size.height - top - insets.bottom),
      });
      if (viewport !== after.view.viewport) updateViewport(viewport);
    }
  };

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
      cancelAnimationFrame(centerFrame.current);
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

  /** 卡片有一部分在画布外时才平移，完整可见的卡片保持原位。多张卡片一屏放不下时才缩小。 */
  const revealNodes = (ids: string[]) => {
    const rects = ids.flatMap((id) => (dock.rects.has(id) ? [] : (display.get(id) ?? [])));
    if (!rects.length) return;
    const rect = rectBounds(rects);
    const { insets } = dock;
    const stage = {
      x: insets.left,
      y: insets.top,
      width: size.width - insets.left - insets.right,
      height: size.height - insets.top - insets.bottom,
    };
    const { viewport } = view();
    if (revealInViewport(viewport, stage, rect) === viewport) return;
    const area = cardArea({ dock, size, toolbarHeight, root });
    const fitted = Math.min(area.width / rect.width, area.height / rect.height);
    const zoom = rects.length > 1 ? Math.min(viewport.zoom, Math.max(0.15, fitted)) : viewport.zoom;
    updateViewport(revealInViewport({ ...viewport, zoom }, area, rect));
  };

  /** 焦点移到画布外的卡片时，浏览器会滚动画布容器本身。改为平移画布，工具栏和坐标才不会错位。 */
  const absorbScroll = () => {
    const element = root.current;
    if (!element) return;
    const { scrollLeft, scrollTop } = element;
    if (!scrollLeft && !scrollTop) return;
    element.scrollTo(0, 0);
    panViewport({ x: -scrollLeft, y: -scrollTop });
  };

  const panViewport = (pan: Point) => store.view(canvas.id, (state) => panView(state, pan));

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
    // 写在卡片里的笔迹跟随卡片，这里只需补上画布空白处的笔迹。
    for (const stroke of canvas.ink) if (!stroke.anchor) points.push(...stroke.points);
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

  /** 自动布局从画布原点排起，用户可能正看着别处，排完把结果移回视野。 */
  const arrange = () => {
    store.canvas(canvas.id, autoLayout);
    const after = store.getCanvas(canvas.id);
    const rects = after ? floatingRects(after) : [];
    if (!after || !rects.length) return;
    const box = rectBounds(rects);
    const { viewport } = after.view;
    const next = revealInViewport(viewport, cardArea({ dock, size, toolbarHeight, root }), box);
    if (next !== viewport) updateViewport(next);
  };

  const scrollToSelection = (source: InputSource) => {
    const surface = findSurface(source.sourceId, source.selection.pageIndex, source.selection.turnId);
    const scroll = surface?.closest<HTMLElement>('.node-scroll,.pdf-scroll');
    if (!surface || !scroll) return;
    reveal.current = undefined;
    const body = scroll.getBoundingClientRect();
    const zoom = body.width / scroll.offsetWidth;
    if (source.selection.kind === 'whole') {
      const forkSection = source.selection.turnId
        ? scroll.querySelector<HTMLElement>(
            `.dialog-turn[data-fork-after="${CSS.escape(source.selection.turnId)}"]`,
          )
        : null;
      if (forkSection) {
        const forkTop = forkSection.getBoundingClientRect().top;
        const targetOffset = Math.min(body.height * 0.55, Math.max(64, body.height - 80));
        if (forkTop < body.y + 32 || forkTop > body.bottom - 32)
          scroll.scrollTop += (forkTop - body.y - targetOffset) / zoom;
        return;
      }
      const rect = surface.getBoundingClientRect();
      if (rect.y < body.y + 20 || rect.y + rect.height > body.bottom - 20)
        scroll.scrollTop += (rect.y - body.y) / zoom - 40;
      return;
    }
    const rect = selectionRect(surface, source.selection);
    if (!rect) return;
    if (rect.y < body.y + 20 || rect.y + rect.height > body.bottom - 20)
      scroll.scrollTop += (rect.y - body.y) / zoom - 40;
    if (rect.x < body.x || rect.x + rect.width > body.right)
      scroll.scrollLeft += (rect.x - body.x) / zoom - 20;
  };

  const centerNode = (node: Canvas['nodes'][number], afterCenter?: () => void) => {
    cancelAnimationFrame(centerFrame.current);
    const start = view().viewport;
    if (dockSide(view(), node.id)) {
      afterCenter?.();
      return;
    }
    const rect = display.get(node.id) ?? node;
    const zoom = Math.min(1, start.zoom);
    const width = root.current?.clientWidth ?? size.width;
    const height = root.current?.clientHeight ?? size.height;
    const { insets } = dockLayout(canvas, width, height);
    const target = {
      zoom,
      x: (width + insets.left - insets.right) / 2 - (rect.x + rect.width / 2) * zoom,
      y: height / 2 - (rect.y + rect.height / 2) * zoom,
    };
    if (!afterCenter || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      updateViewport(target);
      afterCenter?.();
      return;
    }
    const sourceStore = store;
    const started = performance.now();
    let previous = start;
    const tick = (now: number) => {
      if (store !== sourceStore || store.get().document.workspace.activeCanvasId !== canvas.id) return;
      if (view().viewport !== previous) {
        afterCenter();
        return;
      }
      const progress = Math.min(1, (now - started) / 220);
      const amount = 1 - (1 - progress) ** 3;
      const interpolate = (key: keyof Viewport) => start[key] + (target[key] - start[key]) * amount;
      previous = { x: interpolate('x'), y: interpolate('y'), zoom: interpolate('zoom') };
      updateViewport(previous);
      if (progress < 1) centerFrame.current = requestAnimationFrame(tick);
      else afterCenter();
    };
    centerFrame.current = requestAnimationFrame(tick);
  };

  const locate = (source: InputSource) => {
    const region = inkRegion(source, canvas.ink);
    if (region) {
      const { box } = region;
      const v = view().viewport;
      updateViewport({
        ...v,
        x: centerX - (box.x + box.width / 2) * v.zoom,
        y: size.height / 2 - (box.y + box.height / 2) * v.zoom,
      });
      return;
    }
    const node = store.get().document.nodesById[source.sourceId];
    if (node?.canvasId !== canvas.id) return;
    if (node.archivedAt || node.collapsed) {
      if (store.get().interaction.readOnly) return;
      store.node(canvas.id, node.id, { archivedAt: undefined, collapsed: false });
    }
    centerNode(node);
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
    const card = editor.closest('.node-window');
    if (!card) return;
    const box = editor.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    const left = area.left + dock.insets.left + 12;
    const right = area.right - dock.insets.right - 12;
    const footer = card.querySelector('.node-footer')?.getBoundingClientRect();
    const tools = element.querySelector('.zoom-controls')?.getBoundingClientRect();
    const top = area.top + toolbarHeight + 32;
    const bottom = Math.min(area.bottom - 12, tools?.height ? tools.top - 10 : area.bottom - 64);
    // 用鼠标时，只有发送按钮被缩放控件挡住才移动画布。
    if (!dock.insets.left && !dock.insets.right && !matchMedia('(pointer: coarse)').matches) {
      const send = card.querySelector('.send-button')?.getBoundingClientRect();
      if (!send?.width || !tools?.width || !intersects(send, tools)) return;
    }
    const target = rect.width <= right - left ? rect : box;
    const dx = target.right > right ? right - target.right : Math.max(0, left - target.left);
    const first = rect.height <= bottom - top ? rect.top : box.top;
    const last = footer?.bottom ?? box.bottom;
    const dy = Math.min(Math.max(0, top - first), bottom - last);
    const moveY = last - first > bottom - top ? top - first : dy;
    if (dx || moveY) {
      const v = view().viewport;
      updateViewport({ ...v, x: v.x + dx, y: v.y + moveY });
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
    changeDock,
    updateViewport,
    toWorld,
    toClient,
    nodeAt,
    panViewport,
    zoomAt,
    revealNodes,
    absorbScroll,
    fit,
    arrange,
    locate,
    centerNode,
    geometryChanged,
    revealEditor,
  };
}

export type DockingView = ReturnType<typeof useDockingView>;
