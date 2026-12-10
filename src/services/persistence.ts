import { openDB } from 'idb';
import { ancestors } from '../core/graph';
import type { Asset, Workspace } from '../core/types';
import { normalizeDocking } from '../core/docking';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { isNativeApp, saveNativeFile } from './native';

let connection: ReturnType<typeof openDB> | undefined;
const db = () =>
  (connection ??= openDB('graphicllm', 1, {
    upgrade(database) {
      database.createObjectStore('workspace');
      database.createObjectStore('assets', { keyPath: 'id' });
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
export const readSavedWorkspace = async (): Promise<Workspace | undefined> =>
  (await db()).get('workspace', 'current');
/** Array buffers avoid WebKit's intermittent failure to prepare Blob data for IndexedDB. */
export const getAsset = async (id: string): Promise<Asset | undefined> => {
  const asset = await (await db()).get('assets', id);
  if (!asset) return;
  return asset.data instanceof Blob
    ? asset
    : { ...asset, data: new Blob([asset.data], { type: 'application/pdf' }) };
};
export const putAsset = async (asset: Asset) => {
  const data = await asset.data.arrayBuffer();
  return (await db()).put('assets', { ...asset, data });
};
let saveSequence: Promise<unknown> = Promise.resolve();
export const saveWorkspace = (workspace: Workspace) => {
  const save = saveSequence
    .catch(() => {})
    .then(async () => (await db()).put('workspace', workspace, 'current'));
  saveSequence = save;
  return save;
};
export const loadWorkspace = async (): Promise<Workspace | undefined> => {
  const raw = await (await db()).get('workspace', 'current');
  return raw ? validateWorkspace(raw) : undefined;
};

function assert(condition: unknown, message = '工作区文件格式不正确。'): asserts condition {
  if (!condition) throw new Error(message);
}
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const string = (v: unknown) => typeof v === 'string';

export function validateWorkspace(value: unknown): Workspace {
  const w = structuredClone(value) as Workspace;
  assert(w && w.version === 1, '不支持这个工作区版本。');
  assert(Array.isArray(w.canvases) && w.canvases.length > 0 && w.canvases.length <= 200);
  const canvasIds = new Set<string>();
  for (const c of w.canvases) {
    assert(c && string(c.id) && !canvasIds.has(c.id) && string(c.title));
    canvasIds.add(c.id);
    assert(
      c.viewport &&
        finite(c.viewport.x) &&
        finite(c.viewport.y) &&
        finite(c.viewport.zoom) &&
        c.viewport.zoom >= 0.15 &&
        c.viewport.zoom <= 3,
    );
    assert(Array.isArray(c.nodes) && c.nodes.length <= 10000 && Array.isArray(c.ink));
    assert(
      c.referenceOpacity === undefined ||
        (finite(c.referenceOpacity) && c.referenceOpacity >= 0 && c.referenceOpacity <= 1),
    );
    const ids = new Set<string>();
    for (const n of c.nodes) {
      assert(n && string(n.id) && !ids.has(n.id));
      ids.add(n.id);
      assert(['document', 'conversation', 'question'].includes(n.kind));
      assert(
        n.image === undefined ||
          (string(n.image) &&
            n.image.length <= 24 * 1024 * 1024 &&
            /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(n.image)),
      );
      assert(n.captureId === undefined || (string(n.captureId) && /^[a-zA-Z0-9-]{1,80}$/.test(n.captureId)));
      assert(['draft', 'generating', 'answered', 'error'].includes(n.status));
      assert([n.title, n.content, n.question, n.answer, n.createdAt].every(string));
      assert(
        n.documentFormat === undefined ||
          (n.kind === 'document' && ['markdown', 'text'].includes(n.documentFormat)),
      );
      assert([n.x, n.y, n.width, n.height, n.pageIndex, n.pdfZoom, n.rotation].every(finite));
      assert(
        n.width >= 250 &&
          n.width <= 4000 &&
          n.height >= 180 &&
          n.height <= 8000 &&
          n.pageIndex >= 0 &&
          Number.isInteger(n.pageIndex) &&
          n.pdfZoom >= 0.5 &&
          n.pdfZoom <= 3 &&
          [0, 90, 180, 270].includes(n.rotation),
      );
      assert(
        typeof n.collapsed === 'boolean' &&
          (!n.archivedAt || string(n.archivedAt)) &&
          (!n.assetId || string(n.assetId)),
      );
      assert(Array.isArray(n.references) && (n.kind === 'question' || !n.references.length));
      assert(
        n.dock === undefined ||
          (n.kind !== 'question' && ['left', 'right', 'top', 'bottom'].includes(n.dock)),
      );
      assert(n.dockSize === undefined || (finite(n.dockSize) && n.dockSize >= 100 && n.dockSize <= 3000));
      for (const value of [n.scrollTop, n.scrollLeft])
        assert(value === undefined || (finite(value) && value >= 0));
      assert(n.conversationPrefix === undefined || string(n.conversationPrefix));
      if (n.messages !== undefined) {
        assert(Array.isArray(n.messages));
        n.messages.forEach((m) =>
          assert(m && string(m.id) && ['user', 'assistant'].includes(m.role) && string(m.content)),
        );
      }
      if (n.status === 'generating') {
        n.status = 'error';
        n.error = '上次生成已中断，可以重试。';
      }
      const refIds = new Set<string>();
      for (const ref of n.references) {
        assert(ref && string(ref.id) && !refIds.has(ref.id) && string(ref.sourceId));
        refIds.add(ref.id);
        const s = ref.selection;
        assert(s && ['whole', 'text', 'rect', 'lasso'].includes(s.kind) && string(s.quote));
        assert(s.conversationSnapshot === undefined || string(s.conversationSnapshot));
        assert(
          s.image === undefined ||
            (string(s.image) && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s.image)),
        );
        assert(s.pageIndex === undefined || (Number.isInteger(s.pageIndex) && s.pageIndex >= 0));
        assert(s.startOffset === undefined || (Number.isInteger(s.startOffset) && s.startOffset >= 0));
        assert(
          s.endOffset === undefined || (Number.isInteger(s.endOffset) && s.endOffset >= (s.startOffset ?? 0)),
        );
        for (const p of s.polygon ?? []) assert(finite(p.x) && finite(p.y));
        for (const r of s.rects ?? []) assert([r.x, r.y, r.width, r.height].every(finite));
        if (ref.route) assert(finite(ref.route.x) && finite(ref.route.y));
      }
    }
    c.nodes = normalizeDocking(c.nodes);
    for (const n of c.nodes) {
      n.references.forEach((r) => assert(ids.has(r.sourceId), '引用来源不在当前画布中。'));
      ancestors(c, n.id);
    }
    for (const ink of c.ink) {
      assert(ink && string(ink.id) && string(ink.color) && Array.isArray(ink.points));
      assert(!ink.sourceId || ids.has(ink.sourceId));
      assert(ink.width === undefined || (finite(ink.width) && ink.width > 0 && ink.width <= 100));
      ink.points.forEach((p) => {
        assert(finite(p.x) && finite(p.y) && finite(p.pressure));
        if (p.anchor)
          assert(
            ids.has(p.anchor.sourceId) &&
              finite(p.anchor.point.x) &&
              finite(p.anchor.point.y) &&
              (p.anchor.pageIndex === undefined || Number.isInteger(p.anchor.pageIndex)),
          );
      });
    }
  }
  assert(canvasIds.has(w.activeCanvasId));
  w.openCanvasIds ??= w.canvases.map((c) => c.id);
  w.closedTabs ??= [];
  assert(
    Array.isArray(w.openCanvasIds) &&
      w.openCanvasIds.length > 0 &&
      new Set(w.openCanvasIds).size === w.openCanvasIds.length &&
      w.openCanvasIds.every((id) => canvasIds.has(id)) &&
      w.openCanvasIds.includes(w.activeCanvasId),
  );
  assert(
    Array.isArray(w.closedTabs) &&
      new Set(w.closedTabs.map((tab) => tab.canvasId)).size === w.closedTabs.length &&
      w.closedTabs.every(
        (tab) =>
          canvasIds.has(tab.canvasId) &&
          !w.openCanvasIds.includes(tab.canvasId) &&
          Number.isInteger(tab.index) &&
          tab.index >= 0,
      ),
  );
  assert(
    w.provider &&
      ['demo', 'remote'].includes(w.provider.mode) &&
      ['responses', 'chat'].includes(w.provider.protocol) &&
      string(w.provider.baseUrl) &&
      string(w.provider.model),
  );
  w.provider = {
    mode: w.provider.mode,
    protocol: w.provider.protocol,
    baseUrl: w.provider.baseUrl,
    model: w.provider.model,
  };
  return w;
}

export async function download(blob: Blob, filename: string) {
  if (isNativeApp()) return saveNativeFile(blob, filename);
  const url = URL.createObjectURL(blob),
    anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function encodeWorkspace(workspace: Workspace): Promise<Blob> {
  const assetIds = [
    ...new Set(workspace.canvases.flatMap((c) => c.nodes.flatMap((n) => (n.assetId ? [n.assetId] : [])))),
  ];
  const assets = await Promise.all(
    assetIds.map(async (id) => {
      const asset = await getAsset(id);
      if (!asset) throw new Error('找不到部分 PDF 原文件，无法完整导出。');
      return { id, name: asset.name, data: new Uint8Array(await asset.data.arrayBuffer()) };
    }),
  );
  const files: Record<string, Uint8Array> = {
    'workspace.json': strToU8(
      JSON.stringify({
        format: 'graphicllm',
        workspace,
        assets: assets.map((a) => ({ id: a.id, name: a.name, file: `assets/${a.id}.pdf` })),
      }),
    ),
  };
  for (const asset of assets) files[`assets/${asset.id}.pdf`] = asset.data;
  const bytes = zipSync(files, { level: 6 });
  return new Blob([bytes as BlobPart], { type: 'application/x-graphicllm' });
}
export async function exportWorkspace(workspace: Workspace) {
  await download(await encodeWorkspace(workspace), 'GraphicLLM.gllm');
}
export async function importWorkspace(file: File): Promise<Workspace> {
  if (file.size > 250 * 1024 * 1024) throw new Error('工作区文件不能超过 250 MB。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let entries: Record<string, Uint8Array> | undefined;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let total = 0;
    entries = unzipSync(bytes, {
      filter: (entry) => {
        total += entry.originalSize;
        if (entry.originalSize > 150 * 1024 * 1024 || total > 500 * 1024 * 1024)
          throw new Error('工作区解压后的体积过大。');
        return entry.name === 'workspace.json' || /^assets\/[\w-]+\.pdf$/.test(entry.name);
      },
    });
    assert(entries['workspace.json'], '缺少工作区清单。');
  }
  const bundle = JSON.parse(entries ? strFromU8(entries['workspace.json']) : new TextDecoder().decode(bytes));
  assert(bundle.format === 'graphicllm' && Array.isArray(bundle.assets));
  const workspace = validateWorkspace(bundle.workspace);
  const assetIds = new Set(
    workspace.canvases.flatMap((c) => c.nodes.flatMap((n) => (n.assetId ? [n.assetId] : []))),
  );
  const assets: Asset[] = [];
  for (const a of bundle.assets) {
    if (entries) {
      assert(
        a &&
          string(a.id) &&
          string(a.name) &&
          string(a.file) &&
          a.file === `assets/${a.id}.pdf` &&
          entries[a.file],
      );
      assets.push({
        id: a.id,
        name: a.name,
        data: new Blob([entries[a.file] as BlobPart], { type: 'application/pdf' }),
      });
      continue;
    }
    assert(
      a &&
        string(a.id) &&
        string(a.name) &&
        string(a.data) &&
        /^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/.test(a.data),
    );
    assets.push({ id: a.id, name: a.name, data: await (await fetch(a.data)).blob() });
  }
  assert(
    [...assetIds].every((id) => assets.some((a) => a.id === id)),
    '工作区缺少 PDF 原文件。',
  );
  const storedAssets = await Promise.all(
    assets.map(async (asset) => ({ ...asset, data: await asset.data.arrayBuffer() })),
  );
  const database = await db(),
    tx = database.transaction(['workspace', 'assets'], 'readwrite');
  for (const a of storedAssets) await tx.objectStore('assets').put(a);
  await tx.objectStore('workspace').put(workspace, 'current');
  await tx.done;
  return workspace;
}

export function conversationText(raw: string): string {
  const value = JSON.parse(raw);
  const messages = Array.isArray(value) ? value : value.messages;
  assert(
    Array.isArray(messages) && messages.length > 0,
    '对话 JSON 需要包含 messages 数组，每项具有 role 和 content。',
  );
  return messages
    .map((m) => {
      assert(m && string(m.role) && string(m.content), '对话消息的 role 和 content 必须是文本。');
      return `**${m.role === 'user' ? '我' : m.role === 'assistant' ? 'AI' : m.role}：** ${m.content}`;
    })
    .join('\n\n');
}
