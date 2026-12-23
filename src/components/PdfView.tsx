import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  PdfErrorCode,
  type PdfDocumentObject,
  type PdfErrorReason,
  type PdfPageObject,
  type PdfTextRectObject,
} from '@embedpdf/models';
import { RotateCw, Minus, Plus, LoaderCircle } from 'lucide-react';
import { ensurePdfManifest, pdfEngine, openPdf } from '../services/pdf';
import { getAsset } from '../services/persistence';
import { pageAtOffset, useReadingPosition, transferredPdfTop } from '../services/readingPosition';
import { uid, type GraphNode, type NodeViewState, type SourceSelection } from '../core/types';
import { referenceFill, type ReferenceHighlight } from '../core/references';
import { assetBlob } from '../services/assets';

function pageGeometry(node: GraphNode, view: NodeViewState, page: PdfPageObject) {
  const rotation = (view.rotation + page.rotation * 90) % 360;
  const odd = rotation % 180 !== 0;
  const scale = ((node.width - 44) / (odd ? page.size.height : page.size.width)) * view.pdfZoom;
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

export const PdfPage = memo(
  function PdfPage({
    node,
    doc,
    page,
    scroll,
    references,
    opacity,
    renderZoom = 1,
    view,
    selection,
  }: {
    node: GraphNode;
    doc: PdfDocumentObject;
    page: PdfPageObject;
    scroll: RefObject<HTMLDivElement | null>;
    references: ReferenceHighlight[];
    opacity: number;
    renderZoom?: number;
    view: NodeViewState;
    selection?: SourceSelection;
  }) {
    const frame = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [near, setNear] = useState(false);
    const [text, setText] = useState<PdfTextRectObject[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const { rotation, scale, width, height, frameWidth, frameHeight } = pageGeometry(node, view, page);
    useEffect(() => {
      // 主线程繁忙时一次会收到多条记录，最后一条才是当前位置。
      const observer = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), {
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
      const aborters: ((reason: PdfErrorReason) => void)[] = [];
      if (!canvas.width) setLoading(true);
      setError('');
      const timer = setTimeout(() => {
        void (async () => {
          const engine = await pdfEngine();
          if (cancelled) return;
          const render = engine.renderPage(doc, page, {
            scaleFactor: Math.min(scale * renderZoom, 2400 / Math.max(page.size.width, page.size.height)),
            dpr: Math.min(window.devicePixelRatio || 1, 2),
            rotation: 0,
            withAnnotations: true,
          });
          const rectangles = engine.getPageTextRects(doc, page);
          aborters.push(
            (reason) => render.abort(reason),
            (reason) => rectangles.abort(reason),
          );
          const [blob, fragments] = await Promise.all([render.toPromise(), rectangles.toPromise()]);
          if (cancelled) return;
          const image = await createImageBitmap(blob);
          if (!cancelled) {
            canvas.width = image.width;
            canvas.height = image.height;
            canvas.getContext('2d')?.drawImage(image, 0, 0);
            setText(fragments);
            setLoading(false);
            requestAnimationFrame(() =>
              canvas.dispatchEvent(new Event('graphicllm:geometry', { bubbles: true })),
            );
          }
          image.close();
        })().catch((error) => {
          if (!cancelled) {
            setError(error.message);
            setLoading(false);
          }
        });
      }, 100);
      return () => {
        cancelled = true;
        clearTimeout(timer);
        for (const abort of aborters)
          abort({ code: PdfErrorCode.Cancelled, message: 'Page render superseded' });
      };
    }, [doc, page, scale, near, renderZoom]);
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
          data-ink-scale={scale / ((node.width - 44) / page.size.width)}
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
                  fontSize: Math.max(12, fragment.font.size * scale),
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
                  fill={referenceFill(ref.color, opacity)}
                >
                  {ref.selection.kind === 'lasso' && ref.selection.polygon?.length ? (
                    <polygon points={ref.selection.polygon.map((p) => `${p.x},${p.y}`).join(' ')} />
                  ) : (
                    ref.selection.rects?.map((rect, i) => <rect key={i} {...rect} />)
                  )}
                </g>
              ))}
            {activeSelection?.rects?.map((rect, i) => (
              <rect key={i} {...rect} className="pdf-selection" strokeWidth={0.002} />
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
    a.renderZoom === b.renderZoom &&
    a.doc === b.doc &&
    a.page === b.page &&
    a.scroll === b.scroll &&
    a.references === b.references &&
    a.opacity === b.opacity &&
    a.selection === b.selection &&
    a.node.id === b.node.id &&
    a.node.width === b.node.width &&
    a.view.rotation === b.view.rotation &&
    a.view.pdfZoom === b.view.pdfZoom,
);

export function usePdfDocument(node: GraphNode, readOnly: boolean) {
  const [doc, setDoc] = useState<PdfDocumentObject>();
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false,
      opened: PdfDocumentObject | undefined;
    setDoc(undefined);
    setError('');
    const hash = node.assetId;
    if (!hash) return;
    (async () => {
      const asset = await getAsset(hash);
      if (!asset) throw new Error('PDF 原文件缺失，请重新导入工作区。');
      const document = await openPdf(uid(), assetBlob(asset));
      try {
        if (!cancelled && !readOnly) await ensurePdfManifest(hash, document);
        if (cancelled) return;
        opened = document;
        setDoc(document);
      } finally {
        if (!opened) await (await pdfEngine()).closeDocument(document).toPromise();
      }
    })().catch((e) => {
      if (!cancelled) setError(e.message);
    });
    return () => {
      cancelled = true;
      const document = opened;
      if (document) void pdfEngine().then((engine) => engine.closeDocument(document).toPromise());
    };
  }, [node.assetId, readOnly]);
  return { doc, error };
}

export function PdfView({
  node,
  width,
  update,
  view,
  selection,
  references,
  opacity,
  readOnly,
}: {
  node: GraphNode;
  width?: number;
  update: (patch: Partial<NodeViewState>) => void;
  view: NodeViewState;
  selection?: SourceSelection;
  references: ReferenceHighlight[];
  opacity: number;
  readOnly: boolean;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const pageTops = useRef<number[]>([]);
  const { doc, error } = usePdfDocument(node, readOnly);
  const renderWidth = width ?? node.width;
  const zoomRatio = Math.max(1, renderWidth - 44) / Math.max(1, node.width - 44);
  const pageView = zoomRatio === 1 ? view : { ...view, pdfZoom: view.pdfZoom * zoomRatio };
  const prevScale = useRef(renderWidth * view.pdfZoom);
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || !doc) return;
    const nextScale = renderWidth * view.pdfZoom;
    if (
      element.dataset.readingReady === 'true' &&
      prevScale.current > 0 &&
      Math.abs(nextScale - prevScale.current) > 0.5
    ) {
      element.scrollTop = Math.round(element.scrollTop * (nextScale / prevScale.current));
    }
    prevScale.current = nextScale;
    const cache = () => {
      pageTops.current = [...element.querySelectorAll<HTMLElement>('[data-page-frame]')].map(
        (frame) => frame.offsetTop,
      );
      if (element.dataset.readingReady === 'true')
        update({ pageIndex: pageAtOffset(pageTops.current, element.scrollTop + element.clientHeight / 2) });
    };
    cache();
    const observer = new ResizeObserver(cache);
    observer.observe(element);
    return () => observer.disconnect();
  }, [doc, node.width, renderWidth, view.pdfZoom, view.rotation]);
  useReadingPosition(scroll, view, !!doc, () => {
    const transferred = scroll.current && transferredPdfTop(node, scroll.current, false);
    if (transferred != null) return transferred;
    if (view.pageIndex <= 0) return undefined;
    const pageTop = pageTops.current[view.pageIndex];
    if (pageTop === undefined) return undefined;
    const pageHeight = (pageTops.current[view.pageIndex + 1] ?? pageTop + 800) - pageTop;
    if (view.scrollTop === 0 || Math.abs(view.scrollTop - pageTop) > Math.max(pageHeight, 240))
      return pageTop;
    return undefined;
  });
  const currentPage = Math.min(view.pageIndex + 1, doc?.pageCount ?? node.pageCount ?? 1);
  return (
    <div className="pdf-view">
      <div className="pdf-toolbar" data-controls>
        <span className="pdf-page-indicator" aria-label="页码">
          {currentPage} / {doc?.pageCount ?? node.pageCount ?? '…'}
        </span>
        <i />
        <button
          title="缩小"
          aria-label="缩小"
          onClick={() => update({ pdfZoom: Math.max(0.5, view.pdfZoom - 0.25) })}
        >
          <Minus size={14} />
        </button>
        <span>{Math.round(view.pdfZoom * 100)}%</span>
        <button
          title="放大"
          aria-label="放大"
          onClick={() => update({ pdfZoom: Math.min(3, view.pdfZoom + 0.25) })}
        >
          <Plus size={14} />
        </button>
        <button
          title="旋转页面"
          aria-label="旋转页面"
          onClick={() => update({ rotation: ((view.rotation + 90) % 360) as NodeViewState['rotation'] })}
        >
          <RotateCw size={14} />
        </button>
      </div>
      <div
        ref={scroll}
        className="pdf-scroll"
        onScroll={() => {
          const element = scroll.current;
          if (!doc || !element || element.dataset.readingReady !== 'true') return;
          const index = pageAtOffset(pageTops.current, element.scrollTop + element.clientHeight / 2);
          if (index !== view.pageIndex) update({ pageIndex: index });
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
            view={pageView}
            selection={selection}
          />
        ))}
        {!doc && !error && (
          <div className="pdf-loading" role="status" aria-label="正在加载 PDF">
            <LoaderCircle className="spin" size={18} />
          </div>
        )}
      </div>
    </div>
  );
}
