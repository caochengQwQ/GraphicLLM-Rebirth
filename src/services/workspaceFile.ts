import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import {
  uid,
  type Asset,
  type SourceSelection,
  type WorkspaceData,
  type WorkspaceRecords,
} from '../core/types';
import { assetExtensions, hashAsset, parseDataUrl } from './assets';
import { migrateV1ToV2, restoreNode, type LegacyAsset } from './migrations';
import { download, getAsset, referencedAssets } from './persistence';
import { assert, isHash, validateLegacyWorkspace, validateRecords } from './workspaceRecords';

type ManifestEntry = Pick<Asset, 'hash' | 'name' | 'mimeType'> & { file: string };

/** 导入时的内存保护。导出使用同一组上限，保证导出的文件一定能重新打开。 */
const maxFileSize = 250 * 1024 * 1024;
const maxEntrySize = 150 * 1024 * 1024;
const maxContentSize = 500 * 1024 * 1024;
const contentTooLarge = (entrySize: number, total: number) =>
  entrySize > maxEntrySize || total > maxContentSize;
const exportTooLarge = '内容太大，导出的 .gllm 将无法重新打开。请在“导出”中按画布或选中节点分别导出。';

const assetPath = (hash: string, mimeType: string) => {
  assert(Object.hasOwn(assetExtensions, mimeType));
  return `assets/${hash}.${assetExtensions[mimeType as keyof typeof assetExtensions]}`;
};

export async function encodeWorkspace(records: WorkspaceRecords): Promise<Blob> {
  const { workspace, canvases, nodes, ink, viewStates } = records;
  const files: Record<string, Uint8Array> = {};
  const assets: ManifestEntry[] = await Promise.all(
    [...referencedAssets({ nodes })].sort().map(async (hash) => {
      const asset = await getAsset(hash);
      if (!asset) throw new Error('找不到部分 PDF 原文件，无法完整导出。');
      const { name, mimeType, data } = asset;
      const file = assetPath(hash, mimeType);
      files[file] = new Uint8Array(data);
      return { hash, mimeType, name, file };
    }),
  );
  files['workspace.json'] = strToU8(
    JSON.stringify({
      format: 'graphicllm',
      version: 2,
      workspace,
      canvases,
      nodes,
      ink,
      viewStates,
      assets,
    }),
  );
  let total = 0;
  for (const { byteLength } of Object.values(files)) {
    total += byteLength;
    if (contentTooLarge(byteLength, total)) throw new Error(exportTooLarge);
  }
  const blob = new Blob([zipSync(files, { level: 6 }) as BlobPart], { type: 'application/x-graphicllm' });
  if (blob.size > maxFileSize) throw new Error(exportTooLarge);
  return blob;
}

export async function exportWorkspace(records: WorkspaceRecords, filename = 'GraphicLLM.gllm') {
  await download(await encodeWorkspace(records), filename);
}

export async function readWorkspaceFile(file: File): Promise<WorkspaceData> {
  if (file.size > maxFileSize) throw new Error('工作区文件不能超过 250 MB。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let entries: Record<string, Uint8Array> | undefined;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let total = 0;
    const names = new Set<string>();
    entries = unzipSync(bytes, {
      filter: (entry) => {
        total += entry.originalSize;
        if (contentTooLarge(entry.originalSize, total)) throw new Error('工作区解压后的体积过大。');
        assert(!names.has(entry.name));
        names.add(entry.name);
        return entry.name === 'workspace.json' || entry.name.startsWith('assets/');
      },
    });
    assert(entries['workspace.json'], '缺少工作区清单。');
  }
  let bundle;
  try {
    bundle = JSON.parse(strFromU8(entries ? entries['workspace.json'] : bytes));
  } catch {
    throw new Error('这个文件不是有效的 GraphicLLM 工作区，或内容不完整。');
  }
  assert(bundle?.format === 'graphicllm' && Array.isArray(bundle.assets));
  if (bundle.version === 2) {
    assert(entries, '缺少工作区清单。');
    const archive = entries;
    const used = new Set<string>();
    const assets = (await Promise.all(
      bundle.assets.map(async (asset: ManifestEntry): Promise<Asset> => {
        assert(
          asset && isHash(asset.hash) && typeof asset.name === 'string' && typeof asset.mimeType === 'string',
        );
        assert(
          asset.file === assetPath(asset.hash, asset.mimeType) &&
            !used.has(asset.file) &&
            archive[asset.file],
        );
        used.add(asset.file);
        const data = new Uint8Array(archive[asset.file]).buffer;
        assert((await hashAsset(data)) === asset.hash);
        return { hash: asset.hash, mimeType: asset.mimeType, name: asset.name, data };
      }),
    )) as Asset[];
    assert(Object.keys(entries).every((name) => name === 'workspace.json' || used.has(name)));
    const records = validateRecords({
      workspace: bundle.workspace,
      canvases: bundle.canvases,
      nodes: bundle.nodes,
      ink: bundle.ink,
      viewStates: bundle.viewStates,
      drafts: [],
    });
    const hashes = new Set(assets.map(({ hash }) => hash));
    assert(
      [...referencedAssets(records)].every((hash) => hashes.has(hash)),
      '工作区缺少 PDF 原文件。',
    );
    return { ...records, nodes: records.nodes.map(restoreNode), assets };
  }
  assert(
    bundle.version === 1 || (bundle.version === undefined && bundle.workspace?.version === 1),
    '不支持这个工作区版本。',
  );
  const assets: LegacyAsset[] = bundle.assets.map(
    (asset: { id: string; name: string; file?: string; data?: string }) => {
      assert(asset && typeof asset.id === 'string' && asset.id.length && typeof asset.name === 'string');
      if (entries) {
        assert(/^[\w-]+$/.test(asset.id) && asset.file === `assets/${asset.id}.pdf` && entries[asset.file]);
        return { id: asset.id, name: asset.name, data: new Uint8Array(entries[asset.file]).buffer };
      }
      assert(typeof asset.data === 'string' && asset.data.startsWith('data:application/pdf;base64,'));
      return { id: asset.id, name: asset.name, data: parseDataUrl(asset.data) };
    },
  );
  const data = await migrateV1ToV2(validateLegacyWorkspace(bundle.workspace), assets);
  validateRecords(data);
  return data;
}

export type ImportMode = 'open' | 'merge' | 'replace';

export function duplicateWorkspace(source: WorkspaceRecords): WorkspaceRecords {
  const { assets: _assets, ...copy } = prepareImport(
    { ...structuredClone(source), assets: [] },
    source,
    'open',
  );
  copy.workspace.name = `${source.workspace.name}（复制副本）`;
  copy.nodes = copy.nodes.map(restoreNode);
  return copy;
}

export function prepareImport(
  data: WorkspaceData,
  current: WorkspaceRecords,
  mode: ImportMode,
): WorkspaceData {
  const workspaceId = mode === 'open' ? uid() : current.workspace.id;
  const ids = new Map<string, string>();
  const remap = (id: string) => {
    const existing = ids.get(id);
    if (existing) return existing;
    const next = uid();
    ids.set(id, next);
    return next;
  };
  const knownIds = new Set(data.nodes.flatMap((node) => [node.id, ...node.turns.map((turn) => turn.id)]));
  const remapFrozen = (id: string) => (mode === 'merge' || knownIds.has(id) ? remap(id) : id);
  const mapSelection = (selection: SourceSelection): SourceSelection => ({
    ...selection,
    turnId: selection.turnId ? remapFrozen(selection.turnId) : undefined,
  });
  const seqOffset = mode === 'merge' ? current.workspace.nextSeq : 0;
  const canvases = data.canvases.map((canvas) => ({ ...canvas, workspaceId, id: remap(canvas.id) }));
  const nodes = data.nodes.map((node) => ({
    ...node,
    id: remap(node.id),
    canvasId: remap(node.canvasId),
    seq: node.seq + seqOffset,
    turns: node.turns.map((turn) => ({ ...turn, id: remap(turn.id), seq: turn.seq + seqOffset })),
    references: node.references.map((ref) => ({
      ...ref,
      id: uid(),
      sourceId: remap(ref.sourceId),
      inkLink: ref.inkLink && { ...ref.inkLink, strokeId: remap(ref.inkLink.strokeId) },
      selection: mapSelection(ref.selection),
    })),
    frozenInputs: node.frozenInputs?.map((block) => ({
      ...block,
      id: remapFrozen(block.id),
      seq: block.seq + seqOffset,
      parentIds: block.parentIds.map(remapFrozen),
      selection: block.selection && mapSelection(block.selection),
      inkLink: block.inkLink && { ...block.inkLink, strokeId: remap(block.inkLink.strokeId) },
    })),
  }));
  const ink = data.ink.map((stroke) => ({
    ...stroke,
    id: remap(stroke.id),
    canvasId: remap(stroke.canvasId),
    anchor: stroke.anchor && {
      ...stroke.anchor,
      sourceId: remap(stroke.anchor.sourceId),
      ...(stroke.anchor.kind === 'text' && stroke.anchor.turnId
        ? { turnId: remap(stroke.anchor.turnId) }
        : {}),
    },
  }));
  const drafts = data.drafts.map((draft) => ({ ...draft, nodeId: remap(draft.nodeId) }));
  const viewStates = data.viewStates.map((view) => ({
    ...view,
    canvasId: remap(view.canvasId),
    dock: Object.fromEntries(
      Object.entries(view.dock)
        .filter(([, id]) => !!id)
        .map(([side, id]) => [side, remap(id)]),
    ),
    nodes: Object.fromEntries(Object.entries(view.nodes).map(([id, value]) => [remap(id), value])),
    dockBaselines: Object.fromEntries(
      Object.entries(view.dockBaselines).map(([id, value]) => [remap(id), value]),
    ),
    ...(view.reading
      ? {
          reading: {
            ...view.reading,
            nodeId: remap(view.reading.nodeId),
            pins: Object.fromEntries(
              Object.entries(view.reading.pins).map(([id, index]) => [remap(id), index]),
            ),
            open: view.reading.open.map(remap),
            free: Object.fromEntries(
              Object.entries(view.reading.free).map(([id, position]) => [remap(id), position]),
            ),
          },
        }
      : {}),
  }));
  const imported = {
    ...data.workspace,
    id: workspaceId,
    activeCanvasId: remap(data.workspace.activeCanvasId),
    openCanvasIds: data.workspace.openCanvasIds.map(remap),
    closedTabs: data.workspace.closedTabs.map((tab) => ({ ...tab, canvasId: remap(tab.canvasId) })),
    nextSeq: data.workspace.nextSeq + seqOffset,
    updatedAt: new Date().toISOString(),
  };
  const assets = data.assets;
  if (mode !== 'merge') return { workspace: imported, canvases, nodes, ink, drafts, viewStates, assets };
  return {
    workspace: {
      ...current.workspace,
      activeCanvasId: imported.activeCanvasId,
      updatedAt: imported.updatedAt,
      openCanvasIds: [...current.workspace.openCanvasIds, ...imported.openCanvasIds],
      closedTabs: [...current.workspace.closedTabs, ...imported.closedTabs],
      nextSeq: imported.nextSeq,
    },
    canvases: [...current.canvases, ...canvases],
    nodes: [...current.nodes, ...nodes],
    ink: [...current.ink, ...ink],
    drafts: [...current.drafts, ...drafts],
    viewStates: [...current.viewStates, ...viewStates],
    assets,
  };
}
