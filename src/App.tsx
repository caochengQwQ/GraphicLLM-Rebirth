import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  CircleHelp,
  Download,
  FileText,
  GitBranch,
  LayoutGrid,
  LoaderCircle,
  MessageSquare,
  Network,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Upload,
  X,
  PanelRightOpen,
  Trash2,
} from 'lucide-react';
import {
  acknowledgeCapture,
  hasCapture,
  onCapturesReady,
  openCaptureWindow,
  pendingCaptures,
  validateCapture,
  imageFromFile,
  type CaptureItem,
} from './services/capture';
import { store, useWorkspace } from './core/store';
import { buildContext, canCollapse, createQuestion, deleteNodes, exclusiveBranch } from './core/graph';
import {
  makeNode,
  uid,
  wholeSource,
  type DocumentFormat,
  type InputSource,
  type Point,
  type Workspace,
} from './core/types';
import { newTab, closeTab, reopenTab, openTab } from './core/tabs';
import { isEditing, modalOpen, shortcutFor, type AppShortcut } from './core/shortcuts';
import { clipboardState } from './services/nodeClipboard';
import {
  conversationText,
  exportWorkspace,
  importWorkspace,
  putAsset,
  saveWorkspace,
  encodeWorkspace,
} from './services/persistence';
import { inspectPdf } from './services/pdf';
import { generate } from './services/ai';
import { CanvasView } from './components/CanvasView';
import { AddSourceDialog, ContextDialog, HelpDialog, SettingsDialog, FileDialog } from './components/Dialogs';
import { exportCanvasPdf } from './services/pdfExport';
import { isNativeApp, onNativeFile, saveNativeFile } from './services/native';
import { TooltipButton } from './components/TooltipButton';
import { processDetachedCapture } from './services/captureSession';

export function App() {
  const workspace = useWorkspace();
  const canvas = workspace.canvases.find((c) => c.id === workspace.activeCanvasId)!;
  const [page, setPage] = useState<'canvas' | 'archive'>('canvas');
  const [dialog, setDialog] = useState<'add' | 'settings' | 'help' | 'files' | null>(null);
  const [contextId, setContextId] = useState<string>();
  const [focusId, setFocusId] = useState<string>();
  const [apiKey, setApiKey] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [archiveSearch, setArchiveSearch] = useState('');
  const [archiveCanvas, setArchiveCanvas] = useState('all');
  const [locate, setLocate] = useState<InputSource & { nonce: number }>();
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState('');
  const restoreFile = useRef<HTMLInputElement>(null);
  const running = useRef(new Map<string, AbortController>());
  const nonce = useRef(0);
  const sourcePosition = useRef<Point | undefined>(undefined);
  const handlers = useRef<(action: AppShortcut, native?: boolean) => void>(() => {});
  const captureHandler = useRef<(item: CaptureItem, focus?: boolean) => Promise<void>>(async () => {});
  const sendHandler = useRef<(id: string) => void>(() => {});
  const nativeFileHandler = useRef<(file: File) => Promise<void>>(async () => {});
  const nativeFileQueue = useRef(Promise.resolve());
  const saveQueue = useRef<{ pending?: Workspace; running: boolean }>({ running: false });
  const showToast = (message: string) => setToast(message);
  const generating = workspace.canvases.some((c) => c.nodes.some((n) => n.status === 'generating'));
  const archives = workspace.canvases.flatMap((c) =>
    c.nodes.filter((n) => n.archivedAt).map((node) => ({ node, canvas: c })),
  );
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5200);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    saveQueue.current.pending = workspace;
    if (saveQueue.current.running) return;
    const flush = async () => {
      if (saveQueue.current.running) return;
      saveQueue.current.running = true;
      setSaveState('saving');
      try {
        while (saveQueue.current.pending) {
          const next = saveQueue.current.pending;
          saveQueue.current.pending = undefined;
          await saveWorkspace(next);
        }
        setSaveState('saved');
      } catch {
        setSaveState('error');
        showToast('本地保存失败，请导出工作区保留当前内容。');
      } finally {
        saveQueue.current.running = false;
      }
    };
    void flush();
  }, [workspace]);
  useEffect(() => {
    const controllers = running.current;
    return () => {
      controllers.forEach((controller) => controller.abort());
    };
  }, []);

  useEffect(() => {
    document
      .querySelector(`[data-canvas-tab="${workspace.activeCanvasId}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [workspace.activeCanvasId]);

  const switchCanvas = (id: string) => {
    store.update((w) => openTab(w, id), false);
    setPage('canvas');
    setFocusId(undefined);
    setContextId(undefined);
    setLocate(undefined);
  };
  const addCanvas = () => {
    store.update(newTab, false);
    setPage('canvas');
    setFocusId(undefined);
  };
  const closeCanvas = (id: string) => {
    store.update((w) => closeTab(w, id), false);
    setFocusId(undefined);
    setContextId(undefined);
    setLocate(undefined);
    setRenaming(undefined);
    setPage('canvas');
  };
  const reopenCanvas = () => {
    store.update(reopenTab, false);
    setPage('canvas');
    setFocusId(undefined);
    setContextId(undefined);
  };
  const openAdd = (at?: Point) => {
    sourcePosition.current = at;
    setDialog('add');
  };
  const positionForNewSource = (index = 0) => {
    if (sourcePosition.current)
      return { x: sourcePosition.current.x + index * 36, y: sourcePosition.current.y + index * 36 };
    const current = store.get().canvases.find((c) => c.id === canvas.id)!;
    return {
      x: (-current.viewport.x + 80) / current.viewport.zoom + index * 36,
      y: (-current.viewport.y + 115) / current.viewport.zoom + index * 36,
    };
  };
  const newQuestion = (at: Point) => {
    const result = createQuestion(canvas, [], at);
    store.canvas(canvas.id, () => result.canvas);
    setFocusId(result.node.id);
  };
  const newChat = (at: Point) => {
    const node = makeNode('conversation', at, 'AI 对话');
    node.messages = [];
    node.height = 510;
    store.canvas(canvas.id, (c) => ({ ...c, nodes: [...c.nodes, node] }));
    setFocusId(node.id);
  };
  const addText = (
    title: string,
    content: string,
    kind: 'document' | 'conversation',
    documentFormat?: DocumentFormat,
  ) => {
    const node = makeNode(kind, positionForNewSource(), title);
    node.content = content;
    if (kind === 'document') node.documentFormat = documentFormat ?? 'markdown';
    store.canvas(canvas.id, (c) => ({ ...c, nodes: [...c.nodes, node] }));
    setDialog(null);
    setPage('canvas');
    showToast('来源已添加，可以选择内容开始提问');
  };
  const addFiles = async (files: File[]) => {
    if (busy || !files.length) return;
    const canvasId = canvas.id;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setBusy(`正在导入 ${file.name}…`);
        if (file.size > 80 * 1024 * 1024) throw new Error('单份材料不能超过 80 MB。');
        const ext = file.name.split('.').at(-1)?.toLowerCase();
        if (file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext ?? '')) {
          await captureHandler.current({
            id: uid(),
            image: await imageFromFile(file),
            mode: 'image',
            question: '',
          });
          continue;
        }
        const node = makeNode(
          ext === 'json' ? 'conversation' : 'document',
          positionForNewSource(i),
          file.name.replace(/\.[^.]+$/, ''),
        );
        if (ext === 'pdf') {
          const data = new Blob([await file.arrayBuffer()], { type: 'application/pdf' });
          const assetId = uid();
          const metadata = await inspectPdf(uid(), data);
          await putAsset({ id: assetId, name: file.name, data });
          Object.assign(node, metadata, { assetId, height: 590, width: 470 });
        } else if (['txt', 'md', 'markdown', 'json'].includes(ext ?? '')) {
          if (file.size > 5 * 1024 * 1024) throw new Error('文本材料不能超过 5 MB。');
          const text = await file.text();
          node.content = ext === 'json' ? conversationText(text) : text;
          if (node.kind === 'document') node.documentFormat = ext === 'txt' ? 'text' : 'markdown';
        } else throw new Error('支持 PDF、Markdown、纯文本与对话 JSON 文件。');
        store.canvas(canvasId, (c) => ({ ...c, nodes: [...c.nodes, node] }));
      }
      setDialog(null);
      setPage('canvas');
      showToast(`已添加 ${files.length} 份来源`);
    } catch (e) {
      showToast((e as Error).message || '文件读取失败，请检查格式。');
    } finally {
      setBusy('');
    }
  };
  const archive = (ids: string[], branch = false) => {
    const affected = branch ? exclusiveBranch(canvas, ids) : ids;
    affected.forEach((id) => running.current.get(id)?.abort());
    store.canvas(canvas.id, (c) => ({
      ...c,
      nodes: c.nodes.map((n) =>
        affected.includes(n.id) ? { ...n, archivedAt: new Date().toISOString() } : n,
      ),
    }));
    setFocusId(undefined);
    showToast(`已归档 ${affected.length} 个节点 · 上下文与引用保持不变`);
  };
  const collapse = (ids: string[]) => {
    const eligible = ids.filter((id) => canCollapse(canvas, id));
    if (!eligible.length) {
      showToast('只有具有上下游连接的已回答节点可以折叠');
      return;
    }
    store.canvas(canvas.id, (c) => ({
      ...c,
      nodes: c.nodes.map((n) => (eligible.includes(n.id) ? { ...n, collapsed: true } : n)),
    }));
    setFocusId(undefined);
  };
  const removeNodes = (ids: string[], canvasId = canvas.id, inkIds: string[] = []) => {
    ids.forEach((id) => running.current.get(id)?.abort());
    store.canvas(canvasId, (current) => {
      const removed = deleteNodes(current, ids);
      return { ...removed, ink: removed.ink.filter((stroke) => !inkIds.includes(stroke.id)) };
    });
    setFocusId(undefined);
    setContextId(undefined);
    setLocate(undefined);
    window.dispatchEvent(new Event('graphicllm:cancel-interaction'));
    showToast(`已删除 ${ids.length} 个节点 · 本次会话内可 Ctrl/Cmd+Z 撤销`);
  };
  const send = async (id: string) => {
    if (running.current.has(id)) return;
    const currentWorkspace = store.get(),
      currentCanvas = currentWorkspace.canvases.find((c) => c.id === canvas.id)!;
    const node = currentCanvas.nodes.find((n) => n.id === id);
    if (
      !node ||
      !node.question.trim() ||
      node.status === 'generating' ||
      (node.kind !== 'conversation' && !['draft', 'error'].includes(node.status))
    )
      return;
    if (node.kind === 'conversation')
      store.canvas(
        canvas.id,
        (c) => ({
          ...c,
          nodes: c.nodes.map((n) => ({
            ...n,
            references: n.references.map((ref) =>
              ref.sourceId === id && ref.selection.conversationSnapshot === undefined
                ? { ...ref, selection: { ...ref.selection, conversationSnapshot: node.content } }
                : ref,
            ),
          })),
        }),
        false,
      );
    const controller = new AbortController();
    running.current.set(id, controller);
    const context =
      node.kind === 'conversation'
        ? createQuestion(currentCanvas, [wholeSource(node)], { x: 0, y: 0 })
        : undefined;
    const settings = { ...currentWorkspace.provider },
      plan = buildContext(context?.canvas ?? currentCanvas, context?.node.id ?? id),
      question = node.question.trim();
    store.node(canvas.id, id, {
      status: 'generating',
      answer: '',
      error: undefined,
      question,
      title:
        node.kind === 'conversation'
          ? node.content
            ? node.title
            : `AI 对话 · ${question.slice(0, 22)}`
          : question.slice(0, 40),
      answerMode: settings.mode,
    });
    let answer = '';
    try {
      await generate(
        settings,
        apiKey,
        plan,
        question,
        controller.signal,
        (delta) => {
          answer += delta;
          store.node(canvas.id, id, { answer }, false);
        },
        node.kind === 'conversation'
          ? {
              prefix: node.conversationPrefix ?? (node.messages ? '' : node.content),
              messages: node.messages ?? [],
            }
          : undefined,
      );
      store.node(
        canvas.id,
        id,
        node.kind === 'conversation'
          ? {
              status: 'answered',
              content: `${node.content}${node.content ? '\n\n' : ''}**我：** ${question}\n\n**AI：** ${answer}`,
              conversationPrefix: node.conversationPrefix ?? (node.messages ? '' : node.content),
              messages: [
                ...(node.messages ?? []),
                { id: uid(), role: 'user', content: question },
                { id: uid(), role: 'assistant', content: answer, mode: settings.mode },
              ],
              question: '',
              answer: '',
            }
          : { status: 'answered' },
        false,
      );
    } catch (e) {
      const message = controller.signal.aborted
        ? '已停止生成，已收到的内容仍保留，可重试。'
        : (e as Error).message || '无法连接服务，请检查地址、跨域设置和网络。';
      const safeMessage = apiKey ? message.replaceAll(apiKey, '[redacted]') : message;
      store.node(canvas.id, id, { status: 'error', error: safeMessage }, false);
    } finally {
      running.current.delete(id);
    }
  };
  const restore = async (file?: File) => {
    if (!file) return;
    if (generating) {
      showToast('请先停止正在生成的回答，再恢复工作区。');
      return;
    }
    setBusy('正在恢复工作区…');
    try {
      if (isNativeApp())
        await saveNativeFile(
          await encodeWorkspace(store.get()),
          `Before-import-${new Date().toISOString().replace(/[:.]/g, '-')}.gllm`,
          false,
          'Backups',
        );
      const restored = await importWorkspace(file);
      clipboardState.reset();
      store.initialize(restored);
      setFocusId(undefined);
      setContextId(undefined);
      setPage('canvas');
      showToast('工作区已恢复');
    } catch (e) {
      showToast((e as Error).message || '工作区导入失败。');
    } finally {
      setBusy('');
      if (restoreFile.current) restoreFile.current.value = '';
    }
  };
  const locateSource = (source: InputSource) => {
    setContextId(undefined);
    setPage('canvas');
    setLocate({ ...source, nonce: ++nonce.current });
  };
  const commitRename = () => {
    if (renaming && name.trim()) store.canvas(renaming, (c) => ({ ...c, title: name.trim() }));
    setRenaming(undefined);
  };
  const save = () =>
    void exportWorkspace(store.get())
      .then(() => showToast('已保存 .gllm 工作区，包含原始 PDF 和关闭的画布'))
      .catch((e) => showToast(e.message));
  const exportPdf = async () => {
    setDialog(null);
    setBusy('正在导出 PDF…');
    try {
      await exportCanvasPdf(canvas);
      showToast('画布 PDF 已导出');
    } catch (e) {
      showToast((e as Error).message || 'PDF 导出失败。');
    } finally {
      setBusy('');
    }
  };
  handlers.current = (command, native = false) => {
    const editing = isEditing(document.activeElement);
    if ((command === 'undo' || command === 'redo') && editing) {
      if (native) window.graphicllmDesktop?.edit(command);
      return;
    }
    if (modalOpen()) return;
    if (command === 'newTab') addCanvas();
    if (command === 'closeTab') closeCanvas(store.get().activeCanvasId);
    if (command === 'reopenTab') reopenCanvas();
    if (command === 'save') save();
    if (command === 'undo' || command === 'redo') {
      if (generating) {
        showToast('请等待生成完成或停止生成后再撤销。');
        return;
      }
      store[command]();
      window.dispatchEvent(new Event('graphicllm:cancel-interaction'));
    }
  };
  sendHandler.current = (id) => {
    void send(id);
  };
  captureHandler.current = async (input, focus = false) => {
    const item = validateCapture(input);
    if (item.syncToCanvas === false) {
      const controller = new AbortController();
      const requestId = `capture-${item.id}`;
      running.current.set(requestId, controller);
      try {
        await processDetachedCapture(item, { ...store.get().provider }, apiKey, controller.signal);
      } finally {
        running.current.delete(requestId);
      }
      return;
    }
    if (hasCapture(store.get(), item.id)) {
      await saveWorkspace(store.get());
      return;
    }
    const active = store.get().canvases.find((c) => c.id === store.get().activeCanvasId)!;
    const node = makeNode(
      item.mode === 'image' ? 'document' : 'question',
      {
        x: (75 - active.viewport.x) / active.viewport.zoom,
        y: (130 - active.viewport.y) / active.viewport.zoom,
      },
      item.mode === 'image' ? '图片摘录' : '关于图片的问题',
    );
    node.image = item.image;
    node.captureId = item.id;
    node.height = item.mode === 'image' ? 460 : 560;
    if (item.mode === 'image') node.content = item.question;
    else node.question = item.question;
    store.canvas(active.id, (c) => ({ ...c, nodes: [...c.nodes, node] }));
    setPage('canvas');
    setFocusId(focus && item.mode !== 'image' ? node.id : undefined);
    await saveWorkspace(store.get());
    showToast(item.mode === 'image' ? '截图已添加为无源图片节点' : '已创建附图问题');
    if (item.mode === 'ask') requestAnimationFrame(() => sendHandler.current(node.id));
  };
  useEffect(() => {
    let working = false,
      disposed = false;
    const receive = async () => {
      if (working || disposed) return;
      working = true;
      try {
        while (!disposed) {
          const items = await pendingCaptures();
          if (!items.length) break;
          for (const item of items) {
            await captureHandler.current(item);
            await acknowledgeCapture(item.id);
          }
        }
      } catch (error) {
        showToast(`摘录暂未接收：${(error as Error).message}`);
      } finally {
        working = false;
      }
    };
    const off = onCapturesReady(() => {
      void receive();
    });
    const local = (event: Event) => {
      void captureHandler
        .current((event as CustomEvent).detail, true)
        .catch((error) => showToast(error.message));
    };
    window.addEventListener('graphicllm:capture-local', local);
    void receive();
    return () => {
      disposed = true;
      off();
      window.removeEventListener('graphicllm:capture-local', local);
    };
  }, []);
  nativeFileHandler.current = (file) => {
    if (/\.gllm$/i.test(file.name)) return restore(file);
    return addFiles([file]);
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const command = shortcutFor(event);
      if (!command || event.defaultPrevented) return;
      if ((command === 'undo' || command === 'redo') && isEditing(event.target)) return;
      event.preventDefault();
      if (!event.repeat) handlers.current(command);
    };
    window.addEventListener('keydown', keydown);
    const unsubscribe = window.graphicllmDesktop?.onShortcut((command) => handlers.current(command, true));
    const nativeShortcut = (event: Event) => {
      const command = (event as CustomEvent).detail;
      if (['newTab', 'closeTab', 'reopenTab', 'save'].includes(command)) handlers.current(command);
    };
    const nativeError = (event: Event) => showToast(String((event as CustomEvent).detail));
    const stopInteraction = () => window.dispatchEvent(new Event('graphicllm:cancel-interaction'));
    const removeFileListener = onNativeFile((file) => {
      nativeFileQueue.current = nativeFileQueue.current
        .then(() => nativeFileHandler.current(file))
        .catch((error) => showToast(error.message));
    });
    window.addEventListener('graphicllm:native-shortcut', nativeShortcut);
    window.addEventListener('graphicllm:native-error', nativeError);
    window.addEventListener('graphicllm:background', stopInteraction);
    return () => {
      window.removeEventListener('keydown', keydown);
      unsubscribe?.();
      removeFileListener();
      window.removeEventListener('graphicllm:native-shortcut', nativeShortcut);
      window.removeEventListener('graphicllm:native-error', nativeError);
      window.removeEventListener('graphicllm:background', stopInteraction);
    };
  }, []);
  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          void addFiles([...e.dataTransfer.files]);
        }
      }}
    >
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark">
            <GitBranch size={24} />
          </span>
          <strong>
            Graphic<span>LLM</span>
          </strong>
          <span className="preview-badge">RE:THINK</span>
        </div>
        <nav className="canvas-tabs" aria-label="画布标签">
          {workspace.openCanvasIds
            .map((id) => workspace.canvases.find((c) => c.id === id)!)
            .map((c) =>
              renaming === c.id ? (
                <input
                  key={c.id}
                  autoFocus
                  aria-label="画布名称"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') setRenaming(undefined);
                  }}
                />
              ) : (
                <div
                  data-canvas-tab={c.id}
                  className={`canvas-tab ${canvas.id === c.id && page === 'canvas' ? 'active' : ''}`}
                  key={c.id}
                >
                  <button
                    className={canvas.id === c.id && page === 'canvas' ? 'active' : ''}
                    onClick={() => switchCanvas(c.id)}
                    onDoubleClick={() => {
                      setRenaming(c.id);
                      setName(c.title);
                    }}
                  >
                    <LayoutGrid size={14} />
                    <span>{c.title}</span>
                  </button>
                  <button
                    className="tab-close"
                    aria-label={`关闭画布：${c.title}`}
                    title="关闭画布（Ctrl/Cmd+W）"
                    onClick={() => closeCanvas(c.id)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ),
            )}
          <button className="new-tab" title="新建画布" aria-label="新建画布" onClick={addCanvas}>
            <Plus size={17} />
          </button>
          <button
            className="new-tab"
            title="恢复关闭的画布（Ctrl/Cmd+Shift+T）"
            aria-label="恢复关闭的画布"
            disabled={!workspace.closedTabs.length}
            onClick={reopenCanvas}
          >
            <RotateCcw size={15} />
          </button>
        </nav>
        <div className="header-right">
          <button className="model-pill" onClick={() => setDialog('settings')}>
            <span className={`model-dot ${workspace.provider.mode}`} />
            {workspace.provider.mode === 'demo' ? '离线演示' : workspace.provider.model || '连接模型'}
          </button>
          <span
            className={`save-state ${saveState}`}
            title={saveState === 'error' ? '请导出工作区备份' : '保存在此设备'}
          >
            {saveState === 'saving' ? <LoaderCircle size={12} className="spin" /> : <Check size={13} />}
            {saveState === 'saving' ? '保存中' : saveState === 'error' ? '保存失败' : '已保存'}
          </span>
          <button title="使用指南" aria-label="使用指南" onClick={() => setDialog('help')}>
            <CircleHelp size={18} />
          </button>
        </div>
      </header>
      <div className="app-main">
        <aside className="sidebar">
          <div className="nav-group">
            <button className={page === 'canvas' ? 'active' : ''} onClick={() => setPage('canvas')}>
              <LayoutGrid size={20} />
              <span>画布</span>
            </button>
            <button
              className={page === 'archive' ? 'active' : ''}
              onClick={() => {
                setPage('archive');
                setContextId(undefined);
              }}
            >
              <Archive size={20} />
              <span>归档</span>
              {archives.length > 0 && <small>{archives.length}</small>}
            </button>
          </div>
          <div className="sidebar-bottom">
            <TooltipButton
              tooltip="打开独立摘录窗口"
              aria-label="打开独立摘录窗口"
              onClick={() => {
                try {
                  void Promise.resolve(openCaptureWindow()).catch((error) => showToast(error.message));
                } catch (error) {
                  showToast((error as Error).message);
                }
              }}
            >
              <PanelRightOpen size={19} />
            </TooltipButton>
            <TooltipButton
              tooltip="导出完整工作区"
              aria-label="导出工作区"
              onClick={() => setDialog('files')}
            >
              <Download size={19} />
            </TooltipButton>
            <TooltipButton
              tooltip="恢复工作区（替换当前内容，请先导出备份）"
              aria-label="恢复工作区"
              disabled={generating || !!busy}
              onClick={() => restoreFile.current!.click()}
            >
              <Upload size={19} />
            </TooltipButton>
            <TooltipButton tooltip="模型设置" aria-label="模型设置" onClick={() => setDialog('settings')}>
              <Settings2 size={20} />
            </TooltipButton>
            <div className="local-avatar">G</div>
          </div>
        </aside>
        <main className="main-panel">
          {page === 'canvas' ? (
            <>
              <CanvasView
                key={canvas.id}
                canvas={canvas}
                focusId={focusId}
                onFocus={setFocusId}
                onArchive={archive}
                onDelete={(ids, inkIds) => removeNodes(ids, canvas.id, inkIds)}
                onCollapse={collapse}
                onContext={setContextId}
                onSend={send}
                onCancel={(id) => running.current.get(id)?.abort()}
                onToast={showToast}
                onAdd={openAdd}
                onNewQuestion={newQuestion}
                onNewChat={newChat}
                onNewCanvas={addCanvas}
                onFiles={() => setDialog('files')}
                locate={locate}
                generating={generating}
              />
            </>
          ) : (
            <div className="archive-page">
              <div className="archive-top">
                <button className="back-button" onClick={() => setPage('canvas')}>
                  <ArrowLeft size={16} />
                  返回画布
                </button>
                <span>WORKSPACE / ARCHIVE</span>
              </div>
              <div className="archive-title">
                <div>
                  <div className="eyebrow">留一点空间给当前的思考</div>
                  <h1>归档</h1>
                  <p>暂时放下的线索，随时可以回来。所有引用和上下文都还在。</p>
                </div>
                <div className="archive-count">
                  <strong>{archives.length}</strong>
                  <span>个归档节点</span>
                </div>
              </div>
              <div className="archive-filters">
                <label className="search-field">
                  <Search size={17} />
                  <input
                    aria-label="搜索归档"
                    placeholder="搜索标题、问题或内容…"
                    value={archiveSearch}
                    onChange={(e) => setArchiveSearch(e.target.value)}
                  />
                </label>
                <select
                  aria-label="筛选画布"
                  value={archiveCanvas}
                  onChange={(e) => setArchiveCanvas(e.target.value)}
                >
                  <option value="all">所有画布</option>
                  {workspace.canvases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="archive-list">
                {archives
                  .filter(
                    (item) =>
                      (archiveCanvas === 'all' || item.canvas.id === archiveCanvas) &&
                      `${item.node.title} ${item.node.content} ${item.node.question} ${item.node.answer}`
                        .toLowerCase()
                        .includes(archiveSearch.toLowerCase()),
                  )
                  .sort((a, b) => b.node.archivedAt!.localeCompare(a.node.archivedAt!))
                  .map(({ node, canvas: sourceCanvas }) => (
                    <div className="archive-row" key={node.id}>
                      <span className={`archive-row-icon ${node.kind}`}>
                        {node.kind === 'document' ? <FileText size={21} /> : <MessageSquare size={21} />}
                      </span>
                      <div className="archive-row-info">
                        <strong>{node.title}</strong>
                        <p>{node.question || node.content.slice(0, 110)}</p>
                        <span>
                          {sourceCanvas.title}
                          <i />
                          {node.references.length} 处引用
                          <i />
                          {new Date(node.archivedAt!).toLocaleString('zh-CN')}
                        </span>
                      </div>
                      <button
                        className="secondary-button"
                        onClick={() => {
                          store.node(sourceCanvas.id, node.id, { archivedAt: undefined, collapsed: false });
                          showToast('已恢复到原画布');
                        }}
                      >
                        <RotateCcw size={14} />
                        恢复
                      </button>
                      <button
                        className="icon-button danger-action"
                        aria-label={`删除节点：${node.title}`}
                        onClick={() => removeNodes([node.id], sourceCanvas.id)}
                      >
                        <Trash2 size={18} />
                      </button>
                      <button
                        className="icon-button"
                        title="恢复并定位"
                        onClick={() => {
                          store.node(sourceCanvas.id, node.id, { archivedAt: undefined, collapsed: false });
                          switchCanvas(sourceCanvas.id);
                          setLocate({
                            sourceId: node.id,
                            selection: { kind: 'whole', quote: '' },
                            nonce: ++nonce.current,
                          });
                        }}
                      >
                        <ArrowUpRight size={18} />
                      </button>
                    </div>
                  ))}
              </div>
              {(!archives.length ||
                !archives.some(
                  (item) =>
                    (archiveCanvas === 'all' || item.canvas.id === archiveCanvas) &&
                    `${item.node.title} ${item.node.content} ${item.node.question} ${item.node.answer}`
                      .toLowerCase()
                      .includes(archiveSearch.toLowerCase()),
                )) && (
                <div className="archive-empty">
                  <Archive size={34} />
                  <h3>{archives.length ? '没有匹配的归档' : '这里为暂时放下的思路留着位置'}</h3>
                  <p>从节点菜单中归档一个节点或独立分支。</p>
                </div>
              )}
              <div className="archive-note">
                <Network size={17} />
                <p>归档只整理视线。已被下游问题引用的内容，仍沿原有路径提供上下文。</p>
              </div>
            </div>
          )}
        </main>
      </div>
      <footer className="app-status">
        <span>
          <span className="status-dot" />
          本地工作区
        </span>
        <span>
          {page === 'canvas'
            ? `${canvas.nodes.filter((n) => n.kind !== 'question').length} 份来源 · ${canvas.nodes.filter((n) => n.kind === 'question').length} 个问题`
            : '所有画布的归档'}
          <span className="status-divider">/</span>只连接你选择的上下文
        </span>
        <button onClick={() => setDialog('help')}>
          <BookOpen size={12} />
          操作指南
        </button>
      </footer>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {busy && dialog !== 'add' && (
        <div className="busy-toast" role="status">
          <LoaderCircle className="spin" size={16} />
          {busy}
        </div>
      )}
      <input
        ref={restoreFile}
        hidden
        type="file"
        accept=".gllm,.json"
        onChange={(e) => void restore(e.target.files?.[0])}
      />
      {dialog === 'add' && (
        <AddSourceDialog
          close={() => setDialog(null)}
          onFiles={addFiles}
          onText={addText}
          onNewChat={() => {
            newChat(positionForNewSource());
            setDialog(null);
          }}
          busy={busy}
        />
      )}
      {dialog === 'settings' && (
        <SettingsDialog
          settings={workspace.provider}
          apiKey={apiKey}
          close={() => setDialog(null)}
          save={(provider, key) => {
            setApiKey(key);
            store.update((w) => ({ ...w, provider }), false);
            showToast('模型设置已保存');
          }}
        />
      )}
      {dialog === 'help' && <HelpDialog close={() => setDialog(null)} />}
      {dialog === 'files' && (
        <FileDialog
          close={() => setDialog(null)}
          onSave={() => {
            save();
            setDialog(null);
          }}
          onOpen={() => {
            setDialog(null);
            restoreFile.current!.click();
          }}
          onPdf={exportPdf}
        />
      )}
      {contextId && (
        <ContextDialog
          canvas={canvas}
          id={contextId}
          close={() => setContextId(undefined)}
          locate={locateSource}
        />
      )}
    </div>
  );
}
