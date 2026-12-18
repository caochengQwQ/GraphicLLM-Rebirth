import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { displayOffset, dockSide } from '../../core/docking';
import {
  autoDetourRoute,
  chooseEdgeSides,
  chooseSelectionSide,
  curve,
  curveMidpoint,
  curvePointAt,
  edgeAnchor,
  edgePortPoint,
  edgeSideNormal,
  nearestCurveT,
  rectsOverlap,
  type EdgeDir,
} from '../../core/geometry';
import type { VisibleEdge } from '../../core/graph';
import { referenceColor, referenceColorSlot, REFERENCE_COLOR_COUNT } from '../../core/references';
import { store } from '../../core/store';
import {
  NODE_SIZES,
  type ArrowState,
  type EdgePort,
  type InputSource,
  type Point,
  type Rect,
  type Reference,
} from '../../core/types';
import { findSurface, selectionRect } from '../../services/selection';
import {
  EdgeInspector,
  loadEdgeDisplayPrefs,
  saveEdgeDisplayPrefs,
  type EdgeDisplayPrefs,
} from './EdgeInspector';
import type { DockingView } from './useDockingView';
import type { AnchorField } from './useLayoutDrag';
import type { PointerRouter } from './usePointerRouter';
import './edgeAnchors.css';

type Anchor = Point & { clipped: boolean; dir: Point | EdgeDir };
const arrowhead = 'M 0 0 L 9 4.5 L 0 9 L 2.2 4.5 Z';
const esc = (v: string) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(v) : v);

const nodeElement = (view: DockingView, id: string) =>
  view.root.current?.querySelector<HTMLElement>(`.node-window[data-node-id="${esc(id)}"]`);

export function selectionAnchorClientRect(
  view: Pick<DockingView, 'root'> & { pageIndexOf: (id: string) => number | undefined },
  source: InputSource,
  referenceId?: string,
): { rect: Rect; body: Rect; clipped: boolean } | undefined {
  if (source.selection.kind === 'whole') return undefined;
  const rootEl = view.root.current;
  if (!rootEl || typeof rootEl.querySelector !== 'function') return undefined;
  const element = rootEl.querySelector<HTMLElement>(
    `.node-window[data-node-id="${esc(source.sourceId)}"]`,
  );
  const nodeRect = element?.getBoundingClientRect();
  if (!element || !nodeRect) return undefined;
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? nodeRect;
  const isPdf = Boolean(element.querySelector('.pdf-scroll'));
  const pageIndex = source.selection.pageIndex ?? view.pageIndexOf(source.sourceId) ?? 0;
  const surface = findSurface(source.sourceId, isPdf ? pageIndex : undefined, source.selection.turnId, element);
  const highlight = referenceId && surface?.querySelector(`[data-reference-id="${esc(referenceId)}"]`);
  const highlightRect = highlight ? highlight.getBoundingClientRect() : undefined;
  const raw =
    highlightRect?.width && highlightRect.height
      ? highlightRect
      : surface && selectionRect(surface, source.selection);
  if (!raw || !raw.width || !raw.height) return undefined;
  const bottom = body.y + body.height;
  const rightEdge = body.x + body.width;
  const clipped =
    raw.y + raw.height <= body.y || raw.y >= bottom || raw.x + raw.width <= body.x || raw.x >= rightEdge;
  const x1 = Math.max(body.x, raw.x);
  const y1 = Math.max(body.y, raw.y);
  const x2 = Math.min(rightEdge, raw.x + raw.width);
  const y2 = Math.min(bottom, raw.y + raw.height);
  return {
    rect: { x: x1, y: y1, width: Math.max(1, x2 - x1), height: Math.max(1, y2 - y1) },
    body,
    clipped,
  };
}

export function sourceAnchor(
  view: DockingView,
  source: InputSource,
  toward?: Point,
  referenceId?: string,
  forcedRight?: boolean,
  fromPort?: EdgePort,
): Anchor | undefined {
  const element = nodeElement(view, source.sourceId);
  const rect = element?.getBoundingClientRect();
  if (!element || !rect) return;
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? rect;
  const side = dockSide(view.canvas.view, source.sourceId);
  const right =
    forcedRight ?? (side ? side === 'left' : !toward || view.toClient(toward).x >= rect.x + rect.width / 2);
  const { selection } = source;
  if (selection.kind !== 'whole') {
    const sel = selectionAnchorClientRect(
      { root: view.root, pageIndexOf: (id) => view.canvas.view.nodes[id]?.pageIndex },
      source,
      referenceId,
    );
    // For docked split-view documents, always anchor on the visible divider border (y tracks selection 1:1)
    // so the arrow is never severed underneath the higher-z-index docked panel!
    if (!side && sel && !sel.clipped) {
      if (fromPort) {
        return {
          ...view.toWorld(edgePortPoint(sel.rect, fromPort, 2)),
          clipped: false,
          dir: edgeSideNormal(fromPort.side),
        };
      }
      const towardClient = toward
        ? view.toClient(toward)
        : { x: right ? rect.x + rect.width + 200 : rect.x - 200, y: sel.rect.y + sel.rect.height / 2 };
      const adaptiveSide = chooseSelectionSide(sel.rect, towardClient);
      return {
        ...view.toWorld(edgePortPoint(sel.rect, { side: adaptiveSide, offset: 0.5 }, 2)),
        clipped: false,
        dir: edgeSideNormal(adaptiveSide),
      };
    }
    const anchor = edgeAnchor(rect, body, sel ? sel.rect : body, right);
    return { ...view.toWorld(anchor), clipped: sel ? sel.clipped : anchor.clipped, dir: right ? 1 : -1 };
  }
  const isPdf = Boolean(element.querySelector('.pdf-scroll'));
  const pageIndex = selection.pageIndex ?? view.canvas.view.nodes[source.sourceId]?.pageIndex ?? 0;
  const surface = findSurface(source.sourceId, isPdf ? pageIndex : undefined, selection.turnId, element);
  const selectionBox = isPdf
    ? selection.pageIndex !== undefined
      ? surface?.closest('.pdf-page-frame')?.getBoundingClientRect()
      : rect
    : selection.turnId
      ? surface?.getBoundingClientRect()
      : rect;
  const anchor = edgeAnchor(rect, body, selectionBox || body, right);
  return { ...view.toWorld(anchor), clipped: anchor.clipped, dir: right ? 1 : -1 };
}

function measureEdge(view: DockingView, edge: VisibleEdge) {
  const fromElement = nodeElement(view, edge.from.id);
  const element = nodeElement(view, edge.to.id);
  const target = view.display.get(edge.to.id);
  if (!fromElement || !element || !target) return;
  const fromRect = fromElement.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? rect;
  const fromDock = dockSide(view.canvas.view, edge.from.id);
  const toDock = dockSide(view.canvas.view, edge.to.id);
  const { fromRight, toRight } = chooseEdgeSides(fromRect, rect, fromDock, toDock);
  const fromPort = edge.collapsedIds.length ? undefined : edge.reference.fromAnchor;
  const toPort = edge.reference.toAnchor;
  const from =
    fromPort && edge.reference.selection.kind === 'whole'
      ? {
          ...view.toWorld(edgePortPoint(fromRect, fromPort)),
          dir: edgeSideNormal(fromPort.side),
          clipped: false,
        }
      : sourceAnchor(
          view,
          { sourceId: edge.from.id, selection: edge.reference.selection },
          { x: target.x + target.width / 2, y: target.y + target.height / 2 },
          edge.reference.id,
          fromRight,
          fromPort,
        );
  if (!from) return;
  const targetScale = toDock ? 1 : view.canvas.view.viewport.zoom;
  const inlet = {
    ...body,
    y: body.y + (22 + Math.min(2, edge.referenceIndex) * 42) * targetScale,
    height: 0,
  };
  const to = view.toWorld(toPort ? edgePortPoint(rect, toPort) : edgeAnchor(rect, body, inlet, toRight));
  const toDir = edgeSideNormal(toPort?.side ?? (toRight ? 'right' : 'left'));
  const offset = displayOffset(view.canvas.view, view.bindings, edge.to.id);
  const rawWaypoints = edge.reference.routes?.length
    ? edge.reference.routes
    : edge.reference.route
      ? [edge.reference.route]
      : [];
  const manualWaypoints = rawWaypoints.map((pt) => ({ x: pt.x, y: pt.y + offset }));
  const fromWorldTL = view.toWorld({ x: fromRect.left, y: fromRect.top });
  const fromWorldBR = view.toWorld({ x: fromRect.right, y: fromRect.bottom });
  const toWorldTL = view.toWorld({ x: rect.left, y: rect.top });
  const toWorldBR = view.toWorld({ x: rect.right, y: rect.bottom });
  const autoRoute =
    !manualWaypoints.length && (fromPort || toPort)
      ? autoDetourRoute(
          from,
          to,
          from.dir,
          toDir,
          {
            x: fromWorldTL.x,
            y: fromWorldTL.y,
            width: fromWorldBR.x - fromWorldTL.x,
            height: fromWorldBR.y - fromWorldTL.y,
          },
          {
            x: toWorldTL.x,
            y: toWorldTL.y,
            width: toWorldBR.x - toWorldTL.x,
            height: toWorldBR.y - toWorldTL.y,
          },
        )
      : undefined;
  const route = manualWaypoints.length ? manualWaypoints : autoRoute;
  const area = view.root.current?.getBoundingClientRect();
  const inViewport = (r: DOMRect) =>
    !area || (r.right > area.left && r.left < area.right && r.bottom > area.top && r.top < area.bottom);
  const offscreen = !inViewport(fromRect) || !inViewport(rect);
  const allPts = [from, to, ...manualWaypoints, ...(autoRoute ? [autoRoute] : [])];
  const minX = Math.min(...allPts.map((p) => p.x)) - 140;
  const minY = Math.min(...allPts.map((p) => p.y)) - 140;
  const maxX = Math.max(...allPts.map((p) => p.x)) + 140;
  const maxY = Math.max(...allPts.map((p) => p.y)) + 140;
  const edgeBounds: Rect = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  const occluders: Rect[] = [];
  for (const node of view.canvas.nodes) {
    if (node.id === edge.from.id || node.id === edge.to.id || node.collapsed || node.archivedAt) continue;
    if (dockSide(view.canvas.view, node.id)) continue;
    const nr = view.display.get(node.id);
    if (nr && rectsOverlap(edgeBounds, nr)) occluders.push(nr);
  }
  const labelPos = curvePointAt(from, to, edge.reference.labelT ?? 0.5, route, from.dir, toDir);
  return {
    edge,
    from,
    to,
    toDir,
    route,
    offset,
    manualWaypoints,
    mid: manualWaypoints.length
      ? curvePointAt(from, to, 0.5, manualWaypoints, from.dir, toDir)
      : (autoRoute ?? curveMidpoint(from, to, from.dir, toDir)),
    offscreen,
    edgeBounds,
    occluders,
    labelPos,
  };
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
  anchors?: Pick<PointerRouter, 'startAnchor' | 'clearAnchor' | 'activeAnchor'>;
  startRoute: (event: PointerEvent, targetId: string, referenceId: string) => void;
  onArchivedSource: (id: string) => void;
}) {
  const { canvas } = view;
  const [hovered, setHovered] = useState<string>();
  const [editingEdgeId, setEditingEdgeId] = useState<string>();
  const [edgePrefs, setEdgePrefsState] = useState<EdgeDisplayPrefs>(loadEdgeDisplayPrefs);
  const updateEdgePrefs = (next: EdgeDisplayPrefs) => {
    setEdgePrefsState(next);
    saveEdgeDisplayPrefs(next);
  };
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
  const [measured, setMeasured] = useState<NonNullable<ReturnType<typeof measureEdge>>[]>([]);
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
    patch: Partial<Pick<Reference, 'color' | 'opacity' | 'label' | 'labelT' | 'route' | 'routes'>>,
  ) =>
    store.canvas(canvas.id, (current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === targetId
          ? {
              ...node,
              references: node.references.map((ref) =>
                ref.id === referenceId ? { ...ref, ...patch } : ref,
              ),
            }
          : node,
      ),
    }));
  const addWaypointAt = (event: MouseEvent, item: NonNullable<ReturnType<typeof measureEdge>>) => {
    event.stopPropagation();
    const world = view.toWorld({ x: event.clientX, y: event.clientY });
    const pt = { x: world.x, y: world.y - item.offset };
    const base = item.edge.reference.routes?.length
      ? [...item.edge.reference.routes]
      : item.edge.reference.route
        ? [item.edge.reference.route]
        : [];
    const t = nearestCurveT(item.from, item.to, world, item.route, item.from.dir, item.toDir);
    const insertIdx = Math.min(base.length, Math.max(0, Math.floor(t * (base.length + 1))));
    base.splice(insertIdx, 0, pt);
    updateReference(item.edge.to.id, item.edge.reference.id, { routes: base, route: undefined });
  };
  const deleteWaypoint = (item: NonNullable<ReturnType<typeof measureEdge>>, idx: number) => {
    const base = item.edge.reference.routes?.length
      ? [...item.edge.reference.routes]
      : item.edge.reference.route
        ? [item.edge.reference.route]
        : [];
    base.splice(idx, 1);
    updateReference(item.edge.to.id, item.edge.reference.id, {
      routes: base.length ? base : undefined,
      route: undefined,
    });
  };
  const startWaypointDrag = (
    event: PointerEvent,
    item: NonNullable<ReturnType<typeof measureEdge>>,
    idx: number,
  ) => {
    if (readOnly || event.button !== 0) return;
    event.stopPropagation();
    const onMove = (e: globalThis.PointerEvent) => {
      const world = view.toWorld({ x: e.clientX, y: e.clientY });
      const base = item.edge.reference.routes?.length
        ? [...item.edge.reference.routes]
        : item.edge.reference.route
          ? [item.edge.reference.route]
          : [];
      if (idx >= 0 && idx < base.length) {
        base[idx] = { x: world.x, y: world.y - item.offset };
        updateReference(item.edge.to.id, item.edge.reference.id, { routes: base, route: undefined });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const startLabelDrag = (event: PointerEvent, item: NonNullable<ReturnType<typeof measureEdge>>) => {
    if (readOnly || event.button !== 0) return;
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    const onMove = (e: globalThis.PointerEvent) => {
      if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 4) return;
      moved = true;
      const world = view.toWorld({ x: e.clientX, y: e.clientY });
      const nextT = nearestCurveT(item.from, item.to, world, item.route, item.from.dir, item.toDir);
      updateReference(item.edge.to.id, item.edge.reference.id, { labelT: nextT });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved) setEditingEdgeId(item.edge.id);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const v = canvas.view.viewport;
  const editingItem = editingEdgeId ? measured.find((m) => m.edge.id === editingEdgeId) : undefined;
  return (
    <>
      <svg
        className="edges-layer"
        style={{
          transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`,
          transformOrigin: '0 0',
          zIndex: edgePrefs.edgeOnTop ? 4 : 0,
        }}
        width="1"
        height="1"
      >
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
          {measured.map(({ edge, occluders, edgeBounds }) =>
            occluders.length > 0 ? (
              <mask
                key={`mask-${edge.id}`}
                id={`edge-mask-${edge.id}`}
                maskUnits="userSpaceOnUse"
                x={edgeBounds.x}
                y={edgeBounds.y}
                width={edgeBounds.width}
                height={edgeBounds.height}
              >
                <rect
                  x={edgeBounds.x}
                  y={edgeBounds.y}
                  width={edgeBounds.width}
                  height={edgeBounds.height}
                  fill="#ffffff"
                />
                {occluders.map((occ, idx) => (
                  <rect
                    key={idx}
                    x={occ.x}
                    y={occ.y}
                    width={occ.width}
                    height={occ.height}
                    rx="12"
                    fill="#444444"
                  />
                ))}
              </mask>
            ) : null,
          )}
          <EdgeMarker id="arrowhead" color="var(--accent-primary)" />
        </defs>
        {measured.map((item) => {
          const { edge, from, to, toDir, route, mid, offscreen, occluders, labelPos } = item;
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
          const onRoute = (event: PointerEvent) => startRoute(event, edge.to.id, edge.reference.id);
          const d = curve(from, to, route, from.dir, toDir);
          const markerId = edge.reference.color ? `custom-arrow-${edge.id}` : `reference-arrow-${slot}`;
          const edgeText = edge.reference.label?.trim();
          const pillW = edgeText ? Math.min(200, Math.max(54, edgeText.length * 13 + 22)) : 0;
          return (
            <g
              key={edge.id}
              className={`reference-edge ${selected.has(edge.to.id) || editingEdgeId === edge.id ? 'edge-selected' : ''}`}
              data-edge-id={edge.id}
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
              <path
                d={d}
                className={dashed ? 'edge-clipped' : undefined}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={dashed ? '5 5' : undefined}
                mask={edgePrefs.edgeOnTop && occluders.length > 0 ? `url(#edge-mask-${edge.id})` : undefined}
                markerEnd={`url(#${markerId})`}
              />
              {!readOnly && (
                <path
                  d={d}
                  className="edge-hit-path"
                  vectorEffect="non-scaling-stroke"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingEdgeId((prev) => (prev === edge.id ? undefined : edge.id));
                  }}
                  onDoubleClick={(e) => addWaypointAt(e, item)}
                />
              )}
              {!readOnly &&
                (item.manualWaypoints.length > 0 ? (
                  item.manualWaypoints.map((wp, idx) => (
                    <circle
                      key={`wp-${idx}`}
                      className="route-handle"
                      data-controls
                      aria-label="拖动调整控制点，双击删除"
                      cx={wp.x}
                      cy={wp.y}
                      r="5.5"
                      onPointerDown={(e) => startWaypointDrag(e, item, idx)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        deleteWaypoint(item, idx);
                      }}
                    >
                      <title>拖动调整曲线，双击删除控制点</title>
                    </circle>
                  ))
                ) : (
                  <>
                    <circle
                      className="route-touch-target"
                      data-controls
                      cx={mid.x}
                      cy={mid.y}
                      r="0"
                      onPointerDown={onRoute}
                    />
                    <circle
                      className="route-handle"
                      aria-label="调整连线"
                      cx={mid.x}
                      cy={mid.y}
                      r="5"
                      onPointerDown={onRoute}
                    >
                      <title>拖动塑形，双击连线任意处新增控制点</title>
                    </circle>
                  </>
                ))}
              {edgeText && (
                <g className="edge-label-pill" data-controls onPointerDown={(e) => startLabelDrag(e, item)}>
                  <rect x={labelPos.x - pillW / 2} y={labelPos.y - 12} width={pillW} height="24" rx="12" />
                  <text x={labelPos.x} y={labelPos.y + 4} textAnchor="middle">
                    {edgeText}
                  </text>
                </g>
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
      {!readOnly && editingItem && (
        <EdgeInspector
          x={Math.max(
            12,
            Math.min((view.root.current?.clientWidth ?? 1200) - 260, editingItem.mid.x * v.zoom + v.x - 120),
          )}
          y={Math.max(56, editingItem.mid.y * v.zoom + v.y - 110)}
          reference={editingItem.edge.reference}
          defaultColor={referenceColor(referenceColorSlot(editingItem.edge.referenceIndex))}
          prefs={edgePrefs}
          onPrefsChange={updateEdgePrefs}
          onUpdate={(patch) => updateReference(editingItem.edge.to.id, editingItem.edge.reference.id, patch)}
          onClose={() => setEditingEdgeId(undefined)}
        />
      )}
      {anchors && (
        <svg className="edge-handles-layer" width="100%" height="100%">
          {measured.map(({ edge, from, to, toDir }) => {
            const { activeAnchor } = anchors;
            const targetId = edge.to.id;
            const referenceId = edge.reference.id;
            const active = activeAnchor?.targetId === targetId && activeAnchor.referenceId === referenceId;
            if (!active && !selected.has(targetId) && hovered !== edge.id) return null;
            const handle = (point: Point, dir: Point | EdgeDir, field: AnchorField, label: string) => {
              const normal = typeof dir === 'number' ? { x: dir, y: 0 } : dir;
              return (
                <circle
                  className="edge-anchor-handle"
                  aria-label={label}
                  data-controls
                  data-anchor={field}
                  data-reference-id={referenceId}
                  cx={point.x * v.zoom + v.x + normal.x * 16}
                  cy={point.y * v.zoom + v.y + normal.y * 16}
                  r="6"
                  stroke={referenceColor(referenceColorSlot(edge.referenceIndex))}
                  onPointerDown={(event) => anchors.startAnchor(event, targetId, referenceId, field)}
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
                {!edge.collapsedIds.length && handle(from, from.dir, 'fromAnchor', '调整连线起点')}
                {handle(to, toDir, 'toAnchor', '调整连线终点')}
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
  const size: Rect = { ...arrow.to, ...NODE_SIZES.M };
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
