import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import {
  Archive,
  BookOpen,
  Copy,
  Pencil,
  ArrowUpRight,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Network,
  Send,
  Square,
  UnfoldVertical,
  Trash2,
} from 'lucide-react';
import type {
  DockSide,
  GenerationRun,
  GraphNode,
  InputSource,
  NodeViewState,
  Rect,
  NodeSizePreset,
  SourceSelection,
  Turn,
} from '../core/types';
import { MODEL_REQUIRED, NODE_SIZES, lastAnswered, wholeSource } from '../core/types';
import { store, useNode, useNodeDraft, useNodeRun, useNodeView } from '../core/store';
import { enterReading } from './reading/readingActions';
import { canCollapse } from '../core/graph';
import { PdfView } from './PdfView';
import { FloatingMenu } from './FloatingMenu';
import type { ReferenceHighlight } from '../core/references';
import { NodeMaterial } from './canvas/NodeMaterial';
import { ReferenceChip, SelectionPreview } from './canvas/ReferenceChip';
import { keepReadingPosition, useReadingPosition } from '../services/readingPosition';
import { useStickyBottomScroll } from './useStickyBottomScroll';
import { AssetImage } from './AssetImage';
import { Markdown } from './Markdown';
import { imageFromFile } from '../services/capture';
import { makeAsset, parseDataUrl } from '../services/assets';
import { putAsset } from '../services/persistence';

export interface NodeActions {
  onDock: (nodeId: string, side?: DockSide) => void;
  onResize: (event: PointerEvent, node: GraphNode) => void;
  onArrow: (event: PointerEvent, sources: InputSource[]) => void;
  onArchive: (ids: string[], branch?: boolean) => void;
  onArchivedSource: (id: string) => void;
  onDelete: (ids: string[]) => void;
  onReference: (sources: InputSource[]) => void;
  onEditTurn: (id: string, turnId: string) => void;
  onCollapse: (id: string) => void;
  onContext: (id: string) => void;
  onLocate: (source: InputSource) => void;
  onSend: (id: string, retry?: string) => void;
  onCancel: (id: string) => void;
  onError: (message: string) => void;
}

interface NodeWindowProps extends Rect {
  nodeId: string;
  canvasId: string;
  selected: boolean;
  cut: boolean;
  focus: boolean;
  selection?: SourceSelection;
  highlights: ReferenceHighlight[];
  firstQuestionAnnotated: boolean;
  dock?: DockSide;
  followPaused: boolean;
  opacity: number;
  readOnly: boolean;
  configured: boolean;
  actions: NodeActions;
  search?: ReactNode;
}

const noHighlights: ReferenceHighlight[] = [];

const TurnView = memo(function TurnView({
  turn,
  nodeId,
  run,
  configured,
  readOnly,
  highlights,
  selection,
  opacity,
  forkAfter,
  forkActive,
  actions,
}: {
  turn: Turn;
  nodeId: string;
  run?: GenerationRun;
  configured: boolean;
  readOnly: boolean;
  highlights: ReferenceHighlight[];
  selection?: SourceSelection;
  opacity: number;
  forkAfter?: string;
  forkActive?: boolean;
  actions: NodeActions;
}) {
  const answer = run?.streamingAnswer ?? turn.answer;
  const source: InputSource = { sourceId: nodeId, selection: { kind: 'whole', quote: '', turnId: turn.id } };
  return (
    <section
      className="dialog-turn"
      data-ink-source={nodeId}
      data-turn-id={turn.id}
      data-fork-after={forkAfter}
      data-fork-active={forkActive ? 'true' : undefined}
    >
      <div className="question-text">
        <Markdown>{turn.question}</Markdown>
      </div>
      {turn.status === 'answered' && (
        <div className="turn-actions" data-controls>
          <button
            disabled={readOnly}
            onPointerDown={(event) => actions.onArrow(event, [source])}
            onClick={(event) => event.detail === 0 && actions.onReference([source])}
          >
            <ArrowUpRight size={14} />
            从此轮引出分支
          </button>
          <button disabled={readOnly} onClick={() => actions.onEditTurn(nodeId, turn.id)}>
            <Pencil size={14} />
            修改并另起分支
          </button>
          <button
            onClick={() =>
              void navigator.clipboard
                .writeText(`${turn.question}\n\n${turn.answer}`)
                .catch((error: Error) => actions.onError(error.message))
            }
          >
            <Copy size={14} />
            复制
          </button>
        </div>
      )}
      {turn.imageAssetIds?.map((hash) => (
        <AssetImage key={hash} hash={hash} className="node-attached-image" alt="附件" />
      ))}
      <NodeMaterial
        nodeId={turn.status === 'answered' ? nodeId : undefined}
        turnId={turn.id}
        text={answer}
        highlights={highlights}
        selection={selection}
        opacity={opacity}
      />
      {turn.status === 'error' && (
        <div className="inline-error" role="alert">
          {turn.error}
          <button
            disabled={readOnly || !configured}
            title={configured ? undefined : MODEL_REQUIRED}
            onClick={() => actions.onSend(nodeId, turn.id)}
          >
            重试
          </button>
        </div>
      )}
    </section>
  );
});

export const NodeWindow = memo(function NodeWindow(props: NodeWindowProps) {
  const { nodeId, canvasId, selected, focus, selection, readOnly, configured, dock, opacity, actions } =
    props;
  const node = useNode(nodeId);
  const view = useNodeView(canvasId, nodeId);
  const draft = useNodeDraft(nodeId);
  const run = useNodeRun(nodeId);
  const [menu, setMenu] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [pastingImage, setPastingImage] = useState(false);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const followUpRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const turnList = useRef<HTMLDivElement>(null);
  const compact = node?.kind === 'dialog' && props.height < 340;
  useEffect(() => {
    if (!compact) setComposerOpen(false);
  }, [compact]);
  const questionMatchesTitle = node?.turns[0]?.question === node?.title && !props.firstQuestionAnnotated;
  const updateView = useCallback(
    (patch: Partial<NodeViewState>) => store.nodeView(canvasId, nodeId, patch),
    [canvasId, nodeId],
  );
  const highlightsByTurn = useMemo(() => {
    const groups = new Map<string | undefined, ReferenceHighlight[]>();
    for (const ref of props.highlights) {
      const id = ref.selection.turnId;
      const group = groups.get(id) ?? [];
      group.push(ref);
      groups.set(id, group);
    }
    return groups;
  }, [props.highlights]);
  useReadingPosition(scrollRef, view, !!node && !node.assetId);
  useEffect(() => {
    if (focus) input.current?.focus({ preventScroll: true });
  }, [focus]);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const turns = turnList.current;
    if (!scroll || !turns) return;
    const title = scroll.closest('.node-window')?.querySelector('.node-heading strong');
    const updateFade = () => {
      scroll.parentElement?.toggleAttribute(
        'data-overflow',
        scroll.scrollTop + scroll.clientHeight < scroll.scrollHeight - 1,
      );
      scroll.parentElement?.toggleAttribute(
        'data-question-in-title',
        questionMatchesTitle && !!title && title.scrollWidth <= title.clientWidth,
      );
    };
    const observer = new ResizeObserver(updateFade);
    observer.observe(scroll);
    observer.observe(turns);
    if (title) observer.observe(title);
    scroll.addEventListener('scroll', updateFade, { passive: true });
    updateFade();
    return () => {
      scroll.removeEventListener('scroll', updateFade);
      observer.disconnect();
    };
  }, [node?.kind, node?.title, questionMatchesTitle]);
  useStickyBottomScroll(scrollRef, {
    turns: node?.kind === 'dialog' ? node.turns : undefined,
    run,
    contentRef: turnList,
    initial: 'preserve',
  });
  if (!node) return null;
  const dialog = node.kind === 'dialog';
  const error = node.turns.some((turn) => turn.status === 'error');
  const status = run ? 'streaming' : error ? 'error' : node.turns.length ? 'answered' : 'draft';
  const latestAnswered = lastAnswered(node);
  const canReference = !dialog || !!latestAnswered;
  const placeholder = node.turns.length ? '继续追问…' : '输入问题…';
  const hasDraft = Boolean(draft?.text.trim() || draft?.imageAssetIds.length || pastingImage);
  const canCompose = dialog && !error && !run;
  const canCollapseComposer = canCompose && !readOnly && node.turns.length > 0 && compact;
  const showComposer = canCompose && (!canCollapseComposer || composerOpen || hasDraft || composerFocused);
  const hasLatestFork = Boolean(latestAnswered && highlightsByTurn.get(latestAnswered.id)?.length);
  const showForkHint = showComposer && !readOnly && composerFocused && hasLatestFork;
  const generationStatus = run
    ? (run.toolStatus ?? (run.streamingAnswer ? undefined : '处理中'))
    : !configured && draft?.text.trim()
      ? MODEL_REQUIRED
      : undefined;
  const sendNow = () => {
    if (readOnly || !configured || !draft?.text.trim() || pastingImage) return;
    setComposerOpen(false);
    setComposerFocused(false);
    actions.onSend(node.id);
  };
  const update = (patch: Partial<GraphNode>) => store.node(canvasId, nodeId, patch);
  const canvas = menu ? store.getCanvas(canvasId) : undefined;
  return (
    <article
      className={`node-window ${dialog ? 'question-node' : 'source-node'} ${compact ? 'compact-dialog' : ''} ${selected ? 'node-selected' : ''} ${props.cut ? 'node-cut' : ''} ${dock ? `docked-node docked-${dock}` : ''}`}
      data-node-id={node.id}
      data-kind={node.kind}
      data-status={status}
      style={{ left: props.x, top: props.y, width: props.width, height: props.height }}
    >
      <header className="node-header">
        <span className={`node-icon ${dialog ? 'question' : 'document'}`}>
          {dialog ? <MessageSquare size={17} /> : <FileText size={17} />}
        </span>
        <div className="node-heading">
          <strong title={node.title}>{node.title}</strong>
        </div>
        {dock && (
          <>
            {!dialog && (
              <button className="secondary-button" onClick={() => enterReading(canvasId, nodeId)}>
                阅读
              </button>
            )}
            <button
              className="secondary-button"
              disabled={readOnly}
              aria-pressed={props.followPaused}
              onClick={() =>
                store.view(canvasId, (v) => ({
                  ...v,
                  dockFollowPaused: { ...v.dockFollowPaused, [dock]: !v.dockFollowPaused[dock] },
                }))
              }
            >
              {props.followPaused ? '已暂停' : '跟随中'}
            </button>
          </>
        )}
        {!dock && (
          <div className="node-size-presets" data-controls>
            {(Object.keys(NODE_SIZES) as NodeSizePreset[]).map((size) => (
              <button
                key={size}
                disabled={readOnly}
                aria-pressed={
                  node.width === NODE_SIZES[size].width && node.height === NODE_SIZES[size].height
                }
                onClick={() => {
                  keepReadingPosition(scrollRef.current, () => flushSync(() => update(NODE_SIZES[size])));
                  // 选中的卡片显示在最上层，放大后不会被邻近卡片盖住。
                  store.interact({ selectedNodeIds: [nodeId], selectedInkIds: [], revealNodeIds: [nodeId] });
                }}
              >
                {size}
              </button>
            ))}
          </div>
        )}
        <button
          ref={menuAnchor}
          aria-expanded={menu}
          className="icon-button node-menu-toggle"
          aria-label={`节点菜单：${node.title}`}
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
            label={node.title}
          >
            {!dialog && (
              <button onClick={() => enterReading(canvasId, nodeId)}>
                <BookOpen size={15} />
                阅读
              </button>
            )}
            {(!dialog || dock) && !readOnly && (
              <div className="dock-options" role="group" aria-label="停靠">
                {(
                  [
                    [undefined, '浮动'],
                    ['left', '贴左'],
                    ['right', '贴右'],
                  ] as const
                ).map(([side, label]) => (
                  <button
                    key={label}
                    aria-pressed={dock === side}
                    disabled={dialog && !!side}
                    onClick={() => (actions.onDock(nodeId, side), setMenu(false))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => (actions.onContext(node.id), setMenu(false))}>
              <Network size={15} />
              查看上下文
            </button>
            {!readOnly && (
              <>
                <button
                  disabled={!canvas || !canCollapse(canvas, node.id)}
                  onClick={() => (actions.onCollapse(node.id), setMenu(false))}
                >
                  <UnfoldVertical size={15} />
                  折叠
                </button>
                <button onClick={() => (actions.onArchive([node.id]), setMenu(false))}>
                  <Archive size={15} />
                  归档
                </button>
                <button
                  onClick={() => {
                    actions.onArchive([node.id], true);
                    setMenu(false);
                  }}
                >
                  <Archive size={15} />
                  归档分支
                </button>
                <div className="menu-divider" role="separator" />
                <button
                  className="danger-action"
                  onClick={() => {
                    actions.onDelete([node.id]);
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
          {node.references.map((ref, index) => (
            <ReferenceChip
              key={ref.id}
              reference={ref}
              index={index}
              actions={actions}
              removable={!readOnly && !node.turns.length && node.references.length > 1}
              onRemove={() => update({ references: node.references.filter((item) => item.id !== ref.id) })}
            />
          ))}
          {node.frozenInputs?.map(
            (block) =>
              block.selection && (
                <SelectionPreview
                  key={block.id}
                  id={block.id}
                  title={block.sourceTitle}
                  selection={block.selection}
                />
              ),
          )}
        </div>
      ) : null}
      {props.search}
      {node.assetId ? (
        <PdfView
          node={node}
          width={props.width}
          view={view}
          update={updateView}
          selection={selection}
          references={props.highlights}
          opacity={opacity}
          readOnly={readOnly}
        />
      ) : (
        <div className="node-reading">
          <div ref={scrollRef} className="node-scroll">
            {dialog ? (
              <div ref={turnList} className="dialog-turns">
                {node.turns.map((turn, index) => {
                  const previousTurn = index > 0 ? node.turns[index - 1] : undefined;
                  const forkAfter =
                    previousTurn && highlightsByTurn.get(previousTurn.id)?.length
                      ? previousTurn.id
                      : undefined;
                  const forkActive = Boolean(
                    forkAfter && selection?.kind === 'whole' && selection.turnId === forkAfter,
                  );
                  return (
                    <TurnView
                      key={turn.id}
                      turn={turn}
                      nodeId={nodeId}
                      run={run?.turnId === turn.id ? run : undefined}
                      configured={configured}
                      readOnly={readOnly}
                      selection={selection?.turnId === turn.id ? selection : undefined}
                      highlights={highlightsByTurn.get(turn.id) ?? noHighlights}
                      opacity={opacity}
                      forkAfter={forkAfter}
                      forkActive={forkActive}
                      actions={actions}
                    />
                  );
                })}
                {draft?.imageAssetIds.map((hash) => (
                  <AssetImage key={hash} hash={hash} className="node-attached-image" alt="附件" />
                ))}
              </div>
            ) : (
              <NodeMaterial
                nodeId={node.id}
                inkSource={node.id}
                text={node.content}
                plainText={node.documentFormat === 'text'}
                highlights={props.highlights}
                selection={selection}
                opacity={opacity}
              >
                {node.imageAssetId && (
                  <AssetImage
                    hash={node.imageAssetId}
                    className="node-attached-image"
                    alt={node.title}
                    inkSource={node.id}
                  />
                )}
              </NodeMaterial>
            )}
          </div>
        </div>
      )}
      {showComposer && (
        <div className="chat-composer" data-controls>
          {showForkHint && (
            <p className="fork-continue-hint" role="note">
              此处续聊不会同步到已有分支
            </p>
          )}
          <textarea
            ref={input}
            aria-label={placeholder}
            placeholder={placeholder}
            readOnly={readOnly}
            value={draft?.text ?? ''}
            onFocus={() => setComposerFocused(true)}
            onBlur={() => setComposerFocused(false)}
            onChange={(event) => store.draft(nodeId, event.target.value)}
            onPaste={(event) => {
              if (readOnly) return;
              const image = [...event.clipboardData.files].find((file) => file.type.startsWith('image/'));
              if (!image) return;
              event.preventDefault();
              setPastingImage(true);
              void imageFromFile(image)
                .then((url) => makeAsset(parseDataUrl(url), image.name))
                .then(async (asset) => {
                  await putAsset(asset);
                  const current = store.get().draftsByNodeId[nodeId];
                  store.draft(nodeId, current?.text ?? '', [
                    ...new Set([...(current?.imageAssetIds ?? []), asset.hash]),
                  ]);
                  actions.onError('已添加图片');
                })
                .catch((failure: Error) => actions.onError(failure.message))
                .finally(() => setPastingImage(false));
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape' && canCollapseComposer && !hasDraft) {
                event.preventDefault();
                event.stopPropagation();
                setComposerOpen(false);
                setComposerFocused(false);
                requestAnimationFrame(() => followUpRef.current?.focus({ preventScroll: true }));
                return;
              }
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault();
                sendNow();
              }
            }}
          />
        </div>
      )}
      {dialog && (
        <footer className="node-footer" data-controls>
          <button className="context-button" onClick={() => actions.onContext(node.id)}>
            <Network size={13} />
            {node.references.length +
              (node.frozenInputs?.filter((block) => block.selection).length ?? 0)}{' '}
            处引用
          </button>
          {generationStatus && (
            <span className="node-generation-status" role="status" title={generationStatus}>
              {generationStatus}
            </span>
          )}
          {!run && !error && showComposer && (
            <button
              className="primary-button send-button"
              disabled={readOnly || !configured || !draft?.text.trim() || pastingImage}
              title={!configured ? MODEL_REQUIRED : undefined}
              onClick={sendNow}
            >
              <Send size={14} />
              发送
            </button>
          )}
          {!run && !error && !showComposer && canCollapseComposer && (
            <button
              ref={followUpRef}
              className="icon-button send-button"
              title="继续追问"
              aria-label="继续追问"
              onClick={() => (
                setComposerOpen(true),
                requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
              )}
            >
              <Send size={14} />
            </button>
          )}
          {run && (
            <button className="secondary-button stop-button" onClick={() => actions.onCancel(node.id)}>
              <Square size={12} />
              停止
            </button>
          )}
        </footer>
      )}
      {canReference && !readOnly && (
        <button
          className="output-port"
          title="引出提问"
          aria-label={`引用：${node.title}`}
          onPointerDown={(e) => actions.onArrow(e, [wholeSource(node)])}
          onClick={(e) => e.detail === 0 && actions.onReference([wholeSource(node)])}
        >
          <ArrowUpRight size={14} />
        </button>
      )}
      {!readOnly && (
        <button
          className={dock ? `dock-resize-handle dock-resize-${dock}` : 'resize-handle'}
          aria-label={`调整大小：${node.title}`}
          onPointerDown={(event) => actions.onResize(event, node)}
        />
      )}
    </article>
  );
});
