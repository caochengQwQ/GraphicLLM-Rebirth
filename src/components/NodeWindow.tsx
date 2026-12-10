import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import {
  Archive,
  Copy,
  Pencil,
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
import { store, useNode, useNodeDraft, useNodeRun, useNodeView, useWorkspaceSelector } from '../core/store';
import { canCollapse } from '../core/graph';
import { PdfView } from './PdfView';
import { FloatingMenu } from './FloatingMenu';
import { referenceColor, type ReferenceHighlight } from '../core/references';
import { NodeMaterial } from './canvas/NodeMaterial';
import { useReadingPosition } from '../services/readingPosition';
import { AssetImage } from './AssetImage';
import { imageFromFile } from '../services/capture';
import { makeAsset, parseDataUrl } from '../services/assets';
import { putAsset } from '../services/persistence';

export interface NodeActions {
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
  joint: boolean;
  dock?: DockSide;
  followPaused: boolean;
  opacity: number;
  readOnly: boolean;
  configured: boolean;
  actions: NodeActions;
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
  actions: NodeActions;
}) {
  const answer = run?.streamingAnswer ?? turn.answer;
  const source: InputSource = { sourceId: nodeId, selection: { kind: 'whole', quote: '', turnId: turn.id } };
  return (
    <section className="dialog-turn" data-ink-source={nodeId} data-turn-id={turn.id}>
      <div className="question-text">{turn.question}</div>
      {turn.status === 'answered' && (
        <div className="turn-actions" data-controls>
          <button
            disabled={readOnly}
            onPointerDown={(event) => actions.onArrow(event, [source])}
            onClick={(event) => {
              if (event.detail === 0) actions.onReference([source]);
            }}
          >
            <ArrowUpRight size={14} />
            从此轮引出分支
          </button>
          <button disabled={readOnly} onClick={() => actions.onEditTurn(nodeId, turn.id)}>
            <Pencil size={14} />
            修改并另起分支
          </button>
          <button
            onClick={() => {
              void navigator.clipboard
                .writeText(`${turn.question}\n\n${turn.answer}`)
                .catch((error: Error) => actions.onError(error.message));
            }}
          >
            <Copy size={14} />
            复制
          </button>
        </div>
      )}
      {turn.imageAssetIds?.map((hash) => (
        <AssetImage key={hash} hash={hash} className="node-attached-image" alt="节点附图" />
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

function ReferenceChip({
  reference,
  actions,
  removable,
  onRemove,
}: {
  reference: GraphNode['references'][number];
  actions: NodeActions;
  removable: boolean;
  onRemove: () => void;
}) {
  const sourceTitle = useWorkspaceSelector(({ document }) => document.nodesById[reference.sourceId]?.title);
  const archived = useWorkspaceSelector(
    ({ document }) => !!document.nodesById[reference.sourceId]?.archivedAt,
  );
  const { selection } = reference;
  return (
    <div
      className="reference-chip"
      style={{ '--reference-color': referenceColor(reference.id) } as CSSProperties}
    >
      <button
        title={selection.quote || '引用整个来源'}
        onClick={() =>
          archived ? actions.onArchivedSource(reference.sourceId) : actions.onLocate(reference)
        }
      >
        <span className="ref-dot" />
        <span>
          {sourceTitle}
          {selection.pageIndex !== undefined ? ` · p.${selection.pageIndex + 1}` : ''}
          <small>{selection.kind === 'whole' ? '整个来源' : selection.quote || '选中区域（图像）'}</small>
        </span>
      </button>
      {removable && (
        <button aria-label="移除引用" className="remove-ref" onClick={onRemove}>
          ×
        </button>
      )}
    </div>
  );
}

export const NodeWindow = memo(function NodeWindow(props: NodeWindowProps) {
  const { nodeId, canvasId, selected, focus, selection, readOnly, configured, dock, opacity, actions } =
    props;
  const node = useNode(nodeId);
  const view = useNodeView(canvasId, nodeId);
  const draft = useNodeDraft(nodeId);
  const run = useNodeRun(nodeId);
  const [menu, setMenu] = useState(false);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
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
  if (!node) return null;
  const dialog = node.kind === 'dialog';
  const error = node.turns.some((turn) => turn.status === 'error');
  const status = run ? 'streaming' : error ? 'error' : node.turns.length ? 'answered' : 'draft';
  const canReference = !dialog || !!lastAnswered(node);
  const placeholder = node.turns.length ? '继续追问…' : '输入问题…';
  const update = (patch: Partial<GraphNode>) => store.node(canvasId, nodeId, patch);
  const canvas = menu ? store.getCanvas(canvasId) : undefined;
  return (
    <article
      className={`node-window ${dialog ? 'question-node' : 'source-node'} ${selected ? 'node-selected' : ''} ${props.cut ? 'node-cut' : ''} ${dock ? `docked-node docked-${dock}` : ''}`}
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
          <button
            className="secondary-button"
            disabled={readOnly}
            aria-pressed={props.followPaused}
            onClick={() =>
              store.view(canvasId, (view) => ({
                ...view,
                dockFollowPaused: { ...view.dockFollowPaused, [dock]: !view.dockFollowPaused[dock] },
              }))
            }
          >
            {props.followPaused ? '已暂停' : '跟随中'}
          </button>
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
                onClick={() => update(NODE_SIZES[size])}
              >
                {size}
              </button>
            ))}
          </div>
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
                        store.dock(canvasId, nodeId, side);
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
                actions.onContext(node.id);
                setMenu(false);
              }}
            >
              <Network size={15} />
              查看上下文
            </button>
            {!readOnly && (
              <>
                <button
                  disabled={!canvas || !canCollapse(canvas, node.id)}
                  onClick={() => {
                    actions.onCollapse(node.id);
                    setMenu(false);
                  }}
                >
                  <UnfoldVertical size={15} />
                  折叠
                </button>
                <button
                  onClick={() => {
                    actions.onArchive([node.id]);
                    setMenu(false);
                  }}
                >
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
          {node.references.map((ref) => (
            <ReferenceChip
              key={ref.id}
              reference={ref}
              actions={actions}
              removable={!readOnly && !node.turns.length && node.references.length > 1}
              onRemove={() => update({ references: node.references.filter((item) => item.id !== ref.id) })}
            />
          ))}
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
          update={updateView}
          selection={selection}
          references={props.highlights}
          opacity={opacity}
          readOnly={readOnly}
        />
      ) : (
        <div ref={scrollRef} className="node-scroll">
          {dialog ? (
            node.turns.map((turn) => (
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
                actions={actions}
              />
            ))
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
                <AssetImage hash={node.imageAssetId} className="node-attached-image" alt="节点附图" />
              )}
            </NodeMaterial>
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
            onChange={(event) => store.draft(nodeId, event.target.value)}
            onPaste={(event) => {
              if (readOnly) return;
              const image = [...event.clipboardData.files].find((file) => file.type.startsWith('image/'));
              if (!image) return;
              event.preventDefault();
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
                .catch((failure: Error) => actions.onError(failure.message));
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
                actions.onSend(node.id);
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
              onClick={() => actions.onSend(node.id)}
            >
              <Send size={14} />
              发送
            </button>
          )}
          {run && (
            <button className="stop-button" onClick={() => actions.onCancel(node.id)}>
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
          onPointerDown={(event) => actions.onArrow(event, [wholeSource(node)])}
          onClick={(event) => {
            if (event.detail === 0) actions.onReference([wholeSource(node)]);
          }}
        >
          <ArrowUpRight size={14} />
        </button>
      )}
      {!readOnly && (
        <button
          className={dock ? `dock-resize-handle dock-resize-${dock}` : 'resize-handle'}
          aria-label={`调整大小：${node.title}`}
          onPointerDown={(event) => actions.onResize(event, node)}
        >
          <Grip size={13} />
        </button>
      )}
    </article>
  );
});
