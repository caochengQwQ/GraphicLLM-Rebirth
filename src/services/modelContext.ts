import { buildContext, selectedPageKey } from '../core/context';
import { uid, type DocumentManifest, type GraphNode, type Turn } from '../core/types';
import { assetBlob } from './assets';
import { getAsset, getManifest } from './persistence';
import { openPdf, pdfEngine } from './pdf';

export async function encodeModelImage(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    bitmap.close();
  }
}

export async function modelContext(
  nodes: Record<string, GraphNode>,
  node: GraphNode,
  question: string,
  images: string[],
  retry?: Turn,
) {
  const turnIndex = retry ? node.turns.findIndex((turn) => turn.id === retry.id) : node.turns.length;
  const initial = buildContext(nodes, node, question, {}, images, turnIndex);
  const manifests = new Map<string, DocumentManifest>();
  const pages = new Map<string, string>();
  const pdfs = new Map<
    string,
    { block: (typeof initial.ordered)[number]; selections: { id: string; pageIndex: number }[] }
  >();
  for (const block of initial.ordered) {
    if (!block.assetId) continue;
    const selections = [
      ...node.references.filter((ref) => ref.sourceId === block.sourceId).map((ref) => ref.selection),
      ...(block.selection ? [block.selection] : []),
    ];
    const current = pdfs.get(block.assetId) ?? { block, selections: [] };
    if (turnIndex === 0) {
      for (const { pageIndex, imageAssetId } of selections) {
        if (pageIndex !== undefined && !imageAssetId)
          current.selections.push({ id: block.sourceId, pageIndex });
      }
    }
    pdfs.set(block.assetId, current);
  }
  const engine = pdfs.size ? await pdfEngine() : undefined;
  await Promise.all(
    [...pdfs].map(async ([hash, { block, selections }]) => {
      const manifest = await getManifest(hash);
      if (manifest) manifests.set(hash, manifest);
      if (!engine || (!selections.length && (manifest || nodes[block.sourceId]?.pageCount))) return;
      const asset = await getAsset(hash);
      if (!asset) throw new Error('PDF 原文件缺失，请重新导入工作区。');
      const doc = await openPdf(uid(), assetBlob(asset));
      try {
        if (!manifest)
          manifests.set(hash, { hash, pageCount: doc.pageCount, embeddedText: false, localOverview: '' });
        for (const { id, pageIndex } of selections) {
          if (pageIndex < doc.pageCount)
            pages.set(selectedPageKey(id, pageIndex), await engine.extractText(doc, [pageIndex]).toPromise());
        }
      } finally {
        await engine.closeDocument(doc).toPromise();
      }
    }),
  );
  const context = buildContext(nodes, node, question, { manifests, pages }, images, turnIndex);
  const urls = new Map<string, Promise<string>>();
  const encode = (hash: string) => {
    const existing = urls.get(hash);
    if (existing) return existing;
    const url = getAsset(hash).then((asset) => {
      if (!asset) throw new Error('找不到部分 PDF 原文件，无法完整导出。');
      return encodeModelImage(assetBlob(asset));
    });
    urls.set(hash, url);
    return url;
  };
  const [upstreamImages, turnImages] = await Promise.all([
    Promise.all(context.upstreamImages.map(encode)),
    Promise.all(context.turnImages.map(encode)),
  ]);
  return { materials: context.materials, tail: context.tail, upstreamImages, turnImages };
}
