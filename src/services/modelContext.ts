import { compressContext, contextBudget, estimateTokens } from '../core/compression';
import { planContext, serializeMaterial, serializeTail, type ContextFocus } from '../core/context';
import { bounds, clampUnitRect } from '../core/geometry';
import type { DocumentPage, GraphNode, ProviderSettings, SourceSelection, Turn } from '../core/types';
import { summarizeTurns, type ModelContext } from './ai';
import { assetBlob, encodeModelImage } from './assets';
import { ensurePdfManifest, readPdfImage } from './pdf';
import { createPdfTools, searchDocumentPages } from './pdfTools';
import { compressionCache, getAsset, getDocumentPages } from './persistence';

function fileBudget(remaining: number) {
  return (text: string, truncate = false, encode: (value: string) => string = JSON.stringify) => {
    if (!text || remaining <= 0) return '';
    const cost = (value: string) => estimateTokens(encode(value));
    if (cost(text) > remaining) {
      if (!truncate) return '';
      const chars = Array.from(text);
      let low = 0;
      let high = chars.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (cost(chars.slice(0, middle).join('')) <= remaining) low = middle;
        else high = middle - 1;
      }
      text = chars.slice(0, low).join('');
    }
    if (text) remaining -= cost(text);
    return text;
  };
}

function crop(selection: SourceSelection) {
  const points = selection.polygon?.length
    ? selection.polygon
    : (selection.rects?.flatMap((rect) => [rect, { x: rect.x + rect.width, y: rect.y + rect.height }]) ?? []);
  const region = clampUnitRect(bounds(points));
  return region.width && region.height ? region : undefined;
}

interface ContextOptions {
  workspaceId: string;
  settings: ProviderSettings;
  apiKey: string;
  signal: AbortSignal;
  retry?: Turn;
}

export async function modelContext(
  nodes: Record<string, GraphNode>,
  node: GraphNode,
  question: string,
  images: string[],
  { workspaceId, settings, apiKey, signal, retry }: ContextOptions,
): Promise<ModelContext> {
  const turnIndex = retry ? node.turns.findIndex((turn) => turn.id === retry.id) : node.turns.length;
  const initialTurn = turnIndex === 0;
  const plan = planContext(nodes, node, images, turnIndex);
  const budget = contextBudget(settings.contextWindow);
  const protectedIds = new Set(
    initialTurn
      ? plan.initialFocuses.flatMap(({ info }) =>
          info.kind === 'text' ? [info.turnId ?? info.sourceId] : [],
        )
      : [],
  );
  const [blocks, inheritedFiles] = await Promise.all([
    compressContext(
      plan.ordered,
      plan.frontier,
      protectedIds,
      budget,
      compressionCache,
      (text) => summarizeTurns(settings, apiKey, text, signal),
      signal,
    ),
    Promise.all(
      plan.ordered.flatMap((block) => {
        const hash = block.assetId;
        if (!hash) return [];
        return [
          ensurePdfManifest(hash).then(
            (manifest) =>
              [
                block.id,
                {
                  hash,
                  title: block.sourceTitle,
                  pageCount: manifest.pageCount,
                  block,
                  manifest,
                  overview: serializeMaterial(block, manifest),
                },
              ] as const,
          ),
        ];
      }),
    ),
  ]);
  signal.throwIfAborted();
  const files = new Map(inheritedFiles);
  const localFileTokens = inheritedFiles.reduce(
    (total, [, file]) => total + estimateTokens(file.overview),
    0,
  );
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
    Promise.all(plan.upstreamImages.map(encode)),
    Promise.all(plan.turnImages.map(encode)),
  ]);

  const pageLoads = new Map<string, Promise<DocumentPage[]>>();
  const loadPages = (hash: string, start?: number, end?: number) => {
    const key = JSON.stringify([hash, start, end]);
    const pending = pageLoads.get(key);
    if (pending) return pending;
    const pages = getDocumentPages(hash, start, end);
    pageLoads.set(key, pages);
    return pages;
  };
  const croppedImages = new Map<SourceSelection, Promise<string>>();
  const build = async (tools: boolean, allowImages: boolean): Promise<ModelContext> => {
    signal.throwIfAborted();
    const take = fileBudget(budget.reserveFiles - localFileTokens);
    const fileEvidence: string[] = [];
    const renderedImages: string[] = [];
    const focuses = initialTurn
      ? plan.initialFocuses
      : plan.initialFocuses.filter(({ selection }) => !allowImages && selection.imageAssetId);
    const focusEntries = focuses.map(({ info, selection }) => {
      const file = files.get(info.sourceId);
      const focus: ContextFocus = { ...info };
      const { pageIndex, kind } = info;
      const pdfPage =
        file && kind !== 'whole' && pageIndex !== undefined && pageIndex >= 0 && pageIndex < file.pageCount
          ? { file, pageIndex }
          : undefined;
      const regionImage =
        allowImages && (kind === 'rect' || kind === 'lasso') && (selection.imageAssetId || pdfPage);
      if (regionImage) focus.quote = '';
      else if (file && kind !== 'whole') focus.quote = take(info.quote, true);
      return { focus, selection, pdfPage };
    });
    const nearby: { sourceId: string; page: DocumentPage }[] = [];
    const sent = new Set<string>();
    const pageKey = (sourceId: string, pageIndex: number) => JSON.stringify([sourceId, pageIndex]);
    for (const { focus, pdfPage, selection } of focusEntries) {
      if (!pdfPage) continue;
      const { file, pageIndex } = pdfPage;
      const { sourceId, kind } = focus;
      const pages = await loadPages(
        file.hash,
        tools ? pageIndex : Math.max(0, pageIndex - 1),
        tools ? pageIndex : Math.min(file.pageCount - 1, pageIndex + 1),
      );
      const page = pages.find((row) => row.pageIndex === pageIndex);
      if (page?.text && (!allowImages || !tools || kind === 'text' || !selection.imageAssetId)) {
        focus.pageText = take(page.text, true) || undefined;
        if (focus.pageText === page.text) sent.add(pageKey(sourceId, pageIndex));
      }
      if (!tools)
        nearby.push(
          ...pages.filter((row) => row.pageIndex !== pageIndex).map((page) => ({ sourceId, page })),
        );
      if (!initialTurn) fileEvidence.push(JSON.stringify(focus));
      if (allowImages && initialTurn && !selection.imageAssetId && (kind !== 'text' || !page?.text)) {
        const pending = croppedImages.get(selection) ?? readPdfImage(file.hash, pageIndex, crop(selection));
        croppedImages.set(selection, pending);
        renderedImages.push(await pending);
      }
    }

    const material = new Map(inheritedFiles.map(([id, { overview }]) => [id, overview]));
    const appendPassage = (sourceId: string, pageIndex: number, content: string) => {
      const format = (text: string) => JSON.stringify({ sourceId, page: pageIndex + 1, text });
      const text = take(content, true, format);
      if (text) fileEvidence.push(format(text));
      if (text === content) sent.add(pageKey(sourceId, pageIndex));
    };
    if (tools) {
      for (const [id, { hash, manifest, block }] of files) {
        if (manifest.pageCount > 3 || !manifest.embeddedText || plan.wholePdfIds.has(id)) continue;
        const pages = await loadPages(hash);
        const text = take(
          pages.map(({ pageIndex, text }) => `[PAGE ${pageIndex + 1}]\n${text}`).join('\n\n'),
          false,
          (text) => text,
        );
        if (text)
          material.set(
            id,
            serializeMaterial(block, manifest, manifest.pageCount, `${manifest.localOverview}\n\n${text}`),
          );
      }
    } else {
      for (const { sourceId, page } of nearby) {
        if (!sent.has(pageKey(sourceId, page.pageIndex))) appendPassage(sourceId, page.pageIndex, page.text);
      }
      const corpus = (
        await Promise.all(
          inheritedFiles.map(async ([sourceId, { hash }]) =>
            (await loadPages(hash))
              .filter(({ pageIndex }) => !sent.has(pageKey(sourceId, pageIndex)))
              .map((page) => ({ ...page, sourceId })),
          ),
        )
      ).flat();
      const query = [
        question,
        ...focusEntries.filter(({ pdfPage }) => pdfPage).map(({ focus }) => focus.quote),
      ].join('\n');
      for (const { source, snippet } of searchDocumentPages(corpus, query))
        appendPassage(source.sourceId, source.pageIndex, snippet);
    }
    signal.throwIfAborted();
    return {
      materials: blocks.map((block) => material.get(block.id) ?? serializeMaterial(block)).join('\n\n'),
      tail: serializeTail(
        blocks,
        initialTurn ? focusEntries.map(({ focus }) => focus) : [],
        question,
        fileEvidence.length ? [`[FILE PASSAGES]\n${fileEvidence.join('\n')}`] : [],
      ),
      upstreamImages: allowImages ? upstreamImages : [],
      turnImages: allowImages ? [...renderedImages, ...turnImages] : [],
      workspaceId,
      firstLayer2BlockId: blocks[0]?.id,
      runTool: createPdfTools(files, allowImages),
      withoutTools: tools && files.size ? () => build(false, allowImages) : undefined,
      withoutImages: allowImages ? () => build(tools, false) : undefined,
    };
  };
  return build(true, true);
}
