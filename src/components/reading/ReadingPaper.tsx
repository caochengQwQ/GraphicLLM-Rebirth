import { memo, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { LoaderCircle } from 'lucide-react';
import { pinColorToken, READING_PAGE_WIDTH, readingDialogsForDocument } from '../../core/reading';
import { defaultNodeView, type GraphNode, type NodeViewState, type Point, type Rect } from '../../core/types';
import { findSurface, screenPoint, selectionRects } from '../../services/selection';
import { AssetImage } from '../AssetImage';
import { Markdown } from '../Markdown';
import { PdfPage, usePdfDocument } from '../PdfView';
import type { ReadingViewport } from './useReadingViewport';

type PaperProps = {
  zoom: number;
  doc: GraphNode;
  readOnly: boolean;
  rotation: NodeViewState['rotation'];
  scroll: RefObject<HTMLDivElement | null>;
};
const noHighlights: never[] = [];
function PdfPaper({ doc: node, readOnly, scroll, zoom, rotation }: PaperProps) {
  const { doc, error } = usePdfDocument(node, readOnly);
  if (error) return <div className="inline-error">{error}</div>;
  if (!doc)
    return (
      <div className="reading-loading" role="status" aria-label="正在加载 PDF">
        <LoaderCircle size={18} className="spin" />
      </div>
    );
  const view = { ...defaultNodeView, rotation, pdfZoom: READING_PAGE_WIDTH / (node.width - 44) };
  return doc.pages.map((page) => (
    <PdfPage
      key={page.index}
      doc={doc}
      node={node}
      view={view}
      page={page}
      scroll={scroll}
      references={noHighlights}
      opacity={0}
      renderZoom={zoom}
    />
  ));
}

export const ReadingPaper = memo(function ReadingPaper(props: PaperProps) {
  const { doc } = props;
  if (doc.assetId) return <PdfPaper {...props} />;
  return (
    <div
      className="prose node-content"
      data-image-only={!!doc.imageAssetId && !doc.content}
      data-source-surface={doc.id}
      data-ink-source={doc.id}
    >
      <Markdown plainText={doc.documentFormat === 'text'}>{doc.content}</Markdown>
      {doc.imageAssetId && (
        <AssetImage hash={doc.imageAssetId} alt={doc.title} className="reading-image" inkSource={doc.id} />
      )}
    </div>
  );
});

export type Anchor = {
  dialog: GraphNode;
  dialogId: string;
  title: string;
  referenceId: string;
  y: number;
  rects: Rect[];
  polygon?: Point[];
};

export function useReadingAnchors(view: ReadingViewport, nodes: GraphNode[], doc: GraphNode) {
  const [anchors, setAnchors] = useState<Anchor[]>([]);
  const { paper, paperHeight } = view;
  useLayoutEffect(() => {
    const sheet = paper.current;
    if (!sheet || !paperHeight) return;
    const measure = () => {
      const base = sheet.getBoundingClientRect();
      const unit = base.width / READING_PAGE_WIDTH;
      const local = (point: Point) => ({ x: (point.x - base.x) / unit, y: (point.y - base.y) / unit });
      setAnchors(
        readingDialogsForDocument(nodes, doc.id).map(({ dialog, reference }) => {
          const { selection } = reference;
          const surface = findSurface(doc.id, selection.pageIndex, undefined, sheet);
          const rects =
            surface && selection.kind !== 'whole'
              ? selectionRects(surface, selection).map((r) => ({
                  ...local(r),
                  width: r.width / unit,
                  height: r.height / unit,
                }))
              : [];
          const polygon =
            surface && selection.kind === 'lasso'
              ? selection.polygon?.map((p) => local(screenPoint(surface, p)))
              : undefined;
          const last = rects.at(-1);
          return {
            dialog,
            dialogId: dialog.id,
            title: dialog.turns[0]?.question || dialog.title,
            referenceId: reference.id,
            y: last ? last.y + last.height / 2 : 0,
            rects,
            polygon,
          };
        }),
      );
    };
    measure();
    sheet.addEventListener('scroll', measure, true);
    sheet.addEventListener('load', measure, true);
    sheet.addEventListener('graphicllm:geometry', measure, true);
    return () => {
      sheet.removeEventListener('scroll', measure, true);
      sheet.removeEventListener('load', measure, true);
      sheet.removeEventListener('graphicllm:geometry', measure, true);
    };
  }, [nodes, doc, paper, paperHeight]);
  return anchors;
}

export function readingColor(index?: number) {
  const { stroke, bg } =
    index === undefined
      ? { stroke: 'var(--accent-primary)', bg: 'var(--accent-soft)' }
      : pinColorToken(index);
  return { '--reading-color': stroke, '--reading-bg': bg } as CSSProperties;
}

export function ReadingHighlights({
  anchors,
  pins,
  hover,
  opacity,
}: {
  anchors: Anchor[];
  pins: Record<string, number>;
  hover?: string;
  opacity: number;
}) {
  return (
    <svg
      className="reference-highlights reading-highlights"
      aria-hidden="true"
      style={{ '--reading-opacity': opacity * 100 + '%' } as CSSProperties}
    >
      {anchors.map(({ dialogId, referenceId, rects, polygon }) => (
        <g
          key={dialogId}
          className="reference-highlight"
          data-reference-id={referenceId}
          data-pinned={pins[dialogId] !== undefined}
          data-hover={hover === dialogId}
          style={readingColor(pins[dialogId])}
        >
          <g className="reading-highlight-fill">
            {polygon?.length ? (
              <polygon points={polygon.map((p) => p.x + ',' + p.y).join(' ')} />
            ) : (
              rects.map((rect, i) => <rect key={i} {...rect} />)
            )}
          </g>
          {pins[dialogId] !== undefined &&
            rects.map((r, i) => (
              <line key={i} x1={r.x} x2={r.x + r.width} y1={r.y + r.height} y2={r.y + r.height} />
            ))}
        </g>
      ))}
    </svg>
  );
}
