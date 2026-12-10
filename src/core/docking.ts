import type { Canvas, GraphNode, Point, Rect } from './types';

export function normalizeDocking(nodes: GraphNode[]): GraphNode[] {
  const occupied = new Set<string>();
  let changed = false;
  const normalized = nodes.map((node) => {
    if (!node.dock) return node;
    if (
      !['left', 'right'].includes(node.dock) ||
      occupied.has(node.dock) ||
      node.archivedAt ||
      node.collapsed
    ) {
      changed = true;
      return { ...node, dock: undefined };
    }
    occupied.add(node.dock);
    return node;
  });
  return changed ? normalized : nodes;
}

/** Docking a source releases the previous source while retaining its floating rectangle. */
export function dockNode(canvas: Canvas, id: string, patch: Partial<GraphNode>): Canvas {
  return {
    ...canvas,
    nodes: canvas.nodes.map((node) =>
      node.id === id
        ? { ...node, ...patch }
        : patch.dock && node.dock === patch.dock
          ? { ...node, dock: undefined }
          : node,
    ),
  };
}

export function dockLayout(canvas: Canvas, width: number, height: number) {
  const nodes = canvas.nodes.filter((node) => node.dock && !node.archivedAt && !node.collapsed);
  const insets = { left: 0, right: 0, top: 0, bottom: 0 };
  const rects = new Map<string, Rect>();
  for (const side of ['left', 'right'] as const) {
    const node = nodes.find((item) => item.dock === side);
    if (!node) continue;
    const thickness = Math.min(width * 0.4, node.dockSize ?? 380);
    insets[side] = thickness;
    rects.set(node.id, { x: side === 'left' ? 0 : width - thickness, y: 0, width: thickness, height });
  }
  return { insets, rects };
}

/** Whole-document inputs do not bind; downstream branches inherit all selected-region roots. */
export function scrollBindings(canvas: Canvas): Map<string, Set<string>> {
  const nodes = new Map(canvas.nodes.map((node) => [node.id, node]));
  const bindings = new Map<string, Set<string>>();
  const visiting = new Set<string>();
  const walk = (node: GraphNode): Set<string> => {
    if (bindings.has(node.id)) return bindings.get(node.id)!;
    if (visiting.has(node.id)) return new Set();
    visiting.add(node.id);
    const roots = new Set<string>();
    if (!node.dock && !node.archivedAt) {
      for (const reference of node.references) {
        const source = nodes.get(reference.sourceId);
        if (!source || source.archivedAt) continue;
        if (source.dock && !source.collapsed) {
          if (reference.selection.kind !== 'whole') roots.add(source.id);
        } else {
          for (const id of walk(source)) roots.add(id);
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

export interface ReadingPosition {
  top: number;
  left: number;
}

/** Apply actual, clamped scroll distances in screen pixels, preserving graph coordinates on save. */
export function applyReadingScroll(
  canvas: Canvas,
  positions: Map<string, ReadingPosition>,
  pan: Point = { x: 0, y: 0 },
): Canvas {
  const bindings = scrollBindings(canvas);
  const deltas = new Map(
    canvas.nodes.map((node) => [
      node.id,
      (positions.get(node.id)?.top ?? node.scrollTop ?? 0) - (node.scrollTop ?? 0),
    ]),
  );
  return {
    ...canvas,
    viewport: { ...canvas.viewport, x: canvas.viewport.x + pan.x, y: canvas.viewport.y + pan.y },
    nodes: canvas.nodes.map((node) => {
      const position = positions.get(node.id);
      const roots = bindings.get(node.id)!;
      // Joint branches belong to the center; side scrolling never competes for their position.
      const dy = roots.size === 1 ? (-pan.y - (deltas.get([...roots][0]) ?? 0)) / canvas.viewport.zoom : 0;
      if (!position && !dy) return node;
      return {
        ...node,
        ...(position ? { scrollTop: position.top, scrollLeft: position.left } : {}),
        y: node.y + dy,
        references:
          dy && node.references.some((ref) => ref.route)
            ? node.references.map((ref) =>
                ref.route ? { ...ref, route: { ...ref.route, y: ref.route.y + dy } } : ref,
              )
            : node.references,
      };
    }),
  };
}
