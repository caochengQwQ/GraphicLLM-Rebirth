import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Archive,
  ArrowUpRight,
  BriefcaseBusiness,
  Download,
  FileText,
  GitBranch,
  LayoutGrid,
  LoaderCircle,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Settings2,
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
  emptyWorkspace,
  uid,
  lastAnswered,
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
import {
  commitImport,
  createWorkspace,
  deleteWorkspace,
  download,
  putAsset,
  readWorkspaceRecords,
  renameWorkspace,
  restoreWorkspaceBackup,
  switchWorkspace,
  type WorkspaceSession,
} from './services/persistence';
import {
  duplicateWorkspace,
  encodeWorkspace,
  exportWorkspace,
  prepareImport,
  readWorkspaceFile,
  type ImportMode,
} from './services/workspaceFile';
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
  CanvasSettingsDialog,
  ImportDialog,
  Dialog,
} from './components/Dialogs';
import { onNativeFile } from './services/native';
import { TooltipButton } from './components/TooltipButton';
import { processDetachedCapture } from './services/captureSession';
import { readModelKey, saveModelKey, secretAddress } from './services/secrets';
import { CanvasDirectory } from './components/CanvasDirectory';
import { WorkspaceDrawer } from './components/WorkspaceDrawer';
import { SearchDialog } from './components/SearchDialog';
import { ExportDialog, type ExportFormat } from './components/ExportDialog';
import { printExport } from './components/PrintDocument';
import { encodeCanvasImage, type CanvasBackground } from './services/canvasImage';
import {
  encodeMarkdown,
  exportContent,
  exportName,
  exportPages,
  scopedWorkspace,
  type ExportScope,
} from './services/workspaceExport';
import type { SearchHit, SearchScope, SearchTarget } from './core/search';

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
  const selectedNodes = useWorkspaceSelector((state) => state.interaction.selectedNodeIds);
  const generating = useWorkspaceSelector((state) => Object.keys(state.runtime.runsByNodeId).length > 0);
  const { workspace, canvasesById, nodesById } = graph;
  const canvas = store.getCanvas(workspace.activeCanvasId);
  if (!canvas) throw new Error('找不到问题节点。');
  const canvases = Object.values(canvasesById);
  const [page, setPage] = useState<'canvas' | 'archive'>('canvas');
  const [dialog, setDialog] = useState<'add' | 'model' | 'settings' | 'help' | 'export' | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [drawerRevision, setDrawerRevision] = useState(0);
  const [searchScope, setSearchScope] = useState<SearchScope>();
  const [searchTarget, setSearchTarget] = useState<SearchTarget>();
  const [findRequest, setFindRequest] = useState<{ nodeId: string; nonce: number }>();
  const [contextId, setContextId] = useState<string>();
  const [focusId, setFocusId] = useState<string>();
  const [credential, setCredential] = useState<{ address: string; key: string }>();
  const [requestStats, setRequestStats] = useState<Record<string, RequestStats>>({});
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ data: WorkspaceData; token?: string }>();
  const [pendingDelete, setPendingDelete] = useState<{
    execute: () => void;
    title?: string;
    downstream?: boolean;
  }>();
  const [archiveSearch, setArchiveSearch] = useState('');
  const [archiveCanvas, setArchiveCanvas] = useState('all');
  const [archiveTarget, setArchiveTarget] = useState<string>();
  const [locate, setLocate] = useState<InputSource & { nonce: number }>();
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState('');
  const restoreFile = useRef<HTMLInputElement>(null);
  const workspaceJob = useRef(false);
  const running = useRef(new Map<string, AbortController>());
  const nonce = useRef(0);
  const sourcePosition = useRef<Point | undefined>(undefined);
  const handlers = useRef<(action: AppShortcut, native?: boolean) => void>(() => {});
  const captureHandler = useRef<(item: CaptureItem, focus?: boolean) => Promise<boolean>>(async () => false);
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
  const filteredArchives =
    page === 'archive'
      ? archives
          .filter(
            ({ node, canvas }) =>
              (archiveCanvas === 'all' || canvas.id === archiveCanvas) &&
              (!archiveSearch ||
                `${node.title} ${nodeText(node)}`.toLowerCase().includes(archiveSearch.toLowerCase())),
          )
          .sort((a, b) => b.date.localeCompare(a.date))
      : [];
  const openArchive = (id?: string) => {
    store.interact({ arrowState: { kind: 'idle' } });
    window.getSelection()?.removeAllRanges();
    setArchiveTarget(id);
    if (id) {
      setArchiveSearch('');
      setArchiveCanvas(nodesById[id].canvasId);
    }
    setContextId(undefined);
    setFindRequest(undefined);
    setSearchTarget(undefined);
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
      .querySelector(`[data-canvas-tab="${CSS.escape(workspace.activeCanvasId)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [workspace.activeCanvasId]);

  const clearCanvasTarget = () => {
    setFindRequest(undefined);
    setSearchTarget(undefined);
    setLocate(undefined);
  };
  const switchCanvas = (id: string) => {
    if (readOnly) store.browseCanvas(id);
    else store.updateWorkspace((doc) => openTab(doc, id));
    setPage('canvas');
    setFocusId(undefined);
    setContextId(undefined);
    clearCanvasTarget();
  };
  const addCanvas = () => {
    if (readOnly) return;
    store.updateWorkspace(newTab);
    setPage('canvas');
    setFocusId(undefined);
    clearCanvasTarget();
  };
  const closeCanvas = (id: string) => {
    if (readOnly) return;
    store.updateWorkspace((doc) => closeTab(doc, id));
    setFocusId(undefined);
    setContextId(undefined);
    clearCanvasTarget();
    setRenaming(undefined);
    setPage('canvas');
  };
  const reopenCanvas = () => {
    if (readOnly) return;
    store.updateWorkspace(reopenTab);
    setPage('canvas');
    setFocusId(undefined);
    setContextId(undefined);
    clearCanvasTarget();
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
    setBusy(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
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
      showToast((e as Error).message);
    } finally {
      setBusy(false);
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
    if (!eligible.length) return;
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
      setPendingDelete({ execute: remove, downstream: true });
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
      runtime.runsByNodeId[id] ||
      !modelConfigured(document.workspace.provider, apiKey)
    )
      return;
    const settings = document.workspace.provider;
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
          onResetAnswer: () => store.resetStreamingAnswer(id, run.runId),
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

  const runWorkspaceJob = async (run: () => Promise<void>) => {
    if (busy || workspaceJob.current) return false;
    workspaceJob.current = true;
    setBusy(true);
    try {
      await run();
      return true;
    } catch (error) {
      showToast((error as Error).message);
      return false;
    } finally {
      workspaceJob.current = false;
      setBusy(false);
    }
  };
  const changeWorkspace = (
    run: () => Promise<WorkspaceSession | undefined>,
    after?: (next: WorkspaceSession) => Promise<void>,
  ) =>
    runWorkspaceJob(async () => {
      const current = store;
      current.abortAll();
      current.setReadOnly(true);
      try {
        await flushNow();
        const next = await run();
        if (next) {
          try {
            await after?.(next);
          } finally {
            clipboardState.reset();
            onWorkspace(next);
          }
        }
      } finally {
        if (store === current) current.setReadOnly(session.readOnly);
      }
    });
  const restore = async (file?: File) => {
    if (!file || readOnly || generating) return;
    await runWorkspaceJob(async () => {
      try {
        setPendingImport({ data: await readWorkspaceFile(file) });
      } finally {
        if (restoreFile.current) restoreFile.current.value = '';
      }
    });
  };
  const openWorkspaceFile = () => {
    if (readOnly || busy || generating) return;
    const desktop = window.graphicllmDesktop;
    if (!desktop) {
      restoreFile.current?.click();
      return;
    }
    void runWorkspaceJob(async () => {
      const opened = await desktop.openWorkspaceFile();
      if (opened)
        setPendingImport({
          data: await readWorkspaceFile(new File([opened.bytes], opened.name)),
          token: opened.token,
        });
    });
  };
  const finishImport = async (mode: ImportMode) => {
    if (!pendingImport || busy || readOnly || generating) return;
    await changeWorkspace(
      async () => {
        const previous = store.records();
        const prepared = prepareImport(pendingImport.data, previous, mode);
        return commitImport(prepared, session, previous, mode === 'replace');
      },
      async ({ records }) => {
        if (mode !== 'merge' && (pendingImport.token || mode === 'replace'))
          await window.graphicllmDesktop?.bindWorkspaceFile(records.workspace.id, pendingImport.token);
      },
    );
    setPendingImport(undefined);
  };
  const recordsFor = (id: string) =>
    id === workspace.id ? Promise.resolve(store.records()) : readWorkspaceRecords(id);
  const rename = (id: string, name: string) =>
    runWorkspaceJob(async () => {
      if (id === workspace.id) {
        store.updateWorkspace((doc) => ({ ...doc, workspace: { ...doc.workspace, name } }));
        await flushNow();
      } else await renameWorkspace(id, name);
      setDrawerRevision((value) => value + 1);
    });
  const removeWorkspace = (id: string, title: string) => {
    if (readOnly) return;
    const execute = async () => {
      const next = await deleteWorkspace(session, id);
      if (!next) {
        await window.graphicllmDesktop?.bindWorkspaceFile(id);
        setDrawerRevision((value) => value + 1);
      }
      return next;
    };
    setPendingDelete({
      title,
      execute: () => {
        if (id === workspace.id)
          void changeWorkspace(execute, async () => {
            await window.graphicllmDesktop?.bindWorkspaceFile(id);
          });
        else
          void runWorkspaceJob(async () => {
            await execute();
          });
      },
    });
  };
  const removeCanvas = (id: string) => {
    if (readOnly || busy) return;
    setPendingDelete({
      title: canvasesById[id]?.title,
      execute: () => {
        store.deleteCanvas(id);
        if (id === canvas.id) {
          setFocusId(undefined);
          setContextId(undefined);
          setPage('canvas');
          clearCanvasTarget();
        }
      },
    });
  };
  const runExport = async (scope: ExportScope, format: ExportFormat, background: CanvasBackground) => {
    const records = store.records();
    const selected = store.get().interaction.selectedNodeIds;
    if (format === 'gllm') {
      const filename = exportName(scope === 'workspace' ? workspace.name : canvas.title);
      await exportWorkspace(scopedWorkspace(records, scope, selected), `${filename}.gllm`);
      return;
    }
    if (scope === 'workspace') return;
    const content = exportContent(records, scope, selected);
    const pages = await exportPages(
      format === 'png'
        ? {
            ...content,
            nodes: content.nodes.filter((node) => !node.archivedAt && !node.collapsed),
          }
        : content,
      readOnly,
    );
    const filename = exportName(content.canvas.title);
    if (format === 'markdown') {
      const { blob, extension } = await encodeMarkdown(content, pages);
      await download(blob, `${filename}.${extension}`);
    } else if (format === 'pdf') {
      await printExport(content, pages, filename);
    } else {
      if (page !== 'canvas') flushSync(() => setPage('canvas'));
      const stage = document.querySelector<HTMLElement>('.canvas');
      if (!stage) throw new Error('无法读取本地工作区');
      const blob = await encodeCanvasImage(
        canvas,
        stage,
        pages,
        background,
        scope === 'selection' ? selected : undefined,
      );
      await download(blob, `${filename}.png`);
    }
  };
  const locateSource = (source: InputSource) => {
    setContextId(undefined);
    setPage('canvas');
    setLocate({ ...source, nonce: ++nonce.current });
  };
  const locateSearchHit = (hit: SearchHit, query: string) => {
    const node = store.get().document.nodesById[hit.nodeId];
    setSearchScope(undefined);
    if (!node) return;
    switchCanvas(node.canvasId);
    if (!readOnly && (node.collapsed || node.archivedAt))
      store.node(node.canvasId, node.id, { collapsed: false, archivedAt: undefined });
    store.interact({ arrowState: { kind: 'idle' }, activeSelection: undefined });
    window.getSelection()?.removeAllRanges();
    setSearchTarget({ ...hit, query, nonce: ++nonce.current });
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
    void runWorkspaceJob(async () => {
      await flushNow();
      const records = store.records();
      const blob = await encodeWorkspace(records);
      const desktop = window.graphicllmDesktop;
      const saved =
        desktop &&
        !readOnly &&
        (await desktop.saveWorkspaceFile(records.workspace.id, await blob.arrayBuffer()));
      if (!saved) await download(blob, 'GraphicLLM.gllm');
      showToast('已保存');
    });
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
    if (workspaceJob.current) return;
    if (command === 'search') {
      setFindRequest(undefined);
      setSearchScope('all');
    }
    if (command === 'find') {
      const focus = document.activeElement?.closest<HTMLElement>('.node-window');
      const anchor = window.getSelection()?.anchorNode;
      const textNode = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest<HTMLElement>(
        '.node-window',
      );
      const id =
        focus?.dataset.nodeId ??
        textNode?.dataset.nodeId ??
        interaction.activeSelection?.sourceId ??
        (interaction.selectedNodeIds.length === 1 ? interaction.selectedNodeIds[0] : undefined);
      if (
        page === 'canvas' &&
        id &&
        document.querySelector(`.node-window[data-node-id="${CSS.escape(id)}"]`)
      ) {
        store.interact({ arrowState: { kind: 'idle' }, activeSelection: undefined });
        window.getSelection()?.removeAllRanges();
        setSearchTarget(undefined);
        setFindRequest({ nodeId: id, nonce: ++nonce.current });
      } else {
        setFindRequest(undefined);
        setSearchScope('canvas');
      }
    }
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
    const targetStore = store;
    if (targetStore.get().interaction.readOnly) return false;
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
      return true;
    }
    if (hasCapture(store.records(), item.id)) {
      await flushNow();
      return true;
    }
    const canvasId = store.get().document.workspace.activeCanvasId;
    const active = store.getCanvas(canvasId);
    if (!active) return false;
    const v = active.view.viewport;
    const node = makeNode(
      item.mode === 'image' ? 'document' : 'dialog',
      { x: (75 - v.x) / v.zoom, y: (130 - v.y) / v.zoom },
      item.mode === 'image' ? '摘录窗口' : '新建对话',
    );
    const asset = await makeAsset(parseDataUrl(item.image), '');
    await putAsset(asset);
    if (targetStore !== store || targetStore.get().interaction.readOnly || !targetStore.getCanvas(canvasId))
      return false;
    node.captureId = item.id;
    if (item.mode === 'image') node.imageAssetId = asset.hash;
    addNode(canvasId, node);
    if (item.mode !== 'image') store.draft(node.id, item.question, [asset.hash]);
    setPage('canvas');
    setFocusId(focus && item.mode !== 'image' ? node.id : undefined);
    await flushNow();
    showToast('已添加图片');
    if (item.mode === 'ask') sendHandler.current(canvasId, node.id);
    return true;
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
            if (item && !(await captureHandler.current(item))) return;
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
      if (['newTab', 'closeTab', 'reopenTab', 'save', 'undo', 'redo', 'find', 'search'].includes(command))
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
        </div>
        <nav className="canvas-navigation" aria-label="画布">
          <div className="canvas-tabs">
            {workspace.openCanvasIds
              .flatMap((id) => (canvasesById[id] ? [canvasesById[id]] : []))
              .map((c) =>
                renaming === c.id ? (
                  <input
                    key={c.id}
                    autoFocus
                    aria-label="重命名"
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
                      title="关闭画布"
                      disabled={readOnly}
                      onClick={() => closeCanvas(c.id)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ),
              )}
          </div>
          <button
            className="new-tab"
            title="新建画布"
            aria-label="新建画布"
            disabled={readOnly}
            onClick={addCanvas}
          >
            <Plus size={17} />
          </button>
          <CanvasDirectory
            workspace={workspace}
            canvases={canvasesById}
            disabled={readOnly || busy}
            onOpen={switchCanvas}
            onDelete={removeCanvas}
          />
        </nav>
        <div className="header-right">
          {busy && <LoaderCircle className="spin" size={16} role="status" aria-label="处理中" />}
          <button
            className="header-search secondary-button"
            aria-label="搜索"
            onClick={() => handlers.current('search')}
          >
            <Search size={16} />
            <span>搜索</span>
          </button>
          <button
            className="model-pill secondary-button"
            aria-label="配置模型"
            onClick={() => setDialog('model')}
            disabled={readOnly}
          >
            <span className={`model-dot ${configured ? 'remote' : ''}`} />
            <span>{configured ? workspace.provider.model : '配置模型'}</span>
          </button>
          {session.readOnly && <span className="save-state">已在其他窗口打开</span>}
        </div>
      </header>
      <div className="app-main">
        <aside className="sidebar">
          <div className="nav-group">
            <button
              className={drawer ? 'active' : ''}
              aria-expanded={drawer}
              onClick={() => setDrawer(!drawer)}
            >
              <BriefcaseBusiness size={20} />
              <span>工作区</span>
            </button>
            <button className={page === 'canvas' ? 'active' : ''} onClick={() => setPage('canvas')}>
              <LayoutGrid size={20} />
              <span>画布</span>
            </button>
            <button className={page === 'archive' ? 'active' : ''} onClick={() => openArchive()}>
              <Archive size={20} />
              <span>归档</span>
            </button>
          </div>
          <div className="sidebar-bottom">
            <TooltipButton
              tooltip="摘录窗口"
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
            <TooltipButton tooltip="导出" onClick={() => setDialog('export')}>
              <Download size={19} />
            </TooltipButton>
            <TooltipButton tooltip="设置" onClick={() => setDialog('settings')}>
              <Settings2 size={20} />
            </TooltipButton>
          </div>
        </aside>
        {drawer && (
          <WorkspaceDrawer
            current={{ workspace, canvasCount: canvases.length, nodeCount: Object.keys(nodesById).length }}
            readOnly={session.readOnly}
            busy={busy}
            revision={drawerRevision}
            onClose={() => setDrawer(false)}
            onCreate={() => void changeWorkspace(() => createWorkspace(emptyWorkspace(), session))}
            onOpen={openWorkspaceFile}
            onSwitch={(id) => {
              if (id === workspace.id) setDrawer(false);
              else void changeWorkspace(() => switchWorkspace(session, id));
            }}
            onRename={rename}
            onCopy={(id) =>
              void changeWorkspace(async () =>
                createWorkspace(duplicateWorkspace(await recordsFor(id)), session),
              )
            }
            onExport={(id) =>
              void runWorkspaceJob(async () => {
                const records = await recordsFor(id);
                await exportWorkspace(records, `${exportName(records.workspace.name)}.gllm`);
              })
            }
            onDelete={removeWorkspace}
            onRestore={(id) => void changeWorkspace(() => restoreWorkspaceBackup(session, id))}
            onError={showToast}
          />
        )}
        <main className="main-panel">
          {page === 'canvas' ? (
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
              onConfigure={() => setDialog('model')}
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
              openWorkspaceDisabled={readOnly || generating || busy}
              onOpenWorkspace={openWorkspaceFile}
              locate={locate}
              find={findRequest}
              closeFind={() => setFindRequest(undefined)}
              searchTarget={searchTarget}
            />
          ) : (
            <div className="archive-page">
              <h1>归档</h1>
              <div className="archive-filters">
                <label className="search-field">
                  <Search size={17} />
                  <input
                    aria-label="搜索"
                    placeholder="搜索"
                    value={archiveSearch}
                    onChange={(e) => setArchiveSearch(e.target.value)}
                  />
                </label>
                <select
                  aria-label="画布"
                  value={archiveCanvas}
                  onChange={(e) => setArchiveCanvas(e.target.value)}
                >
                  <option value="all">全部</option>
                  {canvases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="archive-list">
                {filteredArchives.map(({ node, canvas: sourceCanvas, date }) => (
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
                      }}
                    >
                      <RotateCcw size={14} />
                      恢复
                    </button>
                    <button
                      className="icon-button danger-action"
                      aria-label="删除"
                      title="删除"
                      disabled={readOnly}
                      onClick={() => removeNodes([node.id], sourceCanvas.id)}
                    >
                      <Trash2 size={18} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label="定位"
                      title="定位"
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
              {!filteredArchives.length && <p className="archive-empty">暂无归档</p>}
            </div>
          )}
        </main>
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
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
        <CanvasSettingsDialog
          opacity={canvas.view.referenceOpacity}
          readOnly={readOnly}
          onChange={(referenceOpacity) => store.view(canvas.id, (view) => ({ ...view, referenceOpacity }))}
          onShortcuts={() => setDialog('help')}
          close={() => setDialog(null)}
        />
      )}
      {dialog === 'model' && (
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
      {dialog === 'export' && (
        <ExportDialog
          close={() => setDialog(null)}
          hasSelection={selectedNodes.length > 0}
          onExport={runExport}
        />
      )}
      {searchScope && (
        <SearchDialog
          document={graph}
          initialScope={searchScope}
          readOnly={readOnly}
          close={() => setSearchScope(undefined)}
          onLocate={locateSearchHit}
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
                className="danger-button"
                onClick={() => {
                  pendingDelete.execute();
                  setPendingDelete(undefined);
                }}
              >
                确认删除
              </button>
            </>
          }
        >
          {pendingDelete.downstream && <p>此操作将断开下游引用，可改用归档以保留上下文。</p>}
          {pendingDelete.title && <p>{pendingDelete.title}</p>}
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
