import { useLayoutEffect, useRef, useState } from 'react';
import type { Rect, SourceSelection } from '../../core/types';
import type { ReferenceHighlight } from '../../core/references';
import { selectionRect } from '../../services/selection';
import { Markdown } from '../Markdown';
import { ReferenceHighlights } from '../ReferenceHighlights';

export function NodeMaterial({
  nodeId,
  inkSource,
  turnId,
  text,
  plainText,
  children,
  highlights,
  selection,
  opacity,
}: {
  nodeId?: string;
  inkSource?: string;
  turnId?: string;
  text: string;
  plainText?: boolean;
  children?: React.ReactNode;
  highlights: ReferenceHighlight[];
  selection?: SourceSelection;
  opacity: number;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<Rect>();
  useLayoutEffect(() => {
    const element = surface.current;
    if (!element || !selection || selection.kind === 'whole') {
      setHighlight(undefined);
      return;
    }
    const refresh = () => {
      const box = selectionRect(element, selection);
      const parent = element.getBoundingClientRect();
      const zoom = parent.width / element.offsetWidth;
      setHighlight(
        box
          ? {
              x: (box.x - parent.x) / zoom,
              y: (box.y - parent.y) / zoom,
              width: box.width / zoom,
              height: box.height / zoom,
            }
          : undefined,
      );
    };
    refresh();
    const observer = new ResizeObserver(refresh);
    observer.observe(element);
    return () => observer.disconnect();
  }, [selection, text]);
  return (
    <div
      ref={surface}
      className="prose node-content"
      data-source-surface={nodeId}
      data-ink-source={inkSource}
      data-turn-id={turnId}
      data-rotation="0"
    >
      <Markdown plainText={plainText}>{text}</Markdown>
      {children}
      {highlight && (
        <span
          aria-hidden="true"
          className="text-selection-highlight"
          style={{
            left: highlight.x,
            top: highlight.y,
            width: highlight.width,
            height: highlight.height,
          }}
        />
      )}
      <ReferenceHighlights surface={surface} references={highlights} opacity={opacity} revision={text} />
    </div>
  );
}
