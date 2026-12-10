import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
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
import { executeHistoryCommand, store, useWorkspaceSelector } from './core/store';
import { canCollapse, createQuestion, deleteNodes, exclusiveBranch } from './core/graph';
import {
  makeNode,
  uid,
  lastAnswered,
  MODEL_REQUIRED,
  NODE_SIZES,
  nodeText,
  type DocumentFormat,
  type InputSource,
  type Point,
  type Turn,
  type WorkspaceData,
} from './core/types';
import { newTab, closeTab, reopenTab, openTab } from './core/tabs';
import { resolveFocusScope, modalOpen, shortcutFor, type AppShortcut } from './core/shortcuts';
import { clipboardState } from './services/nodeClipboard';
import { commitImport, putAsset, type WorkspaceSession } from './services/persistence';
import { exportWorkspace, prepareImport, readWorkspaceFile, type ImportMode } from './services/workspaceFile';
import { pairedTurns, splitConversation } from './services/migrations';
import { makeAsset, parseDataUrl } from './services/assets';
import { ensurePdfManifest } from './services/pdf';
import { generate, modelConfigured, type RequestStats } from './services/ai';
import { modelContext } from './services/modelContext';
import { CanvasView } from './components/CanvasView';
import {
  AddSourceDialog,
  ContextDialog,
  HelpDialog,
  SettingsDialog,
  FileDialog,
  ImportDialog,
  Dialog,
} from './components/Dialogs';
import { exportCanvasPdf } from './services/pdfExport';
import { onNativeFile } from './services/native';
import { TooltipButton } from './components/TooltipButton';
import { processDetachedCapture } from './services/captureSession';
import { readModelKey, saveModelKey, secretAddress } from './services/secrets';

export function App({
  session,
  flushNow,
  onWorkspace,
}: {
  session: WorkspaceSession;
  flushNow: () => Promise<void>;
  onWorkspace: (session: WorkspaceSession) => void;
}) {
  const graph = useWorkspaceSelector((state) => state.document);
  useWorkspaceSelector((state) => state.viewStateByCanvasId[state.document.workspace.activeCanvasId]);
  const readOnly = useWorkspaceSelector((state) => state.interaction.readOnly);
  const generating = useWorkspaceSelector((state) => Object.keys(state.runtime.runsByNodeId).length > 0);
  const { workspace, canvasesById, nodesById } = graph;
  const canvas = store.getCanvas(workspace.activeCanvasId);
  if (!canvas) throw new Error('找不到问题节点。');
  const canvases = Object.values(canvasesById);
  const [page, setPage] = useState<'canvas' | 'archive'>('canvas');
  const [dialog, setDialog] = useState<'add' | 'settings' | 'help' | 'files' | null>(null);
  const [contextId, setContextId] = useState<string>();
  const [focusId, setFocusId] = useState<string>();
  const [credential, setCredential] = useState<{ address: string; key: string }>();
  const [requestStats, setRequestStats] = useState<Record<string, RequestStats>>({});
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState('');
  const [pendingImport, setPendingImport] = useState<WorkspaceData>();
  const [pendingDelete, setPendingDelete] = useState<() => void>();
  const [archiveSearch, setArchiveSearch] = useState('');
  const [archiveCanvas, setArchiveCanvas] = useState('all');
  const [archiveTarget, setArchiveTarget] = useState<string>();
  const [locate, setLocate] = useState<InputSource & { nonce: number }>();
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState('');
  const restoreFile = useRef<HTMLInputElement>(null);
  const running = useRef(new Map<string, AbortController>());
  const nonce = useRef(0);
  const sourcePosition = useRef<Point | undefined>(undefined);
  const handlers = useRef<(action: AppShortcut, native?: boolean) => void>(() => {});
  const captureHandler = useRef<(item: CaptureItem, focus?: boolean) => Promise<void>>(async () => {});
  const sendHandler = useRef<(canvasId: string, id: string) => void>(() => {});
  const nativeFileHandler = useRef<(file: File) => Promise<void>>(async () => {});
  const nativeFileQueue = useRef(Promise.resolve());
  const showToast = (message: string) => setToast(message);
  const address = secretAddress(workspace.provider.baseUrl);
  const apiKey = credential?.address === address ? credential.key : '';
  const configured = modelConfigured(workspace.provider, apiKey);
  const archives = Object.values(nodesById).flatMap((node) =>
    node.archivedAt && canvasesById[node.canvasId]
      ? [{ node, canvas: canvasesById[node.canvasId], date: node.archivedAt }]
      : [],
  );
  const openArchive = (id?: string) => {
    store.interact({ arrowState: { kind: 'idle' } });
    window.getSelection()?.removeAllRanges();
    setArchiveTarget(id);
    if (id) {
      setArchiveSearch('');
      setArchiveCanvas(nodesById[id].canvasId);
    }
    setContextId(undefined);
    setPage('archive');
  };
  useEffect(() => {
    if (page !== 'archive' || !archiveTarget) return;
    const row = document.querySelector<HTMLElement>(`[data-archive-id="${CSS.escape(archiveTarget)}"]`);
    row?.scrollIntoView({ block: 'center' });
    row?.focus({ preventScroll: true });
  }, [page, archiveTarget]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5200);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const controllers = running.current;
    return () => controllers.forEach((controller) => controller.abort());
  }, []);
  useEffect(() => {
    if (!address) return;
    let active = true;
    void readModelKey(workspace.id, address).then(
      (key) => {
        if (active) setCredential((current) => (current?.address === address ? current : { address, key }));
      },
      (error: Error) => {
        if (active) setToast(error.message);
      },
    );
    return () => {
      active = false;
    };
  }, [workspace.id, address]);

  useEffect(() => {
    document
      .querySelector(`[data-canvas-tab="${workspace.activeCanvasId}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [workspace.activeCanvasId]);

  const switchCanvas = (id: string) => {
    if (readOnly) store.browseCanvas(id);
    else store.updateWorkspace((doc) => openTab(doc, id));
    setPage('canvas');
    setFocusId(undefined);
    setContextId(undefined);
    setLocate(undefined);
  };
  const addCanvas = () => {
    if (readOnly) return;
    store.updateWorkspace(newTab);
    setPage('canvas');
    setFocusId(undefined);
  };
  const closeCanvas = (id: string) => {
    if (readOnly) return;
    store.updateWorkspace((doc) => closeTab(doc, id));
    setFocusId(undefined);
    setContextId(undefined);
    setLocate(undefined);
    setRenaming(undefined);
    setPage('canvas');
  };
  const reopenCanvas = () => {
    if (readOnly) return;
    store.updateWorkspace(reopenTab);
    setPage('canvas');
    setFocusId(undefined);
    setContextId(undefined);
  };
  const openAdd = (at?: Point) => {
    if (readOnly) return;
    sourcePosition.current = at;
    setDialog('add');
  };
  const positionForNewSource = (index = 0) => {
    if (sourcePosition.current)
      return { x: sourcePosition.current.x + index * 36, y: sourcePosition.current.y + index * 36 };
    const current = store.getCanvas(canvas.id) ?? canvas;
    return {
      x: (-current.view.viewport.x + 80) / current.view.viewport.zoom + index * 36,
      y: (-current.view.viewport.y + 115) / current.view.viewport.zoom + index * 36,
    };
  };
  const addNode = (canvasId: string, node: ReturnType<typeof makeNode>) =>
    store.canvas(canvasId, (current) => ({ ...current, nodes: [...current.nodes, node] }), 'Add node');

  const newQuestion = (at: Point) => {
    if (readOnly) return;
    const node = createQuestion(canvas, [], at);
    addNode(canvas.id, node);
    setFocusId(node.id);
  };
  const turnsFromPairs = (pairs: ReturnType<typeof pairedTurns>, createdAt: string): Turn[] =>
    pairs.map((pair) => ({ ...pair, id: uid(), seq: 0, status: 'answered', createdAt }));
  const addText = (
    title: string,
    content: string,
    kind: 'document' | 'dialog',
    documentFormat?: DocumentFormat,
  ) => {
    if (readOnly) return;
    const pairs = kind === 'dialog' ? splitConversation(content) : [];
    const node = makeNode(pairs.length ? 'dialog' : 'document', positionForNewSource(), title);
    if (pairs.length) node.turns = turnsFromPairs(pairs, node.createdAt);
    else {
      node.content = content;
      node.documentFormat = kind === 'dialog' ? 'text' : (documentFormat ?? 'markdown');
    }
    addNode(canvas.id, node);
    setDialog(null);
    setPage('canvas');
  };
  const addFiles = async (files: File[]) => {
    if (readOnly || busy || !files.length) return;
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
        const node = makeNode('document', positionForNewSource(i), file.name.replace(/\.[^.]+$/, ''));
        if (ext === 'pdf') {
          const data = file.slice(0, file.size, 'application/pdf');
          const asset = await makeAsset(data, file.name);
          await putAsset(asset);
          const { pageCount } = await ensurePdfManifest(asset.hash, data);
          Object.assign(node, NODE_SIZES.L, { assetId: asset.hash, pageCount });
        } else if (['txt', 'md', 'markdown', 'json'].includes(ext ?? '')) {
          if (file.size > 5 * 1024 * 1024) throw new Error('文本材料不能超过 5 MB。');
          const text = await file.text();
          if (ext === 'json') {
            const parsed = JSON.parse(text);
            const messages = Array.isArray(parsed) ? parsed : parsed?.messages;
            if (!Array.isArray(messages) || !messages.length)
              throw new Error('对话 JSON 需要包含 messages 数组，每项具有 role 和 content。');
            const pairs = pairedTurns(
              messages.map((message) => {
                if (!message || typeof message.role !== 'string' || typeof message.content !== 'string')
                  throw new Error('对话消息的 role 和 content 必须是文本。');
                return message;
              }),
            );
            if (pairs.length) {
              Object.assign(node, NODE_SIZES.M, {
                kind: 'dialog',
                turns: turnsFromPairs(pairs, node.createdAt),
              });
            } else {
              node.content = text;
              node.documentFormat = 'text';
            }
          } else {
            node.content = text;
            node.documentFormat = ext === 'txt' ? 'text' : 'markdown';
          }
        } else throw new Error('支持 PDF、Markdown、纯文本与对话 JSON 文件。');
        addNode(canvasId, node);
      }
      setDialog(null);
      setPage('canvas');
    } catch (e) {
      showToast((e as Error).message || '文件读取失败，请检查格式。');
    } finally {
      setBusy('');
    }
  };
  const archive = (ids: string[], branch = false) => {
    const affected = branch ? exclusiveBranch(canvas, ids) : ids;
    affected.forEach((id) => store.abortRun(id));
    store.canvas(canvas.id, (c) => ({
      ...c,
      nodes: c.nodes.map((n) =>
        affected.includes(n.id) ? { ...n, archivedAt: new Date().toISOString() } : n,
      ),
    }));
    setFocusId(undefined);
    showToast(`已归档 ${affected.length} 个节点`);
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
    if (readOnly) return;
    const remove = () => {
      ids.forEach((id) => store.abortRun(id));
      store.canvas(
        canvasId,
        (current) => {
          const removed = deleteNodes(current, ids);
          return { ...removed, ink: removed.ink.filter((stroke) => !inkIds.includes(stroke.id)) };
        },
        'Delete objects',
      );
      setFocusId(undefined);
      setContextId(undefined);
      setLocate(undefined);
      if (ids.length) showToast(`已删除 ${ids.length} 个节点`);
    };
    const current = store.getCanvas(canvasId);
    const downstream = current && exclusiveBranch(current, ids);
    const reachable = new Set(downstream ?? []);
    for (let changed = true; changed;) {
      changed = false;
      for (const node of current?.nodes ?? []) {
        if (!reachable.has(node.id) && node.references.some((ref) => reachable.has(ref.sourceId))) {
          reachable.add(node.id);
          changed = true;
        }
      }
    }
    if (current?.nodes.some((node) => reachable.has(node.id) && !ids.includes(node.id) && lastAnswered(node)))
      setPendingDelete(() => remove);
    else remove();
  };
  const send = async (canvasId: string, id: string, retryId?: string) => {
    const { document, draftsByNodeId, interaction, runtime } = store.get();
    const node = document.nodesById[id];
    if (
      interaction.readOnly ||
      node?.canvasId !== canvasId ||
      node.kind !== 'dialog' ||
      node.archivedAt ||
      runtime.runsByNodeId[id]
    )
      return;
    const settings = document.workspace.provider;
    if (!modelConfigured(settings, apiKey)) {
      showToast(MODEL_REQUIRED);
      return;
    }
    const retry = node.turns.find((turn) => turn.id === retryId && turn.status === 'error');
    if (!retry && node.turns.some((turn) => turn.status === 'error')) return;
    const draft = draftsByNodeId[id];
    const question = (retry?.question ?? draft?.text ?? '').trim();
    if (!question) return;
    const images = retry?.imageAssetIds ?? draft?.imageAssetIds ?? [];
    const run = store.beginRun(canvasId, id, question, images, retry);
    if (!run) return;
    const controller = run.abortController;
    try {
      const context = await modelContext(document.nodesById, node, question, images, {
        workspaceId: document.workspace.id,
        settings,
        apiKey,
        signal: controller.signal,
        retry,
      });
      controller.signal.throwIfAborted();
      await generate(
        settings,
        apiKey,
        context,
        controller.signal,
        (delta) => store.appendDelta(id, run.runId, delta),
        {
          onToolStatus: (status) => store.setToolStatus(id, run.runId, status),
          onStats: (stats) => {
            if (!controller.signal.aborted) setRequestStats((current) => ({ ...current, [id]: stats }));
          },
        },
      );
      store.finishRun(id, run.runId);
    } catch (error) {
      const message = (error as Error).message;
      const secret = apiKey.trim();
      store.finishRun(id, run.runId, secret ? message.replaceAll(secret, '[redacted]') : message);
    }
  };

  const restore = async (file?: File) => {
    if (!file || readOnly || busy || generating) return;
    setBusy('正在恢复工作区…');
    try {
      setPendingImport(await readWorkspaceFile(file));
    } catch (error) {
      showToast((error as Error).message);
    } finally {
      setBusy('');
      if (restoreFile.current) restoreFile.current.value = '';
    }
  };
  const finishImport = async (mode: ImportMode) => {
    if (!pendingImport || busy || readOnly || generating) return;
    setBusy('正在恢复工作区…');
    try {
      await flushNow();
      const previous = store.records();
      const prepared = prepareImport(pendingImport, previous, mode);
      const imported = await commitImport(prepared, session, previous, mode === 'replace');
      clipboardState.reset();
      onWorkspace(imported);
    } catch (error) {
      showToast((error as Error).message);
    } finally {
      setBusy('');
      setPendingImport(undefined);
    }
  };
  const locateSource = (source: InputSource) => {
    setContextId(undefined);
    setPage('canvas');
    setLocate({ ...source, nonce: ++nonce.current });
  };
  const commitRename = () => {
    if (renaming && name.trim()) {
      const title = name.trim();
      store.updateWorkspace((doc) => {
        const canvas = doc.canvasesById[renaming];
        return canvas
          ? { ...doc, canvasesById: { ...doc.canvasesById, [renaming]: { ...canvas, title } } }
          : doc;
      });
    }
    setRenaming(undefined);
  };
  const save = () =>
    void exportWorkspace(store.records())
      .then(() => showToast('已保存'))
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
    const { interaction } = store.get();
    const scope = resolveFocusScope(
      document.activeElement,
      !!window.getSelection()?.toString(),
      !!(interaction.selectedInkIds.length || interaction.selectedNodeIds.length),
    );
    if ((command === 'undo' || command === 'redo') && scope === 'input') {
      if (native) window.graphicllmDesktop?.edit(command);
      return;
    }
    if (modalOpen()) return;
    if (command === 'newTab') addCanvas();
    if (command === 'closeTab') closeCanvas(store.get().document.workspace.activeCanvasId);
    if (command === 'reopenTab') reopenCanvas();
    if (command === 'save') save();
    if (command === 'undo' || command === 'redo') executeHistoryCommand(command);
  };
  sendHandler.current = (canvasId, id) => {
    void send(canvasId, id);
  };
  captureHandler.current = async (input, focus = false) => {
    if (readOnly) return;
    const item = validateCapture(input);
    if (item.syncToCanvas === false) {
      const controller = new AbortController();
      running.current.set(item.id, controller);
      try {
        await processDetachedCapture(
          item,
          { ...store.get().document.workspace.provider },
          apiKey,
          controller.signal,
          (error) => showToast(error.message),
        );
      } finally {
        running.current.delete(item.id);
      }
      return;
    }
    if (hasCapture(store.records(), item.id)) {
      await flushNow();
      return;
    }
    const canvasId = store.get().document.workspace.activeCanvasId;
    const active = store.getCanvas(canvasId);
    if (!active) return;
    const v = active.view.viewport;
    const node = makeNode(
      item.mode === 'image' ? 'document' : 'dialog',
      { x: (75 - v.x) / v.zoom, y: (130 - v.y) / v.zoom },
      item.mode === 'image' ? '图片摘录' : '新建对话',
    );
    const asset = await makeAsset(parseDataUrl(item.image), '');
    await putAsset(asset);
    node.captureId = item.id;
    if (item.mode === 'image') node.imageAssetId = asset.hash;
    addNode(canvasId, node);
    if (item.mode !== 'image') store.draft(node.id, item.question, [asset.hash]);
    setPage('canvas');
    setFocusId(focus && item.mode !== 'image' ? node.id : undefined);
    await flushNow();
    showToast('已添加图片');
    if (item.mode === 'ask') sendHandler.current(canvasId, node.id);
  };
  useEffect(() => {
    if (readOnly) return;
    let working = false,
      disposed = false;
    const receive = async () => {
      if (working || disposed) return;
      working = true;
      try {
        while (!disposed) {
          const items = await pendingCaptures();
          if (!items.length) break;
          for (const { key, item } of items) {
            if (item) await captureHandler.current(item);
            await acknowledgeCapture(key);
          }
        }
      } catch (error) {
        showToast((error as Error).message);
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
  }, [readOnly]);
  nativeFileHandler.current = (file) => {
    if (/\.gllm$/i.test(file.name)) return restore(file);
    return addFiles([file]);
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const command = shortcutFor(event);
      if (!command || event.defaultPrevented) return;
      if ((command === 'undo' || command === 'redo') && resolveFocusScope(event.target) === 'input') return;
      event.preventDefault();
      if (!event.repeat) handlers.current(command);
    };
    window.addEventListener('keydown', keydown);
    const unsubscribe = window.graphicllmDesktop?.onShortcut((command) => handlers.current(command, true));
    const nativeShortcut = (event: Event) => {
      const command = (event as CustomEvent).detail;
      if (['newTab', 'closeTab', 'reopenTab', 'save', 'undo', 'redo'].includes(command))
        handlers.current(command);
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
      onFocusCapture={(event) => {
        const { interaction } = store.get();
        store.interact({
          focusScope: resolveFocusScope(
            event.target,
            !!interaction.activeSelection,
            !!(interaction.selectedInkIds.length || interaction.selectedNodeIds.length),
          ),
        });
      }}
      onBlurCapture={(event) => {
        const { interaction } = store.get();
        if (resolveFocusScope(event.target) === 'input')
          store.interact({
            focusScope: resolveFocusScope(
              event.relatedTarget,
              !!interaction.activeSelection,
              !!(interaction.selectedInkIds.length || interaction.selectedNodeIds.length),
            ),
          });
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!readOnly && e.dataTransfer.files.length) {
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
            .flatMap((id) => (canvasesById[id] ? [canvasesById[id]] : []))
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
                      if (readOnly) return;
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
                    disabled={readOnly}
                    onClick={() => closeCanvas(c.id)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ),
            )}
          <button
            className="new-tab"
            title="新建画布"
            aria-label="新建画布"
            disabled={readOnly}
            onClick={addCanvas}
          >
            <Plus size={17} />
          </button>
          <button
            className="new-tab"
            title="恢复关闭的画布（Ctrl/Cmd+Shift+T）"
            aria-label="恢复关闭的画布"
            disabled={readOnly || !workspace.closedTabs.length}
            onClick={reopenCanvas}
          >
            <RotateCcw size={15} />
          </button>
        </nav>
        <div className="header-right">
          <button className="model-pill" onClick={() => setDialog('settings')} disabled={readOnly}>
            <span className={`model-dot ${configured ? 'remote' : ''}`} />
            {configured ? workspace.provider.model : '配置模型'}
          </button>
          {readOnly && <span className="save-state">已在其他窗口打开</span>}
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
              onClick={() => openArchive()}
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
              disabled={readOnly}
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
              tooltip="打开 .gllm"
              aria-label="打开 .gllm"
              disabled={readOnly || generating || !!busy}
              onClick={() => restoreFile.current?.click()}
            >
              <Upload size={19} />
            </TooltipButton>
            <TooltipButton
              tooltip="模型设置"
              aria-label="模型设置"
              disabled={readOnly}
              onClick={() => setDialog('settings')}
            >
              <Settings2 size={20} />
            </TooltipButton>
            <div className="local-avatar">G</div>
          </div>
        </aside>
        <main className="main-panel">
          {page === 'canvas' ? (
            <>
              <CanvasView
                canvas={canvas}
                focusId={focusId}
                onFocus={setFocusId}
                onArchive={archive}
                onArchivedSource={openArchive}
                onDelete={(ids, inkIds) => removeNodes(ids, canvas.id, inkIds)}
                onCollapse={collapse}
                onContext={setContextId}
                onSend={(id, retry) => void send(canvas.id, id, retry)}
                configured={configured}
                onCancel={(id) => store.abortRun(id)}
                onToast={showToast}
                onAdd={openAdd}
                onNewQuestion={newQuestion}
                onConfigure={() => setDialog('settings')}
                onPasteContent={(text, at) => {
                  sourcePosition.current = at;
                  addText('粘贴内容', text, 'document', 'text');
                  sourcePosition.current = undefined;
                }}
                onPasteFiles={(files, at) => {
                  sourcePosition.current = at;
                  void addFiles(files).finally(() => {
                    sourcePosition.current = undefined;
                  });
                }}
                onNewCanvas={addCanvas}
                onFiles={() => setDialog('files')}
                locate={locate}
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
                  {canvases.map((c) => (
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
                      `${item.node.title} ${nodeText(item.node)}`
                        .toLowerCase()
                        .includes(archiveSearch.toLowerCase()),
                  )
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map(({ node, canvas: sourceCanvas, date }) => (
                    <div className="archive-row" key={node.id} data-archive-id={node.id} tabIndex={-1}>
                      <span className={`archive-row-icon ${node.kind}`}>
                        {node.kind === 'document' ? <FileText size={21} /> : <MessageSquare size={21} />}
                      </span>
                      <div className="archive-row-info">
                        <strong>{node.title}</strong>
                        <p>{node.turns[0]?.question || node.content.slice(0, 110)}</p>
                        <span>
                          {sourceCanvas.title}
                          <i />
                          {node.references.length} 处引用
                          <i />
                          {new Date(date).toLocaleString('zh-CN')}
                        </span>
                      </div>
                      <button
                        className="secondary-button"
                        disabled={readOnly}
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
                        disabled={readOnly}
                        onClick={() => removeNodes([node.id], sourceCanvas.id)}
                      >
                        <Trash2 size={18} />
                      </button>
                      <button
                        className="icon-button"
                        title="恢复并定位"
                        disabled={readOnly}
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
                    `${item.node.title} ${nodeText(item.node)}`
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
            ? `${canvas.nodes.filter((n) => n.kind === 'document').length} 份来源 · ${canvas.nodes.filter((n) => n.kind === 'dialog').length} 个问题`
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
            newQuestion(positionForNewSource());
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
          save={async (provider, key) => {
            const nextAddress = secretAddress(provider.baseUrl);
            if (nextAddress !== address || key !== apiKey) await saveModelKey(workspace.id, nextAddress, key);
            setCredential({ address: nextAddress, key });
            store.updateWorkspace((doc) => ({ ...doc, workspace: { ...doc.workspace, provider } }));
            showToast('已保存');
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
            restoreFile.current?.click();
          }}
          onPdf={exportPdf}
          readOnly={readOnly}
        />
      )}
      {pendingImport && (
        <ImportDialog close={() => setPendingImport(undefined)} confirm={finishImport} busy={!!busy} />
      )}
      {pendingDelete && (
        <Dialog
          title="确认删除"
          close={() => setPendingDelete(undefined)}
          footer={
            <>
              <button onClick={() => setPendingDelete(undefined)}>取消</button>
              <button
                className="primary-button"
                onClick={() => {
                  pendingDelete();
                  setPendingDelete(undefined);
                }}
              >
                确认删除
              </button>
            </>
          }
        >
          <p>此操作将断开下游引用，可改用归档以保留上下文。</p>
        </Dialog>
      )}
      {contextId && (
        <ContextDialog
          canvas={canvas}
          id={contextId}
          stats={requestStats[contextId]}
          close={() => setContextId(undefined)}
          locate={locateSource}
        />
      )}
    </div>
  );
}
