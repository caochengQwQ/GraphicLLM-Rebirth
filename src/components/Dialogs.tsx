import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  FileText,
  FolderOpen,
  Keyboard,
  LoaderCircle,
  Upload,
  X,
} from 'lucide-react';
import { contextBranches } from '../core/context';
import { DEFAULT_CONTEXT_WINDOW } from '../core/compression';
import { AssetImage } from './AssetImage';
import { useEdgeDisplayPrefs } from './canvas/EdgeInspector';
import { useWasdPanEnabled } from './canvas/useCanvasListeners';
import { setMathEngine, useMathEngine, type MathEngine } from './Markdown';
import type { ImportMode } from '../services/workspaceFile';
import type { Canvas, DocumentFormat, InputSource, ProviderSettings } from '../core/types';
import { MODEL_REQUIRED } from '../core/types';
import {
  endpointAddress,
  fetchAvailableModels,
  modelConfigured,
  testModelConnection,
  type RequestStats,
} from '../services/ai';
import { secretAddress } from '../services/secrets';
import { Markdown } from './Markdown';

export function Dialog({
  title,
  subtitle,
  children,
  close,
  wide = false,
  className = '',
  initialFocus,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  className?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  // 点在对话框的内边距上，事件目标同样是 dialog，要看位置才能和背景区分。
  const onBackdrop = (e: {
    target: EventTarget;
    currentTarget: Element;
    clientX: number;
    clientY: number;
  }) => {
    if (e.target !== e.currentTarget) return false;
    const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
    return e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom;
  };
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    initialFocus?.current?.focus({ preventScroll: true });
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={`dialog ${wide ? 'dialog-wide' : ''} ${className}`}
      onCancel={(e) => {
        // 取消系统的选文件窗口也会冒泡出 cancel 事件，那时只应回到本对话框。
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
      onPointerDown={(e) => {
        pressedBackdrop.current = onBackdrop(e);
      }}
      onClick={(e) => {
        // 从对话框内拖到外面松开（调整输入框大小、划选文字）不算点击背景。
        if (pressedBackdrop.current && onBackdrop(e)) close();
      }}
    >
      <div className="dialog-heading">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button className="icon-button" aria-label="关闭" onClick={close}>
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
            aria-label="选择文件"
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
              类型
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="document">文档与 PDF</option>
                <option value="dialog">问答对话</option>
              </select>
            </label>
            {kind === 'document' && (
              <label>
                格式
                <select value={format} onChange={(e) => setFormat(e.target.value as DocumentFormat)}>
                  <option value="markdown">Markdown</option>
                  <option value="text">纯文本</option>
                </select>
              </label>
            )}
            <label className="grow">
              标题
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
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
              {preview ? '编辑' : '预览'}
            </button>
          </div>
          {preview ? (
            <div className="source-preview prose" aria-label="预览">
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
  const mathEngine = useMathEngine();
  const [edgePrefs, setEdgePrefs] = useEdgeDisplayPrefs();
  const [wasdPan, setWasdPan] = useWasdPanEnabled();
  return (
    <Dialog title="设置" close={close}>
      <div className="reference-opacity">
        <label htmlFor="reference-opacity">引用高亮透明度</label>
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
      <div className="reference-opacity" style={{ marginTop: 14 }}>
        <label htmlFor="math-engine-select">公式渲染引擎</label>
        <select
          id="math-engine-select"
          value={mathEngine}
          onChange={(event) => setMathEngine(event.target.value as MathEngine)}
        >
          <option value="katex">KaTeX（极速，默认）</option>
          <option value="mathjax">MathJax（Typora 同款，高兼容）</option>
        </select>
      </div>
      <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={edgePrefs.edgeOnTop}
            onChange={(e) => setEdgePrefs({ ...edgePrefs, edgeOnTop: e.target.checked })}
          />
          <span>连线显示在节点上方（跨节点重合段自动淡化）</span>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={edgePrefs.lengthFade}
            onChange={(e) => setEdgePrefs({ ...edgePrefs, lengthFade: e.target.checked })}
          />
          <span>长连线按距离自动渐隐</span>
        </label>
        {edgePrefs.lengthFade && (
          <div className="reference-opacity" style={{ marginTop: 2 }}>
            <label htmlFor="edge-length-fade-min">长连线最低不透明度</label>
            <output htmlFor="edge-length-fade-min">{Math.round(edgePrefs.lengthFadeMin * 100)}%</output>
            <input
              id="edge-length-fade-min"
              type="range"
              min="15"
              max="90"
              value={Math.round(edgePrefs.lengthFadeMin * 100)}
              onChange={(e) => setEdgePrefs({ ...edgePrefs, lengthFadeMin: e.target.valueAsNumber / 100 })}
            />
          </div>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, cursor: 'pointer' }}>
          <input type="checkbox" checked={wasdPan} onChange={(e) => setWasdPan(e.target.checked)} />
          <span>使用 WASD 平移画布</span>
        </label>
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

interface SettingsDraft {
  value: ProviderSettings;
  editedKey?: string;
  models: string[];
}
let pendingSettingsDraft: SettingsDraft | undefined;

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
  const [value, setValue] = useState(() => pendingSettingsDraft?.value ?? settings);
  const [editedKey, setKey] = useState<string | undefined>(() => pendingSettingsDraft?.editedKey);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [models, setModels] = useState<string[]>(() => pendingSettingsDraft?.models ?? []);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const connection = useRef<AbortController>(undefined);
  const key = editedKey ?? apiKey;
  const query = value.model.trim().toLowerCase();
  const filteredModels =
    !query || models.some((id) => id.toLowerCase() === query)
      ? models
      : models.filter((id) => id.toLowerCase().includes(query));
  useEffect(() => () => connection.current?.abort(), []);
  useEffect(() => {
    pendingSettingsDraft = { value, editedKey, models };
  }, [value, editedKey, models]);

  const discardAndClose = () => {
    pendingSettingsDraft = undefined;
    close();
  };

  const update = (patch: Partial<ProviderSettings>) => {
    if (patch.baseUrl !== undefined && secretAddress(patch.baseUrl) !== secretAddress(value.baseUrl)) {
      if (editedKey === undefined) setKey('');
      setModels([]);
      setModelsOpen(false);
    }
    setValue({ ...value, ...patch });
    setStatus('');
    setError('');
  };
  const loadModels = async () => {
    connection.current?.abort();
    connection.current = new AbortController();
    const { signal } = connection.current;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const list = await fetchAvailableModels(value, key, signal);
      if (signal.aborted) return;
      setModels(list);
      setModelsOpen(true);
      setStatus(`已获取 ${list.length} 个模型`);
    } catch (error) {
      if (!signal.aborted) setError((error as Error).message);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };
  const test = async () => {
    connection.current?.abort();
    connection.current = new AbortController();
    const { signal } = connection.current;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await testModelConnection(value, key, signal);
      if (!signal.aborted) setStatus('连接成功');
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
      pendingSettingsDraft = undefined;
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
          接口协议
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
          服务地址
          <input
            value={value.baseUrl}
            disabled={busy}
            spellCheck={false}
            onChange={(e) => update({ baseUrl: e.target.value })}
            placeholder="https://api.openai.com/v1"
          />
        </label>
        <div className="model-field">
          <label htmlFor="provider-model-input">模型</label>
          <div className="model-combobox">
            <div className="model-input-row">
              <div className="model-input-wrap">
                <input
                  id="provider-model-input"
                  value={value.model}
                  disabled={busy}
                  spellCheck={false}
                  onFocus={() => {
                    if (models.length) setModelsOpen(true);
                  }}
                  onBlur={() => setModelsOpen(false)}
                  onChange={(e) => {
                    update({ model: e.target.value });
                    if (models.length) setModelsOpen(true);
                  }}
                />
                {models.length > 0 && (
                  <button
                    type="button"
                    className="icon-button model-dropdown-toggle"
                    aria-label="展开模型列表"
                    disabled={busy}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setModelsOpen((open) => !open)}
                  >
                    <ChevronDown size={15} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void loadModels()}
              >
                获取模型
              </button>
            </div>
            {modelsOpen && filteredModels.length > 0 && (
              <div className="model-dropdown" role="listbox" aria-label="模型列表">
                {filteredModels.map((id) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={id === value.model}
                    key={id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      update({ model: id });
                      setModelsOpen(false);
                    }}
                  >
                    {id}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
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
          API Key
          <input
            type="password"
            autoComplete="off"
            value={key}
            disabled={busy}
            onChange={(e) => {
              setKey(e.target.value);
              setStatus('');
              setError('');
            }}
          />
        </label>
        {error && <p className="inline-error">{error}</p>}
        {status && <p role="status">{status}</p>}
        <div className="dialog-footer">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void test()}>
            测试连接
          </button>
          <button type="button" className="secondary-button" onClick={discardAndClose}>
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
            打开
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
          约 {stats.estimatedTokens.toLocaleString()} tokens
          {stats.cachedTokens !== undefined &&
            ` · 缓存 ${stats.cachedTokens.toLocaleString()}${stats.promptTokens === undefined ? '' : ` / ${stats.promptTokens.toLocaleString()}`}`}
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
            <span>{branch.reference.inkLink ? '手写选区' : nodes[branch.reference.sourceId]?.title}</span>
            <ArrowUpRight size={15} />
          </button>
          {branch.reference.selection.quote && <blockquote>{branch.reference.selection.quote}</blockquote>}
          {branch.reference.selection.imageAssetId && (
            <AssetImage
              className="context-image"
              hash={branch.reference.selection.imageAssetId}
              alt="引用截图"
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
              alt="引用截图"
            />
          )}
        </details>
      ))}
    </Dialog>
  );
}

const shortcuts = [
  ['选择', 'V'],
  ['画笔', 'P'],
  ['橡皮擦', 'E'],
  ['平移', 'H / Space / 右键拖动 / 方向键'],
  ['适应画布', 'F'],
  ['放大 / 缩小 / 100%', '⌘ / Ctrl + + / - / 0'],
  ['撤销', '⌘ / Ctrl+Z'],
  ['重做', '⌘ / Ctrl+Shift+Z'],
  ['新建画布', '⌘ / Ctrl+T'],
  ['关闭画布', '⌘ / Ctrl+W'],
  ['恢复关闭的画布', '⌘ / Ctrl+Shift+T'],
  ['全选', '⌘ / Ctrl+A'],
  ['复制', '⌘ / Ctrl+C'],
  ['剪切', '⌘ / Ctrl+X'],
  ['粘贴', '⌘ / Ctrl+V'],
  ['复制副本', '⌘ / Ctrl+D'],
  ['删除', 'Delete / Backspace'],
  ['保存 / 导出', '⌘ / Ctrl+S'],
  ['全局搜索', '⌘ / Ctrl+K'],
  ['节点内搜索', '⌘ / Ctrl+F'],
  ['取消', 'Esc'],
  ['发送', '⌘ / Ctrl+Enter'],
  ['快捷键', '?'],
] as const;

export function HelpDialog({ close }: { close: () => void }) {
  const [wasdPan] = useWasdPanEnabled();
  return (
    <Dialog title="快捷键" close={close}>
      <dl className="shortcut-grid">
        {shortcuts.map(([label, key]) => {
          const displayKey = label === '平移' && wasdPan ? `${key} / WASD` : key;
          return (
            <div key={key}>
              <dt>{label}</dt>
              <dd>
                <kbd>{displayKey}</kbd>
              </dd>
            </div>
          );
        })}
      </dl>
    </Dialog>
  );
}
