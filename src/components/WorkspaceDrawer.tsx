import { useEffect, useState } from 'react';
import {
  Copy,
  Download,
  FolderOpen,
  LayoutGrid,
  Pencil,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { listBackups, listWorkspaces, type WorkspaceSummary } from '../services/persistence';

const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });

export function WorkspaceDrawer({
  current,
  readOnly,
  busy,
  onClose,
  onCreate,
  onOpen,
  onSwitch,
  onRename,
  onCopy,
  onExport,
  onDelete,
  onRestore,
  onExportBackup,
  onError,
  revision,
}: {
  current: WorkspaceSummary;
  readOnly: boolean;
  busy: boolean;
  onClose: () => void;
  onCreate: () => void;
  onOpen: () => void;
  onSwitch: (id: string) => void;
  onRename: (id: string, name: string) => Promise<boolean>;
  onCopy: (id: string) => void;
  onExport: (id: string) => void;
  onDelete: (id: string, name: string) => void;
  onRestore: (id: string) => void;
  onExportBackup: (id: string) => void;
  onError: (message: string) => void;
  revision: number;
}) {
  const [saved, setSaved] = useState<WorkspaceSummary[]>([]);
  const [backups, setBackups] = useState<Awaited<ReturnType<typeof listBackups>>>([]);
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState('');
  const id = current.workspace.id;
  useEffect(() => {
    let active = true;
    void Promise.all([listWorkspaces(), listBackups()]).then(
      ([workspaces, backups]) => {
        if (!active) return;
        setSaved(workspaces);
        setBackups(backups);
      },
      (error: Error) => {
        if (active) onError(error.message);
      },
    );
    return () => {
      active = false;
    };
  }, [revision]);
  const workspaces = [current, ...saved.filter(({ workspace }) => workspace.id !== id)].sort((a, b) =>
    b.workspace.updatedAt.localeCompare(a.workspace.updatedAt),
  );
  return (
    <aside
      className="workspace-drawer"
      aria-label="工作区"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="workspace-drawer-heading">
        <h2>工作区</h2>
        <button className="icon-button" aria-label="关闭" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className="workspace-drawer-actions">
        <button className="primary-button" disabled={readOnly || busy} onClick={onCreate}>
          <Plus size={16} />
          新建工作区
        </button>
        <button className="secondary-button" disabled={readOnly || busy} onClick={onOpen}>
          <FolderOpen size={16} />
          打开 .gllm
        </button>
      </div>
      <ul className="workspace-list">
        {workspaces.map(({ workspace, canvasCount, nodeCount }) => (
          <li key={workspace.id} className="workspace-row" data-current={workspace.id === id}>
            {renaming === workspace.id ? (
              <form
                className="workspace-rename"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!name.trim()) return;
                  void onRename(workspace.id, name.trim()).then((saved) => {
                    if (saved) setRenaming(undefined);
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setRenaming(undefined);
                  }
                }}
              >
                <input
                  autoFocus
                  aria-label="重命名"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <button className="secondary-button" disabled={busy || !name.trim()}>
                  保存
                </button>
              </form>
            ) : (
              <button
                className="workspace-name"
                disabled={busy}
                aria-current={workspace.id === id ? 'true' : undefined}
                title={workspace.name}
                onClick={() => onSwitch(workspace.id)}
              >
                {workspace.name}
              </button>
            )}
            <div className="workspace-details">
              <time dateTime={workspace.updatedAt}>{date(workspace.updatedAt)}</time>
              <span aria-label={`${canvasCount} canvases`}>
                <LayoutGrid size={13} aria-hidden="true" />
                {canvasCount}
              </span>
              <span aria-label={`${nodeCount} nodes`}>
                <Square size={13} aria-hidden="true" />
                {nodeCount}
              </span>
            </div>
            <div className="workspace-row-actions">
              <button
                className="icon-button"
                title="重命名"
                disabled={readOnly || busy}
                onClick={() => {
                  setName(workspace.name);
                  setRenaming(workspace.id);
                }}
              >
                <Pencil size={16} />
              </button>
              <button
                className="icon-button"
                title="复制副本"
                disabled={readOnly || busy}
                onClick={() => onCopy(workspace.id)}
              >
                <Copy size={16} />
              </button>
              <button
                className="icon-button"
                title="导出"
                disabled={busy}
                onClick={() => onExport(workspace.id)}
              >
                <Download size={16} />
              </button>
              <button
                className="icon-button danger-action"
                title="删除"
                disabled={readOnly || busy}
                onClick={() => onDelete(workspace.id, workspace.name)}
              >
                <Trash2 size={16} />
              </button>
            </div>
          </li>
        ))}
      </ul>
      <section className="workspace-backups" aria-label="恢复备份">
        <h3>恢复备份</h3>
        <ul className="workspace-list">
          {backups.map(({ id, name, createdAt, damaged }) => (
            <li key={id} className="backup-row">
              <div>
                <strong>{name}</strong>
                <time dateTime={createdAt}>
                  {date(createdAt)}
                  {damaged && ' · 修复前'}
                </time>
              </div>
              {damaged ? (
                <button className="secondary-button" disabled={busy} onClick={() => onExportBackup(id)}>
                  <Download size={14} />
                  导出
                </button>
              ) : (
                <button
                  className="secondary-button"
                  disabled={readOnly || busy}
                  onClick={() => onRestore(id)}
                >
                  <RotateCcw size={14} />
                  恢复
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
