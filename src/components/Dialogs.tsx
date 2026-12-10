import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, FileText, FolderOpen, KeyRound, Network, Upload, X } from 'lucide-react';
import { buildContext } from '../core/graph';
import type { Canvas, DocumentFormat, InputSource, ProviderSettings } from '../core/types';
import { endpoint } from '../services/ai';
import { Markdown } from './Markdown';

export function Dialog({
  title,
  subtitle,
  children,
  close,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current!.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? 'dialog-wide' : ''}`}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="dialog-heading">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button className="icon-button" aria-label="关闭窗口" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function AddSourceDialog({
  close,
  onFiles,
  onText,
  onNewChat,
  busy,
}: {
  close: () => void;
  onFiles: (files: File[]) => void;
  onText: (
    title: string,
    content: string,
    kind: 'document' | 'conversation',
    documentFormat?: DocumentFormat,
  ) => void;
  onNewChat: () => void;
  busy: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'file' | 'text'>('file');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [kind, setKind] = useState<'document' | 'conversation'>('document');
  const [format, setFormat] = useState<DocumentFormat>('markdown');
  const [preview, setPreview] = useState(false);
  return (
    <Dialog title="添加一个思考的起点" subtitle="每份材料都是独立来源，你决定如何连接它们。" close={close}>
      <div className="dialog-tabs">
        <button className={tab === 'file' ? 'active' : ''} onClick={() => setTab('file')}>
          <Upload size={16} />
          导入文件
        </button>
        <button className={tab === 'text' ? 'active' : ''} onClick={() => setTab('text')}>
          <FileText size={16} />
          粘贴内容
        </button>
        <button onClick={onNewChat}>新建 AI 对话</button>
      </div>
      {tab === 'file' ? (
        <>
          <input
            ref={input}
            type="file"
            multiple
            accept=".pdf,.txt,.md,.markdown,.json"
            hidden
            onChange={(e) => onFiles([...(e.target.files ?? [])])}
          />
          <button
            className="file-drop"
            disabled={!!busy}
            onClick={() => input.current!.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onFiles([...e.dataTransfer.files]);
            }}
          >
            <FolderOpen size={32} />
            <strong>{busy || '选择文件，或拖放到这里'}</strong>
            <span>PDF、Markdown、纯文本、对话 JSON</span>
          </button>
          <p className="form-note">
            Markdown 支持 .md、.markdown，可显示表格、任务列表、代码和公式。对话 JSON 支持 messages
            数组，每条消息包含 role 和 content。
          </p>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (content.trim())
              onText(
                title.trim() || (kind === 'conversation' ? '已有对话' : '新文档'),
                content,
                kind,
                kind === 'document' ? format : undefined,
              );
          }}
        >
          <div className="form-row">
            <label>
              来源类型
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="document">文档 / 笔记</option>
                <option value="conversation">已有对话</option>
              </select>
            </label>
            {kind === 'document' && (
              <label>
                文档格式
                <select
                  aria-label="文档格式"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as DocumentFormat)}
                >
                  <option value="markdown">Markdown</option>
                  <option value="text">纯文本</option>
                </select>
              </label>
            )}
            <label className="grow">
              标题
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="为这份材料起个名字"
              />
            </label>
          </div>
          <div className="source-editor-heading">
            <label htmlFor="source-content-editor">内容</label>
            <button
              type="button"
              className="secondary-button"
              aria-pressed={preview}
              onClick={() => setPreview(!preview)}
            >
              {preview ? '继续编辑' : '预览效果'}
            </button>
          </div>
          {preview ? (
            <div className="source-preview prose" aria-label="文档预览">
              <Markdown plainText={kind === 'document' && format === 'text'}>
                {content || '（尚未输入内容）'}
              </Markdown>
            </div>
          ) : (
            <textarea
              id="source-content-editor"
              className="source-editor"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="粘贴文章、笔记或已有对话，支持 Markdown…"
              required
            />
          )}
          <div className="dialog-footer">
            <button type="button" className="secondary-button" onClick={close}>
              取消
            </button>
            <button className="primary-button" disabled={!content.trim()}>
              添加到画布
              <ArrowUpRight size={16} />
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

export function FileDialog({
  close,
  onSave,
  onOpen,
  onPdf,
}: {
  close: () => void;
  onSave: () => void;
  onOpen: () => void;
  onPdf: () => void;
}) {
  return (
    <Dialog title="保存与导出" subtitle="工作区文件可继续编辑，PDF 适合阅读和分享。" close={close}>
      <div className="file-actions">
        <button onClick={onSave}>
          <FileText size={22} />
          <span>
            <strong>保存工作区 .gllm</strong>
            <small>保留所有画布、原始文件、引用、笔迹和布局 · Ctrl/Cmd+S</small>
          </span>
        </button>
        <button onClick={onOpen}>
          <FolderOpen size={22} />
          <span>
            <strong>打开工作区</strong>
            <small>支持 .gllm 和旧版 JSON，替换当前工作区</small>
          </span>
        </button>
        <button onClick={onPdf}>
          <Upload size={22} />
          <span>
            <strong>导出当前画布为 PDF</strong>
            <small>画布概览、完整文本、问答及引用区域快照</small>
          </span>
        </button>
      </div>
    </Dialog>
  );
}

export function SettingsDialog({
  settings,
  apiKey,
  save,
  close,
}: {
  settings: ProviderSettings;
  apiKey: string;
  save: (settings: ProviderSettings, key: string) => void;
  close: () => void;
}) {
  const [value, setValue] = useState(settings);
  const [key, setKey] = useState(apiKey);
  const [error, setError] = useState('');
  return (
    <Dialog title="模型设置" subtitle="选择离线体验，或连接你使用的模型服务。" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (value.mode === 'remote') {
              endpoint(value);
              if (!value.model.trim()) throw new Error('请填写模型名称。');
            }
            save({ ...value, model: value.model.trim(), baseUrl: value.baseUrl.trim() }, key.trim());
            close();
          } catch (error) {
            setError((error as Error).message);
          }
        }}
      >
        <div className="mode-options">
          {(
            [
              ['demo', '离线演示', '查看引用效果，回复明确标注为演示'],
              ['remote', '连接模型', '提交问题时发送所选的上游上下文'],
            ] as const
          ).map(([mode, title, description]) => (
            <button
              type="button"
              className={value.mode === mode ? 'selected' : ''}
              key={mode}
              onClick={() => setValue({ ...value, mode })}
            >
              <span>
                {title}
                {value.mode === mode && <Check size={16} />}
              </span>
              <small>{description}</small>
            </button>
          ))}
        </div>
        {value.mode === 'remote' && (
          <>
            <label>
              接口类型
              <select
                value={value.protocol}
                onChange={(e) =>
                  setValue({ ...value, protocol: e.target.value as ProviderSettings['protocol'] })
                }
              >
                <option value="responses">OpenAI Responses</option>
                <option value="chat">兼容 Chat Completions</option>
              </select>
            </label>
            <label>
              服务地址
              <input
                value={value.baseUrl}
                onChange={(e) => setValue({ ...value, baseUrl: e.target.value })}
                placeholder="https://api.openai.com/v1"
                required
              />
            </label>
            <label>
              模型名称
              <input
                value={value.model}
                onChange={(e) => setValue({ ...value, model: e.target.value })}
                placeholder="填写你的服务提供的模型 ID"
                required
              />
            </label>
            <label>
              <span>
                <KeyRound size={14} /> API Key
              </span>
              <input
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="本机免鉴权服务可以留空"
              />
            </label>
            <p className="form-note">
              密钥仅保留在当前会话内，不写入工作区或导出文件。区域选区会附带图像，需要支持视觉输入的模型。浏览器运行时，服务需要允许跨域请求。
            </p>
          </>
        )}
        {error && <p className="inline-error">{error}</p>}
        <div className="dialog-footer">
          <button type="button" className="secondary-button" onClick={close}>
            取消
          </button>
          <button className="primary-button">保存设置</button>
        </div>
      </form>
    </Dialog>
  );
}

export function ContextDialog({
  canvas,
  id,
  close,
  locate,
}: {
  canvas: Canvas;
  id: string;
  close: () => void;
  locate: (source: InputSource) => void;
}) {
  const node = canvas.nodes.find((n) => n.id === id)!;
  if (!node) return null;
  const plan = buildContext(canvas, id);
  const titles = new Map(canvas.nodes.map((n) => [n.id, n.title]));
  return (
    <Dialog title="这次问题，会带上什么？" subtitle={node.title} close={close} wide>
      <div className="context-summary">
        <Network size={20} />
        <div>
          <strong>
            {node.references.length} 处直接引用 · {plan.ordered.length} 个上游来源
          </strong>
          <p>选区表示提问重点，同时提供整个来源节点及其上游上下文。位置、折叠和归档不改变上下文。</p>
        </div>
      </div>
      {node.kind !== 'question' && (
        <div className="context-section">
          <h3>基底来源</h3>
          <p>
            这是独立的{node.kind === 'conversation' ? '对话' : '文档'}
            来源，没有上游节点。它不会自动进入其他问题。
          </p>
        </div>
      )}
      {plan.shared.length > 0 && (
        <section className="context-section">
          <h3>
            共享背景 <span>{plan.shared.length}</span>
          </h3>
          <p>这些共同祖先只提供一份背景，各条路径保留各自关系。</p>
          {plan.shared.map((n) => (
            <button
              className="context-entry"
              key={n.id}
              onClick={() => locate({ sourceId: n.id, selection: { kind: 'whole', quote: '' } })}
            >
              <FileText size={15} />
              <span>{n.title}</span>
              {n.archivedAt && <small>已归档 · 仍在上下文中</small>}
              {n.collapsed && <small>已折叠</small>}
              <ArrowUpRight size={15} />
            </button>
          ))}
        </section>
      )}
      {plan.branches.map((branch, i) => (
        <section className="context-section" key={branch.reference.id}>
          <h3>
            来源 {i + 1} <span>{branch.reference.selection.kind === 'whole' ? '整个来源' : '选中片段'}</span>
          </h3>
          <button className="context-entry" onClick={() => locate(branch.reference)}>
            <FileText size={15} />
            <span>{titles.get(branch.reference.sourceId)}</span>
            <ArrowUpRight size={15} />
          </button>
          {branch.reference.selection.quote && <blockquote>{branch.reference.selection.quote}</blockquote>}
          {branch.reference.selection.image && (
            <img className="context-image" src={branch.reference.selection.image} alt="引用的区域快照" />
          )}
          <div className="context-path">
            {branch.pathIds.map((pathId, index) => (
              <span key={pathId}>
                {index > 0 && ' → '}
                {titles.get(pathId)}
                {canvas.nodes.find((n) => n.id === pathId)?.archivedAt ? '（已归档）' : ''}
              </span>
            ))}
          </div>
          <details>
            <summary>查看此分支提供的内容（{branch.nodes.length} 个来源）</summary>
            {branch.nodes.map((n) => (
              <div className="context-evidence" key={n.id}>
                <strong>{n.title}</strong>
                <pre>{n.kind === 'question' ? `Q: ${n.question}\n\nA: ${n.answer}` : n.content}</pre>
              </div>
            ))}
          </details>
        </section>
      ))}
      <div className="dialog-footer">
        <button className="primary-button" onClick={close}>
          回到画布
        </button>
      </div>
    </Dialog>
  );
}

export function HelpDialog({ close }: { close: () => void }) {
  return (
    <Dialog title="让问题跟随你的思考" subtitle="先选择，再连接；每一步都可以追溯。" close={close}>
      <ol className="help-steps">
        <li>
          <strong>带着焦点开始</strong>
          <p>在文档或回答中选择文字，拖动浮出的「引用」箭头。窗口右侧的圆点会引用整个来源。</p>
        </li>
        <li>
          <strong>箭头决定下一步</strong>
          <p>落在空白画布上会创建问题；落在草稿上会加入来源；落在已有回答上后，再点击空白处放置联合追问。</p>
        </li>
        <li>
          <strong>选择和书写</strong>
          <p>支持文本、区域选择和笔迹编辑。</p>
          <p>
            手写模式可保留笔迹。开启手势识别后，画闭合圈选；箭头请一笔先画长轴，再从终点回折画出箭头尖。未识别的笔画仍保留为墨迹，可随时撤销。
          </p>
        </li>
        <li>
          <strong>编辑笔迹与 Apple Pencil</strong>
          <p>支持整笔擦除、笔迹编辑，以及 Apple Pencil 双点和挤压快捷操作。</p>
        </li>
        <li>
          <strong>独立摘录窗口</strong>
          <p>
            侧栏的「打开独立摘录窗口」可启动摘录助手，支持粘贴、拖入和框选图片，送入当前画布或提问。桌面版支持直接框选屏幕；iPad
            请使用系统截图后拷贝或拖入。窗口可以与阅读 App
            并排，回答会回显在摘录助手中。图片提问需要支持图片的模型。
          </p>
        </li>
        <li>
          <strong>保持上下文清晰</strong>
          <p>
            点击节点下方「上下文」查看共享背景和分支路径。归档隐藏节点，折叠把中间讨论收进连线，引用始终保留。
          </p>
        </li>
      </ol>
      <p className="form-note">
        iPad：手指拖动画布、双指缩放；手写模式默认用 Apple Pencil
        写字，手指滚动材料。打开「手指」也可以用手指书写。点击顶部「⋯」可添加节点，文件菜单可保存到「文件」或分享。
      </p>
      <div className="shortcut-grid">
        <span>
          选择 <kbd>V</kbd>
        </span>
        <span>
          手写 <kbd>P</kbd>
        </span>
        <span>
          平移 <kbd>空格 / H</kbd>
        </span>
        <span>
          适应画布 <kbd>F</kbd>
        </span>
        <span>
          撤销 <kbd>⌘ / Ctrl Z</kbd>
        </span>
        <span>
          重做 <kbd>⌘ / Ctrl Shift Z</kbd>
        </span>
        <span>
          新建画布 <kbd>⌘ / Ctrl T</kbd>
        </span>
        <span>
          关闭画布 <kbd>⌘ / Ctrl W</kbd>
        </span>
        <span>
          恢复画布 <kbd>⌘ / Ctrl Shift T</kbd>
        </span>
        <span>
          复制节点 <kbd>⌘ / Ctrl C</kbd>
        </span>
        <span>
          剪切节点 <kbd>⌘ / Ctrl X</kbd>
        </span>
        <span>
          粘贴节点 <kbd>⌘ / Ctrl V</kbd>
        </span>
        <span>
          保存工作区 <kbd>⌘ / Ctrl S</kbd>
        </span>
        <span>
          取消放置 <kbd>Esc</kbd>
        </span>
        <span>
          提交问题 <kbd>⌘ / Ctrl Enter</kbd>
        </span>
        <span>
          缩放 <kbd>双指 / Ctrl 滚轮</kbd>
        </span>
      </div>
      <p className="form-note">
        在空白画布上点击右键或长按可新建无源问题、AI
        对话、导入材料及自动布局。材料和对话菜单中可切换窗口化或四边固定。输入框内保留文字编辑快捷键；桌面版完整支持标签快捷键，浏览器可能保留
        Ctrl/Cmd+T/W。剪切先标记节点，粘贴时再移动；跨画布会携带必要的上游背景，并保留原图的引用。
      </p>
      <div className="dialog-footer">
        <button className="primary-button" onClick={close}>
          开始探索
          <ArrowUpRight size={16} />
        </button>
      </div>
    </Dialog>
  );
}
