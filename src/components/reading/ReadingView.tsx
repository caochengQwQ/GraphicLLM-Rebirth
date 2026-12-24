import { useEffect, useRef, useState } from 'react';
import { Minus, PanelLeft, PanelRight, Plus, Undo2, Eraser, Redo2 } from 'lucide-react';
import { modalOpen, resolveFocusScope } from '../../core/shortcuts';
import { executeHistoryCommand, store } from '../../core/store';
import { bounds } from '../../core/geometry';
import { READING_PAGE_WIDTH } from '../../core/reading';
import type { Canvas, GraphNode, InputSource, Point, ReadingViewState } from '../../core/types';
import { persistSelectionSources, regionSource, selectAllText, textAtPoint } from '../../services/selection';
import { PenOptions } from '../PenOptions';
import { NodeSearch } from '../NodeSearch';
import type { PenSettings } from '../PenOptions';
import { ReadingInkLayer, useReadingInk } from './ReadingInkLayer';
import { ReadingHighlights, ReadingPaper, useReadingAnchors } from './ReadingPaper';
import { ReadingDialogs } from './ReadingDialogs';
import type { DialogOptions } from './ReadingPopover';
import { ReadingSelection } from './ReadingSelection';
import { leaveReading, readingActions, returnToCanvas, updateReading } from './readingActions';
import { useReadingViewport } from './useReadingViewport';
import './reading.css';

export function ReadingView({
  canvas,
  doc,
  reading,
  pen,
  find,
  closeFind,
  onError,
  ...options
}: DialogOptions & {
  canvas: Canvas;
  doc: GraphNode;
  reading: ReadingViewState;
  pen: PenSettings;
  find?: { nodeId: string; nonce: number };
  closeFind?: () => void;
  onError: (message: string) => void;
}) {
  const { readOnly } = options;
  const container = useRef<HTMLDivElement>(null);
  const [brush, setBrush] = useState<'pen' | 'eraser'>();

  const [palette, setPalette] = useState(false);
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const [region, setRegion] = useState<{
    pointerId: number;
    surface: HTMLElement;
    startClient: Point;
    endClient: Point;
    startPaper: Point;
    endPaper: Point;
    active: boolean;
  }>();
  const tap = useRef<{ id: number; x: number; y: number }>(undefined);
  const view = useReadingViewport(canvas.id, reading, doc);
  const { zoom, scroll, paper } = view;
  const anchors = useReadingAnchors(view, canvas.nodes, doc);
  const actions = readingActions(canvas, doc, reading);
  const [loopSelection, setLoopSelection] = useState<{
    source: InputSource;
    points: Point[];
    relativeY: number;
  }>();
  const [dropPosition, setDropPosition] = useState<{ id: string; point: Point }>();
  const askLoop = async (source: InputSource, relativeY: number, drop?: Point) => {
    setLoopSelection(undefined);
    try {
      const [saved] = await persistSelectionSources([source]);
      const stage = scroll.current?.getBoundingClientRect();
      if (!stage) return;
      const id = actions.ask(saved, relativeY);
      if (drop) setDropPosition({ id, point: { x: drop.x - stage.x - 16, y: drop.y - stage.y - 20 } });
      setFocus(id);
    } catch (error) {
      onError((error as Error).message);
    }
  };
  const ink = useReadingInk(
    view,
    canvas,
    doc.id,
    pen,
    brush,
    readOnly,
    (surface, polygon, excludeInkId, drop) => {
      const sheet = paper.current?.getBoundingClientRect();
      const source = regionSource(
        surface,
        polygon,
        'lasso',
        canvas.ink.filter((s) => s.id !== excludeInkId),
      );
      if (!source || !sheet) return false;
      const points = polygon.map((p) => ({ x: (p.x - sheet.x) / zoom, y: (p.y - sheet.y) / zoom }));
      const box = bounds(points);
      const relativeY = (box.y + box.height / 2) / Math.max(1, view.paperHeight);
      if (drop) void askLoop(source, relativeY, drop);
      else setLoopSelection({ source, points, relativeY });
      return true;
    },
  );
  const closeLoose = () => {
    const loose = reading.open.filter((id) => reading.pins[id] === undefined);
    if (loose.length) actions.close(loose);
  };
  const finishRegion = (tapped = false) => {
    setRegion((prev) => {
      if (!prev?.active) return prev;
      const { startPaper, endPaper } = prev;
      if (tapped || Math.hypot(endPaper.x - startPaper.x, endPaper.y - startPaper.y) < 12) return;
      return { ...prev, active: false };
    });
  };
  const latestKey = useRef({ zoom, brush, reading, actions, view, readOnly, canvasId: canvas.id });
  latestKey.current = { zoom, brush, reading, actions, view, readOnly, canvasId: canvas.id };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || modalOpen()) return;
      const cur = latestKey.current;
      if (event.key === 'Escape') {
        if (event.repeat) return;
        setLoopSelection(undefined);
        if (window.getSelection()?.toString()) {
          window.getSelection()?.removeAllRanges();
          event.preventDefault();
          return;
        }
        if (cur.reading.open.length) {
          cur.actions.close([cur.reading.open.at(-1)!]);
          event.preventDefault();
          return;
        }
        if (cur.brush) {
          setBrush(undefined);
          event.preventDefault();
        }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        if (event.key === '=' || event.key === '+') {
          event.preventDefault();
          cur.view.manual(cur.zoom * 1.15);
          return;
        }
        if (event.key === '-') {
          event.preventDefault();
          cur.view.manual(cur.zoom / 1.15);
          return;
        }
        if (event.key.toLowerCase() === 'a' && resolveFocusScope(event.target) !== 'input') {
          event.preventDefault();
          selectAllText(cur.view.scroll.current ?? undefined);
          return;
        }
        if (event.key === '0') {
          event.preventDefault();
          updateReading(cur.canvasId, { fit: true });
          return;
        }
      }
      if (resolveFocusScope(event.target) === 'input' || event.metaKey || event.ctrlKey || event.altKey)
        return;
      const key = event.key.toLowerCase();
      if (!cur.readOnly && key === 'p') {
        event.preventDefault();
        setBrush((prev) => (prev === 'pen' ? undefined : 'pen'));
      } else if (!cur.readOnly && key === 'e') {
        event.preventDefault();
        setBrush('eraser');
      } else if (key === 'f') {
        event.preventDefault();
        updateReading(cur.canvasId, { fit: !cur.reading.fit });
      } else if (event.key === '?') {
        event.preventDefault();
        window.dispatchEvent(new Event('graphicllm:open-help'));
      }
    };
    const pencil = (event: Event) => {
      if (latestKey.current.readOnly || modalOpen()) return;
      const action = (event as CustomEvent).detail;
      if (action === 'eraser' || action === 'previous')
        setBrush((prev) => (prev === 'eraser' ? 'pen' : 'eraser'));
      else if (action === 'palette') setPalette((open) => !open);
    };
    window.addEventListener('graphicllm:pencil', pencil);
    window.addEventListener('keydown', keydown);
    return () => {
      window.removeEventListener('graphicllm:pencil', pencil);
      window.removeEventListener('keydown', keydown);
    };
  }, []);
  return (
    <div className="reading-view" ref={container}>
      <header className="reading-toolbar">
        <div className="dock-options">
          <button aria-pressed="true">阅读</button>
          <button
            disabled={readOnly}
            onClick={() => {
              const area = container.current;
              if (area) leaveReading(canvas.id, area.clientWidth / 2, area.clientHeight);
            }}
          >
            分屏
          </button>
          <button onClick={() => returnToCanvas(canvas.id, container.current)}>画布</button>
        </div>
        <strong title={doc.title}>{doc.title}</strong>
        <div className="reading-controls">
          <PenOptions
            pen={pen}
            active={brush === 'pen'}
            toggle={() => setBrush(brush === 'pen' ? undefined : 'pen')}
            choose={() => setBrush('pen')}
            disabled={readOnly}
            open={palette}
            setOpen={setPalette}
          />
          <button
            className="icon-button"
            title="橡皮擦 (E)"
            aria-label="橡皮擦"
            disabled={readOnly}
            aria-pressed={brush === 'eraser'}
            onClick={() => setBrush(brush === 'eraser' ? undefined : 'eraser')}
          >
            <Eraser size={17} />
          </button>
          <button
            className="icon-button"
            title="撤销当前文档笔迹"
            aria-label="撤销"
            disabled={!store.canUndo()}
            onClick={() => executeHistoryCommand('undo')}
          >
            <Undo2 size={17} />
          </button>
          <button
            className="icon-button"
            aria-label="重做"
            title="重做当前文档笔迹"
            disabled={!store.canRedo()}
            onClick={() => executeHistoryCommand('redo')}
          >
            <Redo2 size={17} />
          </button>
          <i className="tool-divider" />
          <button
            className="icon-button"
            title="缩小"
            aria-label="缩小"
            onClick={() => view.manual(zoom / 1.15)}
          >
            <Minus size={16} />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button
            className="icon-button"
            title="放大"
            aria-label="放大"
            onClick={() => view.manual(zoom * 1.15)}
          >
            <Plus size={16} />
          </button>
          <button aria-pressed={reading.fit} onClick={() => updateReading(canvas.id, { fit: !reading.fit })}>
            适应宽度
          </button>
          <i className="tool-divider" />
          {(['left', 'right'] as const).map((side) => {
            const label = side === 'left' ? '浮窗居左' : '浮窗居右';
            const Icon = side === 'left' ? PanelLeft : PanelRight;
            return (
              <button
                key={side}
                className="icon-button"
                title={label}
                aria-label={label}
                aria-pressed={(reading.popoverSide ?? 'right') === side}
                onClick={() => updateReading(canvas.id, { popoverSide: side })}
              >
                <Icon size={17} />
              </button>
            );
          })}
        </div>
      </header>
      {find && closeFind && (
        <NodeSearch
          key="reading-find"
          assetId={doc.assetId}
          readOnly={readOnly}
          close={closeFind}
          focusNonce={find.nonce}
          onError={onError}
        />
      )}
      <div className="reading-stage">
        <div className="reading-scroll" data-locked={view.locked} ref={scroll} onScroll={view.sync}>
          <div
            className="reading-track"
            style={{ paddingBlock: view.pageInset, minWidth: view.locked ? 0 : view.pageWidth + view.gutter }}
          >
            <div
              className="reading-spacer"
              style={{ width: view.pageWidth, height: view.paperHeight * zoom }}
            >
              <div
                ref={paper}
                className={`reading-paper${brush ? ' tool-pen' : ''}`}
                data-reading-source={doc.id}
                style={{ width: READING_PAGE_WIDTH, transform: `scale(${zoom})` }}
                onPointerDown={(event) => {
                  tap.current = undefined;
                  setLoopSelection(undefined);
                  const point = { x: event.clientX, y: event.clientY };
                  if (ink.start(event, point)) {
                    setRegion(undefined);
                    return;
                  }
                  if (event.pointerType === 'touch') return;
                  if (event.isPrimary) tap.current = { id: event.pointerId, ...point };
                  if (!readOnly && !brush && event.button === 0 && paper.current) {
                    const surface = (event.target as Element)?.closest<HTMLElement>('[data-source-surface]');
                    if (surface && (event.altKey || !textAtPoint(surface, point))) {
                      event.preventDefault();
                      window.getSelection()?.removeAllRanges();
                      const base = paper.current.getBoundingClientRect();
                      const p = { x: (point.x - base.left) / zoom, y: (point.y - base.top) / zoom };
                      paper.current.setPointerCapture(event.pointerId);
                      setRegion({
                        pointerId: event.pointerId,
                        surface,
                        startClient: point,
                        endClient: point,
                        startPaper: p,
                        endPaper: p,
                        active: true,
                      });
                      return;
                    }
                  }
                  if (region) setRegion(undefined);
                }}
                onPointerMove={(event) => {
                  if (region?.active && region.pointerId === event.pointerId && paper.current) {
                    const base = paper.current.getBoundingClientRect();
                    const client = { x: event.clientX, y: event.clientY };
                    const p = { x: (client.x - base.left) / zoom, y: (client.y - base.top) / zoom };
                    setRegion((prev) => (prev?.active ? { ...prev, endClient: client, endPaper: p } : prev));
                    return;
                  }
                  ink.move(event);
                }}
                onPointerCancel={(event) => {
                  tap.current = undefined;
                  if (region?.active && region.pointerId === event.pointerId) setRegion(undefined);
                  ink.finish(event);
                }}
                onLostPointerCapture={(event) => {
                  if (region?.active && region.pointerId === event.pointerId) finishRegion();
                  ink.finish(event);
                }}
                onPointerUp={(event) => {
                  const start = tap.current;
                  tap.current = undefined;
                  const tapped =
                    start?.id === event.pointerId &&
                    Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 6;
                  if (region?.active && region.pointerId === event.pointerId) {
                    if (paper.current?.hasPointerCapture(event.pointerId)) {
                      paper.current.releasePointerCapture(event.pointerId);
                    }
                    finishRegion(tapped);
                  } else ink.finish(event);
                  if (tapped) closeLoose();
                }}
              >
                <ReadingPaper
                  zoom={zoom}
                  doc={doc}
                  scroll={scroll}
                  readOnly={readOnly}
                  rotation={canvas.view.nodes[doc.id]?.rotation ?? 0}
                />
                <ReadingHighlights
                  anchors={anchors}
                  pins={reading.pins}
                  hover={hover}
                  opacity={canvas.view.referenceOpacity}
                />
                {loopSelection && (
                  <svg className="reference-highlights reading-highlights" aria-hidden="true">
                    <polygon
                      points={loopSelection.points.map((p) => p.x + ',' + p.y).join(' ')}
                      className="lasso-preview"
                    />
                  </svg>
                )}
                {region && (
                  <div
                    className="reading-region-preview"
                    style={{
                      position: 'absolute',
                      left: Math.min(region.startPaper.x, region.endPaper.x),
                      top: Math.min(region.startPaper.y, region.endPaper.y),
                      width: Math.abs(region.endPaper.x - region.startPaper.x),
                      height: Math.abs(region.endPaper.y - region.startPaper.y),
                      border: '2px dashed #0f766e',
                      background: 'rgba(15, 118, 110, 0.14)',
                      borderRadius: 6,
                      pointerEvents: 'none',
                      zIndex: 6,
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
        <ReadingInkLayer ink={ink} />
        {ink.loop.overlay}
        {loopSelection && (
          <button
            className="reading-ask primary-button"
            style={{
              left: Math.max(56, Math.min(view.width - 56, view.x + loopSelection.points[0].x * zoom)),
              top: Math.max(
                4,
                Math.min(view.height - 52, view.pageTop + loopSelection.points[0].y * zoom + 12),
              ),
            }}
            onClick={() => void askLoop(loopSelection.source, loopSelection.relativeY)}
          >
            引出提问
          </button>
        )}
        <ReadingDialogs
          {...options}
          anchors={anchors}
          reading={reading}
          view={view}
          actions={actions}
          focus={focus}
          dropPosition={dropPosition}
          onHover={setHover}
        />
        {!readOnly && !brush && region && !region.active && (
          <button
            className="reading-ask primary-button"
            style={{
              left: Math.max(
                56,
                Math.min(view.width - 56, view.x + Math.max(region.startPaper.x, region.endPaper.x) * zoom),
              ),
              top: Math.min(
                view.pageTop + Math.max(region.startPaper.y, region.endPaper.y) * zoom + 8,
                view.height - 52,
              ),
            }}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              const source = regionSource(
                region.surface,
                [region.startClient, region.endClient],
                'rect',
                canvas.ink,
              );
              const anchorY = (region.startPaper.y + region.endPaper.y) / 2 / Math.max(1, view.paperHeight);
              setRegion(undefined);
              if (!source || source.sourceId !== doc.id) return;
              if (source.selection.pageIndex === undefined) {
                setFocus(actions.ask(source, anchorY));
              } else {
                void persistSelectionSources([source]).then(
                  ([saved]) => setFocus(actions.ask(saved, anchorY)),
                  (error: Error) => onError(error.message),
                );
              }
            }}
          >
            引出提问
          </button>
        )}
        {!readOnly && !brush && !region && (
          <ReadingSelection
            docId={doc.id}
            ink={canvas.ink}
            view={view}
            onAsk={(source, y) => setFocus(actions.ask(source, y))}
            onError={onError}
          />
        )}
      </div>
    </div>
  );
}
