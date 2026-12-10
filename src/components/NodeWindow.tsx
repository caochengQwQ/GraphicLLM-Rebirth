import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import {
  Archive,
  ArrowUpRight,
  ChevronDown,
  FileText,
  Grip,
  MessageSquare,
  MoreHorizontal,
  Network,
  Send,
  Square,
  Sparkles,
  UnfoldVertical,
  Trash2,
} from 'lucide-react';
import type { Canvas, GraphNode, InkStroke, InputSource, Rect, SourceSelection } from '../core/types';
import { wholeSource } from '../core/types';
import { canCollapse } from '../core/graph';
import { pathD } from '../core/geometry';
import { Markdown } from './Markdown';
import { PdfView } from './PdfView';
import { FloatingMenu } from './FloatingMenu';
import { selectionRect } from '../services/selection';
import { referenceColor, type ReferenceHighlight } from '../core/references';
import { ReferenceHighlights } from './ReferenceHighlights';
import { useReadingPosition } from '../services/readingPosition';

export interface NodeWindowProps {
  node: GraphNode;
  canvas: Canvas;
  selected: boolean;
  cut?: boolean;
  focus: boolean;
  ink: InkStroke[];
  selection?: SourceSelection;
  highlights: ReferenceHighlight[];
  joint?: boolean;
  update: (patch: Partial<GraphNode>, history?: boolean) => void;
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
  onSend: (id: string) => void;
  onCancel: (id: string) => void;
}

export function NodeWindow(props: NodeWindowProps) {
  const { node, selected, focus, update, canvas, ink, selection } = props;
  const [menu, setMenu] = useState(false);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useReadingPosition(scrollRef, node, update, !node.assetId);
  const [highlight, setHighlight] = useState<Rect>();
  const isQuestion = node.kind === 'question',
    isAnswered = node.status === 'answered';
  const canReference = !isQuestion || isAnswered;
  useEffect(() => {
    if (focus) {
      input.current?.focus({ preventScroll: true });
    }
  }, [focus]);
  useLayoutEffect(() => {
    const surface = contentRef.current;
    if (!surface || !selection || selection.kind === 'whole') {
      setHighlight(undefined);
      return;
    }
    const updateHighlight = () => {
      const box = selectionRect(surface, selection),
        parent = surface.getBoundingClientRect();
      const zoom = parent.width / surface.offsetWidth;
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
    updateHighlight();
    const observer = new ResizeObserver(updateHighlight);
    observer.observe(surface);
    return () => observer.disconnect();
  }, [selection, node.width, node.content, node.answer]);
  return (
    <article
      className={`node-window ${isQuestion ? 'question-node' : 'source-node'} ${selected ? 'node-selected' : ''} ${props.cut ? 'node-cut' : ''} ${node.dock ? `docked-node docked-${node.dock}` : ''}`}
      data-node-id={node.id}
      data-kind={node.kind}
      data-status={node.status}
      style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
    >
      <header
        className="node-header"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('button,input')) return;
          props.onSelect(e, node.id);
          if (!node.dock) props.onMove(e, node);
        }}
      >
        <span className={`node-icon ${node.kind}`}>
          {node.kind === 'document' ? <FileText size={17} /> : <MessageSquare size={17} />}
        </span>
        <div className="node-heading">
          <span className="node-eyebrow">
            {node.kind === 'document'
              ? node.assetId
                ? 'PDF 文档'
                : node.documentFormat === 'markdown'
                  ? 'Markdown 文档'
                  : '阅读材料'
              : node.kind === 'conversation'
                ? 'AI 对话基底'
                : '问题分支'}
          </span>
          <strong title={node.title}>{node.title}</strong>
        </div>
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
            {!isQuestion && (
              <div className="dock-options">
                <span>显示方式</span>
                {(
                  [
                    [undefined, '窗口化'],
                    ['left', '固定左侧'],
                    ['right', '固定右侧'],
                  ] as const
                ).map(([dock, label]) => (
                  <button
                    key={label}
                    className={node.dock === dock ? 'active' : ''}
                    onClick={() => {
                      update({
                        dock,
                        dockSize: node.dockSize ?? 380,
                      });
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
            <button
              disabled={!canCollapse(canvas, node.id)}
              onClick={() => {
                props.onCollapse(node.id);
                setMenu(false);
              }}
            >
              <UnfoldVertical size={15} />
              折叠中间节点
            </button>
            <button
              onClick={() => {
                props.onArchive([node.id]);
                setMenu(false);
              }}
            >
              <Archive size={15} />
              归档此节点
            </button>
            <button
              onClick={() => {
                props.onArchive([node.id], true);
                setMenu(false);
              }}
            >
              <Archive size={15} />
              归档独立分支
            </button>
            <button onClick={() => setMenu(false)}>
              <ChevronDown size={15} />
              收起菜单
            </button>
            <button
              className="danger-action"
              onClick={() => {
                props.onDelete([node.id]);
                setMenu(false);
              }}
            >
              <Trash2 size={15} />
              删除此节点
            </button>
          </FloatingMenu>
        )}
      </header>
      {isQuestion && (
        <div className="reference-list" data-controls>
          {node.references.map((ref) => {
            const source = canvas.nodes.find((n) => n.id === ref.sourceId);
            return (
              <div
                key={ref.id}
                className="reference-chip"
                style={{ '--reference-color': referenceColor(ref.id) } as CSSProperties}
              >
                <button title={ref.selection.quote || '引用整个来源'} onClick={() => props.onLocate(ref)}>
                  <span className="ref-dot" />
                  <span>
                    {source?.title ?? '未知来源'}
                    {ref.selection.pageIndex !== undefined ? ` · p.${ref.selection.pageIndex + 1}` : ''}
                    <small>
                      {ref.selection.kind === 'whole'
                        ? '整个来源'
                        : ref.selection.quote || '选中区域（图像）'}
                    </small>
                  </span>
                </button>
                {node.status === 'draft' && node.references.length > 1 && (
                  <button
                    aria-label="移除引用"
                    className="remove-ref"
                    onClick={() => update({ references: node.references.filter((r) => r.id !== ref.id) })}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {node.assetId ? (
        <PdfView
          node={node}
          update={update}
          ink={ink}
          selection={selection}
          references={props.highlights}
          opacity={canvas.referenceOpacity ?? 0.28}
        />
      ) : (
        <div ref={scrollRef} className="node-scroll">
          <div
            ref={contentRef}
            className="prose node-content"
            data-source-surface={canReference ? node.id : undefined}
            data-rotation="0"
          >
            {isQuestion ? (
              <>
                {node.status !== 'draft' && <div className="question-text">{node.question}</div>}
                {node.answer && (
                  <>
                    <div className="answer-label">
                      <Sparkles size={13} />
                      {node.answerMode === 'demo' ? '离线演示' : 'AI 回答'}
                    </div>
                    <Markdown>{node.answer}</Markdown>
                  </>
                )}
                {node.status === 'generating' && (
                  <span className="typing-indicator">
                    正在思考<span>•••</span>
                  </span>
                )}
              </>
            ) : (
              <>
                <Markdown plainText={node.documentFormat === 'text'}>{node.content}</Markdown>
                {node.kind === 'conversation' && ['generating', 'error'].includes(node.status) && (
                  <>
                    <div className="question-text">{node.question}</div>
                    <div className="answer-label">
                      <Sparkles size={13} />
                      {node.answerMode === 'demo' ? '离线演示' : 'AI 回答'}
                    </div>
                    <Markdown>{node.answer}</Markdown>
                    {node.status === 'generating' && <span className="typing-indicator">正在思考…</span>}
                  </>
                )}
              </>
            )}
            {node.image && (
              <img className="node-attached-image" src={node.image} alt="节点附图" draggable={false} />
            )}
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
            <ReferenceHighlights
              surface={contentRef}
              references={props.highlights}
              opacity={canvas.referenceOpacity ?? 0.28}
              revision={node.content + node.answer}
            />
            {ink.length > 0 && (
              <svg className="text-ink" viewBox="0 0 1 1" preserveAspectRatio="none">
                {ink.map((s) => (
                  <path
                    key={s.id}
                    d={pathD(s.points)}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={0.003}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
              </svg>
            )}
          </div>
          {node.status === 'draft' && isQuestion && (
            <textarea
              ref={input}
              className="question-input"
              aria-label="输入问题"
              placeholder="沿着这条线索，继续问…"
              value={node.question}
              onChange={(e) => update({ question: e.target.value }, false)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing)
                  props.onSend(node.id);
              }}
            />
          )}
          {node.status === 'error' && (
            <div className="inline-error" role="alert">
              {node.error || '生成失败。'}
              <button onClick={() => props.onSend(node.id)}>重试</button>
              <button onClick={() => update({ status: 'draft', answer: '', error: undefined })}>
                编辑问题
              </button>
            </div>
          )}
        </div>
      )}
      {node.kind === 'conversation' && (
        <div className="chat-composer" data-controls>
          <textarea
            ref={input}
            aria-label="对话消息"
            placeholder={node.content ? '继续对话…' : '直接开始一段 AI 对话…'}
            disabled={node.status === 'generating'}
            value={node.question}
            onChange={(e) => update({ question: e.target.value }, false)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing)
                props.onSend(node.id);
            }}
          />
        </div>
      )}
      <footer className="node-footer" data-controls>
        {isQuestion || node.kind === 'conversation' ? (
          <>
            <button className="context-button" onClick={() => props.onContext(node.id)}>
              <Network size={13} />
              {node.references.length} 处引用 · 上下文
            </button>
            {(node.status === 'draft' || (node.kind === 'conversation' && node.status !== 'generating')) && (
              <button
                className="send-button"
                disabled={!node.question.trim()}
                onClick={() => props.onSend(node.id)}
              >
                <Send size={14} />
                {node.kind === 'conversation' ? '发送' : '提问'}
              </button>
            )}
            {node.status === 'generating' && (
              <button className="stop-button" onClick={() => props.onCancel(node.id)}>
                <Square size={12} />
                停止
              </button>
            )}
            {isAnswered && isQuestion && <span className="footer-hint">选中片段，继续探索</span>}
          </>
        ) : (
          <>
            <span className="footer-hint">
              {node.assetId ? '选中文字或圈选区域' : '选中文字，或拖出整篇引用'}
            </span>
            <span className="source-badge">文档来源</span>
          </>
        )}
      </footer>
      {canReference && (
        <button
          className="output-port"
          title="拖动箭头 · 引用整个来源"
          aria-label={`引出引用：${node.title}`}
          onPointerDown={(e) => props.onArrow(e, [wholeSource(node)])}
          onClick={(event) => {
            if (event.detail === 0) props.onReference([wholeSource(node)]);
          }}
        >
          <ArrowUpRight size={14} />
        </button>
      )}
      <button
        className={node.dock ? `dock-resize-handle dock-resize-${node.dock}` : 'resize-handle'}
        aria-label={`调整大小：${node.title}`}
        onPointerDown={(e) => props.onResize(e, node)}
      >
        <Grip size={13} />
      </button>
    </article>
  );
}
