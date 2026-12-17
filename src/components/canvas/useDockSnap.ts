import { useState } from 'react';
import { dockLayout, dockSide, SnapGesture } from '../../core/docking';
import { store } from '../../core/store';
import type { DockSide, Point, Rect } from '../../core/types';
import type { DockingView } from './useDockingView';

export function useDockSnap(view: DockingView) {
  const [side, setSide] = useState<DockSide>();
  const [floating, setFloating] = useState<{ side: DockSide; rect: Rect }>();
  const { canvas, size } = view;
  const target =
    side && dockLayout(canvas, size.width, size.height, { [side]: 'preview' }).rects.get('preview');

  const begin = (id: string, start: Point, header: Element | null): SnapGesture | undefined => {
    const { interaction, document } = store.get();
    const node = document.nodesById[id];
    if (
      interaction.readOnly ||
      interaction.selectedNodeIds.length !== 1 ||
      interaction.selectedNodeIds[0] !== id ||
      interaction.selectedInkIds.length ||
      node?.kind !== 'document'
    )
      return;
    const side = dockSide(view.view(), id);
    if (side && !header) return;
    return new SnapGesture(node, start, side, side ? header?.getBoundingClientRect() : undefined);
  };

  const update = (drag: SnapGesture, client: Point) =>
    drag.update(client, view.root.current!.getBoundingClientRect(), view.view().viewport.zoom);

  const move = (drag: SnapGesture, client: Point) => {
    const ghost = update(drag, client);
    setSide(drag.snapSide);
    if (ghost) setFloating(ghost);
  };

  const cancel = (drag?: SnapGesture) => {
    if (!drag?.cancel()) return false;
    setSide(undefined);
    return true;
  };

  const clear = () => {
    setSide(undefined);
    setFloating(undefined);
  };

  const finish = (drag: SnapGesture, client: Point) => {
    const ghost = update(drag, client);
    clear();
    if (store.get().interaction.readOnly) return true;
    if (drag.snapSide) {
      // 回到原侧时保留已有的阅读偏移和暂停状态。
      if (drag.snapSide !== drag.side) store.dock(canvas.id, drag.id, drag.snapSide);
      return true;
    }
    if (!ghost) return false;
    const { x, y, zoom } = view.view().viewport;
    const position = { x: (ghost.rect.x - x) / zoom, y: (ghost.rect.y - y) / zoom };
    store.dock(canvas.id, drag.id, undefined);
    store.canvas(
      canvas.id,
      (current) => ({
        ...current,
        nodes: current.nodes.map((node) => (node.id === drag.id ? { ...node, ...position } : node)),
      }),
      '移动文档',
    );
    return true;
  };

  return { begin, move, cancel, clear, finish, side, target, floating };
}
