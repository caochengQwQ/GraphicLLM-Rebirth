import { useEffect, useState } from 'react';
import type { InkStroke, InputSource, Point } from '../../core/types';
import { persistSelectionSources, selectedTextSource } from '../../services/selection';
import type { ReadingViewport } from './useReadingViewport';

export function ReadingSelection({
  view,
  docId,
  ink,
  onAsk,
  onError,
}: {
  view: ReadingViewport;
  docId: string;
  ink: InkStroke[];
  onAsk: (source: InputSource, y: number) => void;
  onError: (message: string) => void;
}) {
  const [end, setEnd] = useState<Point & { anchorY: number }>();
  const { scroll, paper, zoom } = view;
  useEffect(() => {
    const sheet = paper.current;
    if (!sheet) return;
    const update = () => {
      const selection = window.getSelection();
      const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : undefined;
      const start = range?.startContainer;
      const surface = (start instanceof Element ? start : start?.parentElement)?.closest(
        '[data-source-surface]',
      );
      if (
        !range ||
        !surface ||
        !sheet.contains(surface) ||
        !surface.contains(range.endContainer) ||
        !selection?.toString().trim()
      ) {
        setEnd(undefined);
        return;
      }
      const rect = [...range.getClientRects()].filter((r) => r.width && r.height).at(-1);
      const base = sheet.getBoundingClientRect();
      setEnd(
        rect
          ? {
              x: (rect.right - base.left) / zoom,
              y: (rect.bottom - base.top) / zoom,
              anchorY: (rect.y + rect.height / 2 - base.y) / zoom,
            }
          : undefined,
      );
    };
    update();
    document.addEventListener('selectionchange', update);
    sheet.addEventListener('scroll', update, true);
    return () => {
      document.removeEventListener('selectionchange', update);
      sheet.removeEventListener('scroll', update, true);
    };
  }, [paper, zoom]);
  if (!end) return null;
  const y = view.pageTop + end.y * zoom;
  if (y < 0 || y > view.height) return null;
  const ask = () => {
    const source = selectedTextSource(ink);
    if (source?.sourceId !== docId) return;
    const commit = (input: InputSource) => {
      if (!scroll.current) return;
      window.getSelection()?.removeAllRanges();
      setEnd(undefined);
      onAsk(input, end.anchorY / view.paperHeight);
    };
    if (source.selection.pageIndex === undefined) commit(source);
    else
      void persistSelectionSources([source]).then(
        ([saved]) => commit(saved),
        (error: Error) => onError(error.message),
      );
  };
  return (
    <button
      className="reading-ask primary-button"
      style={{
        left: Math.max(56, Math.min(view.width - 56, view.x + end.x * zoom)),
        top: Math.min(y + 8, view.height - 52),
      }}
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={ask}
    >
      引出提问
    </button>
  );
}
