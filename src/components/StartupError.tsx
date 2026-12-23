import { useEffect, useState } from 'react';
import {
  DamagedWorkspaceError,
  exportRawData,
  listBackups,
  repairWorkspace,
  restoreWorkspaceBackup,
  startEmptyWorkspace,
  type WorkspaceSession,
} from '../services/persistence';

export function StartupError({
  error,
  onWorkspace,
}: {
  error: Error;
  onWorkspace: (session: WorkspaceSession) => void;
}) {
  const damaged = error instanceof DamagedWorkspaceError ? error : undefined;
  const [backups, setBackups] = useState<Awaited<ReturnType<typeof listBackups>>>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!damaged) return;
    // 读不出备份时仍可使用其他恢复方式。
    void listBackups().then(
      (all) =>
        setBackups(all.filter((backup) => backup.workspaceId === damaged.workspaceId && !backup.damaged)),
      () => {},
    );
  }, [damaged]);
  const run = (task: () => Promise<void>) => {
    setBusy(true);
    void task()
      .catch((failure: Error) => window.alert(failure.message))
      .finally(() => setBusy(false));
  };
  const open = (task: () => Promise<WorkspaceSession>) => run(async () => onWorkspace(await task()));
  // 恢复出的内容可能比已绑定的 .gllm 旧或少，解除绑定以免保存时覆盖它。
  const recover = (task: () => Promise<WorkspaceSession>) =>
    open(async () => {
      const session = await task();
      await window.graphicllmDesktop?.bindWorkspaceFile(session.records.workspace.id);
      return session;
    });
  return (
    <div className="startup-error">
      <h1>无法读取本地工作区</h1>
      <p>{error.message}</p>
      {damaged?.repair && <p>{damaged.repair}</p>}
      {damaged?.repair && (
        <button
          className="primary-button"
          disabled={busy}
          onClick={() => recover(() => repairWorkspace(damaged.workspaceId))}
        >
          修复并打开
        </button>
      )}
      <button disabled={busy} onClick={() => run(exportRawData)}>
        导出原始数据
      </button>
      <button disabled={busy} onClick={() => open(startEmptyWorkspace)}>
        以空工作区启动
      </button>
      {backups.length > 0 && (
        <section className="workspace-backups" aria-label="恢复备份">
          <h2>恢复备份</h2>
          <ul className="workspace-list">
            {backups.map(({ id, name, createdAt }) => (
              <li key={id} className="backup-row">
                <div>
                  <strong>{name}</strong>
                  <time dateTime={createdAt}>{new Date(createdAt).toLocaleString('zh-CN')}</time>
                </div>
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => recover(() => restoreWorkspaceBackup(undefined, id))}
                >
                  恢复
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
