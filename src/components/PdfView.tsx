import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import type { PdfDocumentObject, PdfPageObject, PdfTextRectObject } from '@embedpdf/models';
import { RotateCw, Minus, Plus, LoaderCircle } from 'lucide-react';
import { pdfEngine, openPdf } from '../services/pdf';
import { getAsset } from '../services/persistence';
import { useReadingPosition } from '../services/readingPosition';
import { uid, type GraphNode, type InkStroke, type SourceSelection } from '../core/types';
import type { ReferenceHighlight } from '../core/references';
import { pathD } from '../core/geometry';

function pageGeometry(node: GraphNode, page: PdfPageObject) {
  const rotation = (node.rotation + page.rotation * 90) % 360;
  const odd = rotation % 180 !== 0;
  const scale = ((node.width - 44) / (odd ? page.size.height : page.size.width)) * node.pdfZoom;
  const width = page.size.width * scale,
    height = page.size.height * scale;
  return {
    rotation,
    scale,
    width,
    height,
    frameWidth: odd ? height : width,
    frameHeight: odd ? width : height,
  };
}

const PdfPage = memo(
  function PdfPage({
    node,
    doc,
    page,
    scroll,
    references,
    opacity,
    ink,
    selection,
  }: {
    node: GraphNode;
    doc: PdfDocumentObject;
    page: PdfPageObject;
    scroll: RefObject<HTMLDivElement | null>;
    references: ReferenceHighlight[];
    opacity: number;
    ink: InkStroke[];
    selection?: SourceSelection;
  }) {
    const frame = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [near, setNear] = useState(false);
    const [text, setText] = useState<PdfTextRectObject[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const { rotation, scale, width, height, frameWidth, frameHeight } = pageGeometry(node, page);
    useEffect(() => {
      const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
        root: scroll.current,
        rootMargin: '700px 0px',
      });
      observer.observe(frame.current!);
      return () => observer.disconnect();
    }, [scroll]);
    useEffect(() => {
      const canvas = canvasRef.current!;
      if (!near) {
        canvas.width = 0;
        canvas.height = 0;
        setText([]);
        return;
      }
      let cancelled = false;
      setLoading(true);
      setError('');
      (async () => {
        const engine = await pdfEngine();
        const [blob, fragments] = await Promise.all([
          engine
            .renderPage(doc, page, {
              scaleFactor: Math.min(scale, 2400 / Math.max(page.size.width, page.size.height)),
              dpr: Math.min(window.devicePixelRatio || 1, 2),
              rotation: 0,
              withAnnotations: true,
            })
            .toPromise(),
          engine.getPageTextRects(doc, page).toPromise(),
        ]);
        const image = await createImageBitmap(blob);
        if (!cancelled) {
          canvas.width = image.width;
          canvas.height = image.height;
          canvas.getContext('2d')!.drawImage(image, 0, 0);
          setText(fragments);
          setLoading(false);
          requestAnimationFrame(() =>
            canvas.dispatchEvent(new Event('graphicllm:geometry', { bubbles: true })),
          );
        }
        image.close();
      })().catch((e) => {
        if (!cancelled) {
          setError(e.message || 'PDF 页面渲染失败。');
          setLoading(false);
        }
      });
      return () => {
        cancelled = true;
      };
    }, [doc, page, scale, near]);
    const transform =
      rotation === 90
        ? `translate(${height}px,0) rotate(90deg)`
        : rotation === 180
          ? `translate(${width}px,${height}px) rotate(180deg)`
          : rotation === 270
            ? `translate(0,${width}px) rotate(270deg)`
            : undefined;
    const activeSelection = selection?.pageIndex === page.index ? selection : undefined;
    return (
      <div
        ref={frame}
        className="pdf-page-frame"
        data-page-frame={page.index}
        style={{ width: frameWidth, height: frameHeight }}
      >
        <div
          className="pdf-page"
          data-source-surface={node.id}
          data-page-index={page.index}
          data-rotation={rotation}
          data-page-loaded={near && !loading && !error}
          style={{ width, height, transform }}
        >
          <canvas ref={canvasRef} style={{ width, height }} />
          <div className="pdf-text-layer">
            {text.map((fragment, i) => (
              <span
                key={i}
                style={{
                  left: fragment.rect.origin.x * scale,
                  top: fragment.rect.origin.y * scale,
                  width: fragment.rect.size.width * scale,
                  height: fragment.rect.size.height * scale,
                  fontSize: fragment.font.size * scale,
                  lineHeight: `${fragment.rect.size.height * scale}px`,
                }}
                ref={(el) => {
                  if (el) {
                    el.style.transform = '';
                    const natural = el.scrollWidth;
                    if (natural)
                      el.style.transform = `scaleX(${(fragment.rect.size.width * scale) / natural})`;
                  }
                }}
              >
                {fragment.content}
              </span>
            ))}
          </div>
          <svg className="page-overlays" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            {references
              .filter((ref) => ref.selection.pageIndex === page.index && ref.selection.kind !== 'whole')
              .map((ref) => (
                <g
                  key={ref.id}
                  className="reference-highlight"
                  data-reference-id={ref.id}
                  fill={ref.color}
                  fillOpacity={opacity}
                >
                  {ref.selection.kind === 'lasso' && ref.selection.polygon?.length ? (
                    <polygon points={ref.selection.polygon.map((p) => `${p.x},${p.y}`).join(' ')} />
                  ) : (
                    ref.selection.rects?.map((rect, i) => <rect key={i} {...rect} />)
                  )}
                </g>
              ))}
            {activeSelection?.rects?.map((rect, i) => (
              <rect key={i} {...rect} fill="#16a39425" stroke="#16a394" strokeWidth={0.002} />
            ))}
            {ink
              .filter((stroke) => stroke.pageIndex === page.index)
              .map((stroke) => (
                <path
                  key={stroke.id}
                  d={pathD(stroke.points)}
                  fill="none"
                  stroke={stroke.color}
                  strokeWidth={0.003}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
          </svg>
        </div>
        {loading && (
          <div className="pdf-page-status">
            <LoaderCircle className="spin" size={18} />
          </div>
        )}
        {error && <div className="pdf-page-status inline-error">{error}</div>}
        <span className="pdf-page-number" aria-hidden="true">
          {page.index + 1}
        </span>
      </div>
    );
  },
  (a, b) =>
    a.doc === b.doc &&
    a.page === b.page &&
    a.scroll === b.scroll &&
    a.references === b.references &&
    a.opacity === b.opacity &&
    a.ink === b.ink &&
    a.selection === b.selection &&
    a.node.id === b.node.id &&
    a.node.width === b.node.width &&
    a.node.rotation === b.node.rotation &&
    a.node.pdfZoom === b.node.pdfZoom,
);

export function PdfView({
  node,
  update,
  ink,
  selection,
  references,
  opacity,
}: {
  node: GraphNode;
  update: (patch: Partial<GraphNode>, history?: boolean) => void;
  ink: InkStroke[];
  selection?: SourceSelection;
  references: ReferenceHighlight[];
  opacity: number;
}) {
  const [doc, setDoc] = useState<PdfDocumentObject>();
  const [error, setError] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false,
      opened: PdfDocumentObject | undefined;
    setDoc(undefined);
    setError('');
    (async () => {
      const asset = await getAsset(node.assetId!);
      if (!asset) throw new Error('PDF 原文件缺失，请重新导入工作区。');
      opened = await openPdf(uid(), asset.data);
      if (cancelled) {
        await (await pdfEngine()).closeDocument(opened).toPromise();
        opened = undefined;
        return;
      }
      setDoc(opened);
    })().catch((e) => {
      if (!cancelled) setError(e.message || 'PDF 打开失败。');
    });
    return () => {
      cancelled = true;
      if (opened) void pdfEngine().then((engine) => engine.closeDocument(opened!).toPromise());
    };
  }, [node.assetId]);
  const legacyTop = doc
    ? doc.pages
        .slice(0, node.pageIndex)
        .reduce((top, page) => top + pageGeometry(node, page).frameHeight + 24, 0)
    : 0;
  useReadingPosition(scroll, node, update, !!doc, legacyTop);
  const currentPage = Math.min(node.pageIndex + 1, doc?.pageCount ?? node.pageCount ?? 1);
  return (
    <div className="pdf-view">
      <div className="pdf-toolbar" data-controls>
        <span className="pdf-page-indicator" aria-label="当前页">
          {currentPage} / {doc?.pageCount ?? node.pageCount ?? '…'}
        </span>
        <i />
        <button title="缩小页面" onClick={() => update({ pdfZoom: Math.max(0.5, node.pdfZoom - 0.25) })}>
          <Minus size={14} />
        </button>
        <span>{Math.round(node.pdfZoom * 100)}%</span>
        <button title="放大页面" onClick={() => update({ pdfZoom: Math.min(3, node.pdfZoom + 0.25) })}>
          <Plus size={14} />
        </button>
        <button title="旋转页面" onClick={() => update({ rotation: (node.rotation + 90) % 360 })}>
          <RotateCw size={14} />
        </button>
      </div>
      <div
        ref={scroll}
        className="pdf-scroll"
        onScroll={() => {
          const element = scroll.current!;
          if (!doc || element.dataset.readingReady !== 'true') return;
          const frames = [...element.querySelectorAll<HTMLElement>('[data-page-frame]')];
          const page =
            [...frames]
              .reverse()
              .find((frame) => frame.offsetTop <= element.scrollTop + element.clientHeight / 2) ?? frames[0];
          const index = Number(page?.dataset.pageFrame ?? 0);
          if (index !== node.pageIndex) update({ pageIndex: index }, false);
        }}
      >
        {error && <div className="inline-error">{error}</div>}
        {doc?.pages.map((page) => (
          <PdfPage
            key={page.index}
            node={node}
            doc={doc}
            page={page}
            scroll={scroll}
            references={references}
            opacity={opacity}
            ink={ink}
            selection={selection}
          />
        ))}
        {!doc && !error && (
          <div className="pdf-loading">
            <LoaderCircle className="spin" size={18} /> 正在读取 PDF
          </div>
        )}
      </div>
    </div>
  );
}
