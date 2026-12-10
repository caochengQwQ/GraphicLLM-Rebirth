import { openDB, type IDBPDatabase } from 'idb';
import {
  emptyWorkspace,
  uid,
  type Asset,
  type DocumentManifest,
  type DocumentPage,
  type WorkspaceData,
  type WorkspaceRecords,
} from '../core/types';
import type { StoreWrite } from '../core/store';
import type { CompressionCache, CompressionUnit } from '../core/compression';
import { migrateV1ToV2, resetStreaming, type LegacyAsset } from './migrations';
import { assert, validateLegacyWorkspace, validateRecords } from './workspaceRecords';
import { isNativeApp, saveNativeFile } from './native';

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
type Backup = { id: string; createdAt: string; records: Omit<WorkspaceRecords, 'drafts'> };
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
export const getManifest = async (hash: string): Promise<DocumentManifest | undefined> =>
  (await db()).get('document_manifests', hash);

export async function getDocumentPages(
  hash: string,
  start = 0,
  end = Number.MAX_SAFE_INTEGER,
): Promise<DocumentPage[]> {
  return (await db()).getAll('document_pages', IDBKeyRange.bound([hash, start], [hash, end]));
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
  for (const node of records.nodes) {
    add(node.assetId);
    add(node.imageAssetId);
    for (const turn of node.turns) turn.imageAssetIds?.forEach(add);
    for (const ref of node.references) add(ref.selection.imageAssetId);
    for (const block of node.frozenInputs ?? []) {
      add(block.assetId);
      add(block.imageAssetId);
      add(block.selection?.imageAssetId);
    }
  }
  records.drafts?.forEach((draft) => draft.imageAssetIds.forEach(add));
  return hashes;
}

export async function readWorkspaceRecords(id: string): Promise<WorkspaceRecords> {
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
  return validateRecords({
    workspace,
    canvases,
    nodes,
    ink,
    viewStates: views.filter(Boolean),
    drafts: drafts.filter(Boolean),
  });
}

const activeWorkspaceKey = 'graphicllm-active-workspace';
export async function readSavedWorkspace(): Promise<WorkspaceRecords | undefined> {
  const id = localStorage.getItem(activeWorkspaceKey);
  return id ? readWorkspaceRecords(id) : undefined;
}

function recordWrites(records: WorkspaceRecords): StoreWrite[] {
  return [
    { table: 'workspaces', id: records.workspace.id, value: records.workspace },
    ...records.canvases.map((value): StoreWrite => ({ table: 'canvases', id: value.id, value })),
    ...records.nodes.map((value): StoreWrite => ({ table: 'nodes', id: value.id, value })),
    ...records.ink.map((value): StoreWrite => ({ table: 'ink', id: value.id, value })),
    ...records.drafts.map((value): StoreWrite => ({ table: 'drafts', id: value.nodeId, value })),
    ...records.viewStates.map((value): StoreWrite => ({ table: 'view_state', id: value.canvasId, value })),
  ];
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
        if (write.table === 'view_state') {
          viewChanged = true;
          view.set(id, write);
        } else {
          graph.set(id, write);
          graphIds.push(id);
        }
      }
      if (viewChanged) {
        clearTimeout(viewTimer);
        viewTimer = setTimeout(() => flushBackground(view), 800);
      }
      if (graphIds.length) {
        if (immediate) flushBackground(graph, graphIds);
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
const exclusiveStartup = <T>(work: () => Promise<T>) =>
  navigator.locks ? navigator.locks.request(startupLock, work) : work();

export interface WorkspaceSession {
  records: WorkspaceRecords;
  readOnly: boolean;
  release: () => void;
}

async function lease(workspaceId: string): Promise<Omit<WorkspaceSession, 'records'>> {
  if (nativeWriter()) return { readOnly: false, release: () => {} };
  if (!navigator.locks) return { readOnly: true, release: () => {} };
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request(workspaceLock + workspaceId, { ifAvailable: true, mode: 'exclusive' }, (lock) => {
        resolve({ readOnly: !lock, release });
        if (lock) return hold;
      })
      .catch(reject);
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
    tx.objectStore('backups').getAll() as Promise<Backup[]>,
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
    const id =
      all.find((meta) => meta.id === saved)?.id ??
      all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id;
    let records: WorkspaceRecords;
    if (id) records = await readWorkspaceRecords(id);
    else {
      if (!nativeWriter() && !navigator.locks) throw new Error('无法读取本地工作区');
      const legacy = await readLegacy();
      if (legacy) {
        const { assets, ...migrated } = await migrateV1ToV2(
          validateLegacyWorkspace(legacy.workspace),
          legacy.assets,
        );
        records = validateRecords(migrated);
        await writeImport({ ...records, assets });
      } else {
        records = emptyWorkspace();
        await writeRecords(recordWrites(records));
      }
    }
    const locks = await navigator.locks?.query();
    if (
      (locks && !locks.held?.some((lock) => lock.name?.startsWith(workspaceLock))) ||
      (!locks && nativeWriter())
    )
      await collectGarbage(database);
    const lock = await lease(records.workspace.id);
    try {
      const nodes = records.nodes.map(resetStreaming);
      if (!lock.readOnly) {
        await writeRecords(
          nodes.flatMap((value, index): StoreWrite[] =>
            value === records.nodes[index] ? [] : [{ table: 'nodes', id: value.id, value }],
          ),
        );
        localStorage.setItem(activeWorkspaceKey, records.workspace.id);
      }
      return { records: { ...records, nodes }, ...lock };
    } catch (error) {
      lock.release();
      throw error;
    }
  });
}

export async function startEmptyWorkspace(): Promise<WorkspaceSession> {
  return exclusiveStartup(async () => {
    const records = emptyWorkspace();
    const lock = await lease(records.workspace.id);
    try {
      assert(!lock.readOnly);
      await writeRecords(recordWrites(records));
      localStorage.setItem(activeWorkspaceKey, records.workspace.id);
      return { records, ...lock };
    } catch (error) {
      lock.release();
      throw error;
    }
  });
}

async function writeImport(data: WorkspaceData, previous?: WorkspaceRecords, replace = false) {
  const transaction = (await db()).transaction(
    ['workspaces', 'canvases', 'nodes', 'ink', 'drafts', 'view_state', 'assets', 'backups'],
    'readwrite',
  );
  const requests: Promise<unknown>[] = [transaction.done];
  if (previous) {
    const { drafts: _drafts, ...records } = previous;
    const store = transaction.objectStore('backups');
    const backups = (await store.getAll()) as Backup[];
    backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const value: Backup = { id: uid(), createdAt: new Date().toISOString(), records };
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
        current.release();
      }
      return { ...lock, records };
    } catch (error) {
      if (switched) lock.release();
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
