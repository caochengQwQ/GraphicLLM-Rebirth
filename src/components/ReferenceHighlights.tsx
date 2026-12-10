import { useEffect, useState, type RefObject } from 'react';
import type { Point, Rect } from '../core/types';
import { referenceFill, type ReferenceHighlight } from '../core/references';
import { selectionRects } from '../services/selection';

export function ReferenceHighlights({
  surface,
  references,
  opacity,
  revision,
}: {
  surface: RefObject<HTMLDivElement | null>;
  references: ReferenceHighlight[];
  opacity: number;
  revision?: string;
}) {
  const [regions, setRegions] = useState<{ id: string; color: string; rects: Rect[]; polygon?: Point[] }[]>(
    [],
  );
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const refresh = () => {
      const parent = element.getBoundingClientRect();
      const scale = parent.width / element.offsetWidth;
      if (!scale) return;
      setRegions(
        references
          .filter((ref) => ref.selection.kind !== 'whole')
          .map((ref) => ({
            id: ref.id,
            color: ref.color,
            rects: selectionRects(element, ref.selection).map((box) => ({
              x: (box.x - parent.x) / scale,
              y: (box.y - parent.y) / scale,
              width: box.width / scale,
              height: box.height / scale,
            })),
            polygon:
              ref.selection.kind === 'lasso'
                ? ref.selection.polygon?.map((point) => ({
                    x: point.x * element.offsetWidth,
                    y: point.y * element.offsetHeight,
                  }))
                : undefined,
          })),
      );
      element.dispatchEvent(new Event('graphicllm:geometry', { bubbles: true }));
    };
    refresh();
    const observer = new ResizeObserver(refresh);
    observer.observe(element);
    return () => observer.disconnect();
  }, [surface, references, revision]);
  return (
    <svg className="reference-highlights" aria-hidden="true">
      {regions.map((region) => (
        <g
          key={region.id}
          className="reference-highlight"
          data-reference-id={region.id}
          fill={referenceFill(region.color, opacity)}
        >
          {region.polygon?.length ? (
            <polygon points={region.polygon.map((p) => `${p.x},${p.y}`).join(' ')} />
          ) : (
            region.rects.map((rect, index) => (
              <rect key={index} x={rect.x} y={rect.y} width={rect.width} height={rect.height} />
            ))
          )}
        </g>
      ))}
    </svg>
  );
}
