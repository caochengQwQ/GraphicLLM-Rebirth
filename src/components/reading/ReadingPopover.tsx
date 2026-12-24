import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Pin, PinOff, Square, X } from 'lucide-react';
import { placeReadingPopover, READING_POPOVER_WIDTH } from '../../core/reading';
import { store, useNode, useNodeDraft, useNodeRun } from '../../core/store';
import { MODEL_REQUIRED, type Point, type ReadingViewState } from '../../core/types';
import { Markdown } from '../Markdown';
import { SelectionPreview } from '../canvas/ReferenceChip';
import { AssetImage } from '../AssetImage';
import { useStickyBottomScroll } from '../useStickyBottomScroll';
import { readingColor, type Anchor } from './ReadingPaper';

export type DialogOptions = {
  readOnly: boolean;
  configured: boolean;
  onSend: (id: string, retry?: string) => void;
};

export function ReadingPopover({
  anchor,
  color,
  side,
  free,
  edge,
  offsetIndex = 0,
  active,
  focus,
  readOnly,
  configured,
  onSend,
  onActivate,
  onClose,
  onPin,
  onJump,
  onHover,
}: DialogOptions & {
  anchor: Anchor;
  color?: number;
  side?: ReadingViewState['popoverSide'];
  free?: Point;
  edge?: 'above' | 'below';
  offsetIndex?: number;
  active?: boolean;
  focus: boolean;
  onActivate: () => void;
  onClose: () => void;
  onPin: (point?: Point) => void;
  onJump: () => void;
  onHover: (id?: string) => void;
}) {
  const { dialogId: id, title } = anchor;
  const dialog = useNode(id) ?? anchor.dialog;
  const draft = useNodeDraft(id);
  const run = useNodeRun(id);
  const box = useRef<HTMLElement>(null);
  const turns = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const drag = useRef<{ id: number; start: Point; origin: Point; moving: boolean }>(undefined);
  const [moving, setMoving] = useState<Point>();
  const pinned = color !== undefined;
  const pinLabel = pinned ? '取消固定' : '固定';
  const placeholder = dialog.turns.length ? '继续追问…' : '输入问题…';
  const blocked = readOnly || !!run || dialog.turns.some((t) => t.status === 'error');
  const canSend = !blocked && configured && draft?.text.trim();
  const currentReference = dialog.references.find((ref) => ref.id === anchor.referenceId);
  const currentSourceId = currentReference?.sourceId;
  const otherSources = new Set(
    dialog.references.map((ref) => ref.sourceId).filter((sid) => sid && sid !== currentSourceId),
  );
  const extraTitles = [...otherSources]
    .map((sid) => store.get().document.nodesById[sid]?.title)
    .filter(Boolean)
    .join('、');

  useLayoutEffect(() => {
    const element = box.current;
    const stage = element?.parentElement;
    if (!element || !stage) return;
    const place = () => {
      const tag = stage.querySelector(`[data-reading-tag="${CSS.escape(id)}"]`)?.parentElement;
      if (!tag) return;
      const base = stage.getBoundingClientRect();
      const rect = tag.getBoundingClientRect();
      const position = placeReadingPopover({
        tagRect: {
          left: rect.left - base.left,
          right: rect.right - base.left,
          top: rect.top - base.top,
          height: rect.height,
        },
        viewport: { width: stage.clientWidth, height: stage.clientHeight, topInset: 0 },
        popoverSize: element.getBoundingClientRect(),
        jumpButtonHeight: parseFloat(getComputedStyle(element).getPropertyValue('--button-size')) || 0,
        side,
        free: moving ?? free,
        offsetIndex,
        edge,
      });
      element.style.left = position.x + 'px';
      element.style.top = position.y + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  });
  useLayoutEffect(() => {
    if (focus) input.current?.focus({ preventScroll: true });
  }, [focus]);
  useStickyBottomScroll(turns, {
    turns: dialog.turns,
    run,
    initial: 'bottom',
  });

  const move = (event: PointerEvent) => {
    const active = drag.current;
    if (!active || event.pointerId !== active.id) return;
    const x = event.clientX - active.start.x;
    const y = event.clientY - active.start.y;
    if (!active.moving && Math.hypot(x, y) <= 4) return;
    active.moving = true;
    setMoving({ x: active.origin.x + x, y: active.origin.y + y });
  };
  const end = (event: PointerEvent) => {
    if (event.pointerId !== drag.current?.id) return;
    if (event.type === 'pointerup' && drag.current.moving && box.current)
      onPin({ x: box.current.offsetLeft, y: box.current.offsetTop });
    drag.current = undefined;
    setMoving(undefined);
  };

  return (
    <section
      className="reading-popover"
      aria-label={title}
      data-active={active || undefined}
      style={{ ...readingColor(color), width: READING_POPOVER_WIDTH }}
      ref={box}
      onPointerDownCapture={onActivate}
      onFocusCapture={onActivate}
      onMouseEnter={() => onHover(id)}
      onMouseLeave={() => onHover()}
    >
      <header
        onPointerDown={(event) => {
          const element = box.current;
          if (!element || readOnly || event.button !== 0 || (event.target as Element).closest('button'))
            return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            id: event.pointerId,
            start: { x: event.clientX, y: event.clientY },
            origin: { x: element.offsetLeft, y: element.offsetTop },
            moving: false,
          };
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <strong title={title}>{title}</strong>
        {otherSources.size > 0 && (
          <span
            className="reading-extra-sources"
            title={extraTitles ? `同时引用：${extraTitles}` : `同时引用另外 ${otherSources.size} 处来源`}
          >
            +{otherSources.size}
          </span>
        )}
        <button
          className="icon-button"
          aria-pressed={pinned}
          disabled={readOnly}
          aria-label={pinLabel}
          title={pinLabel}
          onClick={() => onPin()}
        >
          {pinned ? <PinOff size={16} /> : <Pin size={16} />}
        </button>
        <button className="icon-button" aria-label="关闭" title="关闭" onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      {currentReference && currentReference.selection.kind !== 'whole' && (
        <div className="reference-list">
          <SelectionPreview
            id={currentReference.id}
            title={store.get().document.nodesById[currentReference.sourceId]?.title ?? '引用选区'}
            selection={currentReference.selection}
          />
        </div>
      )}
      {edge && (
        <button className="reading-jump" onClick={onJump}>
          {edge === 'above' ? '原文在上方 · 点此跳回' : '原文在下方 · 点此跳回'}
        </button>
      )}
      <div className="reading-turns dialog-turns" ref={turns}>
        {dialog.turns.map((turn) => (
          <section className="dialog-turn" key={turn.id}>
            <div className="question-text">
              <Markdown>{turn.question}</Markdown>
            </div>
            {turn.imageAssetIds?.map((hash) => (
              <AssetImage key={hash} hash={hash} className="node-attached-image" alt="附件" />
            ))}
            <div className="prose">
              <Markdown>{run?.turnId === turn.id ? run.streamingAnswer : turn.answer}</Markdown>
            </div>
            {turn.status === 'error' && (
              <div className="inline-error" role="alert">
                {turn.error}
                <button
                  disabled={readOnly || !configured}
                  title={configured ? undefined : MODEL_REQUIRED}
                  onClick={() => onSend(id, turn.id)}
                >
                  重试
                </button>
              </div>
            )}
          </section>
        ))}
        {draft?.imageAssetIds.map((hash) => (
          <AssetImage key={hash} hash={hash} className="node-attached-image" alt="附件" />
        ))}
      </div>
      {(run ? run.toolStatus || !run.streamingAnswer : !configured && draft?.text.trim()) && (
        <span className="node-generation-status" role="status">
          {run ? (run.toolStatus ?? '处理中') : MODEL_REQUIRED}
        </span>
      )}
      <footer>
        <textarea
          ref={input}
          rows={1}
          readOnly={blocked}
          aria-label={placeholder}
          placeholder={placeholder}
          value={draft?.text ?? ''}
          onChange={(event) => store.draft(id, event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key !== 'Enter' ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229
            )
              return;
            event.preventDefault();
            if (canSend) onSend(id);
          }}
        />
        {run ? (
          <button className="secondary-button stop-button" onClick={() => store.abortRun(id)}>
            <Square size={12} />
            停止
          </button>
        ) : (
          <button
            className="primary-button"
            disabled={!canSend}
            title={configured ? undefined : MODEL_REQUIRED}
            onClick={() => onSend(id)}
          >
            发送
          </button>
        )}
      </footer>
    </section>
  );
}
