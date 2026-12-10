import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import {
  Archive,
  ArrowUpRight,
  FileText,
  Grip,
  MessageSquare,
  MoreHorizontal,
  Network,
  Send,
  Square,
  UnfoldVertical,
  Trash2,
} from 'lucide-react';
import type {
  Canvas,
  DockSide,
  Draft,
  GenerationRun,
  GraphNode,
  InputSource,
  NodeViewState,
  Rect,
  SourceSelection,
  Turn,
} from '../core/types';
import { MODEL_REQUIRED, defaultNodeView, lastAnswered, wholeSource } from '../core/types';
import { canCollapse } from '../core/graph';
import { dockSide } from '../core/docking';
import { Markdown } from './Markdown';
import { PdfView } from './PdfView';
import { FloatingMenu } from './FloatingMenu';
import { selectionRect } from '../services/selection';
import { referenceColor, type ReferenceHighlight } from '../core/references';
import { ReferenceHighlights } from './ReferenceHighlights';
import { useReadingPosition } from '../services/readingPosition';
import { AssetImage } from './AssetImage';
import { imageFromFile } from '../services/capture';
import { makeAsset, parseDataUrl } from '../services/assets';
import { putAsset } from '../services/persistence';

export interface NodeWindowProps {
  node: GraphNode;
  canvas: Canvas;
  selected: boolean;
  cut?: boolean;
  focus: boolean;
  selection?: SourceSelection;
  highlights: ReferenceHighlight[];
  joint?: boolean;
  readOnly: boolean;
  configured: boolean;
  draft?: Draft;
  run?: GenerationRun;
  updateView: (patch: Partial<NodeViewState>) => void;
  update: (patch: Partial<GraphNode>) => void;
  onDraft: (text: string, images?: string[]) => void;
  onAttach: (hash: string) => void;
  onDock: (side?: DockSide) => void;
  onFollow: (side: DockSide) => void;
  onMove: (event: PointerEvent, node: GraphNode) => void;
  onResize: (event: PointerEvent, node: GraphNode) => void;
  onArrow: (event: PointerEvent, sources: InputSource[]) => void;
  onSelect: (event: PointerEvent, id: string) => void;
  onArchive: (ids: string[], branch?: boolean) => void;
  onDelete: (ids: string[]) => void;
  onReference: (sources: InputSource[]) => void;
  onCollapse: (id: string) => void;
  onContext: (id: string) => void;
  onLocate: (source: InputSource) => void;
  onSend: (id: string, retry?: string) => void;
  onCancel: (id: string) => void;
  onError: (message: string) => void;
}

function Material({
  nodeId,
  turnId,
  text,
  plainText,
  children,
  highlights,
  selection,
  opacity,
}: {
  nodeId?: string;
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

function TurnView({ turn, props }: { turn: Turn; props: NodeWindowProps }) {
  const { node, run, configured, readOnly, canvas } = props;
  const answer = run?.turnId === turn.id ? run.streamingAnswer : turn.answer;
  return (
    <section>
      <div className="question-text">{turn.question}</div>
      {turn.imageAssetIds?.map((hash) => (
        <AssetImage key={hash} hash={hash} className="node-attached-image" alt="节点附图" />
      ))}
      <Material
        nodeId={turn.status === 'answered' ? node.id : undefined}
        turnId={turn.id}
        text={answer}
        highlights={props.highlights.filter((ref) => ref.selection.turnId === turn.id)}
        selection={props.selection?.turnId === turn.id ? props.selection : undefined}
        opacity={canvas.view.referenceOpacity}
      />
      {turn.status === 'error' && (
        <div className="inline-error" role="alert">
          {turn.error || '生成失败。'}
          <button
            disabled={readOnly || !configured || !!run}
            title={configured ? undefined : MODEL_REQUIRED}
            onClick={() => props.onSend(node.id, turn.id)}
          >
            重试
          </button>
        </div>
      )}
    </section>
  );
}

export function NodeWindow(props: NodeWindowProps) {
  const { node, selected, focus, update, canvas, selection, readOnly, configured, draft, run } = props;
  const [menu, setMenu] = useState(false);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const view = canvas.view.nodes[node.id] ?? defaultNodeView;
  const dock = dockSide(canvas.view, node.id);
  const dialog = node.kind === 'dialog';
  const error = node.turns.some((turn) => turn.status === 'error');
  const status = run ? 'streaming' : error ? 'error' : node.turns.length ? 'answered' : 'draft';
  const canReference = !dialog || !!lastAnswered(node);
  const placeholder = node.turns.length ? '继续追问…' : '输入问题…';
  useReadingPosition(scrollRef, view, !node.assetId);
  useEffect(() => {
    if (focus) input.current?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <article
      className={`node-window ${dialog ? 'question-node' : 'source-node'} ${selected ? 'node-selected' : ''} ${props.cut ? 'node-cut' : ''} ${dock ? `docked-node docked-${dock}` : ''}`}
      data-node-id={node.id}
      data-kind={node.kind}
      data-status={status}
      style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
    >
      <header
        className="node-header"
        onPointerDown={(event) => {
          if ((event.target as Element).closest('button,input')) return;
          props.onSelect(event, node.id);
          if (!dock && !readOnly) props.onMove(event, node);
        }}
      >
        <span className={`node-icon ${dialog ? 'question' : 'document'}`}>
          {dialog ? <MessageSquare size={17} /> : <FileText size={17} />}
        </span>
        <div className="node-heading">
          <strong title={node.title}>{node.title}</strong>
        </div>
        {dock && (
          <button
            className="secondary-button"
            disabled={readOnly}
            aria-pressed={canvas.view.dockFollowPaused[dock]}
            onClick={() => props.onFollow(dock)}
          >
            {canvas.view.dockFollowPaused[dock] ? '已暂停' : '跟随中'}
          </button>
        )}
        {props.joint && (
          <span className="joint-node-badge" title="左右联合引用 · 随画布滚动">
            ↔
          </span>
        )}
        <button
          ref={menuAnchor}
          aria-expanded={menu}
          className="icon-button node-menu-toggle"
          aria-label={`更多操作：${node.title}`}
          onClick={() => setMenu(!menu)}
        >
          <MoreHorizontal size={19} />
        </button>
        {menu && (
          <FloatingMenu
            open={menu}
            close={() => setMenu(false)}
            anchor={menuAnchor}
            placement="bottom-end"
            className="node-menu"
            label={`节点菜单：${node.title}`}
          >
            {(!dialog || dock) && !readOnly && (
              <div className="dock-options">
                {(
                  [
                    [undefined, '浮动'],
                    ['left', '贴左'],
                    ['right', '贴右'],
                  ] as const
                )
                  .filter(([side]) => !dialog || !side)
                  .map(([side, label]) => (
                    <button
                      key={label}
                      className={dock === side ? 'active' : ''}
                      onClick={() => {
                        props.onDock(side);
                        setMenu(false);
                      }}
                    >
                      {label}
                    </button>
                  ))}
              </div>
            )}
            <button
              onClick={() => {
                props.onContext(node.id);
                setMenu(false);
              }}
            >
              <Network size={15} />
              查看上下文
            </button>
            {!readOnly && (
              <>
                <button
                  disabled={!canCollapse(canvas, node.id)}
                  onClick={() => {
                    props.onCollapse(node.id);
                    setMenu(false);
                  }}
                >
                  <UnfoldVertical size={15} />
                  折叠
                </button>
                <button
                  onClick={() => {
                    props.onArchive([node.id]);
                    setMenu(false);
                  }}
                >
                  <Archive size={15} />
                  归档
                </button>
                <button
                  onClick={() => {
                    props.onArchive([node.id], true);
                    setMenu(false);
                  }}
                >
                  <Archive size={15} />
                  归档分支
                </button>
                <button
                  className="danger-action"
                  onClick={() => {
                    props.onDelete([node.id]);
                    setMenu(false);
                  }}
                >
                  <Trash2 size={15} />
                  删除
                </button>
              </>
            )}
          </FloatingMenu>
        )}
      </header>
      {dialog && (node.references.length || node.frozenInputs?.length) ? (
        <div className="reference-list" data-controls>
          {node.references.map((ref) => {
            const source = canvas.nodes.find((item) => item.id === ref.sourceId);
            return (
              <div
                key={ref.id}
                className="reference-chip"
                style={{ '--reference-color': referenceColor(ref.id) } as CSSProperties}
              >
                <button title={ref.selection.quote || '引用整个来源'} onClick={() => props.onLocate(ref)}>
                  <span className="ref-dot" />
                  <span>
                    {source?.title}
                    {ref.selection.pageIndex !== undefined ? ` · p.${ref.selection.pageIndex + 1}` : ''}
                    <small>
                      {ref.selection.kind === 'whole'
                        ? '整个来源'
                        : ref.selection.quote || '选中区域（图像）'}
                    </small>
                  </span>
                </button>
                {!readOnly && !node.turns.length && node.references.length > 1 && (
                  <button
                    aria-label="移除引用"
                    className="remove-ref"
                    onClick={() =>
                      update({ references: node.references.filter((item) => item.id !== ref.id) })
                    }
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          {node.frozenInputs
            ?.filter((block) => block.selection)
            .map((block) => (
              <div key={block.id} className="reference-chip">
                <span>{block.sourceTitle}</span>
              </div>
            ))}
        </div>
      ) : null}
      {node.assetId ? (
        <PdfView
          node={node}
          view={view}
          update={props.updateView}
          selection={selection}
          references={props.highlights}
          opacity={canvas.view.referenceOpacity}
          readOnly={readOnly}
        />
      ) : (
        <div ref={scrollRef} className="node-scroll">
          {dialog ? (
            node.turns.map((turn) => <TurnView key={turn.id} turn={turn} props={props} />)
          ) : (
            <Material
              nodeId={node.id}
              text={node.content}
              plainText={node.documentFormat === 'text'}
              highlights={props.highlights}
              selection={selection}
              opacity={canvas.view.referenceOpacity}
            >
              {node.imageAssetId && (
                <AssetImage hash={node.imageAssetId} className="node-attached-image" alt="节点附图" />
              )}
            </Material>
          )}
          {draft?.imageAssetIds.map((hash) => (
            <AssetImage key={hash} hash={hash} className="node-attached-image" alt="节点附图" />
          ))}
        </div>
      )}
      {dialog && !error && !run && (
        <div className="chat-composer" data-controls>
          <textarea
            ref={input}
            aria-label={placeholder}
            placeholder={placeholder}
            readOnly={readOnly}
            value={draft?.text ?? ''}
            onChange={(event) => props.onDraft(event.target.value)}
            onPaste={(event) => {
              if (readOnly) return;
              const image = [...event.clipboardData.files].find((file) => file.type.startsWith('image/'));
              if (!image) return;
              event.preventDefault();
              void imageFromFile(image)
                .then((url) => makeAsset(parseDataUrl(url), image.name))
                .then(async (asset) => {
                  await putAsset(asset);
                  props.onAttach(asset.hash);
                })
                .catch((failure: Error) => props.onError(failure.message));
            }}
            onKeyDown={(event) => {
              if (
                (event.ctrlKey || event.metaKey) &&
                event.key === 'Enter' &&
                !event.nativeEvent.isComposing &&
                configured &&
                !readOnly
              ) {
                event.preventDefault();
                props.onSend(node.id);
              }
            }}
          />
        </div>
      )}
      {dialog && (
        <footer className="node-footer" data-controls>
          <button className="context-button" onClick={() => props.onContext(node.id)}>
            <Network size={13} />
            {node.references.length +
              (node.frozenInputs?.filter((block) => block.selection).length ?? 0)}{' '}
            处引用
          </button>
          {run?.toolStatus && (
            <span
              role="status"
              title={run.toolStatus}
              style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {run.toolStatus}
            </span>
          )}
          {!run && !error && (
            <button
              className="send-button"
              disabled={readOnly || !configured || !draft?.text.trim()}
              title={!configured ? MODEL_REQUIRED : undefined}
              onClick={() => props.onSend(node.id)}
            >
              <Send size={14} />
              发送
            </button>
          )}
          {run && (
            <button className="stop-button" onClick={() => props.onCancel(node.id)}>
              <Square size={12} />
              停止
            </button>
          )}
        </footer>
      )}
      {canReference && !readOnly && (
        <button
          className="output-port"
          title="拖动箭头 · 引用整个来源"
          aria-label={`引出引用：${node.title}`}
          onPointerDown={(event) => props.onArrow(event, [wholeSource(node)])}
          onClick={(event) => {
            if (event.detail === 0) props.onReference([wholeSource(node)]);
          }}
        >
          <ArrowUpRight size={14} />
        </button>
      )}
      {!readOnly && (
        <button
          className={dock ? `dock-resize-handle dock-resize-${dock}` : 'resize-handle'}
          aria-label={`调整大小：${node.title}`}
          onPointerDown={(event) => props.onResize(event, node)}
        >
          <Grip size={13} />
        </button>
      )}
    </article>
  );
}
