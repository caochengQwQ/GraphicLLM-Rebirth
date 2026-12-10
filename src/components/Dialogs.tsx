import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, FileText, FolderOpen, Keyboard, LoaderCircle, Upload, X } from 'lucide-react';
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
        <button className="icon-button" aria-label="Close" onClick={close}>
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
  busy: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'file' | 'text'>('file');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [kind, setKind] = useState<'document' | 'dialog'>('document');
  const [format, setFormat] = useState<DocumentFormat>('markdown');
  const [preview, setPreview] = useState(false);
  return (
    <Dialog title="导入文档" close={close}>
      <div className="dialog-tabs">
        <button className={tab === 'file' ? 'active' : ''} onClick={() => setTab('file')}>
          <Upload size={16} />
          导入文档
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
            disabled={busy}
            aria-label="Open file"
            onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onFiles([...e.dataTransfer.files]);
            }}
          >
            {busy ? <LoaderCircle className="spin" size={24} /> : <FolderOpen size={24} />}
            <span>.pdf / .md / .txt / .json</span>
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (content.trim())
              onText(
                title.trim() || (kind === 'dialog' ? '问答对话' : '粘贴内容'),
                content,
                kind,
                kind === 'document' ? format : undefined,
              );
          }}
        >
          <div className="form-row">
            <label>
              Type
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="document">文档与 PDF</option>
                <option value="dialog">问答对话</option>
              </select>
            </label>
            {kind === 'document' && (
              <label>
                Format
                <select value={format} onChange={(e) => setFormat(e.target.value as DocumentFormat)}>
                  <option value="markdown">Markdown</option>
                  <option value="text">Plain text</option>
                </select>
              </label>
            )}
            <label className="grow">
              Title
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
          </div>
          <div className="source-editor-heading">
            <label htmlFor="source-content-editor">Content</label>
            <button
              type="button"
              className="secondary-button"
              aria-pressed={preview}
              onClick={() => setPreview(!preview)}
            >
              {preview ? 'Edit' : 'Preview'}
            </button>
          </div>
          {preview ? (
            <div className="source-preview prose" aria-label="Preview">
              <Markdown plainText={kind === 'document' && format === 'text'}>{content}</Markdown>
            </div>
          ) : (
            <textarea
              id="source-content-editor"
              className="source-editor"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              required
            />
          )}
          <div className="dialog-footer">
            <button type="button" className="secondary-button" onClick={close}>
              取消
            </button>
            <button className="primary-button" disabled={!content.trim()}>
              保存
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
  readOnly,
}: {
  close: () => void;
  onSave: () => void;
  onOpen: () => void;
  readOnly: boolean;
}) {
  return (
    <Dialog title="导出" close={close}>
      <div className="file-actions">
        <button className="secondary-button" onClick={onSave}>
          <FileText size={22} />
          工程文件 (.gllm)
        </button>
        <button className="secondary-button" onClick={onOpen} disabled={readOnly}>
          <FolderOpen size={22} />
          打开 .gllm
        </button>
      </div>
    </Dialog>
  );
}

export function CanvasSettingsDialog({
  opacity,
  readOnly,
  onChange,
  onShortcuts,
  close,
}: {
  opacity: number;
  readOnly: boolean;
  onChange: (opacity: number) => void;
  onShortcuts: () => void;
  close: () => void;
}) {
  const percent = Math.round(opacity * 100);
  return (
    <Dialog title="设置" close={close}>
      <div className="reference-opacity">
        <label htmlFor="reference-opacity">Highlight opacity</label>
        <output htmlFor="reference-opacity">{percent}%</output>
        <input
          id="reference-opacity"
          type="range"
          disabled={readOnly}
          min="0"
          max="100"
          value={percent}
          onChange={(event) => onChange(event.target.valueAsNumber / 100)}
        />
      </div>
      <div className="dialog-footer">
        <button className="ghost-button" onClick={onShortcuts}>
          <Keyboard size={16} />
          快捷键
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
          Provider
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
          Protocol
          <select
            value={value.protocol}
            disabled={busy}
            onChange={(e) => update({ protocol: e.target.value as ProviderSettings['protocol'] })}
          >
            <option value="responses">OpenAI Responses</option>
            <option value="chat">Chat Completions</option>
          </select>
        </label>
        <label>
          Base URL
          <input
            value={value.baseUrl}
            disabled={busy}
            onChange={(e) => update({ baseUrl: e.target.value })}
            placeholder="https://api.openai.com/v1"
          />
        </label>
        <label>
          Model ID
          <input value={value.model} disabled={busy} onChange={(e) => update({ model: e.target.value })} />
        </label>
        <label>
          Context window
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
          API Key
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
              alt="Reference snapshot"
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
              alt="Reference snapshot"
            />
          )}
        </details>
      ))}
    </Dialog>
  );
}

const shortcuts = [
  ['Select', 'V'],
  ['Pen', 'P'],
  ['Eraser', 'E'],
  ['Pan', 'H / Space'],
  ['Fit canvas', 'F'],
  ['撤销', '⌘ / Ctrl+Z'],
  ['Redo', '⌘ / Ctrl+Shift+Z'],
  ['New canvas', '⌘ / Ctrl+T'],
  ['Close canvas', '⌘ / Ctrl+W'],
  ['Reopen canvas', '⌘ / Ctrl+Shift+T'],
  ['复制', '⌘ / Ctrl+C'],
  ['Cut', '⌘ / Ctrl+X'],
  ['粘贴内容', '⌘ / Ctrl+V'],
  ['导出', '⌘ / Ctrl+S'],
  ['取消', 'Esc'],
  ['发送', '⌘ / Ctrl+Enter'],
] as const;

export function HelpDialog({ close }: { close: () => void }) {
  return (
    <Dialog title="快捷键" close={close}>
      <dl className="shortcut-grid">
        {shortcuts.map(([label, key]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <kbd>{key}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
