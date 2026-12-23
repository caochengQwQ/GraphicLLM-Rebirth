import { useState } from 'react';
import { bounds, contains, distance, inPolygon } from '../../core/geometry';
import { inkGeometry, segments, selectInk } from '../../core/ink';
import type { RegionShape } from '../../core/selection';
import { store } from '../../core/store';
import type { Point } from '../../core/types';
import { regionSource, selectedTextSource } from '../../services/selection';
import type { DockingView } from './useDockingView';

export type RegionGesture = { kind: 'selection'; points: Point[]; shape: RegionShape; surface?: HTMLElement };

export function useSelection(view: DockingView, onFocus: (id?: string) => void) {
  const [lasso, setLasso] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [drawing, setDrawing] = useState<Pick<RegionGesture, 'points' | 'shape'>>();

  const clear = () => {
    store.interact({ activeSelection: undefined, selectedNodeIds: [], selectedInkIds: [] });
    window.getSelection()?.removeAllRanges();
  };

  const native = () => {
    const source = selectedTextSource(view.canvas.ink);
    if (!source) return;
    store.interact({ activeSelection: source, selectedNodeIds: [], selectedInkIds: [] });
    onFocus(undefined);
  };

  const startRegion = (client: Point, surface?: HTMLElement): RegionGesture => {
    const point = view.toWorld(client);
    clear();
    onFocus(undefined);
    if (!surface) view.root.current?.focus({ preventScroll: true });
    return { kind: 'selection', points: [point], shape: lasso ? 'lasso' : 'rect', surface };
  };

  const finishRegion = (
    points: Point[],
    shape: RegionShape,
    surface?: HTMLElement,
    clientPoints?: Point[],
    excludeInkId?: string,
  ) => {
    if (points.length < 2 || (points.length === 2 && distance(points[0], points[1]) < 2)) return;
    const ink = excludeInkId ? view.canvas.ink.filter((s) => s.id !== excludeInkId) : view.canvas.ink;
    if (surface) {
      const source = regionSource(surface, clientPoints ?? points.map(view.toClient), shape, ink);
      if (!source) return;
      window.getSelection()?.removeAllRanges();
      store.interact({ activeSelection: source, selectedNodeIds: [], selectedInkIds: [] });
      return true;
    }
    const area = bounds(points);
    const selectedNodeIds = view.canvas.nodes.flatMap((node) => {
      const rect = view.display.get(node.id);
      if (!rect || node.archivedAt || node.collapsed) return [];
      const { x, y, width, height } = rect;
      const corners = [rect, { x: x + width, y }, { x, y: y + height }, { x: x + width, y: y + height }];
      const includes =
        shape === 'rect'
          ? (point: Point) => contains(area, point)
          : (point: Point) => inPolygon(point, points);
      return corners.every(includes) ? [node.id] : [];
    });
    const geometry = inkGeometry(view.root.current!, view.canvas);
    const selectedInkIds = ink
      .filter((stroke) => selectInk(segments(stroke, geometry), points, shape))
      .map((stroke) => stroke.id);
    store.interact({ activeSelection: undefined, selectedNodeIds, selectedInkIds });
    view.root.current?.focus({ preventScroll: true });
    return selectedNodeIds.length > 0 || selectedInkIds.length > 0;
  };

  const selectWindow = (id: string, shift: boolean, keepGroup: boolean) => {
    const { selectedNodeIds, selectedInkIds } = store.get().interaction;
    const alreadySelected = selectedNodeIds.includes(id);
    window.getSelection()?.removeAllRanges();
    onFocus(undefined);
    view.root.current?.focus({ preventScroll: true });
    store.interact({
      activeSelection: undefined,
      selectedNodeIds: shift
        ? alreadySelected
          ? selectedNodeIds.filter((value) => value !== id)
          : [...selectedNodeIds, id]
        : keepGroup && alreadySelected
          ? selectedNodeIds
          : [id],
      selectedInkIds: shift || (keepGroup && alreadySelected) ? selectedInkIds : [],
    });
  };

  const changeLasso = (enabled: boolean) => {
    setLasso(enabled);
    clear();
  };

  return {
    lasso,
    changeLasso,
    menuOpen,
    setMenuOpen,
    drawing,
    setDrawing,
    clear,
    native,
    startRegion,
    finishRegion,
    selectWindow,
  };
}

export type CanvasSelection = ReturnType<typeof useSelection>;
