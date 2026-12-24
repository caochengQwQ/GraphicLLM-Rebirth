import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { displayOffset, dockSide } from '../../core/docking';
import {
  autoDetourRoute,
  bounds,
  chooseEdgeSides,
  chooseSelectionSide,
  curve,
  curveSegments,
  curvePointAt,
  edgeAnchor,
  edgeLabelLayout,
  edgePortPoint,
  edgeSideNormal,
  nearestCurveT,
  rectsOverlap,
  rotatePoint,
  selectionPortPoint,
  type EdgeDir,
} from '../../core/geometry';
import type { VisibleEdge } from '../../core/graph';
import { inkRegion, referenceColor, referenceColorSlot, REFERENCE_COLOR_COUNT } from '../../core/references';
import { store } from '../../core/store';
import {
  MAX_EDGE_WAYPOINTS,
  questionDefaultSize,
  type ArrowState,
  type EdgePort,
  type InputSource,
  type Point,
  type Rect,
  type Reference,
} from '../../core/types';
import { findSurface, selectionRects } from '../../services/selection';
import { EdgeInspector, WaypointInspector, annotationScale, useEdgeDisplayPrefs } from './EdgeInspector';
import { clientPoint, type DockingView } from './useDockingView';
import { useEdgePress } from './useEdgePress';
import type { AnchorField } from './useLayoutDrag';
import type { PointerRouter } from './usePointerRouter';
import './edgeAnchors.css';

type Anchor = Point & { clipped: boolean; dir: Point | EdgeDir; selectionBox?: Rect };
const waypoints = (ref: Reference) => (ref.routes?.length ? ref.routes : ref.route ? [ref.route] : []);
type MeasuredEdge = NonNullable<ReturnType<typeof measureEdge>>;
const arrowhead = 'M 0 0 L 9 4.5 L 0 9 L 2.2 4.5 Z';
const esc = (v: string) =>
  typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(v) : v;

const nodeElement = (view: DockingView, id: string) =>
  view.root.current?.querySelector<HTMLElement>(`.node-window[data-node-id="${esc(id)}"]`);

export function selectionAnchorClientRect(
  view: Pick<DockingView, 'root'> & { pageIndexOf: (id: string) => number | undefined },
  source: InputSource,
  referenceId?: string,
) {
  if (source.selection.kind === 'whole') return undefined;
  const rootEl = view.root.current;
  if (!rootEl || typeof rootEl.querySelector !== 'function') return undefined;
  const element = rootEl.querySelector<HTMLElement>(`.node-window[data-node-id="${esc(source.sourceId)}"]`);
  const nodeRect = element?.getBoundingClientRect();
  if (!element || !nodeRect) return undefined;
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? nodeRect;
  const isPdf = Boolean(element.querySelector('.pdf-scroll'));
  const pageIndex = source.selection.pageIndex ?? view.pageIndexOf(source.sourceId) ?? 0;
  const surface = findSurface(
    source.sourceId,
    isPdf ? pageIndex : undefined,
    source.selection.turnId,
    element,
  );
  if (!surface) return;
  const highlight = referenceId ? surface.querySelector(`[data-reference-id="${esc(referenceId)}"]`) : null;
  const measured = Array.from(highlight?.querySelectorAll('rect') ?? [], (r) =>
    r.getBoundingClientRect(),
  ).filter((r) => r.width && r.height);
  let polygon: Point[] | undefined;
  if (source.selection.kind === 'lasso' && source.selection.polygon?.length) {
    const page = surface.getBoundingClientRect();
    const rotation = Number(surface.dataset.rotation ?? 0);
    polygon = source.selection.polygon.map((p) => {
      const { x, y } = rotatePoint(p, rotation);
      return { x: page.x + x * page.width, y: page.y + y * page.height };
    });
  }
  const raw = polygon
    ? [bounds(polygon)]
    : measured.length
      ? measured
      : selectionRects(surface, source.selection).filter((r) => r.width && r.height);
  if (!raw.length) return;
  const bottom = body.y + body.height;
  const right = body.x + body.width;
  const visible = raw.filter((r) => r.y + r.height > body.y && r.y < bottom);
  const clipped = !visible.length;
  const clampX = (x: number) => Math.max(body.x, Math.min(right, x));
  const clampY = (y: number) => Math.max(body.y, Math.min(bottom, y));
  const lines = (clipped ? raw : visible).map((r) => ({
    x: clampX(r.x),
    y: clampY(r.y),
    width: clampX(r.x + r.width) - clampX(r.x),
    height: clampY(r.y + r.height) - clampY(r.y),
  }));
  const rect = bounds(lines.flatMap((r) => [r, { x: r.x + r.width, y: r.y + r.height }]));
  return { rect, body, clipped, lines, polygon, isPdf };
}

export function sourceAnchor(
  view: DockingView,
  source: InputSource,
  toward?: Point,
  referenceId?: string,
  forcedRight?: boolean,
  fromPort?: EdgePort,
): Anchor | undefined {
  if (source.inkLink) {
    const ink = inkRegion(source, view.canvas.ink, fromPort);
    if (!ink) return;
    return { ...ink.point, clipped: false, dir: edgeSideNormal(ink.side) };
  }
  const element = nodeElement(view, source.sourceId);
  const rect = element?.getBoundingClientRect();
  if (!element || !rect) return;
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? rect;
  const side = dockSide(view.canvas.view, source.sourceId);
  const right = side
    ? side === 'left'
    : (forcedRight ?? (!toward || view.toClient(toward).x >= rect.x + rect.width / 2));
  const { selection } = source;
  if (selection.kind !== 'whole') {
    const sel = selectionAnchorClientRect(
      { root: view.root, pageIndexOf: (id) => view.canvas.view.nodes[id]?.pageIndex },
      source,
      referenceId,
    );
    if (sel?.clipped && sel.isPdf) {
      const point = edgePortPoint(sel.rect, fromPort ?? { side: right ? 'right' : 'left', offset: 0.5 }, 0);
      return { ...view.toWorld(point), clipped: true, dir: right ? 1 : -1 };
    }
    if (!sel || sel.clipped) {
      const anchor = edgeAnchor(rect, body, sel?.rect ?? body, right);
      return { ...view.toWorld(anchor), clipped: !!sel, dir: right ? 1 : -1 };
    }
    const port = fromPort ?? {
      side: !side && toward ? chooseSelectionSide(sel.rect, view.toClient(toward)) : right ? 'right' : 'left',
      offset: 0.5,
    };
    return {
      ...view.toWorld(selectionPortPoint(sel.rect, port, sel.lines, sel.polygon)),
      clipped: false,
      dir: edgeSideNormal(port.side),
      selectionBox: sel.rect,
    };
  }
  const isPdf = Boolean(element.querySelector('.pdf-scroll'));
  const pageIndex = selection.pageIndex ?? view.canvas.view.nodes[source.sourceId]?.pageIndex ?? 0;
  const surface = findSurface(source.sourceId, isPdf ? pageIndex : undefined, selection.turnId, element);
  const forkSection =
    !isPdf && selection.turnId
      ? element.querySelector<HTMLElement>(`.dialog-turn[data-fork-after="${CSS.escape(selection.turnId)}"]`)
      : null;
  const forkRect = forkSection?.getBoundingClientRect();
  const selectionBox = isPdf
    ? selection.pageIndex !== undefined
      ? surface?.closest('.pdf-page-frame')?.getBoundingClientRect()
      : rect
    : forkRect
      ? { x: forkRect.x, y: forkRect.top, width: forkRect.width, height: 0 }
      : selection.turnId
        ? surface?.getBoundingClientRect()
        : rect;
  const anchor = edgeAnchor(rect, body, selectionBox || body, right);
  // 整篇引用的自动端点要让开创建下一条引用的按钮。
  if (selection.kind === 'whole' && referenceId) {
    const port = element.querySelector('.output-port')?.getBoundingClientRect();
    if (
      port &&
      Math.abs(anchor.x - (port.left + port.width / 2)) < port.width / 2 + 10 &&
      Math.abs(anchor.y - (port.top + port.height / 2)) < port.height / 2 + 12
    ) {
      anchor.y = port.bottom + 14 <= rect.bottom ? port.bottom + 14 : port.top - 14;
    }
  }
  return { ...view.toWorld(anchor), clipped: anchor.clipped, dir: right ? 1 : -1 };
}

export function measureEdge(view: DockingView, edge: VisibleEdge) {
  const element = nodeElement(view, edge.to.id);
  if (!element) return;
  const ink = inkRegion(
    edge.reference,
    view.canvas.ink,
    edge.collapsedIds.length ? undefined : edge.reference.fromAnchor,
  );
  const zoom = view.canvas.view.viewport.zoom;
  const corner = ink && view.toClient(ink.box);
  const fromRect =
    ink && corner
      ? new DOMRect(corner.x, corner.y, ink.box.width * zoom, ink.box.height * zoom)
      : nodeElement(view, edge.from.id)?.getBoundingClientRect();
  if (!fromRect) return;
  const rect = element.getBoundingClientRect();
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? rect;
  const fromDock = dockSide(view.canvas.view, edge.from.id);
  const toDock = dockSide(view.canvas.view, edge.to.id);
  const { fromRight, toRight } = chooseEdgeSides(fromRect, rect, fromDock, toDock);
  const fromPort = edge.collapsedIds.length ? undefined : edge.reference.fromAnchor;
  const toPort = edge.reference.toAnchor;
  const targetScale = toDock ? 1 : view.canvas.view.viewport.zoom;
  const inlet = {
    ...body,
    y: body.y + (22 + Math.min(2, edge.referenceIndex) * 42) * targetScale,
    height: 0,
  };
  const end = toPort ? edgePortPoint(rect, toPort) : edgeAnchor(rect, body, inlet, toRight);
  // 目标已离屏时，在空白画布侧收束连线，避免穿过停靠文档的标题和工具栏。
  const stage = view.root.current?.getBoundingClientRect();
  if (fromDock && stage && (rect.bottom < stage.top || rect.top > stage.bottom)) {
    const divider = fromDock === 'left' ? fromRect.right : fromRect.left;
    end.x = fromDock === 'left' ? Math.max(end.x, divider + 32) : Math.min(end.x, divider - 32);
    end.y = rect.bottom < stage.top ? stage.top : stage.bottom;
  }
  const to = view.toWorld(end);
  const toDir = edgeSideNormal(toPort?.side ?? (toRight ? 'right' : 'left'));
  const from: Anchor | undefined = ink
    ? { ...ink.point, clipped: false, dir: edgeSideNormal(ink.side), selectionBox: fromRect }
    : fromPort && edge.reference.selection.kind === 'whole'
      ? {
          ...view.toWorld(edgePortPoint(fromRect, fromPort)),
          dir: edgeSideNormal(fromPort.side),
          clipped: false,
        }
      : sourceAnchor(
          view,
          { sourceId: edge.from.id, selection: edge.reference.selection },
          to,
          edge.reference.id,
          fromRight,
          fromPort,
        );
  if (!from) return;
  const offset = displayOffset(view.canvas.view, view.bindings, edge.to.id);
  const rawWaypoints = waypoints(edge.reference);
  const manualWaypoints = rawWaypoints.map((pt) => ({ ...pt, y: pt.y + offset }));
  // 自定义选区端点只需绕开高亮本身，绕开整个停靠面板会让路径跑到画布外。
  const worldRect = (r: Rect): Rect => ({
    ...view.toWorld(r),
    width: r.width / view.canvas.view.viewport.zoom,
    height: r.height / view.canvas.view.viewport.zoom,
  });
  const autoRoute =
    !manualWaypoints.length && (fromPort || toPort)
      ? autoDetourRoute(from, to, from.dir, toDir, worldRect(from.selectionBox ?? fromRect), worldRect(rect))
      : undefined;
  const route = manualWaypoints.length ? manualWaypoints : autoRoute;
  const area = stage;
  const inViewport = (r: DOMRect) =>
    !area || (r.right > area.left && r.left < area.right && r.bottom > area.top && r.top < area.bottom);
  const offscreen =
    (edge.reference.selection.kind === 'whole' && !inViewport(fromRect)) ||
    ((!!fromDock || edge.reference.selection.kind === 'whole') && !inViewport(rect));
  // 三次贝塞尔曲线包含在控制点的凸包内。留出箭头和非缩放描边所需的空间。
  const segments = curveSegments(from, to, route, from.dir, toDir);
  const box = bounds([from, ...segments.flat()]);
  const pad = 10 + 2 / view.canvas.view.viewport.zoom;
  const edgeBounds = {
    x: box.x - pad,
    y: box.y - pad,
    width: box.width + 2 * pad,
    height: box.height + 2 * pad,
  };
  const occluders: Rect[] = [];
  const { left, right } = view.canvas.view.dock;
  const leftDock = left ? view.display.get(left) : undefined;
  const rightDock = right ? view.display.get(right) : undefined;
  for (const node of view.canvas.nodes) {
    if (node.id === edge.from.id || node.id === edge.to.id || node.collapsed || node.archivedAt) continue;
    // display 已把停靠面板和滚动跟随卡片都换算为世界坐标，不能重复叠加偏移。
    const nr = view.display.get(node.id);
    if (!nr || !rectsOverlap(edgeBounds, nr)) continue;
    if (node.id === left || node.id === right) {
      occluders.push(nr);
      continue;
    }
    // 平移后藏在停靠面板下面的卡片不能把 PDF 内的出线段淡化。
    const x = leftDock ? Math.max(nr.x, leftDock.x + leftDock.width) : nr.x;
    const end = Math.min(nr.x + nr.width, rightDock?.x ?? Infinity);
    if (end > x) occluders.push({ ...nr, x, width: end - x });
  }
  const mid = curvePointAt(from, to, 0.5, route, from.dir, toDir);
  const labels =
    edge.reference.label || manualWaypoints.some((wp) => wp.label)
      ? edgeLabelLayout(from, segments)
      : undefined;
  const labelPos = edge.reference.label && labels ? labels.position(edge.reference) : mid;
  return {
    edge,
    ink,
    labels,
    from,
    to,
    toDir,
    route,
    offset,
    manualWaypoints,
    mid,
    offscreen,
    edgeBounds,
    occluders,
    labelPos,
  };
}

// SVG 的父组已有画布缩放，这里只补偿超过上下限的部分。
function EdgeLabel({
  text,
  position,
  zoom,
  onPointerDown,
  span,
  room,
  waypoint,
}: {
  waypoint?: number;
  text: string;
  position: Point;
  zoom: number;
  span: number;
  room: number;
  onPointerDown: (event: PointerEvent) => void;
}) {
  const node = useRef<SVGTextElement>(null);
  const [width, setWidth] = useState(54);
  const limit = Math.max(
    48,
    Math.min(180, Math.floor(Math.min(span * zoom - 24, room * 2 - 10) / annotationScale(zoom)) - 20),
  );
  useLayoutEffect(() => {
    const el = node.current!;
    el.textContent = text;
    if (el.getComputedTextLength() > limit) {
      const chars = Array.from(text);
      let low = 0,
        high = chars.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        el.textContent = chars.slice(0, mid).join('') + '…';
        if (el.getComputedTextLength() <= limit) low = mid;
        else high = mid - 1;
      }
      el.textContent = chars.slice(0, low).join('') + '…';
    }
    setWidth(Math.max(54, Math.ceil(el.getComputedTextLength()) + 20));
  }, [text, limit]);
  return (
    <g
      className="edge-label-pill"
      data-waypoint-label={waypoint}
      data-controls
      aria-label={text}
      transform={`translate(${position.x} ${position.y}) scale(${annotationScale(zoom) / zoom})`}
      onPointerDown={onPointerDown}
    >
      <title>{text}</title>
      <rect x={-width / 2} y={-12} width={width} height={24} rx={12} />
      <text ref={node} y={4} textAnchor="middle" />
    </g>
  );
}

export function EdgeLayer({
  view,
  edges,
  readOnly,
  selected,
  startRoute,
  anchors,
  onArchivedSource,
}: {
  view: DockingView;
  edges: VisibleEdge[];
  readOnly: boolean;
  selected: ReadonlySet<string>;
  anchors?: Pick<PointerRouter, 'startAnchor' | 'clearAnchor' | 'activeAnchor' | 'insertWaypoint'>;
  startRoute: PointerRouter['startRoute'];
  onArchivedSource: (id: string) => void;
}) {
  const { canvas } = view;
  const [hovered, setHovered] = useState<string>();
  const { selection, select, press, finish, nativeDoubleClick } = useEdgePress(canvas.id, !!anchors);
  const editingEdgeId = selection?.id;
  const [edgePrefs, updateEdgePrefs] = useEdgeDisplayPrefs();
  const hideTimer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => () => window.clearTimeout(hideTimer.current), []);
  // 连线和圆点分属两个图层，给指针从细线移到手柄留出时间。
  const hover = (id: string) => ({
    onPointerEnter: () => {
      window.clearTimeout(hideTimer.current);
      setHovered(id);
    },
    onPointerLeave: () => {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => setHovered(undefined), 200);
    },
  });
  const [measured, setMeasured] = useState<MeasuredEdge[]>([]);
  useLayoutEffect(() => {
    setMeasured(edges.flatMap((edge) => measureEdge(view, edge) ?? []));
  }, [edges, view.display, view.revision]);
  const archived = useMemo(
    () => new Set(canvas.nodes.filter((node) => node.archivedAt).map((node) => node.id)),
    [canvas.nodes],
  );
  const expand = (ids: string[]) =>
    store.canvas(canvas.id, (current) => ({
      ...current,
      nodes: current.nodes.map((node) => (ids.includes(node.id) ? { ...node, collapsed: false } : node)),
    }));
  const updateReference = (
    targetId: string,
    referenceId: string,
    patch: Partial<
      Pick<
        Reference,
        'color' | 'opacity' | 'label' | 'labelT' | 'labelOffset' | 'labelPosition' | 'route' | 'routes'
      >
    >,
  ) =>
    store.canvas(canvas.id, (current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === targetId
          ? {
              ...node,
              references: node.references.map((ref) => (ref.id === referenceId ? { ...ref, ...patch } : ref)),
            }
          : node,
      ),
    }));
  const addWaypointAt = (point: Point, item: MeasuredEdge) => {
    const world = view.toWorld(point);
    const pt = { x: world.x, y: world.y - item.offset };
    const base = [...waypoints(item.edge.reference)];
    if (base.length >= MAX_EDGE_WAYPOINTS) return;
    const t = nearestCurveT(item.from, item.to, world, item.route, item.from.dir, item.toDir);
    const insertIdx = Math.min(base.length, Math.max(0, Math.floor(t * (base.length + 1))));
    base.splice(insertIdx, 0, pt);
    updateReference(item.edge.to.id, item.edge.reference.id, { routes: base, route: undefined });
  };
  const deleteWaypoint = (item: MeasuredEdge, idx: number) => {
    const base = [...waypoints(item.edge.reference)];
    select(item.edge.id);
    base.splice(idx, 1);
    updateReference(item.edge.to.id, item.edge.reference.id, {
      routes: base.length ? base : undefined,
      route: undefined,
    });
  };
  const [preview, setPreview] = useState<{ id: string; waypoint?: number; position: Point }>();
  const pressLabel = (event: PointerEvent, item: MeasuredEdge, position: Point, waypoint?: number) => {
    const { edge, labels } = item;
    if (!labels) return;
    const start = clientPoint(event);
    const zoom = canvas.view.viewport.zoom;
    // 按下时保留手指与标签中心的距离，拖动只预览，抬起时写入一次历史。
    const placement = (p: Point) =>
      labels.place({
        x: position.x + (p.x - start.x) / zoom,
        y: position.y + (p.y - start.y) / zoom,
      });
    press(event, edge.id, {
      onTap: waypoint === undefined ? undefined : () => select(edge.id, waypoint),
      onDrag: (p) =>
        setPreview({
          id: edge.id,
          waypoint,
          position: labels.position(placement(p)),
        }),
      onDragEnd: () => setPreview(undefined),
      onDrop: (p) => {
        const patch = placement(p);
        if (waypoint === undefined) return updateReference(edge.to.id, edge.reference.id, patch);
        const routes = [...waypoints(edge.reference)];
        routes[waypoint] = { ...routes[waypoint], ...patch };
        updateReference(edge.to.id, edge.reference.id, { routes, route: undefined });
      },
    });
  };
  const v = canvas.view.viewport;
  const screen = (p: Point) => ({ x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y });
  const zIndex = edgePrefs.edgeOnTop ? 5 : 0;
  const activeItem = editingEdgeId ? measured.find((m) => m.edge.id === editingEdgeId) : undefined;
  const editingItem = selection?.inspect ? activeItem : undefined;
  const waypoint = selection?.waypoint;
  const point =
    waypoint !== undefined && activeItem
      ? (activeItem.manualWaypoints[waypoint] ??
        (!activeItem.manualWaypoints.length && waypoint === 0 ? activeItem.mid : undefined))
      : undefined;
  const insert = anchors?.insertWaypoint;
  useLayoutEffect(() => {
    if (!insert || !activeItem || editingItem) return;
    insert.current = (p) => addWaypointAt(p, activeItem);
    return () => {
      insert.current = undefined;
    };
  }, [insert, activeItem, editingItem]);
  const saveWaypointLabel = (item: MeasuredEdge, index: number, label: string) => {
    const routes = [...waypoints(item.edge.reference)];
    const wp = routes[index] ?? { x: item.mid.x, y: item.mid.y - item.offset };
    routes[index] = { ...wp, label: label || undefined };
    updateReference(item.edge.to.id, item.edge.reference.id, { routes, route: undefined });
  };
  return (
    <>
      <svg className="edges-layer" style={{ zIndex }} width="100%" height="100%">
        <defs>
          {Array.from({ length: REFERENCE_COLOR_COUNT }, (_, index) => {
            const slot = referenceColorSlot(index);
            return <EdgeMarker key={slot} id={`reference-arrow-${slot}`} color={referenceColor(slot)} />;
          })}
          {measured.map(({ edge }) =>
            edge.reference.color ? (
              <EdgeMarker
                key={`custom-${edge.id}`}
                id={`custom-arrow-${edge.id}`}
                color={edge.reference.color}
              />
            ) : null,
          )}
          <EdgeMarker id="arrowhead" color="var(--accent-primary)" />
        </defs>
        {measured.map((item) => {
          const { edge, from, to, toDir, route, mid, offscreen, occluders } = item;
          const moving = preview?.id === edge.id ? preview : undefined;
          const labelPos = moving && moving.waypoint === undefined ? moving.position : item.labelPos;
          const slot = referenceColorSlot(edge.referenceIndex);
          const strokeColor = edge.reference.color ?? referenceColor(slot);
          const spanLen = Math.hypot(to.x - from.x, to.y - from.y);
          const autoLenOpacity =
            edgePrefs.lengthFade && spanLen > 420
              ? Math.max(
                  edgePrefs.lengthFadeMin,
                  1 - ((spanLen - 420) / 1380) * (1 - edgePrefs.lengthFadeMin),
                )
              : 1;
          const effectiveOpacity = edge.reference.opacity ?? autoLenOpacity;
          const dashed = from.clipped || offscreen;
          const collapseLabel = `已折叠 ${edge.collapsedIds.length} 个节点`;

          const d = curve(from, to, route, from.dir, toDir);
          const markerId = edge.reference.color ? `custom-arrow-${edge.id}` : `reference-arrow-${slot}`;
          const edgeText = edge.reference.label?.trim();

          return (
            <g
              key={edge.id}
              className={`reference-edge ${selected.has(edge.to.id) || editingEdgeId === edge.id ? 'edge-selected' : ''}`}
              transform={`translate(${v.x} ${v.y}) scale(${v.zoom})`}
              data-edge-id={edge.id}
              onContextMenu={(event) => event.preventDefault()}
              {...(anchors && hover(edge.id))}
              data-reference-id={edge.reference.id}
              style={
                {
                  '--reference-color': strokeColor,
                  '--route-hit-radius': `${22 / v.zoom}px`,
                  opacity: effectiveOpacity,
                } as CSSProperties
              }
            >
              {item.ink && (
                <g
                  data-ink-reference={edge.reference.id}
                  stroke={strokeColor}
                  strokeDasharray="5 4"
                  fill={strokeColor}
                  fillOpacity={canvas.view.referenceOpacity}
                  pointerEvents="none"
                >
                  {item.ink.polygon ? (
                    <polygon
                      vectorEffect="non-scaling-stroke"
                      points={item.ink.polygon.map((p) => p.x + ',' + p.y).join(' ')}
                    />
                  ) : (
                    <rect vectorEffect="non-scaling-stroke" {...item.ink.box} />
                  )}
                </g>
              )}
              <EdgeStroke
                d={d}
                dashed={dashed}
                markerId={markerId}
                edgeBounds={item.edgeBounds}
                occluders={edgePrefs.edgeOnTop ? occluders : []}
                onPointerDown={(e) =>
                  press(e, edge.id, { onDoubleTap: (point) => addWaypointAt(point, item) })
                }
                onClick={
                  readOnly
                    ? undefined
                    : (e) => {
                        e.stopPropagation();
                        if (e.detail === 0 && anchors && !selection?.inspect) select(edge.id);
                      }
                }
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (nativeDoubleClick.current) addWaypointAt(clientPoint(e), item);
                }}
              />
              {!readOnly &&
                (item.manualWaypoints.length ? item.manualWaypoints : [mid]).map((wp, idx) => {
                  const manual = item.manualWaypoints.length > 0;
                  const editPoint = (point: Point) =>
                    manual ? deleteWaypoint(item, idx) : addWaypointAt(point, item);
                  const start = (event: PointerEvent) => {
                    const cancelRoute = startRoute(event, edge.to.id, edge.reference.id, idx);
                    if (cancelRoute)
                      press(event, edge.id, {
                        onTap: manual || editingEdgeId === edge.id ? () => select(edge.id, idx) : undefined,
                        waypoint: manual ? idx : undefined,
                        onHold: cancelRoute,
                        onDoubleTap: editPoint,
                      });
                  };
                  const remove = (event: MouseEvent) => {
                    event.stopPropagation();
                    if (nativeDoubleClick.current) editPoint(clientPoint(event));
                  };
                  return (
                    <g
                      key={idx}
                      data-controls
                      data-waypoint={manual ? idx : undefined}
                      data-active={editingEdgeId === edge.id && waypoint === idx ? true : undefined}
                    >
                      <circle
                        className="route-touch-target"
                        cx={wp.x}
                        cy={wp.y}
                        r="0"
                        onPointerDown={start}
                        onDoubleClick={remove}
                      />
                      <circle
                        className="route-handle"
                        aria-label={manual ? '单击设置控制点，拖动调整，双击删除' : '调整连线'}
                        cx={wp.x}
                        cy={wp.y}
                        r={5.5 / v.zoom}
                        onPointerDown={start}
                        onDoubleClick={remove}
                      >
                        <title>
                          {manual ? '拖动调整曲线，双击删除控制点' : '拖动调整曲线，双击添加控制点'}
                        </title>
                      </circle>
                    </g>
                  );
                })}
              {item.manualWaypoints.map((wp, idx) => {
                if (!wp.label || !item.labels) return null;
                const position =
                  moving?.waypoint === idx
                    ? moving.position
                    : item.labels.position(wp, wp, edgeText ? labelPos : undefined);
                return (
                  <EdgeLabel
                    key={idx}
                    waypoint={idx}
                    text={wp.label}
                    position={position}
                    zoom={v.zoom}
                    span={220 / v.zoom}
                    room={Math.min(screen(position).x, view.size.width - screen(position).x)}
                    onPointerDown={(e) => pressLabel(e, item, position, idx)}
                  />
                );
              })}
              {edgeText && (
                <EdgeLabel
                  position={labelPos}
                  span={spanLen}
                  room={Math.min(screen(labelPos).x, view.size.width - screen(labelPos).x)}
                  zoom={v.zoom}
                  text={edgeText}
                  onPointerDown={(e) => pressLabel(e, item, labelPos)}
                />
              )}
              {!readOnly && edge.collapsedIds.length > 0 && (
                <g
                  className="collapsed-marker"
                  role="button"
                  tabIndex={0}
                  aria-label={collapseLabel}
                  onClick={() => expand(edge.collapsedIds)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') expand(edge.collapsedIds);
                  }}
                >
                  <rect x={mid.x - 60} y={mid.y - 14} width="120" height="28" rx="9999" />
                  <text x={mid.x} y={mid.y + 4} textAnchor="middle">
                    {collapseLabel}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
      {anchors && activeItem && !editingItem && (
        <div
          className="placement-banner edge-edit-bar"
          data-controls
          style={{ top: view.dock.insets.top + view.toolbarHeight + 32, left: view.centerX }}
        >
          {activeItem.manualWaypoints.length >= MAX_EDGE_WAYPOINTS ? '控制点已达上限' : '点空白处添加控制点'}
          <button type="button" className="primary-button" aria-label="完成连线编辑" onClick={finish}>
            完成
          </button>
        </div>
      )}
      {anchors && activeItem && point && waypoint !== undefined && (
        <WaypointInspector
          key={activeItem.edge.id + ':' + waypoint}
          stage={view.size}
          zoom={v.zoom}
          topInset={view.toolbarHeight + 88}
          anchor={screen(point)}
          avoid={[
            point,
            activeItem.from,
            activeItem.to,
            activeItem.labelPos,
            ...activeItem.manualWaypoints,
          ].map(screen)}
          value={activeItem.manualWaypoints[waypoint]?.label ?? ''}
          onSave={(label) => saveWaypointLabel(activeItem, waypoint, label)}
          onClose={() => select(activeItem.edge.id)}
          onDelete={
            activeItem.manualWaypoints[waypoint] ? () => deleteWaypoint(activeItem, waypoint) : undefined
          }
        />
      )}
      {!readOnly && editingItem && (
        <EdgeInspector
          key={editingItem.edge.id}
          stage={view.size}
          zoom={v.zoom}
          topInset={view.toolbarHeight + 36}
          anchor={screen(editingItem.labelPos)}
          avoid={[
            editingItem.mid,
            editingItem.from,
            editingItem.to,
            ...editingItem.manualWaypoints,
            ...Array.from({ length: 11 }, (_, i) =>
              curvePointAt(
                editingItem.from,
                editingItem.to,
                (i + 1) / 12,
                editingItem.route,
                editingItem.from.dir,
                editingItem.toDir,
              ),
            ),
          ].map((p) => screen(p))}
          reference={editingItem.edge.reference}
          defaultColor={referenceColor(referenceColorSlot(editingItem.edge.referenceIndex))}
          prefs={edgePrefs}
          onPrefsChange={updateEdgePrefs}
          onUpdate={(patch) => updateReference(editingItem.edge.to.id, editingItem.edge.reference.id, patch)}
          onClose={() => select(editingItem.edge.id)}
        />
      )}
      {anchors && (
        <svg className="edge-handles-layer" style={{ zIndex }} width="100%" height="100%">
          {measured.map(({ edge, from, to }) => {
            const { activeAnchor } = anchors;
            const targetId = edge.to.id;
            const referenceId = edge.reference.id;
            const active = activeAnchor?.targetId === targetId && activeAnchor.referenceId === referenceId;
            if (!active && !selected.has(targetId) && hovered !== edge.id && editingEdgeId !== edge.id)
              return null;
            const handle = (point: Point, field: AnchorField, label: string) => {
              return (
                <circle
                  className="edge-anchor-handle"
                  aria-label={label}
                  data-controls
                  data-anchor={field}
                  data-reference-id={referenceId}
                  cx={point.x * v.zoom + v.x}
                  cy={point.y * v.zoom + v.y}
                  r="6"
                  stroke={edge.reference.color ?? referenceColor(referenceColorSlot(edge.referenceIndex))}
                  onPointerDown={(event) => {
                    if (event.button === 0) select(edge.id);
                    anchors.startAnchor(event, targetId, referenceId, field);
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    anchors.clearAnchor(targetId, referenceId, field);
                  }}
                >
                  <title>{label}，双击恢复自动位置</title>
                </circle>
              );
            };
            return (
              <g key={edge.id} {...hover(edge.id)}>
                {!edge.collapsedIds.length && !from.clipped && handle(from, 'fromAnchor', '调整连线起点')}
                {handle(to, 'toAnchor', '调整连线终点')}
              </g>
            );
          })}
        </svg>
      )}
      {canvas.nodes.flatMap((node) => {
        const rect = view.display.get(node.id);
        if (!rect || node.collapsed || node.archivedAt) return [];
        const sources = [
          ...new Set(node.references.map((ref) => ref.sourceId).filter((id) => archived.has(id))),
        ];
        return sources.map((sourceId, index) => (
          <button
            key={`${node.id}-${sourceId}`}
            className="archived-source"
            data-controls
            onClick={() => onArchivedSource(sourceId)}
            style={
              {
                left: rect.x * v.zoom + v.x - 2,
                top: (rect.y + Math.min(92, rect.height / 2)) * v.zoom + v.y,
                '--archive-index': index,
              } as CSSProperties
            }
          >
            已归档来源
          </button>
        ));
      })}
    </>
  );
}

/** 连线画在卡片上层，但不能抢走它下面的输入框和按钮。 */
function controlUnder(event: PointerEvent) {
  const below = document
    .elementsFromPoint(event.clientX, event.clientY)
    .find((element) => !element.closest('.edges-layer'));
  return below?.closest<HTMLElement>('.node-window :is(textarea,input,button,a)');
}

/** 指针移到控件上方时让连线不再接收指针，离开控件后恢复，这样光标定位和划选都由控件处理。 */
function yieldToControl(event: PointerEvent<SVGPathElement>) {
  const control = event.buttons ? undefined : controlUnder(event);
  if (!control) return;
  const path = event.currentTarget;
  path.style.pointerEvents = 'none';
  const restore = (next: globalThis.PointerEvent) => {
    if (next.buttons || control.contains(next.target as Node)) return;
    path.style.pointerEvents = '';
    window.removeEventListener('pointermove', restore, true);
  };
  window.addEventListener('pointermove', restore, true);
}

export function EdgeStroke({
  d,
  dashed,
  markerId,
  edgeBounds,
  occluders,
  onPointerDown,
  onClick,
  onDoubleClick,
}: {
  d: string;
  dashed: boolean;
  markerId: string;
  edgeBounds: Rect;
  occluders: Rect[];
  onPointerDown?: (event: PointerEvent) => void;
  onClick?: (event: MouseEvent) => void;
  onDoubleClick: (event: MouseEvent) => void;
}) {
  const id = useId();
  const handed = useRef(false);
  const maskId = occluders.length ? `edge-mask-${id}` : undefined;
  return (
    <>
      {maskId && (
        <defs>
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            maskContentUnits="userSpaceOnUse"
            style={{ maskType: 'luminance' }}
            {...edgeBounds}
          >
            <rect {...edgeBounds} fill="#ffffff" />
            {occluders.map((rect, index) => (
              <rect key={index} {...rect} rx="12" fill="#262626" />
            ))}
          </mask>
        </defs>
      )}
      <path
        d={d}
        className={dashed ? 'edge-line edge-clipped' : 'edge-line'}
        vectorEffect="non-scaling-stroke"
        strokeDasharray={dashed ? '5 5' : undefined}
        mask={maskId ? `url(#${maskId})` : undefined}
        markerEnd={`url(#${markerId})`}
      />
      {onClick && (
        <path
          d={d}
          className="edge-hit-path"
          data-controls
          vectorEffect="non-scaling-stroke"
          onPointerMove={yieldToControl}
          onPointerDown={(event) => {
            // 触摸没有悬停阶段，按下时直接转交。
            const control = controlUnder(event);
            if (!control) return onPointerDown?.(event);
            event.preventDefault();
            event.stopPropagation();
            handed.current = true;
            if (control.matches('textarea,input')) control.focus({ preventScroll: true });
            else control.click();
          }}
          onClick={(event) => {
            if (handed.current && event.detail) event.stopPropagation();
            else onClick(event);
            handed.current = false;
          }}
          onDoubleClick={onDoubleClick}
        />
      )}
    </>
  );
}

function EdgeMarker({ id, color }: { id: string; color: string }) {
  return (
    <marker
      id={id}
      markerUnits="userSpaceOnUse"
      markerWidth="9"
      markerHeight="9"
      refX="9"
      refY="4.5"
      orient="auto"
    >
      <path d={arrowhead} fill={color} />
    </marker>
  );
}

export function ArrowPreview({ view, arrow }: { view: DockingView; arrow: ArrowState }) {
  if (arrow.kind === 'idle') return null;
  const v = view.canvas.view.viewport;
  const size: Rect = { ...arrow.to, ...questionDefaultSize(arrow.sources) };
  const ghostCenter = { x: size.x + size.width / 2, y: size.y + size.height / 2 };
  const segments =
    arrow.kind === 'dragging' && arrow.sources.length === 1 && arrow.fromDir !== undefined
      ? [
          {
            start: arrow.from,
            end: arrow.to,
            fromDir: arrow.fromDir,
            toDir: (arrow.to.x >= arrow.from.x ? -1 : 1) as EdgeDir,
          },
        ]
      : arrow.sources.flatMap((source) => {
          const aim = arrow.kind === 'placing' ? ghostCenter : arrow.to;
          const start = sourceAnchor(view, source, aim);
          if (!start) return [];
          if (arrow.kind === 'placing') {
            const toRight = start.x > ghostCenter.x;
            return [
              {
                start,
                end: { x: toRight ? size.x + size.width : size.x, y: ghostCenter.y },
                fromDir: start.dir,
                toDir: (toRight ? 1 : -1) as EdgeDir,
              },
            ];
          }
          return [
            {
              start,
              end: arrow.to,
              fromDir: start.dir,
              toDir: (arrow.to.x >= start.x ? -1 : 1) as EdgeDir,
            },
          ];
        });
  return (
    <svg
      className="gesture-layer"
      aria-hidden="true"
      style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`, transformOrigin: '0 0' }}
      width="1"
      height="1"
    >
      {segments.map(({ start, end, fromDir, toDir }, index) => (
        <path
          key={index}
          className="arrow-preview"
          d={curve(start, end, undefined, fromDir, toDir)}
          markerEnd="url(#arrowhead)"
        />
      ))}
      {arrow.kind === 'placing' && (
        <rect className="placement-ghost" {...size} rx="12" vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  );
}
