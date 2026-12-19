import type { GraphNode, Point, ReadingViewState } from './types';

export const READING_PAGE_WIDTH = 680;
export const READING_GUTTER = 72;
export const READING_ZOOM_MIN = 0.5;
export const READING_ZOOM_MAX = 2.4;
export const READING_FIT_MAX = 1.25;
export const READING_PIN_COLORS = 6;
export const READING_GROUP_GAP = 30;
export const READING_POPOVER_WIDTH = 340;
export const READING_POPOVER_MARGIN = 12;

export function defaultReadingView(nodeId: string): ReadingViewState {
  return { nodeId, popoverSide: 'right', zoom: 1, fit: true, scrollTop: 0, pins: {}, open: [], free: {} };
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function computeFitZoom(containerWidth: number) {
  return clamp((containerWidth - READING_GUTTER) / READING_PAGE_WIDTH, READING_ZOOM_MIN, READING_FIT_MAX);
}

export function isHorizontalLocked(containerWidth: number, zoom: number, fit: boolean) {
  return fit || READING_PAGE_WIDTH * zoom + READING_GUTTER <= containerWidth;
}

export function clampReadingZoom(zoom: number) {
  return clamp(zoom, READING_ZOOM_MIN, READING_ZOOM_MAX);
}

export function allocatePinColor(pins: Record<string, number>, dialogId: string): number {
  if (Object.hasOwn(pins, dialogId)) return pins[dialogId];
  const used = new Set(Object.values(pins));
  for (let index = 0; index < READING_PIN_COLORS; index++) {
    if (!used.has(index)) return index;
  }
  return 0;
}

export function pinColorToken(index: number) {
  const token = `--ref-${index + 1}`;
  return { stroke: `var(${token})`, bg: `var(${token}-bg)` };
}

type ReadingAnchor = { dialogId: string; anchorY: number };
type PinnedAnchor = ReadingAnchor & { colorIndex: number };

export function groupReadingTags<T extends ReadingAnchor>(items: T[], gap = READING_GROUP_GAP) {
  const groups: { y: number; items: T[] }[] = [];
  for (const item of [...items].sort((a, b) => a.anchorY - b.anchorY)) {
    const last = groups.at(-1);
    if (last && item.anchorY - last.y < gap) last.items.push(item);
    else groups.push({ y: item.anchorY, items: [item] });
  }
  return groups;
}

export function partitionEdgeCapsules(pinned: PinnedAnchor[], viewportTop: number, viewportBottom: number) {
  const above: PinnedAnchor[] = [];
  const visible: PinnedAnchor[] = [];
  const below: PinnedAnchor[] = [];
  for (const item of pinned) {
    if (item.anchorY < viewportTop) above.push(item);
    else if (item.anchorY > viewportBottom) below.push(item);
    else visible.push(item);
  }
  return { above, visible, below };
}

export function nearestPinnedAnchor<T extends ReadingAnchor>(
  items: T[],
  direction: 'above' | 'below',
  viewportTop: number,
  viewportBottom: number,
) {
  let nearest: T | undefined;
  let distance = Infinity;
  for (const item of items) {
    const delta = direction === 'above' ? viewportTop - item.anchorY : item.anchorY - viewportBottom;
    if (delta > 0 && delta < distance) {
      nearest = item;
      distance = delta;
    }
  }
  return nearest;
}

export function placeReadingPopover(input: {
  tagRect: { left: number; right: number; top: number; height?: number };
  viewport: { width: number; height: number; topInset: number };
  popoverSize: { width: number; height: number };
  jumpButtonHeight?: number;
  side?: ReadingViewState['popoverSide'];
  free?: Point;
  offsetIndex?: number;
  edge?: 'above' | 'below';
}): Point {
  const { tagRect, viewport, popoverSize, side = 'right', free, offsetIndex = 0, edge } = input;
  const maxX = Math.max(READING_POPOVER_MARGIN, viewport.width - popoverSize.width - READING_POPOVER_MARGIN);
  const minY = viewport.topInset + 8;
  const maxY = Math.max(minY, viewport.height - popoverSize.height);
  const targetX = side === 'right' ? tagRect.right + 10 : tagRect.left - popoverSize.width - 10;
  const baseX = clamp(free?.x ?? targetX, READING_POPOVER_MARGIN, maxX);
  let targetY = tagRect.top - 10;
  if (!free && tagRect.height && baseX < tagRect.right && baseX + popoverSize.width > tagRect.left) {
    // 正文标签进出视口时，浮窗的上沿应与边缘状态衔接。
    // 预留边缘书签及跳回按钮的空间，避免按钮消失时浮窗先向下跳一帧。
    const gap = 8;
    const first = minY + tagRect.height + gap;
    const last = maxY - tagRect.height - 2 * gap - (input.jumpButtonHeight ?? 0);
    const below = tagRect.top + tagRect.height + gap;
    if (edge === 'below') targetY = tagRect.top - popoverSize.height - gap;
    else if (edge === 'above') targetY = below;
    else targetY = clamp(below, Math.min(first, last), last);
  } else if (!free && !edge && tagRect.height) {
    // 宽屏时浮窗在标签旁，只需要保留跳回按钮的高度。
    targetY = Math.min(targetY, maxY - (input.jumpButtonHeight ?? 0));
  }
  const baseY = clamp(free?.y ?? targetY, minY, maxY);
  if (free || offsetIndex <= 0) return { x: baseX, y: baseY };
  const dx = (side === 'right' ? -24 : 24) * offsetIndex;
  const dy = (edge === 'below' ? -32 : 32) * offsetIndex;
  return {
    x: clamp(baseX + dx, READING_POPOVER_MARGIN, maxX),
    y: clamp(baseY + dy, minY, maxY),
  };
}

export function readingDialogsForDocument(nodes: GraphNode[], docId: string) {
  const document = nodes.find((node) => node.id === docId && node.kind === 'document');
  if (!document) return [];
  return nodes.flatMap((dialog) => {
    if (dialog.kind !== 'dialog' || dialog.archivedAt || dialog.canvasId !== document.canvasId) return [];
    const reference = dialog.references.find((ref) => ref.sourceId === docId);
    return reference ? [{ dialog, reference }] : [];
  });
}
