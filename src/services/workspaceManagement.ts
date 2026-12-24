import { emptyWorkspace, type WorkspaceMeta, type WorkspaceRecords } from '../core/types';
import type { StoreWrite } from '../core/store';
import { restoreNode } from './migrations';

export type WorkspaceBackup = {
  id: string;
  createdAt: string;
  /** 旧版本的备份没有草稿。 */
  records: Omit<WorkspaceRecords, 'drafts'> & Partial<Pick<WorkspaceRecords, 'drafts'>>;
  /** 修复前的原始记录，不能直接恢复，只能导出。 */
  damaged?: boolean;
};

export function recordWrites(records: WorkspaceRecords): StoreWrite[] {
  return [
    { table: 'workspaces', id: records.workspace.id, value: records.workspace },
    ...records.canvases.map((value): StoreWrite => ({ table: 'canvases', id: value.id, value })),
    ...records.nodes.map((value): StoreWrite => ({ table: 'nodes', id: value.id, value })),
    ...records.ink.map((value): StoreWrite => ({ table: 'ink', id: value.id, value })),
    ...records.drafts.map((value): StoreWrite => ({ table: 'drafts', id: value.nodeId, value })),
    ...records.viewStates.map((value): StoreWrite => ({ table: 'view_state', id: value.canvasId, value })),
  ];
}

/** 列表里只有名称和时间，重名的工作区分不清，后来的加上编号。 */
export function distinctName(name: string, taken: string[]) {
  if (!taken.includes(name)) return name;
  const base = name.replace(/ \d+$/, '');
  for (let index = 2; ; index++) if (!taken.includes(`${base} ${index}`)) return `${base} ${index}`;
}

export function planWorkspaceDeletion(records: WorkspaceRecords, all: WorkspaceMeta[]) {
  const others = all.filter(({ id }) => id !== records.workspace.id);
  const replacement = others.length ? undefined : emptyWorkspace();
  const writes: StoreWrite[] = [
    ...recordWrites(records).map(({ table, id }) => ({ table, id })),
    ...(replacement ? recordWrites(replacement) : []),
  ];
  return {
    writes,
    nextId: replacement?.workspace.id ?? others.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0].id,
    replacement,
  };
}

export function recordsFromBackup(backup: WorkspaceBackup): WorkspaceRecords {
  return {
    ...backup.records,
    workspace: { ...backup.records.workspace, updatedAt: new Date().toISOString() },
    nodes: backup.records.nodes.map(restoreNode),
    drafts: backup.records.drafts ?? [],
  };
}
