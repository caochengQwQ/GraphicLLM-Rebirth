import { useLayoutEffect, useMemo, useState, type CSSProperties, type PointerEvent } from 'react';
import { displayOffset, dockSide } from '../../core/docking';
import { curve, edgeAnchor } from '../../core/geometry';
import type { VisibleEdge } from '../../core/graph';
import { referenceColor, referenceColorSlot, REFERENCE_COLOR_COUNT } from '../../core/references';
import { store } from '../../core/store';
import { NODE_SIZES, type ArrowState, type InputSource, type Point, type Rect } from '../../core/types';
import { findSurface, selectionRect } from '../../services/selection';
import type { DockingView } from './useDockingView';

type Anchor = Point & { clipped: boolean };
const arrowhead = 'M 0 0 L 9 4.5 L 0 9 L 2.2 4.5 Z';

const nodeElement = (view: DockingView, id: string) =>
  view.root.current?.querySelector<HTMLElement>(`.node-window[data-node-id="${CSS.escape(id)}"]`);

export function sourceAnchor(
  view: DockingView,
  source: InputSource,
  toward?: Point,
  referenceId?: string,
): Anchor | undefined {
  const element = nodeElement(view, source.sourceId);
  const rect = element?.getBoundingClientRect();
  if (!element || !rect) return;
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? rect;
  const side = dockSide(view.canvas.view, source.sourceId);
  const right = side ? side === 'left' : !toward || view.toClient(toward).x >= rect.x + rect.width / 2;
  const { selection } = source;
  const pageIndex = selection.pageIndex ?? view.canvas.view.nodes[source.sourceId]?.pageIndex ?? 0;
  const surface = findSurface(
    source.sourceId,
    element.querySelector('.pdf-scroll') ? pageIndex : undefined,
    selection.turnId,
    element,
  );
  const highlight = referenceId && surface?.querySelector(`[data-reference-id="${CSS.escape(referenceId)}"]`);
  const highlightRect = highlight ? highlight.getBoundingClientRect() : undefined;
  const selectionBox =
    selection.kind === 'whole'
      ? (surface?.closest('.pdf-page-frame') ?? (selection.turnId ? surface : null))?.getBoundingClientRect()
      : highlightRect?.width && highlightRect.height
        ? highlightRect
        : surface && selectionRect(surface, selection);
  const anchor = edgeAnchor(rect, body, selectionBox || body, right);
  return { ...view.toWorld(anchor), clipped: anchor.clipped };
}

function measureEdge(view: DockingView, edge: VisibleEdge) {
  const element = nodeElement(view, edge.to.id);
  const target = view.display.get(edge.to.id);
  if (!element || !target) return;
  const rect = element.getBoundingClientRect();
  const body = element.querySelector('.node-scroll,.pdf-scroll')?.getBoundingClientRect() ?? rect;
  const from = sourceAnchor(
    view,
    { sourceId: edge.from.id, selection: edge.reference.selection },
    { x: target.x + target.width / 2, y: target.y + target.height / 2 },
    edge.reference.id,
  );
  if (!from) return;
  const inlet = { ...body, y: body.y + 22 + Math.min(2, edge.referenceIndex) * 42, height: 0 };
  const to = view.toWorld(edgeAnchor(rect, body, inlet, from.x > target.x + target.width / 2));
  const offset = displayOffset(view.canvas.view, view.bindings, edge.to.id);
  const route = edge.reference.route && { ...edge.reference.route, y: edge.reference.route.y + offset };
  return {
    edge,
    from,
    to,
    route,
    mid: route ?? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
  };
}

export function EdgeLayer({
  view,
  edges,
  readOnly,
  selected,
  startRoute,
  onArchivedSource,
}: {
  view: DockingView;
  edges: VisibleEdge[];
  readOnly: boolean;
  selected: ReadonlySet<string>;
  startRoute: (event: PointerEvent, targetId: string, referenceId: string) => void;
  onArchivedSource: (id: string) => void;
}) {
  const { canvas } = view;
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
        {measured.map(({ edge, from, to, route, mid }) => {
          const slot = referenceColorSlot(edge.referenceIndex);
          const label = `已折叠 ${edge.collapsedIds.length} 个节点`;
          const onRoute = (event: PointerEvent) => startRoute(event, edge.to.id, edge.reference.id);
          return (
            <g
              key={edge.id}
              className={`reference-edge ${selected.has(edge.to.id) ? 'edge-selected' : ''}`}
              data-edge-id={edge.id}
              data-reference-id={edge.reference.id}
              style={
                {
                  '--reference-color': referenceColor(slot),
                  '--route-hit-radius': `${22 / v.zoom}px`,
                } as CSSProperties
              }
            >
              <path
                d={curve(from, to, route)}
                className={from.clipped ? 'edge-clipped' : undefined}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={from.clipped ? '5 5' : undefined}
                markerEnd={from.clipped ? undefined : `url(#reference-arrow-${slot})`}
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
                  <circle className="route-handle" cx={mid.x} cy={mid.y} r="5" onPointerDown={onRoute}>
                    <title>Adjust route</title>
                  </circle>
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
  const starts = arrow.sources.flatMap((source) => sourceAnchor(view, source, arrow.to) ?? []);
  const size: Rect = { ...arrow.to, ...NODE_SIZES.M };
  return (
    <svg
      className="gesture-layer"
      aria-hidden="true"
      style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`, transformOrigin: '0 0' }}
      width="1"
      height="1"
    >
      {starts.map((start, index) => (
        <path key={index} className="arrow-preview" d={curve(start, arrow.to)} markerEnd="url(#arrowhead)" />
      ))}
      {arrow.kind === 'placing' ? (
        <rect className="placement-ghost" {...size} rx="12" vectorEffect="non-scaling-stroke" />
      ) : (
        <circle cx={arrow.to.x} cy={arrow.to.y} r="5" fill="var(--accent-primary)" />
      )}
    </svg>
  );
}
