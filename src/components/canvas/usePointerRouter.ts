import { useRef, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { dockSide, type SnapGesture } from '../../core/docking';
import { contains, distance } from '../../core/geometry';
import { store } from '../../core/store';
import type { GraphNode, InputSource, Point } from '../../core/types';
import { capturePointer } from '../../services/pencilInput';
import { textAtPoint } from '../../services/selection';
import { sourceAnchor } from './EdgeLayer';
import { clientPoint, type DockingView } from './useDockingView';
import { useDockSnap } from './useDockSnap';
import type { EraserStroke, InkDrag, InkGestures, PenStroke } from './useInkGestures';
import { useLayoutDrag, type AnchorField, type DockDrag, type NodeDrag } from './useLayoutDrag';
import type { Placement } from './usePlacement';
import type { CanvasSelection, RegionGesture } from './useSelection';

export type CanvasTool = 'select' | 'hand' | 'pen' | 'eraser';
type Action =
  | {
      kind: 'pan';
      last: Point;
      waypoint?: Point & { time: number };
      rightMenu?: { start: Point; moved: boolean };
    }
  | {
      kind: 'scroll';
      start: Point;
      element: HTMLElement;
      left: number;
      top: number;
      scale: number;
      horizontal?: { element: HTMLElement; left: number };
    }
  | { kind: 'text' }
  | RegionGesture
  | PenStroke
  | EraserStroke
  | InkDrag
  | { kind: 'undock'; snap: SnapGesture }
  | NodeDrag
  | DockDrag;

const inBorder = (rect: DOMRect, client: Point) =>
  contains({ x: rect.x - 6, y: rect.y - 6, width: rect.width + 12, height: rect.height + 12 }, client) &&
  Math.min(
    Math.abs(rect.left - client.x),
    Math.abs(rect.right - client.x),
    Math.abs(rect.top - client.y),
    Math.abs(rect.bottom - client.y),
  ) <= 6;

/** 滚动条属于滚动容器自身，按住它时不能拖动卡片或框选内容。 */
const onScrollbar = (target: Element, client: Point) => {
  if (!(target instanceof HTMLElement) || !target.matches('.node-scroll,.pdf-scroll')) return false;
  const rect = target.getBoundingClientRect();
  const scale = rect.width / target.offsetWidth;
  return (
    client.x > rect.left + (target.clientLeft + target.clientWidth) * scale ||
    client.y > rect.top + (target.clientTop + target.clientHeight) * scale
  );
};

export function usePointerRouter({
  view,
  selection,
  placement,
  ink,
  tool,
  fingerInk,
  setPreview,
  resetWheel,
}: {
  view: DockingView;
  selection: CanvasSelection;
  placement: Placement;
  ink: InkGestures;
  tool: CanvasTool;
  fingerInk: boolean;
  setPreview: (changes?: Map<string, Partial<GraphNode>>) => void;
  resetWheel: () => void;
}) {
  const action = useRef<Action | undefined>(undefined);
  const insertWaypoint = useRef<((point: Point) => void) | undefined>(undefined);
  const owner = useRef<{ id: number; type: string } | undefined>(undefined);
  const lastPointerType = useRef('mouse');
  const space = useRef(false);
  const touches = useRef(new Map<number, Point>());
  const pinch = useRef<{ distance: number; zoom: number; world: Point } | undefined>(undefined);
  const longPress = useRef<{ point: Point; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
  const arrowPress = useRef<Point | undefined>(undefined);
  const blockClick = useRef(false);
  const suppressContextMenu = useRef(false);
  const pending = useRef<{ frame: number; run: () => void } | undefined>(undefined);
  const snap = useDockSnap(view);
  const layout = useLayoutDrag(view, setPreview);

  const clearLongPress = () => {
    clearTimeout(longPress.current?.timer);
    longPress.current = undefined;
  };

  const flush = (run: boolean) => {
    const task = pending.current;
    if (!task) return;
    pending.current = undefined;
    cancelAnimationFrame(task.frame);
    if (run) task.run();
  };

  const schedule = (run: () => void) => {
    if (pending.current) pending.current.run = run;
    else pending.current = { run, frame: requestAnimationFrame(() => flush(true)) };
  };

  const capture = (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    owner.current = { id: event.pointerId, type: event.pointerType };
    if (view.root.current) capturePointer(view.root.current, event);
  };

  const begin = (event: ReactPointerEvent, next: Action) => {
    capture(event);
    action.current = next;
  };

  const releaseCapture = (id?: number) => {
    if (id !== undefined && view.root.current?.hasPointerCapture(id))
      view.root.current.releasePointerCapture(id);
  };

  const dispose = () => {
    clearLongPress();
    flush(false);
    ink.clearPause();
  };

  const reset = () => {
    dispose();
    snap.clear();
    releaseCapture(owner.current?.id);
    owner.current = undefined;
    touches.current.clear();
    pinch.current = undefined;
    action.current = undefined;
    arrowPress.current = undefined;
    setPreview(undefined);
    selection.setDrawing(undefined);
    ink.clearPreview();
    if (placement.arrow().kind === 'dragging') placement.cancel();
  };

  const selectedPositions = (displayed: boolean) => {
    const ids = store.get().interaction.selectedNodeIds;
    return new Map(
      ids.flatMap((id) => {
        const rect = displayed ? view.display.get(id) : store.get().document.nodesById[id];
        return rect && !dockSide(view.view(), id) ? [[id, rect] as const] : [];
      }),
    );
  };

  const scrollAction = (element: HTMLElement, target: Element, client: Point): Action => {
    const horizontal = target.closest<HTMLElement>('.markdown-table-scroll,pre,.katex-display');
    return {
      kind: 'scroll',
      element,
      start: client,
      left: element.scrollLeft,
      top: element.scrollTop,
      scale: element.getBoundingClientRect().width / element.offsetWidth,
      horizontal:
        horizontal && horizontal.scrollWidth > horizontal.clientWidth
          ? { element: horizontal, left: horizontal.scrollLeft }
          : undefined,
    };
  };

  const startArrow = (event: ReactPointerEvent, sources: InputSource[]) => {
    if (store.get().interaction.readOnly || event.button !== 0 || !sources.length || owner.current) return;
    clearLongPress();
    capture(event);
    const client = clientPoint(event);
    arrowPress.current = client;
    placement.cancel();
    const to = view.toWorld(client);
    const port = (event.target as Element).closest<HTMLElement>('.output-port');
    if (port) {
      const box = port.getBoundingClientRect();
      const from = view.toWorld({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      const fromDir = port.closest('.docked-right') ? -1 : 1;
      placement.setArrow({ kind: 'dragging', sources, from, fromDir, to });
      return;
    }
    const anchor = sourceAnchor(view, sources[0]);
    placement.setArrow({ kind: 'dragging', sources, from: anchor ?? to, to });
  };

  const startResize = (event: ReactPointerEvent, node: GraphNode) => {
    if (event.button !== 0 || placement.arrow().kind !== 'idle' || owner.current) return;
    const side = dockSide(view.view(), node.id);
    begin(
      event,
      side
        ? { kind: 'dockResize', start: clientPoint(event), side, width: view.view().dockSize[side] }
        : { kind: 'resize', start: view.toWorld(clientPoint(event)), node },
    );
  };

  const startRoute = (event: ReactPointerEvent, targetId: string, referenceId: string, index = 0) => {
    if (event.button !== 0 || placement.arrow().kind !== 'idle' || owner.current) return;
    event.stopPropagation();
    owner.current = { id: event.pointerId, type: event.pointerType };
    action.current = {
      kind: 'route',
      start: clientPoint(event),
      targetId,
      referenceId,
      index,
      dragging: false,
    };
    // 长按中点打开连线设置后，抬笔或继续移动都不再修改曲线。
    const pending = action.current;
    return () => {
      if (action.current === pending && !pending.dragging) {
        action.current = undefined;
        owner.current = undefined;
      }
    };
  };

  const startAnchor = (
    event: ReactPointerEvent,
    targetId: string,
    referenceId: string,
    field: AnchorField,
  ) => {
    if (event.button !== 0 || placement.arrow().kind !== 'idle' || owner.current) return;
    // 先保留圆点作为双击目标，超过移动阈值后再交给画布捕获。
    event.stopPropagation();
    owner.current = { id: event.pointerId, type: event.pointerType };
    action.current = {
      kind: 'anchor',
      start: clientPoint(event),
      targetId,
      referenceId,
      field,
      dragging: false,
    };
  };

  const down = (event: ReactPointerEvent) => {
    blockClick.current = false;
    suppressContextMenu.current = false;
    resetWheel();
    const target = event.target as Element;
    if (!view.root.current?.contains(target)) return;
    if (target.closest('.dock-snap-preview')) return;
    // 新的一次落笔就是前一次接触的终点，不能让迟到的抬笔锁死工具。
    if (event.pointerType === 'pen' && owner.current?.type === 'pen') {
      finishInterruptedPen();
    }
    if (owner.current?.type === 'pen' && event.pointerType !== 'pen') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    lastPointerType.current = event.pointerType;
    if (event.pointerType === 'pen') {
      touches.current.clear();
      pinch.current = undefined;
      clearLongPress();
    }
    const client = clientPoint(event);
    const state = store.get().interaction;
    const article = target.closest<HTMLElement>('.node-window');
    const onArticleBorder =
      article !== null &&
      inBorder(article.getBoundingClientRect(), client) &&
      !target.closest('button,input,textarea,a,.node-menu,.resize-handle,.output-port');
    if (
      target.closest('[data-controls],.collapsed-marker,.route-handle') &&
      !onArticleBorder &&
      (state.arrowState.kind !== 'placing' || !article)
    )
      return;
    if (event.button === 2 && state.arrowState.kind === 'placing') {
      placement.cancel();
      blockClick.current = true;
      event.preventDefault();
      return;
    }
    if (event.button === 2 && event.pointerType === 'mouse') {
      if (owner.current || article || target.closest('button,input,textarea,a,.node-menu')) return;
      suppressContextMenu.current = true;
      view.root.current?.focus({ preventScroll: true });
      begin(event, { kind: 'pan', last: client, rightMenu: { start: client, moved: false } });
      return;
    }
    const penEraser = event.pointerType === 'pen' && (event.button === 5 || (event.buttons & 32) !== 0);
    if (event.button !== 0 && event.button !== 1 && !penEraser) return;
    if (state.arrowState.kind === 'placing' && event.button === 0) {
      event.preventDefault();
      event.stopPropagation();
      blockClick.current = true;
      placement.place(client);
      return;
    }
    if (event.pointerType === 'touch') {
      if (touches.current.size >= 2 && !touches.current.has(event.pointerId)) {
        event.preventDefault();
        return;
      }
      touches.current.set(event.pointerId, client);
      if (touches.current.size === 2) {
        clearLongPress();
        flush(false);
        snap.clear();
        ink.clearPause();
        const [a, b] = [...touches.current.values()];
        const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        pinch.current = {
          distance: distance(a, b),
          zoom: view.view().viewport.zoom,
          world: view.toWorld(center),
        };
        action.current = undefined;
        setPreview(undefined);
        ink.clearPreview();
        if (placement.arrow().kind === 'dragging') placement.cancel();
        selection.setDrawing(undefined);
        capture(event);
        owner.current = undefined;
        return;
      }
    }
    if (target.closest('button,input,textarea,a,.node-menu') || onScrollbar(target, client)) return;

    const scroll = target.closest<HTMLElement>('.node-scroll,.pdf-scroll');
    // 只在空白处短按后加点。移动则沿用画布平移，双指缩放会取消此次操作。
    if (insertWaypoint.current && target === view.root.current && event.button === 0 && !space.current) {
      begin(event, { kind: 'pan', last: client, waypoint: { ...client, time: event.timeStamp } });
      return;
    }
    if (tool === 'hand' || space.current || event.button === 1) {
      begin(event, scroll ? scrollAction(scroll, target, client) : { kind: 'pan', last: client });
      return;
    }

    const writing =
      !state.readOnly &&
      (penEraser || ((tool === 'pen' || tool === 'eraser') && (event.pointerType !== 'touch' || fingerInk)));
    const surface = target.closest<HTMLElement>('[data-source-surface]') ?? undefined;
    if (writing) {
      if (state.selectedInkIds.length) store.interact({ selectedInkIds: [] });
      begin(
        event,
        !penEraser && tool === 'pen'
          ? ink.beginPen(event.nativeEvent, surface)
          : ink.beginErase(view.toWorld(client)),
      );
      return;
    }

    const borderWindow =
      article ??
      [...view.root.current.querySelectorAll<HTMLElement>('.node-window')]
        .reverse()
        .find((node) => inBorder(node.getBoundingClientRect(), client));
    const id = borderWindow?.dataset.nodeId;
    const header = target.closest('.node-header');
    if (id && (header || (borderWindow && inBorder(borderWindow.getBoundingClientRect(), client)))) {
      event.preventDefault();
      const docked = dockSide(view.view(), id);
      selection.selectWindow(id, event.shiftKey, !state.readOnly);
      if (state.readOnly || !store.get().interaction.selectedNodeIds.includes(id)) return;
      const gesture = snap.begin(id, client, header);
      if (docked) {
        if (gesture) begin(event, { kind: 'undock', snap: gesture });
      } else {
        const start = view.toWorld(client);
        const mixed = ink.beginMove(start, selectedPositions(false), false);
        begin(
          event,
          mixed ?? {
            kind: 'move',
            snap: gesture,
            start: client,
            viewport: view.view().viewport,
            nodes: selectedPositions(true),
            clickedId: id,
            shift: event.shiftKey,
          },
        );
      }
      return;
    }

    const tryMoveInk = () =>
      !state.readOnly &&
      !event.shiftKey &&
      ink.beginMove(view.toWorld(client), selectedPositions(false), true);
    const moveInk = event.pointerType !== 'touch' && state.selectedInkIds.length ? tryMoveInk() : undefined;
    if (moveInk) return (event.preventDefault(), begin(event, moveInk));

    if (event.pointerType === 'touch') {
      if (scroll) {
        owner.current = { id: event.pointerId, type: 'touch' };
        action.current = scrollAction(scroll, target, client);
      } else if (!article) {
        begin(event, { kind: 'pan', last: client });
        if (tool === 'select') {
          longPress.current = {
            point: client,
            timer: setTimeout(() => {
              reset();
              store.interact({ contextMenu: { screen: client, world: view.toWorld(client) } });
            }, 550),
          };
        }
      }
      return;
    }

    if (article) {
      if (!scroll) return;
      const currentPage = id ? (view.view().nodes[id]?.pageIndex ?? 0) : 0;
      const sel = scroll.matches('.pdf-scroll')
        ? `[data-source-surface][data-page-index="${currentPage}"]`
        : '[data-source-surface]';
      const regionSurface =
        surface ??
        target.closest('.pdf-page-frame,.dialog-turn')?.querySelector<HTMLElement>('[data-source-surface]') ??
        scroll.querySelector<HTMLElement>(sel) ??
        undefined;
      if (
        regionSurface &&
        (event.altKey ||
          (regionSurface.dataset.pageIndex !== undefined && !textAtPoint(regionSurface, client)))
      )
        begin(event, selection.startRegion(client, regionSurface));
      else if (surface) {
        selection.clear();
        owner.current = { id: event.pointerId, type: event.pointerType };
        action.current = { kind: 'text' };
      }
      return;
    }
    begin(event, tryMoveInk() || selection.startRegion(client));
  };

  const move = (event: ReactPointerEvent) => {
    const client = clientPoint(event);
    if (longPress.current && distance(longPress.current.point, client) > 8) clearLongPress();
    if (owner.current && owner.current.id !== event.pointerId) return;
    if (touches.current.has(event.pointerId)) touches.current.set(event.pointerId, client);
    if (pinch.current && touches.current.size >= 2) {
      const [a, b] = [...touches.current.values()];
      const rect = view.root.current!.getBoundingClientRect();
      const zoom = Math.max(
        0.15,
        Math.min(3, (pinch.current.zoom * distance(a, b)) / pinch.current.distance),
      );
      view.updateViewport({
        zoom,
        x: (a.x + b.x) / 2 - rect.x - pinch.current.world.x * zoom,
        y: (a.y + b.y) / 2 - rect.y - pinch.current.world.y * zoom,
      });
      return;
    }

    const arrow = placement.arrow();
    if (arrow.kind === 'placing' || (arrow.kind === 'dragging' && arrowPress.current)) {
      schedule(() => {
        const latest = placement.arrow();
        if (latest.kind === arrow.kind) placement.setArrow({ ...latest, to: view.toWorld(client) });
      });
      return;
    }
    const active = action.current;
    if (!active || active.kind === 'text') return;
    if (active.kind === 'ink') {
      if (!ink.loop.move(client, event.nativeEvent)) ink.samplePen(active, event.nativeEvent);
      return;
    }
    if (active.kind === 'erase') {
      ink.eraseAt(active, view.toWorld(client));
      return;
    }
    if (active.kind === 'scroll') {
      if (distance(active.start, client) < 6) return;
      capture(event);
      active.element.scrollTop = active.top - (client.y - active.start.y) / active.scale;
      const horizontal = active.horizontal ?? { element: active.element, left: active.left };
      horizontal.element.scrollLeft = horizontal.left - (client.x - active.start.x) / active.scale;
      return;
    }
    if (active.kind === 'selection') {
      const point = view.toWorld(client);
      if (active.shape === 'rect') active.points[1] = point;
      else active.points.push(point);
      schedule(() => selection.setDrawing({ shape: active.shape, points: [...active.points] }));
      return;
    }
    if (active.kind === 'pan' && active.waypoint) {
      if (distance(active.waypoint, client) <= 6) return;
      active.waypoint = undefined;
    }
    if (active.kind === 'pan' && active.rightMenu && !active.rightMenu.moved) {
      if (distance(active.rightMenu.start, client) <= 6) return;
      active.rightMenu.moved = true;
    }
    if ((active.kind === 'anchor' || active.kind === 'route') && !active.dragging) {
      if (distance(active.start, client) <= 3) return;
      active.dragging = true;
      capture(event);
    }
    if (active.kind === 'undock') return snap.move(active.snap, client);
    if (active.kind === 'move' && active.snap) snap.move(active.snap, client);
    schedule(() => {
      if (active.kind === 'pan') {
        view.panViewport({ x: client.x - active.last.x, y: client.y - active.last.y });
        active.last = client;
      } else if (active.kind === 'dockResize') layout.resizeDock(active, client);
      else if (active.kind === 'inkMove') {
        const point = view.toWorld(client);
        const delta = { x: point.x - active.start.x, y: point.y - active.start.y };
        if (active.nodes.size)
          setPreview(
            new Map(
              [...active.nodes].map(([id, node]) => [id, { x: node.x + delta.x, y: node.y + delta.y }]),
            ),
          );
        ink.previewMove(active, delta);
      } else layout.move(active, client);
    });
  };

  const up = (event: PointerEvent) => {
    if (owner.current && owner.current.id !== event.pointerId) return;
    clearLongPress();
    touches.current.delete(event.pointerId);
    releaseCapture(event.pointerId);
    owner.current = undefined;
    if (pinch.current) {
      if (touches.current.size < 2) pinch.current = undefined;
      action.current = undefined;
      return;
    }
    const client = clientPoint(event);
    const arrow = placement.arrow();
    const pressed = arrowPress.current;
    if (arrow.kind === 'dragging' && pressed) {
      flush(false);
      arrowPress.current = undefined;
      if (distance(pressed, client) <= 7) placement.referenceQuestion(arrow.sources);
      else placement.finish(arrow.sources, view.toWorld(client));
      return;
    }
    const active = action.current;
    flush(active?.kind === 'pan' && (!active.rightMenu || active.rightMenu.moved));
    action.current = undefined;
    if (!active) return;
    if (active.kind === 'pan' && active.rightMenu && !active.rightMenu.moved) {
      store.interact({
        contextMenu: { screen: active.rightMenu.start, world: view.toWorld(active.rightMenu.start) },
      });
      view.root.current?.focus({ preventScroll: true });
      return;
    }
    if (
      active.kind === 'pan' &&
      active.waypoint &&
      event.timeStamp - active.waypoint.time < 450 &&
      distance(active.waypoint, client) <= 6
    )
      insertWaypoint.current?.(client);
    if (active.kind === 'selection') {
      selection.setDrawing(undefined);
      if (active.shape === 'rect') active.points[1] = view.toWorld(client);
      selection.finishRegion(active.points, active.shape, active.surface);
    } else if (active.kind === 'text') requestAnimationFrame(selection.native);
    else if (active.kind === 'ink') {
      if (ink.releaseLoop(active, client)) return;
      ink.samplePen(active, event);
      ink.finishPen(active);
    } else if (active.kind === 'erase') ink.finishErase(active);
    else if (active.kind === 'dockResize') layout.resizeDock(active, client);
    else if (active.kind === 'inkMove') {
      const point = view.toWorld(client);
      ink.finishMove(active, { x: point.x - active.start.x, y: point.y - active.start.y });
      setPreview(undefined);
    } else if (
      (active.kind === 'undock' || active.kind === 'move') &&
      active.snap &&
      snap.finish(active.snap, client)
    ) {
      setPreview(undefined);
    } else if (
      active.kind === 'move' ||
      active.kind === 'resize' ||
      active.kind === 'route' ||
      active.kind === 'anchor'
    ) {
      const moved = layout.finish(active, client);
      setPreview(undefined);
      if (!moved && active.kind === 'move' && !active.shift)
        selection.selectWindow(active.clickedId, false, false);
    }
  };

  const cancelSnap = () => {
    const active = action.current;
    return (active?.kind === 'move' || active?.kind === 'undock') && snap.cancel(active.snap);
  };

  const finishInterruptedPen = (id?: number) => {
    const current = owner.current;
    if (current?.type !== 'pen' || (id !== undefined && id !== current.id)) return false;
    const stroke = action.current;
    if (stroke?.kind !== 'ink' && stroke?.kind !== 'erase') return false;
    action.current = undefined;
    owner.current = undefined;
    clearLongPress();
    flush(false);
    releaseCapture(current.id);
    // 中断时只保存已经采到的轨迹，不用下一笔的坐标补线，也不执行手势。
    if (stroke.kind === 'ink') ink.finishInterrupted(stroke);
    else ink.finishErase(stroke);
    return true;
  };

  const cancelPointer = (event: ReactPointerEvent) => {
    if (finishInterruptedPen(event.pointerId)) return;
    if (!owner.current || owner.current.id === event.pointerId) reset();
  };

  const contextMenu = (event: MouseEvent) => {
    if (suppressContextMenu.current) {
      event.preventDefault();
      suppressContextMenu.current = false;
      return;
    }
    if (placement.arrow().kind !== 'idle' || blockClick.current) {
      event.preventDefault();
      placement.cancel();
      blockClick.current = false;
      return;
    }
    const target = event.target as Element;
    if (lastPointerType.current !== 'mouse') {
      if (tool !== 'select' || !target.closest('[data-source-surface]')) event.preventDefault();
      return;
    }
    if (target.closest('.node-window,[data-controls]')) return;
    event.preventDefault();
    const client = clientPoint(event);
    store.interact({ contextMenu: { screen: client, world: view.toWorld(client) } });
    view.root.current?.focus({ preventScroll: true });
  };

  const click = (event: MouseEvent) => {
    if (!blockClick.current || event.detail === 0) return;
    blockClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  return {
    down,
    move,
    up,
    cancelPointer,
    finishInterruptedPen,
    cancelSnap,
    snapSide: snap.side,
    snapTarget: snap.target,
    floating: snap.floating,
    contextMenu,
    click,
    startArrow,
    startResize,
    startRoute,
    insertWaypoint,
    startAnchor,
    clearAnchor: layout.clearAnchor,
    activeAnchor: action.current?.kind === 'anchor' ? action.current : undefined,
    reset,
    dispose,
    space,
    action,
    owner,
  };
}

export type PointerRouter = ReturnType<typeof usePointerRouter>;
