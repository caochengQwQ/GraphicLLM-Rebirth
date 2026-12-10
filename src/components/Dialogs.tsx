import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, FileText, FolderOpen, KeyRound, Upload, X } from 'lucide-react';
import { contextBranches } from '../core/context';
import { DEFAULT_CONTEXT_WINDOW } from '../core/compression';
import { AssetImage } from './AssetImage';
import type { ImportMode } from '../services/workspaceFile';
import type { Canvas, DocumentFormat, InputSource, ProviderSettings } from '../core/types';
import { MODEL_REQUIRED } from '../core/types';
import { endpointAddress, modelConfigured, testModelConnection, type RequestStats } from '../services/ai';
import { secretAddress } from '../services/secrets';
import { Markdown } from './Markdown';

export function Dialog({
  title,
  subtitle,
  children,
  close,
  wide = false,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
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
      {footer && <div className="dialog-footer">{footer}</div>}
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
    kind: 'document' | 'dialog',
    documentFormat?: DocumentFormat,
  ) => void;
  onNewChat: () => void;
  busy: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'file' | 'text'>('file');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [kind, setKind] = useState<'document' | 'dialog'>('document');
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
        <button onClick={onNewChat}>新建对话</button>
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
                title.trim() || (kind === 'dialog' ? '已有对话' : '新文档'),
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
                <option value="dialog">已有对话</option>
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
  readOnly,
}: {
  close: () => void;
  onSave: () => void;
  onOpen: () => void;
  onPdf: () => void;
  readOnly: boolean;
}) {
  return (
    <Dialog title="导出" close={close}>
      <div className="file-actions">
        <button onClick={onSave}>
          <FileText size={22} />
          <span>
            <strong>工程文件 (.gllm)</strong>
            <small>保留所有画布、原始文件、引用、笔迹和布局 · Ctrl/Cmd+S</small>
          </span>
        </button>
        <button onClick={onOpen} disabled={readOnly}>
          <FolderOpen size={22} />
          <span>
            <strong>打开 .gllm</strong>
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

type Preset = NonNullable<ProviderSettings['preset']>;
const presets: Record<Preset, { label: string; defaults?: Pick<ProviderSettings, 'baseUrl' | 'protocol'> }> =
  {
    openai: { label: 'OpenAI', defaults: { baseUrl: 'https://api.openai.com/v1', protocol: 'responses' } },
    deepseek: { label: 'DeepSeek', defaults: { baseUrl: 'https://api.deepseek.com/v1', protocol: 'chat' } },
    anthropic: {
      label: 'Anthropic（兼容接口）',
      defaults: { baseUrl: 'https://api.anthropic.com/v1', protocol: 'chat' },
    },
    openrouter: {
      label: 'OpenRouter',
      defaults: { baseUrl: 'https://openrouter.ai/api/v1', protocol: 'chat' },
    },
    ollama: { label: 'Ollama（本机）', defaults: { baseUrl: 'http://localhost:11434/v1', protocol: 'chat' } },
    custom: { label: '自定义兼容服务' },
  };

export function SettingsDialog({
  settings,
  apiKey,
  save,
  close,
}: {
  settings: ProviderSettings;
  apiKey: string;
  save: (settings: ProviderSettings, key: string) => Promise<void>;
  close: () => void;
}) {
  const [value, setValue] = useState(settings);
  const [editedKey, setKey] = useState<string>();
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const connection = useRef<AbortController>(undefined);
  const key = editedKey ?? apiKey;
  useEffect(() => () => connection.current?.abort(), []);

  const update = (patch: Partial<ProviderSettings>) => {
    if (patch.baseUrl !== undefined && secretAddress(patch.baseUrl) !== secretAddress(value.baseUrl))
      setKey('');
    setValue({ ...value, ...patch });
    setConnected(false);
    setError('');
  };
  const test = async () => {
    connection.current = new AbortController();
    const { signal } = connection.current;
    setBusy(true);
    setError('');
    setConnected(false);
    try {
      await testModelConnection(value, key, signal);
      if (!signal.aborted) setConnected(true);
    } catch (error) {
      if (!signal.aborted) setError((error as Error).message);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };
  const submit = async () => {
    if (value.baseUrl.trim() || value.model.trim() || key.trim()) {
      if (!modelConfigured(value, key)) {
        setError(MODEL_REQUIRED);
        return;
      }
      const address = endpointAddress(value);
      if ('error' in address) {
        setError(address.error);
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      await save({ ...value, model: value.model.trim(), baseUrl: value.baseUrl.trim() }, key.trim());
      close();
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title="模型设置" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        <label>
          服务商
          <select
            value={value.preset ?? 'custom'}
            disabled={busy}
            onChange={(e) => {
              const preset = e.target.value as Preset;
              const defaults = presets[preset].defaults;
              update({
                preset,
                ...defaults,
                ...(defaults && secretAddress(defaults.baseUrl) !== secretAddress(value.baseUrl)
                  ? { model: '' }
                  : {}),
              });
            }}
          >
            {Object.entries(presets).map(([preset, { label }]) => (
              <option value={preset} key={preset}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          接口类型
          <select
            value={value.protocol}
            disabled={busy}
            onChange={(e) => update({ protocol: e.target.value as ProviderSettings['protocol'] })}
          >
            <option value="responses">OpenAI Responses</option>
            <option value="chat">兼容 Chat Completions</option>
          </select>
        </label>
        <label>
          服务地址
          <input
            value={value.baseUrl}
            disabled={busy}
            onChange={(e) => update({ baseUrl: e.target.value })}
            placeholder="https://api.openai.com/v1"
          />
        </label>
        <label>
          模型名称
          <input
            value={value.model}
            disabled={busy}
            onChange={(e) => update({ model: e.target.value })}
            placeholder="填写你的服务提供的模型 ID"
          />
        </label>
        <label>
          上下文窗口
          <input
            type="number"
            min={1}
            max={Number.MAX_SAFE_INTEGER}
            step={1}
            value={value.contextWindow ?? ''}
            placeholder={String(DEFAULT_CONTEXT_WINDOW)}
            disabled={busy}
            onChange={(e) => update({ contextWindow: e.target.value ? e.target.valueAsNumber : undefined })}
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
            disabled={busy}
            onChange={(e) => {
              setKey(e.target.value);
              setConnected(false);
              setError('');
            }}
            placeholder="本机免鉴权服务可以留空"
          />
        </label>
        {error && <p className="inline-error">{error}</p>}
        {connected && <p role="status">连接成功</p>}
        <div className="dialog-footer">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void test()}>
            测试连接
          </button>
          <button type="button" className="secondary-button" onClick={close}>
            取消
          </button>
          <button className="primary-button" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function ImportDialog({
  close,
  confirm,
  busy,
}: {
  close: () => void;
  confirm: (mode: ImportMode) => void;
  busy: boolean;
}) {
  const [mode, setMode] = useState<ImportMode>('open');
  return (
    <Dialog title="打开 .gllm" close={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          confirm(mode);
        }}
      >
        {(
          [
            ['open', '作为新工作区打开'],
            ['merge', '合并为新画布'],
            ['replace', '替换当前工作区'],
          ] as const
        ).map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="import-mode"
              value={value}
              checked={mode === value}
              disabled={busy}
              onChange={() => setMode(value)}
            />
            {label}
          </label>
        ))}
        <div className="dialog-footer">
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary-button" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function ContextDialog({
  canvas,
  id,
  stats,
  close,
  locate,
}: {
  canvas: Canvas;
  id: string;
  stats?: RequestStats;
  close: () => void;
  locate: (source: InputSource) => void;
}) {
  const node = canvas.nodes.find((item) => item.id === id);
  if (!node) return null;
  const nodes = Object.fromEntries(canvas.nodes.map((item) => [item.id, item]));
  const plan = contextBranches(nodes, node.references);
  return (
    <Dialog title="上下文" subtitle={node.title} close={close} wide>
      {stats && (
        <p>
          Estimated tokens {stats.estimatedTokens.toLocaleString()}
          {stats.cachedTokens !== undefined &&
            ` · Cached tokens ${stats.cachedTokens.toLocaleString()}${stats.promptTokens === undefined ? '' : ` / ${stats.promptTokens.toLocaleString()}`}`}
        </p>
      )}
      {plan.shared.length > 0 && (
        <section className="context-section">
          <h3>共享背景</h3>
          {plan.shared.map((block) => (
            <button
              className="context-entry"
              key={block.id}
              onClick={() =>
                locate({
                  sourceId: block.sourceId,
                  selection: {
                    kind: 'whole',
                    quote: '',
                    turnId: block.kind === 'turn' ? block.id : undefined,
                  },
                })
              }
            >
              <FileText size={15} />
              <span>{block.sourceTitle}</span>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </section>
      )}
      {plan.branches.length > 0 || node.frozenInputs?.length ? <h3>分支来源</h3> : null}
      {plan.branches.map((branch) => (
        <section className="context-section" key={branch.reference.id}>
          <button className="context-entry" onClick={() => locate(branch.reference)}>
            <FileText size={15} />
            <span>{nodes[branch.reference.sourceId]?.title}</span>
            <ArrowUpRight size={15} />
          </button>
          {branch.reference.selection.quote && <blockquote>{branch.reference.selection.quote}</blockquote>}
          {branch.reference.selection.imageAssetId && (
            <AssetImage
              className="context-image"
              hash={branch.reference.selection.imageAssetId}
              alt="引用的区域快照"
            />
          )}
          {branch.blocks.map((block) => (
            <details key={block.id} className="context-evidence">
              <summary>{block.sourceTitle}</summary>
              <pre>{block.text}</pre>
            </details>
          ))}
        </section>
      ))}
      {node.frozenInputs?.map((block) => (
        <details key={block.id} className="context-evidence">
          <summary>{block.sourceTitle}</summary>
          <pre>{block.text}</pre>
          {(block.selection?.imageAssetId ?? block.imageAssetId) && (
            <AssetImage
              hash={block.selection?.imageAssetId ?? block.imageAssetId ?? ''}
              className="context-image"
              alt="引用的区域快照"
            />
          )}
        </details>
      ))}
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
