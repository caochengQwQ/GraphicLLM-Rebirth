import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { bounds, pathD, selectionToolbarPosition } from '../../core/geometry';
import { store } from '../../core/store';
import type { InputSource } from '../../core/types';
import { findSurface, visibleSelectionRects } from '../../services/selection';
import type { DockingView } from './useDockingView';
import type { CanvasSelection } from './useSelection';

export function SelectionOverlay({
  view,
  selection,
  drawing,
  startArrow,
  referenceQuestion,
}: {
  view: DockingView;
  selection?: InputSource;
  drawing: CanvasSelection['drawing'];
  startArrow: (event: PointerEvent, sources: InputSource[]) => void;
  referenceQuestion: (sources: InputSource[]) => void;
}) {
  const popover = useRef<HTMLDivElement>(null);
  const outline = useRef<SVGRectElement>(null);
  useLayoutEffect(() => {
    const element = popover.current;
    if (!element || !selection || !view.root.current) return;
    const refresh = () => {
      const surface = findSurface(
        selection.sourceId,
        selection.selection.pageIndex,
        selection.selection.turnId,
      );
      const stage = view.root.current?.getBoundingClientRect();
      if (!stage) return;
      const rects = surface ? visibleSelectionRects(surface, selection.selection) : [];
      const first = rects[0];
      const last = rects.reduce<(typeof rects)[number] | undefined>(
        (bottom, current) =>
          !bottom || current.y + current.height > bottom.y + bottom.height ? current : bottom,
        undefined,
      );
      const position =
        first && last && selectionToolbarPosition(first, last, element.getBoundingClientRect(), stage);
      element.style.visibility = position ? 'visible' : 'hidden';
      if (position) {
        element.style.left = `${position.x - stage.x}px`;
        element.style.top = `${position.y - stage.y}px`;
      }
      if (outline.current) {
        outline.current.style.visibility = rects.length ? 'visible' : 'hidden';
        if (rects.length) {
          const box = bounds(
            rects.flatMap((rect) => [rect, { x: rect.x + rect.width, y: rect.y + rect.height }]),
          );
          const point = view.toWorld(box);
          const zoom = view.view().viewport.zoom;
          outline.current.setAttribute('x', String(point.x));
          outline.current.setAttribute('y', String(point.y));
          outline.current.setAttribute('width', String(box.width / zoom));
          outline.current.setAttribute('height', String(box.height / zoom));
        }
      }
    };
    refresh();
    const observer = new ResizeObserver(refresh);
    observer.observe(element);
    return () => observer.disconnect();
  }, [selection, view.display, view.revision, view.size]);

  const v = view.canvas.view.viewport;
  return (
    <>
      {selection && selection.selection.kind !== 'whole' && (
        <div ref={popover} className="selection-popover" data-controls>
          <span>
            {selection.selection.kind === 'text' ? '文字片段' : '区域选区'}
            <small>{selection.selection.quote ? `${selection.selection.quote.length} 字` : '图像'}</small>
          </span>
          <button
            style={{ fontSize: 12 }}
            onPointerDown={(event) => startArrow(event, [selection])}
            onClick={(event) => {
              if (event.detail === 0) referenceQuestion([selection]);
            }}
          >
            <ArrowUpRight size={17} />
            引出提问
          </button>
          <button
            aria-label="取消"
            onClick={() => {
              store.interact({ activeSelection: undefined });
              window.getSelection()?.removeAllRanges();
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}
      <svg
        className="gesture-layer"
        style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`, transformOrigin: '0 0' }}
        width="1"
        height="1"
      >
        {selection && selection.selection.kind !== 'text' && selection.selection.kind !== 'whole' && (
          <rect ref={outline} className="source-selection-outline" vectorEffect="non-scaling-stroke" />
        )}
        {drawing &&
          drawing.points.length > 1 &&
          (drawing.shape === 'rect' ? (
            <rect className="marquee" {...bounds(drawing.points)} />
          ) : (
            <path className="lasso-preview" d={pathD(drawing.points)} />
          ))}
      </svg>
    </>
  );
}
