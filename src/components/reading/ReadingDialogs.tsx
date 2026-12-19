import { useEffect, useState, type CSSProperties } from 'react';
import { MessageCircle } from 'lucide-react';
import { groupReadingTags, nearestPinnedAnchor, partitionEdgeCapsules } from '../../core/reading';
import type { Point, ReadingViewState } from '../../core/types';
import { readingColor, type Anchor } from './ReadingPaper';
import { ReadingPopover, type DialogOptions } from './ReadingPopover';
import type { ReadingViewport } from './useReadingViewport';
import type { readingActions } from './readingActions';

type Direction = 'above' | 'below';
export function ReadingDialogs({
  anchors,
  reading,
  view,
  actions,
  focus,
  dropPosition,
  onHover,
  ...options
}: DialogOptions & {
  anchors: Anchor[];
  reading: ReadingViewState;
  view: ReadingViewport;
  actions: ReturnType<typeof readingActions>;
  focus?: string;
  dropPosition?: { id: string; point: Point };
  onHover: (id?: string) => void;
}) {
  const { pins, open, popoverSide = 'right' } = reading;
  const tagX = popoverSide === 'left' ? view.x : view.x + view.pageWidth;
  const { top, height, zoom, jump } = view;
  const bottom = top + height;
  const [activeId, setActiveId] = useState<string>();
  const items = anchors.map((anchor) => ({
    ...anchor,
    anchorY: view.pageInset + anchor.y * zoom,
    colorIndex: pins[anchor.dialogId],
  }));
  const byId = new Map(items.map((item) => [item.dialogId, item]));
  const edges = partitionEdgeCapsules(
    items.filter((item) => item.colorIndex !== undefined),
    top,
    bottom,
  );
  const visible = items.filter((item) => item.anchorY >= top && item.anchorY <= bottom);
  const visibleGroups = groupReadingTags(visible);
  const groupKeyById = new Map<string, string>();
  for (const group of visibleGroups) {
    const key = `group:${group.items[0].dialogId}`;
    for (const item of group.items) groupKeyById.set(item.dialogId, key);
  }
  const edgeOf = (y: number) => (y < top ? 'above' : y > bottom ? 'below' : undefined);
  const offsetById = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const id of open) {
    if (reading.free[id]) continue;
    const item = byId.get(id);
    if (!item) continue;
    const edge = edgeOf(item.anchorY);
    if (edge && item.colorIndex === undefined) continue;
    const bucket = edge ? `edge:${edge}` : (groupKeyById.get(id) ?? `self:${id}`);
    const count = counts.get(bucket) ?? 0;
    offsetById.set(id, count);
    counts.set(bucket, count + 1);
  }
  useEffect(() => {
    if (!view.ready || reading.zoom !== zoom || Math.abs((view.scroll.current?.scrollTop ?? 0) - top) > 1)
      return;
    const hidden = items.filter(
      (item) => item.colorIndex === undefined && open.includes(item.dialogId) && edgeOf(item.anchorY),
    );
    if (hidden.length) actions.close(hidden.map((item) => item.dialogId));
  }, [anchors, open, pins, top, height, zoom, reading.zoom]);

  const capsule = (group: { dialogId: string; anchorY: number }[], y: number, direction?: Direction) => {
    if (!group.length) return null;
    const arrow = direction === 'above' ? '跳回上方最近的固定原文' : '跳到下方最近的固定原文';
    return (
      <div
        key={direction ?? group[0].dialogId}
        className="reading-capsule"
        data-edge={direction}
        style={
          {
            '--tag-x': tagX + 'px',
            '--count': group.length + Number(!!direction),
            top: direction ? undefined : y - top,
          } as CSSProperties
        }
      >
        {direction && (
          <button
            aria-label={arrow}
            title={arrow}
            style={group.length === 1 ? readingColor(pins[group[0].dialogId]) : undefined}
            onClick={() => {
              const nearest = nearestPinnedAnchor(group, direction, top, bottom);
              if (nearest) jump(nearest.anchorY);
            }}
          >
            {direction === 'above' ? '↑' : '↓'}
          </button>
        )}
        {group.map(({ dialogId: id }) => {
          const item = byId.get(id);
          return (
            item && (
              <button
                key={id}
                aria-label={item.title}
                title={item.title}
                aria-expanded={open.includes(id)}
                data-reading-tag={id}
                data-pinned={item.colorIndex !== undefined}
                style={readingColor(item.colorIndex)}
                onMouseEnter={() => onHover(id)}
                onMouseLeave={() => onHover()}
                onClick={() => actions.toggle(id)}
              >
                <MessageCircle size={16} />
              </button>
            )
          );
        })}
      </div>
    );
  };
  return (
    <>
      {visibleGroups.map((group) => capsule(group.items, group.y))}
      {capsule(edges.above, 0, 'above')}
      {capsule(edges.below, 0, 'below')}
      {open.map((id) => {
        const item = byId.get(id);
        if (!item) return null;
        const edge = edgeOf(item.anchorY);
        if (edge && item.colorIndex === undefined) return null;
        return (
          <ReadingPopover
            key={id}
            {...options}
            anchor={item}
            color={item.colorIndex}
            side={popoverSide}
            free={
              reading.free[id] ?? (dropPosition?.id === id && focus === id ? dropPosition.point : undefined)
            }
            edge={edge}
            offsetIndex={offsetById.get(id) ?? 0}
            active={activeId === id || (!activeId && focus === id)}
            focus={focus === id}
            onActivate={() => setActiveId(id)}
            onJump={() => jump(item.anchorY)}
            onClose={() => {
              onHover();
              actions.close([id]);
            }}
            onPin={(point) => actions.pin(id, point)}
            onHover={onHover}
          />
        );
      })}
    </>
  );
}
