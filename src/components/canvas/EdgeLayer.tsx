import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { displayOffset, dockSide } from '../../core/docking';
import {
  autoDetourRoute,
  chooseEdgeSides,
  curve,
  curveMidpoint,
  edgeAnchor,
  edgePortPoint,
  edgeSideNormal,
  type EdgeDir,
} from '../../core/geometry';
import type { VisibleEdge } from '../../core/graph';
import { referenceColor, referenceColorSlot, REFERENCE_COLOR_COUNT } from '../../core/references';
import { store } from '../../core/store';
import { NODE_SIZES, type ArrowState, type InputSource, type Point, type Rect } from '../../core/types';
import { findSurface, selectionRect } from '../../services/selection';
import type { DockingView } from './useDockingView';
import type { AnchorField } from './useLayoutDrag';
import type { PointerRouter } from './usePointerRouter';
import './edgeAnchors.css';

type Anchor = Point & { clipped: boolean; dir: EdgeDir };
const arrowhead = 'M 0 0 L 9 4.5 L 0 9 L 2.2 4.5 Z';

const nodeElement = (view: DockingView, id: string) =>
  view.root.current?.querySelector<HTMLElement>(`.node-window[data-node-id="${CSS.escape(id)}"]`);

export function sourceAnchor(
  view: DockingView,
  source: InputSource,
  toward?: Point,
  referenceId?: string,
  forcedRight?: boolean,
): Anchor | undefined {
  const element = nodeElement(view, source.sourceId);
  const rect = element?.getBoundingClientRect();
  if (!element || !rect) return;
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? rect;
  const side = dockSide(view.canvas.view, source.sourceId);
  const right =
    forcedRight ?? (side ? side === 'left' : !toward || view.toClient(toward).x >= rect.x + rect.width / 2);
  const { selection } = source;
  const isPdf = Boolean(element.querySelector('.pdf-scroll'));
  const pageIndex = selection.pageIndex ?? view.canvas.view.nodes[source.sourceId]?.pageIndex ?? 0;
  const surface = findSurface(source.sourceId, isPdf ? pageIndex : undefined, selection.turnId, element);
  const highlight = referenceId && surface?.querySelector(`[data-reference-id="${CSS.escape(referenceId)}"]`);
  const highlightRect = highlight ? highlight.getBoundingClientRect() : undefined;
  const selectionBox =
    selection.kind === 'whole'
      ? isPdf
        ? selection.pageIndex !== undefined
          ? surface?.closest('.pdf-page-frame')?.getBoundingClientRect()
          : rect
        : selection.turnId
          ? surface?.getBoundingClientRect()
          : rect
      : highlightRect?.width && highlightRect.height
        ? highlightRect
        : surface && selectionRect(surface, selection);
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
  const from = fromPort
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
  const manualRoute = edge.reference.route && { ...edge.reference.route, y: edge.reference.route.y + offset };
  const fromWorldTL = view.toWorld({ x: fromRect.left, y: fromRect.top });
  const fromWorldBR = view.toWorld({ x: fromRect.right, y: fromRect.bottom });
  const toWorldTL = view.toWorld({ x: rect.left, y: rect.top });
  const toWorldBR = view.toWorld({ x: rect.right, y: rect.bottom });
  const autoRoute =
    !manualRoute && (fromPort || toPort)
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
  const route = manualRoute ?? autoRoute;
  return {
    edge,
    from,
    to,
    toDir,
    route,
    mid: route ?? curveMidpoint(from, to, from.dir, toDir),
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
  const v = canvas.view.viewport;
  return (
    <>
      <svg
        className="edges-layer"
        style={{
          transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`,
          transformOrigin: '0 0',
          zIndex: 0,
        }}
        width="1"
        height="1"
      >
        <defs>
          {Array.from({ length: REFERENCE_COLOR_COUNT }, (_, index) => {
            const slot = referenceColorSlot(index);
            return <EdgeMarker key={slot} id={`reference-arrow-${slot}`} color={referenceColor(slot)} />;
          })}
          <EdgeMarker id="arrowhead" color="var(--accent-primary)" />
        </defs>
        {measured.map(({ edge, from, to, toDir, route, mid }) => {
          const slot = referenceColorSlot(edge.referenceIndex);
          const label = `已折叠 ${edge.collapsedIds.length} 个节点`;
          const onRoute = (event: PointerEvent) => startRoute(event, edge.to.id, edge.reference.id);
          return (
            <g
              key={edge.id}
              className={`reference-edge ${selected.has(edge.to.id) ? 'edge-selected' : ''}`}
              data-edge-id={edge.id}
              {...(anchors && hover(edge.id))}
              data-reference-id={edge.reference.id}
              style={
                {
                  '--reference-color': referenceColor(slot),
                  '--route-hit-radius': `${22 / v.zoom}px`,
                } as CSSProperties
              }
            >
              <path
                d={curve(from, to, route, from.dir, toDir)}
                className={from.clipped ? 'edge-clipped' : undefined}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={from.clipped ? '5 5' : undefined}
                markerEnd={`url(#reference-arrow-${slot})`}
              />
              {!readOnly && (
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
                  />
                </>
              )}
              {!readOnly && edge.collapsedIds.length > 0 && (
                <g
                  className="collapsed-marker"
                  role="button"
                  tabIndex={0}
                  aria-label={label}
                  onClick={() => expand(edge.collapsedIds)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') expand(edge.collapsedIds);
                  }}
                >
                  <rect x={mid.x - 60} y={mid.y - 14} width="120" height="28" rx="9999" />
                  <text x={mid.x} y={mid.y + 4} textAnchor="middle">
                    {label}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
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
