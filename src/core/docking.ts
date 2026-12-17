import { distance } from './geometry';
import {
  defaultNodeView,
  type Canvas,
  type CanvasViewState,
  type DockSide,
  type GraphNode,
  type Point,
  type Rect,
} from './types';

export const dockSides = ['left', 'right'] as const;
export const dockSide = (view: CanvasViewState, id: string): DockSide | undefined =>
  dockSides.find((side) => view.dock[side] === id);

type StageBounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

export function snapSideAt(client: Point, stage: StageBounds): DockSide | undefined {
  if (client.y < stage.top || client.y > stage.bottom) return;
  if (client.x - stage.left <= 28) return 'left';
  if (stage.right - client.x <= 28) return 'right';
}

export class SnapGesture {
  snapSide?: DockSide;
  suppressedSide?: DockSide;
  private detached = false;
  private origin?: { width: number; height: number; ratio: number; offsetY: number };
  readonly id: string;

  constructor(
    node: Pick<GraphNode, 'id' | 'width' | 'height'>,
    private start: Point,
    readonly side?: DockSide,
    header?: Pick<DOMRect, 'left' | 'top' | 'width'>,
  ) {
    this.id = node.id;
    if (side && header) {
      this.origin = {
        width: node.width,
        height: node.height,
        ratio: Math.min(0.9, Math.max(0.1, (start.x - header.left) / header.width)),
        offsetY: start.y - header.top,
      };
    }
  }

  // 同步更新，保证同一帧内的取消和松手都能读到最新落点。
  update(client: Point, stage: StageBounds, zoom: number) {
    const travel = distance(this.start, client);
    if (this.origin && travel > 12) this.detached = true;
    const active = this.origin ? this.detached : travel > 3;
    const edge = snapSideAt(client, stage);
    if (edge !== this.suppressedSide) this.suppressedSide = undefined;
    this.snapSide = active && !this.suppressedSide ? edge : undefined;
    if (!this.detached || !this.origin || !this.side) return;
    const width = this.origin.width * zoom;
    return {
      side: this.side,
      rect: {
        x: client.x - stage.left - width * this.origin.ratio,
        y: client.y - stage.top - this.origin.offsetY,
        width,
        height: this.origin.height * zoom,
      },
    };
  }

  cancel() {
    if (!this.snapSide) return false;
    this.suppressedSide = this.snapSide;
    this.snapSide = undefined;
    return true;
  }
}

export function dockLayout(canvas: Canvas, width: number, height: number, dock = canvas.view.dock) {
  const insets = { left: 0, right: 0, top: 0, bottom: 0 };
  const rects = new Map<string, Rect>();
  for (const side of dockSides) {
    const id = dock[side];
    if (!id) continue;
    const thickness = Math.min(width * 0.7, canvas.view.dockSize[side]);
    insets[side] = thickness;
    rects.set(id, { x: side === 'left' ? 0 : width - thickness, y: 0, width: thickness, height });
  }
  return { insets, rects };
}

export function scrollBindings(canvas: Canvas): Map<string, Set<DockSide>> {
  const nodes = new Map(canvas.nodes.map((node) => [node.id, node]));
  const bindings = new Map<string, Set<DockSide>>();
  const visiting = new Set<string>();
  const walk = (node: GraphNode): Set<DockSide> => {
    const existing = bindings.get(node.id);
    if (existing) return existing;
    if (visiting.has(node.id)) throw new Error('引用关系存在循环。');
    visiting.add(node.id);
    const roots = new Set<DockSide>();
    if (!dockSide(canvas.view, node.id) && !node.archivedAt) {
      for (const reference of node.references) {
        const source = nodes.get(reference.sourceId);
        if (!source || source.archivedAt) continue;
        const side = dockSide(canvas.view, source.id);
        if (side) {
          if (reference.selection.kind !== 'whole') roots.add(side);
        } else {
          for (const root of walk(source)) roots.add(root);
        }
      }
    }
    visiting.delete(node.id);
    bindings.set(node.id, roots);
    return roots;
  };
  canvas.nodes.forEach(walk);
  return bindings;
}

export function boundSide(bindings: ReturnType<typeof scrollBindings>, nodeId: string) {
  const sides = bindings.get(nodeId);
  return sides?.size === 1 ? [...sides][0] : undefined;
}

export function displayOffset(
  view: CanvasViewState,
  bindings: ReturnType<typeof scrollBindings>,
  nodeId: string,
) {
  const side = boundSide(bindings, nodeId);
  return side ? view.dockOffsets[side] - (view.dockBaselines[nodeId] ?? 0) : 0;
}

export function displayRect(
  node: GraphNode,
  view: CanvasViewState,
  bindings: ReturnType<typeof scrollBindings>,
  docked?: Rect,
): Rect {
  if (docked) {
    const { x, y, zoom } = view.viewport;
    return {
      x: (docked.x - x) / zoom,
      y: (docked.y - y) / zoom,
      width: docked.width / zoom,
      height: docked.height / zoom,
    };
  }
  return {
    x: node.x,
    y: node.y + displayOffset(view, bindings, node.id),
    width: node.width,
    height: node.height,
  };
}

export function canonicalY(screenTop: number, view: CanvasViewState, offset: number) {
  return (screenTop - view.viewport.y) / view.viewport.zoom - offset;
}

export function updateDockBindings(before: Canvas, after: Canvas): CanvasViewState {
  const previous = scrollBindings(before);
  const next = scrollBindings(after);
  const view = after.view;
  const baselines: CanvasViewState['dockBaselines'] = {};
  for (const node of after.nodes) {
    const side = boundSide(next, node.id);
    if (!side) continue;
    baselines[node.id] =
      boundSide(previous, node.id) === side && before.view.dock[side] === view.dock[side]
        ? (view.dockBaselines[node.id] ?? view.dockOffsets[side])
        : view.dockOffsets[side];
  }
  if (
    Object.keys(baselines).length === Object.keys(view.dockBaselines).length &&
    Object.entries(baselines).every(([id, baseline]) => view.dockBaselines[id] === baseline)
  )
    return view;
  return { ...view, dockBaselines: baselines };
}

export function setDock(view: CanvasViewState, id: string, side?: DockSide) {
  const dock = { ...view.dock };
  const dockOffsets = { ...view.dockOffsets };
  const dockFollowPaused = { ...view.dockFollowPaused };
  for (const key of dockSides) {
    if (dock[key] === id || key === side) {
      delete dock[key];
      dockOffsets[key] = 0;
      dockFollowPaused[key] = false;
    }
  }
  if (side) dock[side] = id;
  return { ...view, dock, dockOffsets, dockFollowPaused };
}

export function panViewport(view: CanvasViewState, pan: Point): CanvasViewState {
  const { x, y, zoom } = view.viewport;
  return { ...view, viewport: { x: x + pan.x, y: y + pan.y, zoom } };
}

export interface ReadingPosition {
  top: number;
  left: number;
}

export function applyReadingScroll(
  view: CanvasViewState,
  positions: Map<string, ReadingPosition>,
): CanvasViewState {
  const nodes = { ...view.nodes };
  const dockOffsets = { ...view.dockOffsets };
  for (const [id, position] of positions) {
    nodes[id] = { ...(nodes[id] ?? defaultNodeView), scrollTop: position.top, scrollLeft: position.left };
  }
  for (const side of dockSides) {
    const id = view.dock[side];
    if (!id || view.dockFollowPaused[side]) continue;
    const previous = view.nodes[id]?.scrollTop ?? 0;
    const delta = (positions.get(id)?.top ?? previous) - previous;
    dockOffsets[side] -= delta / view.viewport.zoom;
  }
  return { ...view, nodes, dockOffsets };
}
