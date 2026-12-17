import { useEffect, useRef, useState } from 'react';
import { Minus, PenLine, Plus, Undo2 } from 'lucide-react';
import { modalOpen, resolveFocusScope } from '../../core/shortcuts';
import { executeHistoryCommand, store } from '../../core/store';
import { READING_PAGE_WIDTH } from '../../core/reading';
import type { Canvas, GraphNode, ReadingViewState } from '../../core/types';
import { NodeSearch } from '../NodeSearch';
import type { PenSettings } from '../canvas/useInkGestures';
import { ReadingInkLayer, useReadingInk } from './ReadingInkLayer';
import { ReadingHighlights, ReadingPaper, useReadingAnchors } from './ReadingPaper';
import { ReadingDialogs } from './ReadingDialogs';
import type { DialogOptions } from './ReadingPopover';
import { ReadingSelection } from './ReadingSelection';
import { leaveReading, readingActions, updateReading } from './readingActions';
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
  const [brush, setBrush] = useState(false);
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const tap = useRef<{ id: number; x: number; y: number }>(undefined);
  const view = useReadingViewport(canvas.id, reading);
  const { zoom, scroll, paper } = view;
  const anchors = useReadingAnchors(view, canvas.nodes, doc);
  const actions = readingActions(canvas, doc, reading);
  const ink = useReadingInk(view, canvas, doc.id, pen, brush, readOnly);
  const closeLoose = () => {
    const loose = reading.open.filter((id) => reading.pins[id] === undefined);
    if (loose.length) actions.close(loose);
  };
  const latestKey = useRef({ zoom, brush, reading, actions, view, readOnly, canvasId: canvas.id });
  latestKey.current = { zoom, brush, reading, actions, view, readOnly, canvasId: canvas.id };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || modalOpen()) return;
      const cur = latestKey.current;
      if (event.key === 'Escape') {
        if (event.repeat) return;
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
          setBrush(false);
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
        setBrush((prev) => !prev);
      } else if (key === 'f') {
        event.preventDefault();
        updateReading(cur.canvasId, { fit: !cur.reading.fit });
      } else if (event.key === '?') {
        event.preventDefault();
        window.dispatchEvent(new Event('graphicllm:open-help'));
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  return (
    <div className="reading-view">
      <header className="reading-toolbar">
        <div className="dock-options">
          <button aria-pressed="true">阅读</button>
          <button
            disabled={readOnly}
            onClick={() => {
              if (scroll.current) leaveReading(canvas.id, scroll.current.offsetWidth / 2);
            }}
          >
            分屏
          </button>
          <button onClick={() => leaveReading(canvas.id)}>画布</button>
        </div>
        <strong title={doc.title}>{doc.title}</strong>
        <div className="reading-controls">
          <button
            className="icon-button"
            title="画笔"
            aria-label="画笔"
            disabled={readOnly}
            aria-pressed={brush}
            onClick={() => setBrush(!brush)}
          >
            <PenLine size={17} />
          </button>
          <button
            className="icon-button"
            title="撤销"
            aria-label="撤销"
            disabled={!store.canUndo()}
            onClick={() => executeHistoryCommand('undo')}
          >
            <Undo2 size={17} />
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
                  const point = { x: event.clientX, y: event.clientY };
                  if (ink.start(event, point)) return;
                  tap.current = event.isPrimary ? { id: event.pointerId, ...point } : undefined;
                }}
                onPointerMove={ink.move}
                onPointerCancel={(event) => {
                  tap.current = undefined;
                  ink.finish(event);
                }}
                onLostPointerCapture={ink.finish}
                onPointerUp={(event) => {
                  ink.finish(event);
                  const start = tap.current;
                  tap.current = undefined;
                  if (
                    start?.id === event.pointerId &&
                    Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 6
                  )
                    closeLoose();
                }}
              >
                <ReadingPaper doc={doc} scroll={scroll} readOnly={readOnly} />
                <ReadingHighlights
                  anchors={anchors}
                  pins={reading.pins}
                  hover={hover}
                  opacity={canvas.view.referenceOpacity}
                />
              </div>
            </div>
          </div>
        </div>
        <ReadingInkLayer ink={ink} />
        <ReadingDialogs
          {...options}
          anchors={anchors}
          reading={reading}
          view={view}
          actions={actions}
          focus={focus}
          onHover={setHover}
        />
        {!readOnly && !brush && (
          <ReadingSelection
            docId={doc.id}
            view={view}
            onAsk={(source, y) => setFocus(actions.ask(source, y))}
            onError={onError}
          />
        )}
      </div>
    </div>
  );
}
