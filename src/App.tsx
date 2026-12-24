import { useEffect, useRef, useState } from 'react';
import { Archive, BriefcaseBusiness, Download, LayoutGrid, PanelRightOpen, Settings2 } from 'lucide-react';
import { openCaptureWindow } from './services/capture';
import { store, useWorkspaceSelector } from './core/store';
import { resolveFocusScope } from './core/shortcuts';
import type { WorkspaceSession } from './services/persistence';
import { ReadingView } from './components/reading/ReadingView';
import { returnToCanvas } from './components/reading/readingActions';
import { usePenSettings } from './components/PenOptions';
import { CanvasView } from './components/CanvasView';
import {
  AddSourceDialog,
  ContextDialog,
  HelpDialog,
  SettingsDialog,
  CanvasSettingsDialog,
  ImportDialog,
} from './components/Dialogs';
import { TooltipButton } from './components/TooltipButton';
import { WorkspaceDrawer } from './components/WorkspaceDrawer';
import { SearchDialog } from './components/SearchDialog';
import { ExportDialog } from './components/ExportDialog';
import { AppHeader } from './app/AppHeader';
import { ArchivePage } from './app/ArchivePage';
import { DeleteDialog, type PendingDelete } from './app/DeleteDialog';
import { RepairDialog } from './app/RepairDialog';
import { createNodeActions } from './app/nodeActions';
import { runExport } from './app/runExport';
import { useAppListeners } from './app/useAppListeners';
import { useArchive } from './app/useArchive';
import { useCanvasNavigation } from './app/useCanvasNavigation';
import { useGeneration } from './app/useGeneration';
import { useSources } from './app/useSources';
import { useWorkspaceFiles } from './app/useWorkspaceFiles';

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
  const pen = usePenSettings();
  useEffect(() => {
    const openHelp = () => setDialog('help');
    window.addEventListener('graphicllm:open-help', openHelp);
    return () => window.removeEventListener('graphicllm:open-help', openHelp);
  }, []);
  const { reading } = canvas.view;
  const doc = reading && nodesById[reading.nodeId];
  const canvases = Object.values(canvasesById);
  const [dialog, setDialog] = useState<'add' | 'model' | 'settings' | 'help' | 'export' | null>(null);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>();
  const running = useRef(new Map<string, AbortController>());
  const showToast = (message: string) => setToast(message);

  const navigation = useCanvasNavigation({ canvas, canvasesById, readOnly, busy, setPendingDelete });
  const {
    page,
    setPage,
    focusId,
    setFocusId,
    contextId,
    setContextId,
    locate,
    locateSource,
    searchScope,
    setSearchScope,
    searchTarget,
    findRequest,
    setFindRequest,
    locateSearchHit,
  } = navigation;
  const archivePage = useArchive(graph, navigation);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5200);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const controllers = running.current;
    return () => controllers.forEach((controller) => controller.abort());
  }, []);
  const generation = useGeneration(workspace, setToast);
  const { apiKey, configured, send, requestStats, saveSettings } = generation;

  const {
    drawer,
    setDrawer,
    drawerActions,
    restoreFile,
    restore,
    openWorkspaceFile,
    pendingImport,
    setPendingImport,
    pendingRepair,
    setPendingRepair,
    repair,
    finishImport,
    save,
    workspaceJob,
  } = useWorkspaceFiles({
    session,
    flushNow,
    onWorkspace,
    workspace,
    busy,
    setBusy,
    readOnly,
    generating,
    setPendingDelete,
    showToast,
  });
  const { newQuestion, archive, collapse, removeNodes } = createNodeActions({
    canvas,
    readOnly,
    navigation,
    setPendingDelete,
    showToast,
  });
  const { openAdd, positionForNewSource, addText, addFiles, addDialogFiles, pasteContent } = useSources({
    canvas,
    readOnly,
    busy,
    setBusy,
    navigation,
    setDialog,
    generation,
    running,
    flushNow,
    showToast,
  });
  const handlers = useAppListeners({ navigation, workspaceJob, save, restore, addFiles, showToast });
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
          const target = e.target as Element;
          const stage = target.closest('.docked-node') ? null : target.closest('.canvas');
          const area = stage?.getBoundingClientRect();
          const { x, y, zoom } = canvas.view.viewport;
          void addFiles(
            [...e.dataTransfer.files],
            area && { x: (e.clientX - area.x - x) / zoom, y: (e.clientY - area.y - y) / zoom },
          );
        }
      }}
    >
      <AppHeader
        graph={graph}
        activeCanvasId={canvas.id}
        navigation={navigation}
        readOnly={readOnly}
        busy={busy}
        configured={configured}
        sessionReadOnly={session.readOnly}
        onSearch={() => handlers.current('search')}
        onConfigure={() => setDialog('model')}
      />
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
            <button
              className={page === 'canvas' ? 'active' : ''}
              onClick={() => {
                returnToCanvas(canvas.id, document.querySelector('.reading-view'));
                setPage('canvas');
              }}
            >
              <LayoutGrid size={20} />
              <span>画布</span>
            </button>
            <button className={page === 'archive' ? 'active' : ''} onClick={() => archivePage.openArchive()}>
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
            {...drawerActions}
          />
        )}
        <main className="main-panel">
          {page === 'canvas' &&
          reading &&
          doc?.kind === 'document' &&
          doc.canvasId === canvas.id &&
          !doc.archivedAt ? (
            <ReadingView
              key={doc.id}
              canvas={canvas}
              doc={doc}
              reading={reading}
              pen={pen}
              find={findRequest?.nodeId === doc.id ? findRequest : undefined}
              closeFind={() => setFindRequest(undefined)}
              readOnly={readOnly}
              configured={configured}
              onSend={(id, retry) => void send(canvas.id, id, retry)}
              onError={showToast}
            />
          ) : page === 'canvas' ? (
            <CanvasView
              pen={pen}
              canvas={canvas}
              focusId={focusId}
              onFocus={setFocusId}
              onArchive={archive}
              onArchivedSource={archivePage.openArchive}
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
              onPasteContent={pasteContent}
              onPasteFiles={(files, at) => void addFiles(files, at)}
              openWorkspaceDisabled={readOnly || generating || busy}
              onOpenWorkspace={openWorkspaceFile}
              locate={locate}
              find={findRequest}
              closeFind={() => setFindRequest(undefined)}
              searchTarget={searchTarget}
            />
          ) : (
            <ArchivePage
              archive={archivePage}
              canvases={canvases}
              readOnly={readOnly}
              removeNodes={removeNodes}
              locateArchivedNode={navigation.locateArchivedNode}
            />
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
          onFiles={addDialogFiles}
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
          save={saveSettings}
        />
      )}
      {dialog === 'help' && <HelpDialog close={() => setDialog(null)} />}
      {dialog === 'export' && (
        <ExportDialog
          close={() => setDialog(null)}
          hasSelection={selectedNodes.length > 0}
          onExport={(scope, format, background) =>
            runExport(scope, format, background, { workspace, canvas, readOnly, page, setPage })
          }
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
      {pendingRepair && (
        <RepairDialog
          damaged={pendingRepair}
          busy={busy}
          repair={repair}
          close={() => setPendingRepair(undefined)}
        />
      )}
      {pendingDelete && (
        <DeleteDialog pendingDelete={pendingDelete} close={() => setPendingDelete(undefined)} />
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
