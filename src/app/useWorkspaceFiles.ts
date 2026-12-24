import { useRef, useState } from 'react';
import { store } from '../core/store';
import { emptyWorkspace, type WorkspaceData, type WorkspaceMeta } from '../core/types';
import { clipboardState } from '../services/nodeClipboard';
import {
  commitImport,
  createWorkspace,
  deleteWorkspace,
  listWorkspaces,
  download,
  readWorkspaceRecords,
  repairWorkspace,
  DamagedWorkspaceError,
  exportBackup,
  renameWorkspace,
  restoreWorkspaceBackup,
  switchWorkspace,
  type WorkspaceSession,
} from '../services/persistence';
import {
  duplicateWorkspace,
  encodeWorkspace,
  exportWorkspace,
  prepareImport,
  readWorkspaceFile,
  type ImportMode,
} from '../services/workspaceFile';
import { exportName } from '../services/workspaceExport';
import { distinctName } from '../services/workspaceManagement';
import type { PendingDelete } from './DeleteDialog';

export function useWorkspaceFiles({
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
}: {
  session: WorkspaceSession;
  flushNow: () => Promise<void>;
  onWorkspace: (session: WorkspaceSession) => void;
  workspace: WorkspaceMeta;
  busy: boolean;
  setBusy: (value: boolean) => void;
  readOnly: boolean;
  generating: boolean;
  setPendingDelete: (request: PendingDelete) => void;
  showToast: (message: string) => void;
}) {
  const [drawer, setDrawer] = useState(false);
  const [drawerRevision, setDrawerRevision] = useState(0);
  const [pendingImport, setPendingImport] = useState<{ data: WorkspaceData; token?: string }>();
  const [pendingRepair, setPendingRepair] = useState<DamagedWorkspaceError>();
  const restoreFile = useRef<HTMLInputElement>(null);
  const workspaceJob = useRef(false);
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
  const renamed = async <T extends { workspace: WorkspaceMeta }>(records: T): Promise<T> => {
    const taken = (await listWorkspaces()).map(({ workspace }) => workspace.name);
    const name = distinctName(records.workspace.name, taken);
    return { ...records, workspace: { ...records.workspace, name } };
  };
  const finishImport = async (mode: ImportMode) => {
    if (!pendingImport || busy || readOnly || generating) return;
    await changeWorkspace(
      async () => {
        const previous = store.records();
        const prepared = prepareImport(pendingImport.data, previous, mode);
        return commitImport(
          mode === 'open' ? await renamed(prepared) : prepared,
          session,
          previous,
          mode === 'replace',
        );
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

  // 恢复或修复后沿用原工作区 ID，但内容已和绑定的文件不同，继续绑定会在保存时覆盖那个文件。
  const unbindFile = async ({ records }: WorkspaceSession) => {
    await window.graphicllmDesktop?.bindWorkspaceFile(records.workspace.id);
  };
  const repair = () => {
    if (!pendingRepair) return;
    void changeWorkspace(() => repairWorkspace(pendingRepair.workspaceId, session), unbindFile);
    setPendingRepair(undefined);
  };

  const drawerActions = {
    revision: drawerRevision,
    onClose: () => setDrawer(false),
    onCreate: () =>
      void changeWorkspace(async () => createWorkspace(await renamed(emptyWorkspace()), session)),
    onOpen: openWorkspaceFile,
    onSwitch: (id: string) => {
      if (id === workspace.id) setDrawer(false);
      else
        void changeWorkspace(async () => {
          try {
            return await switchWorkspace(session, id);
          } catch (error) {
            if (!(error instanceof DamagedWorkspaceError && error.repair)) throw error;
            setPendingRepair(error);
          }
        });
    },
    onRename: rename,
    onCopy: (id: string) =>
      void changeWorkspace(async () =>
        createWorkspace(await renamed(duplicateWorkspace(await recordsFor(id))), session),
      ),
    onExport: (id: string) =>
      void runWorkspaceJob(async () => {
        const records = await recordsFor(id);
        await exportWorkspace(records, `${exportName(records.workspace.name)}.gllm`);
      }),
    onDelete: removeWorkspace,
    onRestore: (id: string) => void changeWorkspace(() => restoreWorkspaceBackup(session, id), unbindFile),
    onExportBackup: (id: string) => void runWorkspaceJob(() => exportBackup(id)),
    onError: showToast,
  };
  return {
    drawer,
    setDrawer,
    drawerActions,
    restoreFile,
    restore,
    openWorkspaceFile,
    pendingImport,
    setPendingImport,
    finishImport,
    pendingRepair,
    setPendingRepair,
    repair,
    save,
    workspaceJob,
  };
}
