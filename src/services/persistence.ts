import { openDB, type IDBPDatabase } from 'idb';
import { joinHyphenated } from '../core/pdfText';
import {
  emptyWorkspace,
  uid,
  type Asset,
  type DocumentManifest,
  type DocumentPage,
  type WorkspaceData,
  type WorkspaceMeta,
  type WorkspaceRecords,
} from '../core/types';
import type { StoreWrite } from '../core/store';
import type { CompressionCache, CompressionUnit } from '../core/compression';
import { migrateV1ToV2, restoreNode, type LegacyAsset } from './migrations';
import { assert, validateLegacyWorkspace, validateRecords } from './workspaceRecords';
import { isNativeApp, saveNativeFile } from './native';
import { describeRepair, repairRecords, resetInvalidViews } from './workspaceRepair';
import {
  planWorkspaceDeletion,
  recordsFromBackup,
  recordWrites,
  type WorkspaceBackup,
} from './workspaceManagement';

const TABLES = {
  workspaces: 'id',
  canvases: 'id',
  nodes: 'id',
  ink: 'id',
  drafts: 'nodeId',
  view_state: 'canvasId',
  assets: 'hash',
  document_manifests: 'hash',
  document_pages: ['hash', 'pageIndex'],
  compressions: 'unitHash',
  backups: 'id',
};
type Table = keyof typeof TABLES;
const tables = Object.keys(TABLES) as Table[];
let connection: ReturnType<typeof openDB> | undefined;
const db = () =>
  (connection ??= openDB('graphicllm-v2', 1, {
    upgrade(database) {
      for (const table of tables) {
        const store = database.createObjectStore(table, { keyPath: TABLES[table] });
        if (table === 'canvases') store.createIndex('by_workspace', 'workspaceId');
        if (table === 'nodes' || table === 'ink') store.createIndex('by_canvas', 'canvasId');
      }
    },
    blocking() {
      void connection?.then((database) => database.close());
      connection = undefined;
    },
    terminated() {
      connection = undefined;
    },
  }).catch((error) => {
    connection = undefined;
    throw error;
  }));

async function legacyDatabase() {
  if (typeof indexedDB.databases === 'function') {
    const existing = await indexedDB.databases();
    if (!existing.some((entry) => entry.name === 'graphicllm')) return undefined;
  }
  let missing = false;
  try {
    return await openDB('graphicllm', undefined, {
      upgrade(_database, version, _next, transaction) {
        if (version === 0) {
          missing = true;
          transaction.abort();
        }
      },
    });
  } catch (error) {
    if (missing && error instanceof DOMException && error.name === 'AbortError') return undefined;
    throw error;
  }
}

async function readLegacy() {
  const database = await legacyDatabase();
  if (!database) return;
  try {
    const transaction = database.transaction(['workspace', 'assets']);
    const [workspace, assets] = await Promise.all([
      transaction.objectStore('workspace').get('current'),
      transaction.objectStore('assets').getAll() as Promise<LegacyAsset[]>,
      transaction.done,
    ]);
    return workspace ? { workspace, assets } : undefined;
  } finally {
    database.close();
  }
}

export const getAsset = async (hash: string): Promise<Asset | undefined> => (await db()).get('assets', hash);
// 旧版本建立的索引里还留有断词标记，读取时一并去掉。
export async function getManifest(hash: string): Promise<DocumentManifest | undefined> {
  const manifest = await (await db()).get('document_manifests', hash);
  return manifest && { ...manifest, localOverview: joinHyphenated(manifest.localOverview) };
}

export async function getDocumentPages(
  hash: string,
  start = 0,
  end = Number.MAX_SAFE_INTEGER,
): Promise<DocumentPage[]> {
  const pages = await (await db()).getAll('document_pages', IDBKeyRange.bound([hash, start], [hash, end]));
  return pages.map((page) => ({ ...page, text: joinHyphenated(page.text) }));
}

export async function putPdfIndex(manifest: DocumentManifest, pages: DocumentPage[]) {
  const tx = (await db()).transaction(['document_manifests', 'document_pages'], 'readwrite');
  await Promise.all([
    tx.objectStore('document_manifests').put(manifest),
    ...pages.map((page) => tx.objectStore('document_pages').put(page)),
    tx.done,
  ]);
}

type StoredCompression = CompressionUnit & { lastUsed: number };
const nextUse = (entries: StoredCompression[]) =>
  entries.reduce((latest, entry) => Math.max(latest, entry.lastUsed + 1), Date.now());

export const compressionCache: CompressionCache = {
  async read() {
    return (await db()).getAll('compressions');
  },
  async touch(hashes) {
    const tx = (await db()).transaction('compressions', 'readwrite');
    const all: StoredCompression[] = await tx.store.getAll();
    const selected = new Set(hashes);
    const lastUsed = nextUse(all);
    await Promise.all([
      ...all
        .filter(({ unitHash }) => selected.has(unitHash))
        .map((entry, index) => tx.store.put({ ...entry, lastUsed: lastUsed + index })),
      tx.done,
    ]);
  },
  async write(unit) {
    const tx = (await db()).transaction('compressions', 'readwrite');
    const all: StoredCompression[] = await tx.store.getAll();
    const existing = all.find(({ unitHash }) => unitHash === unit.unitHash);
    const saved = { ...(existing ?? unit), lastUsed: nextUse(all) };
    const evicted = all
      .filter(({ unitHash }) => unitHash !== unit.unitHash)
      .sort((a, b) => b.lastUsed - a.lastUsed)
      .slice(499);
    await Promise.all([
      tx.store.put(saved),
      ...evicted.map(({ unitHash }) => tx.store.delete(unitHash)),
      tx.done,
    ]);
    return saved;
  },
};

export const putAsset = async (asset: Asset) => {
  const database = await db();
  const transaction = database.transaction('assets', 'readwrite');
  const exists = await transaction.store.getKey(asset.hash);
  if (exists === undefined) await transaction.store.put(asset);
  await transaction.done;
};

export function referencedAssets(
  records: Pick<WorkspaceRecords, 'nodes'> & Partial<Pick<WorkspaceRecords, 'drafts'>>,
) {
  const hashes = new Set<string>();
  const add = (hash?: string) => {
    if (hash) hashes.add(hash);
  };
  // 清理资源时也会扫描尚未修复的工作区，因此不能假定字段完整。
  const items = <T>(value: T[] | undefined) => (Array.isArray(value) ? value : []);
  for (const node of records.nodes) {
    add(node.assetId);
    add(node.imageAssetId);
    for (const turn of items(node.turns)) items(turn?.imageAssetIds).forEach(add);
    for (const ref of items(node.references)) add(ref?.selection?.imageAssetId);
    for (const block of items(node.frozenInputs)) {
      add(block?.assetId);
      add(block?.imageAssetId);
      add(block?.selection?.imageAssetId);
    }
  }
  records.drafts?.forEach((draft) => items(draft.imageAssetIds).forEach(add));
  return hashes;
}

/** 数据库中的原始记录，未经校验。 */
async function readStoredRecords(id: string): Promise<WorkspaceRecords> {
  const transaction = (await db()).transaction([
    'workspaces',
    'canvases',
    'nodes',
    'ink',
    'drafts',
    'view_state',
  ]);
  const [workspace, canvases] = await Promise.all([
    transaction.objectStore('workspaces').get(id),
    transaction.objectStore('canvases').index('by_workspace').getAll(id),
  ]);
  const readByCanvas = (table: 'nodes' | 'ink') =>
    Promise.all(
      canvases.map((canvas) => transaction.objectStore(table).index('by_canvas').getAll(canvas.id)),
    ).then((groups) => groups.flat());
  const [nodes, ink, views] = await Promise.all([
    readByCanvas('nodes'),
    readByCanvas('ink'),
    Promise.all(canvases.map((canvas) => transaction.objectStore('view_state').get(canvas.id))),
  ]);
  const drafts = await Promise.all(nodes.map((node) => transaction.objectStore('drafts').get(node.id)));
  await transaction.done;
  return {
    workspace,
    canvases,
    nodes,
    ink,
    viewStates: views.filter(Boolean),
    drafts: drafts.filter(Boolean),
  };
}

export class DamagedWorkspaceError extends Error {
  constructor(
    message: string,
    readonly workspaceId: string,
    /** 修复会移除什么；无法修复时为空。 */
    readonly repair?: string,
  ) {
    super(message);
  }
}

export async function readWorkspaceRecords(id: string): Promise<WorkspaceRecords> {
  const stored = await readStoredRecords(id);
  try {
    return validateRecords(stored);
  } catch (error) {
    const records = resetInvalidViews(stored);
    if (records) return records;
    const repaired = repairRecords(stored);
    throw new DamagedWorkspaceError(
      (error as Error).message,
      id,
      repaired && describeRepair(repaired.report),
    );
  }
}

const activeWorkspaceKey = 'graphicllm-active-workspace';
/** 摘录窗口所属的工作区。浏览器可同时打开多个工作区，因此优先询问打开它的窗口。 */
export function captureWorkspaceId(): string | undefined {
  const main = window.opener as Window | null;
  const id = main && !main.closed ? main.graphicllmWorkspaceId : undefined;
  return id ?? localStorage.getItem(activeWorkspaceKey) ?? undefined;
}

export async function hasWorkspace(id: string) {
  return (await (await db()).getKey('workspaces', id)) !== undefined;
}

async function writeRecords(writes: StoreWrite[]) {
  if (!writes.length) return;
  const transaction = (await db()).transaction([...new Set(writes.map(({ table }) => table))], 'readwrite');
  await Promise.all([
    ...writes.map(({ table, id, value }) =>
      value === undefined
        ? transaction.objectStore(table).delete(id)
        : transaction.objectStore(table).put(value),
    ),
    transaction.done,
  ]);
}

export function createPersistence(reportError: (error?: Error) => void) {
  const graph = new Map<string, StoreWrite>();
  const view = new Map<string, StoreWrite>();
  const key = (write: StoreWrite) => JSON.stringify([write.table, write.id]);
  let graphTimer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let viewTimer: ReturnType<typeof setTimeout> | undefined;
  let sequence: Promise<void> = Promise.resolve();

  const flush = (pending: Map<string, StoreWrite>, only?: string[]) => {
    if (!only) {
      if (pending === graph) {
        clearTimeout(graphTimer);
        clearTimeout(maxTimer);
        maxTimer = undefined;
      } else clearTimeout(viewTimer);
    }
    const work = async () => {
      const batch = new Map<string, StoreWrite>();
      for (const id of only ?? [...pending.keys()]) {
        const write = pending.get(id);
        if (!write) continue;
        pending.delete(id);
        batch.set(id, write);
      }
      try {
        await writeRecords([...batch.values()]);
      } catch (error) {
        for (const [id, item] of batch) if (!pending.has(id)) pending.set(id, item);
        reportError(error as Error);
        throw error;
      }
    };
    const next = sequence.then(work, work);
    sequence = next;
    return next;
  };

  const flushBackground = (pending: Map<string, StoreWrite>, only?: string[]) =>
    void flush(pending, only).catch(() => {});
  return {
    enqueue(writes: StoreWrite[], immediate = false) {
      const graphIds: string[] = [];
      let viewChanged = false;
      for (const write of writes) {
        const id = key(write);
        if (write.table === 'view_state' && write.value) {
          viewChanged = true;
          view.set(id, write);
        } else {
          view.delete(id);
          graph.set(id, write);
          graphIds.push(id);
        }
      }
      if (viewChanged) {
        clearTimeout(viewTimer);
        // 跨页时先保存页码，避免跳回引用后立即刷新丢失位置。
        if (immediate) flushBackground(view);
        else viewTimer = setTimeout(() => flushBackground(view), 800);
      }
      if (graphIds.length) {
        // 引用和仍在等待写入的来源必须在同一事务中保存。
        if (immediate) flushBackground(graph, writes.some((w) => w.table === 'nodes') ? undefined : graphIds);
        else {
          clearTimeout(graphTimer);
          graphTimer = setTimeout(() => flushBackground(graph), 300);
          maxTimer ??= setTimeout(() => flushBackground(graph), 1500);
        }
      }
    },
    async flushNow() {
      await Promise.all([flush(graph), flush(view)]);
    },
  };
}

const startupLock = 'graphicllm-startup';
const workspaceLock = 'graphicllm-ws-';
const nativeWriter = () => isNativeApp() || Boolean(window.graphicllmDesktop);
const exclusiveStartup = async <T>(work: () => Promise<T>): Promise<T> =>
  navigator.locks ? await navigator.locks.request(startupLock, work) : work();

export interface WorkspaceSession {
  records: WorkspaceRecords;
  readOnly: boolean;
  release: () => Promise<void>;
}

async function lease(workspaceId: string): Promise<Omit<WorkspaceSession, 'records'>> {
  if (nativeWriter() || !navigator.locks) return { readOnly: !nativeWriter(), release: async () => {} };
  let unlock = () => {};
  const hold = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  return new Promise((resolve, reject) => {
    const request = navigator.locks.request(
      workspaceLock + workspaceId,
      { ifAvailable: true, mode: 'exclusive' },
      (lock) => {
        resolve({
          readOnly: !lock,
          release: async () => {
            unlock();
            await request;
          },
        });
        if (lock) return hold;
      },
    );
    void request.catch(reject);
  });
}

const requireWriter = (lock: { readOnly: boolean }) => assert(!lock.readOnly, '已在其他窗口打开');

async function openedWorkspace(id: string, readOnly: boolean) {
  const records = await readWorkspaceRecords(id);
  const nodes = records.nodes.map(restoreNode);
  const writes = readOnly
    ? []
    : nodes.flatMap((value, index): StoreWrite[] =>
        value === records.nodes[index] ? [] : [{ table: 'nodes', id: value.id, value }],
      );
  return { records: { ...records, nodes }, writes };
}

async function activateWorkspace(id: string, beforeWrite?: () => Promise<void>): Promise<WorkspaceSession> {
  const lock = await lease(id);
  try {
    const { records, writes } = await openedWorkspace(id, lock.readOnly);
    await beforeWrite?.();
    await writeRecords(writes);
    if (!lock.readOnly) localStorage.setItem(activeWorkspaceKey, id);
    return { records, ...lock };
  } catch (error) {
    await lock.release();
    throw error;
  }
}

export function switchWorkspace(current: WorkspaceSession, id: string) {
  return exclusiveStartup(async () => {
    await current.release();
    try {
      return await activateWorkspace(id);
    } catch (error) {
      Object.assign(current, await lease(current.records.workspace.id));
      throw error;
    }
  });
}

export interface WorkspaceSummary {
  workspace: WorkspaceMeta;
  canvasCount: number;
  nodeCount: number;
}

export async function listWorkspaces(): Promise<WorkspaceSummary[]> {
  const tx = (await db()).transaction(['workspaces', 'canvases', 'nodes']);
  const all: WorkspaceMeta[] = await tx.objectStore('workspaces').getAll();
  const summaries = await Promise.all(
    all.map(async (workspace) => {
      const canvasIds = await tx.objectStore('canvases').index('by_workspace').getAllKeys(workspace.id);
      const counts = await Promise.all(
        canvasIds.map((id) => tx.objectStore('nodes').index('by_canvas').count(id)),
      );
      return { workspace, canvasCount: canvasIds.length, nodeCount: counts.reduce((a, b) => a + b, 0) };
    }),
  );
  await tx.done;
  return summaries;
}

export async function listBackups() {
  const backups: WorkspaceBackup[] = await (await db()).getAll('backups');
  return backups
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5)
    .map(({ id, createdAt, records, damaged }) => ({
      id,
      createdAt,
      workspaceId: records.workspace.id,
      name: records.workspace.name,
      damaged,
    }));
}

export async function renameWorkspace(id: string, name: string) {
  await exclusiveStartup(async () => {
    const lock = await lease(id);
    try {
      requireWriter(lock);
      const database = await db();
      const workspace: WorkspaceMeta | undefined = await database.get('workspaces', id);
      assert(workspace, '无法读取本地工作区');
      await database.put('workspaces', { ...workspace, name, updatedAt: new Date().toISOString() });
    } finally {
      await lock.release();
    }
  });
}

export function deleteWorkspace(current: WorkspaceSession, id: string) {
  return exclusiveStartup(async () => {
    const active = current.records.workspace.id === id;
    const target = active ? current : await lease(id);
    let nextLock: Awaited<ReturnType<typeof lease>> | undefined;
    try {
      requireWriter(target);
      const database = await db();
      const deleted = await readStoredRecords(id);
      const plan = planWorkspaceDeletion(deleted, await database.getAll('workspaces'));
      if (!active) {
        await writeRecords(plan.writes);
        return;
      }
      nextLock = await lease(plan.nextId);
      const next = plan.replacement
        ? { records: plan.replacement, writes: [] }
        : await openedWorkspace(plan.nextId, nextLock.readOnly);
      await writeRecords([...plan.writes, ...next.writes]);
      localStorage.setItem(activeWorkspaceKey, plan.nextId);
      await current.release();
      return { records: next.records, ...nextLock };
    } catch (error) {
      await nextLock?.release();
      throw error;
    } finally {
      if (!active) await target.release();
    }
  });
}

/** 保存一份原始记录，再写入修复后的内容。current 是仍然打开着的另一个工作区。 */
export function repairWorkspace(id: string, current?: WorkspaceSession): Promise<WorkspaceSession> {
  return exclusiveStartup(async () => {
    const lock = await lease(id);
    try {
      requireWriter(lock);
      const stored = await readStoredRecords(id);
      const repaired = repairRecords(stored);
      assert(repaired, '无法读取本地工作区');
      const records = { ...repaired.records, nodes: repaired.records.nodes.map(restoreNode) };
      await writeImport({ ...records, assets: [] }, stored, true, true);
      localStorage.setItem(activeWorkspaceKey, id);
      await current?.release();
      return { records, ...lock };
    } catch (error) {
      await lock.release();
      throw error;
    }
  });
}

export function restoreWorkspaceBackup(current: WorkspaceSession | undefined, backupId: string) {
  return exclusiveStartup(async () => {
    const database = await db();
    const backup: WorkspaceBackup | undefined = await database.get('backups', backupId);
    assert(backup, '无法读取本地工作区');
    const records = validateRecords(recordsFromBackup(backup));
    const id = records.workspace.id;
    const switched = current?.records.workspace.id !== id;
    const lock = switched || !current ? await lease(id) : current;
    try {
      requireWriter(lock);
      const previous = (await hasWorkspace(id)) ? await readStoredRecords(id) : undefined;
      await writeImport({ ...records, assets: [] }, previous, true, !!previous && !isValid(previous));
      localStorage.setItem(activeWorkspaceKey, id);
      if (switched) await current?.release();
      return { ...lock, records };
    } catch (error) {
      if (switched) await lock.release();
      throw error;
    }
  });
}

async function collectGarbage(database: IDBPDatabase) {
  const tx = database.transaction(
    [
      'workspaces',
      'canvases',
      'nodes',
      'drafts',
      'backups',
      'assets',
      'document_manifests',
      'document_pages',
    ],
    'readwrite',
  );
  const [workspaces, canvases, nodes, drafts, backups] = await Promise.all([
    tx.objectStore('workspaces').getAll(),
    tx.objectStore('canvases').getAll(),
    tx.objectStore('nodes').getAll(),
    tx.objectStore('drafts').getAll(),
    tx.objectStore('backups').getAll() as Promise<WorkspaceBackup[]>,
  ]);
  const workspaceIds = new Set(workspaces.map(({ id }) => id));
  const canvasIds = new Set(
    canvases.filter((canvas) => workspaceIds.has(canvas.workspaceId)).map(({ id }) => id),
  );
  const liveNodes = nodes.filter((node) => canvasIds.has(node.canvasId));
  const dialogIds = new Set(liveNodes.map(({ id }) => id));
  const used = referencedAssets({
    nodes: liveNodes,
    drafts: drafts.filter((draft) => dialogIds.has(draft.nodeId)),
  });
  for (const backup of backups) for (const hash of referencedAssets(backup.records)) used.add(hash);
  await Promise.all(
    (['assets', 'document_manifests', 'document_pages'] as const).map(async (table) => {
      const store = tx.objectStore(table);
      const keys = await store.getAllKeys();
      await Promise.all(
        keys
          .filter((key) => !used.has(String(Array.isArray(key) ? key[0] : key)))
          .map((key) => store.delete(key)),
      );
    }),
  );
  await tx.done;
}

export async function loadWorkspace(): Promise<WorkspaceSession> {
  return exclusiveStartup(async () => {
    const database = await db();
    const all = (await database.getAll('workspaces')) as WorkspaceRecords['workspace'][];
    const saved = localStorage.getItem(activeWorkspaceKey);
    let id =
      all.find((meta) => meta.id === saved)?.id ??
      all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id;
    if (!id) {
      if (!nativeWriter() && !navigator.locks) throw new Error('无法读取本地工作区');
      const legacy = await readLegacy();
      if (legacy) {
        const { assets, ...migrated } = await migrateV1ToV2(
          validateLegacyWorkspace(legacy.workspace),
          legacy.assets,
        );
        const records = validateRecords(migrated);
        await writeImport({ ...records, assets });
        id = records.workspace.id;
      } else {
        const records = emptyWorkspace();
        await writeRecords(recordWrites(records));
        id = records.workspace.id;
      }
    }
    const locks = await navigator.locks?.query();
    const collect =
      (locks && !locks.held?.some((lock) => lock.name?.startsWith(workspaceLock))) ||
      (!locks && nativeWriter());
    return activateWorkspace(id, collect ? () => collectGarbage(database) : undefined);
  });
}

export function startEmptyWorkspace() {
  return createWorkspace(emptyWorkspace());
}

export function createWorkspace(
  records: WorkspaceRecords,
  current?: WorkspaceSession,
): Promise<WorkspaceSession> {
  return exclusiveStartup(async () => {
    const lock = await lease(records.workspace.id);
    try {
      requireWriter(lock);
      await writeRecords(recordWrites(records));
      localStorage.setItem(activeWorkspaceKey, records.workspace.id);
      await current?.release();
      return { records, ...lock };
    } catch (error) {
      await lock.release();
      throw error;
    }
  });
}

const isValid = (records: WorkspaceRecords) => {
  try {
    return !!validateRecords(records);
  } catch {
    return false;
  }
};

async function writeImport(
  data: WorkspaceData,
  previous?: WorkspaceRecords,
  replace = false,
  damaged = false,
) {
  const transaction = (await db()).transaction(
    ['workspaces', 'canvases', 'nodes', 'ink', 'drafts', 'view_state', 'assets', 'backups'],
    'readwrite',
  );
  const requests: Promise<unknown>[] = [transaction.done];
  if (previous) {
    const store = transaction.objectStore('backups');
    const backups = (await store.getAll()) as WorkspaceBackup[];
    backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const value: WorkspaceBackup = {
      id: uid(),
      createdAt: new Date().toISOString(),
      records: previous,
      damaged,
    };
    requests.push(store.put(value), ...backups.slice(4).map((backup) => store.delete(backup.id)));
    if (replace) {
      for (const item of recordWrites(previous)) {
        if (item.table !== 'workspaces') requests.push(transaction.objectStore(item.table).delete(item.id));
      }
    }
  }
  for (const value of data.assets) requests.push(transaction.objectStore('assets').put(value));
  for (const { table, value } of recordWrites(data)) requests.push(transaction.objectStore(table).put(value));
  await Promise.all(requests);
}

export async function commitImport(
  data: WorkspaceData,
  current: WorkspaceSession,
  previous: WorkspaceRecords,
  replace = false,
) {
  assert(!current.readOnly);
  return exclusiveStartup(async () => {
    const { assets: _assets, ...records } = data;
    const switched = current.records.workspace.id !== records.workspace.id;
    const lock = switched ? await lease(records.workspace.id) : current;
    try {
      assert(!lock.readOnly);
      await writeImport(data, previous, replace);
      if (switched) {
        localStorage.setItem(activeWorkspaceKey, records.workspace.id);
        await current.release();
      }
      return { ...lock, records };
    } catch (error) {
      if (switched) await lock.release();
      throw error;
    }
  });
}

export async function download(blob: Blob, filename: string) {
  if (isNativeApp()) return saveNativeFile(blob, filename);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function rawRecords(database: IDBPDatabase) {
  const names = Array.from(database.objectStoreNames);
  if (!names.length) return {};
  const tx = database.transaction(names);
  const binary = (value: unknown) => {
    if (!(value instanceof ArrayBuffer) && !(value instanceof Blob)) return Promise.resolve(value);
    const blob = value instanceof Blob ? value : new Blob([value]);
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  };
  const raw = await Promise.all(
    names.map(async (name) => {
      const table = tx.objectStore(name);
      const [keys, records] = await Promise.all([table.getAllKeys(), table.getAll()]);
      const rows = await Promise.all(
        records.map(async (row) =>
          row && (row.data instanceof ArrayBuffer || row.data instanceof Blob)
            ? { ...row, data: await binary(row.data) }
            : row,
        ),
      );
      return [name, table.keyPath ? rows : keys.map((key, index) => ({ key, value: rows[index] }))];
    }),
  );
  await tx.done;
  return Object.fromEntries(raw);
}

export async function exportBackup(id: string) {
  const backup: WorkspaceBackup | undefined = await (await db()).get('backups', id);
  assert(backup, '无法读取本地工作区');
  const file = new Blob([JSON.stringify(backup.records)], { type: 'application/json' });
  await download(file, 'GraphicLLM-raw.json');
}

export async function exportRawData() {
  const database = await db();
  const legacy = await legacyDatabase();
  try {
    const [current, previous] = await Promise.all([rawRecords(database), legacy && rawRecords(legacy)]);
    await download(
      new Blob([JSON.stringify({ 'graphicllm-v2': current, graphicllm: previous })], {
        type: 'application/json',
      }),
      'GraphicLLM-raw.json',
    );
  } finally {
    legacy?.close();
  }
}
