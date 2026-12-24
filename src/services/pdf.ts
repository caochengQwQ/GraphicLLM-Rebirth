import {
  PdfActionType,
  PdfErrorCode,
  TaskRejectedError,
  type PdfBookmarkObject,
  type PdfDocumentObject,
  type PdfEngine,
  type PdfTextRun,
} from '@embedpdf/models';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { joinHyphenated } from '../core/pdfText';
import {
  uid,
  type DocumentManifest,
  type DocumentOutlineItem,
  type DocumentPage,
  type Rect,
} from '../core/types';
import { assetBlob, encodeModelImage } from './assets';
import { getAsset, getDocumentPages, getManifest, putPdfIndex } from './persistence';

let enginePromise: Promise<PdfEngine<Blob>> | undefined;
export function pdfEngine(): Promise<PdfEngine<Blob>> {
  return (enginePromise ??= import('@embedpdf/engines/pdfium-worker-engine').then(({ createPdfiumEngine }) =>
    createPdfiumEngine(new URL(wasmUrl, location.href).href, { fontFallback: null }),
  ));
}
export async function openPdf(id: string, data: Blob): Promise<PdfDocumentObject> {
  const engine = await pdfEngine();
  const content = await data.arrayBuffer();
  try {
    return await engine.openDocumentBuffer({ id, content }, { normalizeRotation: true }).toPromise();
  } catch (error) {
    const code = error instanceof TaskRejectedError ? error.reason.code : undefined;
    if (code === PdfErrorCode.Password || code === PdfErrorCode.Security)
      throw new Error('PDF 已加密，请先解除密码保护再导入。');
    if (code === PdfErrorCode.WrongFormat) throw new Error('PDF 已损坏或不完整，无法打开。');
    throw error;
  }
}
export type PdfTextFragment = Rect & { text: string; fontSize: number };

/**
 * 有些 PDF（例如 Chromium 打印生成的）逐字存放文字。把同一行相邻的字拼回一段，划词和搜索才能按词句工作。
 * 不用 getPageTextRects：它会把缓冲区里的残留字符一起返回。
 * 行末保留一个换行符，跨行划词时前后两个词才不会粘在一起；行末断开的词没有换行符，直接相连。
 */
export function pdfTextFragments(runs: PdfTextRun[]): PdfTextFragment[] {
  const fragments: PdfTextFragment[] = [];
  let lineEnded = true;
  for (const run of runs) {
    const text = joinHyphenated(run.text.replace(/[\r\n]+/g, ''));
    const { x, y } = run.rect.origin;
    const { width, height } = run.rect.size;
    const last = fragments.at(-1);
    const gap = last && x - (last.x + last.width);
    const sameLine =
      last &&
      !lineEnded &&
      Math.abs(last.y + last.height / 2 - y - height / 2) < Math.min(last.height, height) / 2 &&
      Math.max(last.fontSize, run.fontSize) < Math.min(last.fontSize, run.fontSize) * 1.5;
    if (sameLine && gap! > -run.fontSize / 2 && gap! < run.fontSize) {
      const top = Math.min(last.y, y);
      last.height = Math.max(last.y + last.height, y + height) - top;
      last.y = top;
      last.width = Math.max(last.x + last.width, x + width) - last.x;
      last.text += text;
    } else if (text.trim()) fragments.push({ x, y, width, height, text, fontSize: run.fontSize });
    lineEnded = /[\r\n]$/.test(run.text);
    const ended = fragments.at(-1);
    if (lineEnded && ended && !ended.text.endsWith('\n')) ended.text += '\n';
  }
  return fragments;
}

async function withPdf<T>(
  hash: string,
  use: (engine: PdfEngine<Blob>, doc: PdfDocumentObject) => Promise<T>,
  data?: Blob,
) {
  if (!data) {
    const asset = await getAsset(hash);
    if (!asset) throw new Error('PDF 原文件缺失，请重新导入工作区。');
    data = assetBlob(asset);
  }
  const engine = await pdfEngine();
  const doc = await openPdf(uid(), data);
  try {
    return await use(engine, doc);
  } finally {
    await engine.closeDocument(doc).toPromise();
  }
}

export function pdfOutline(bookmarks: PdfBookmarkObject[], pageCount: number): DocumentOutlineItem[] {
  return bookmarks.map(({ title, target, children }) => {
    const pageIndex =
      target?.type === 'destination'
        ? target.destination.pageIndex
        : target?.action.type === PdfActionType.Goto
          ? target.action.destination.pageIndex
          : undefined;
    return {
      title: title.replace(/\s+/g, ' ').trim(),
      ...(pageIndex !== undefined && pageIndex >= 0 && pageIndex < pageCount ? { pageIndex } : {}),
      ...(children?.length ? { children: pdfOutline(children, pageCount) } : {}),
    };
  });
}

function outlineLines(outline: DocumentOutlineItem[], level = 0): string[] {
  return outline.flatMap(({ title, pageIndex, children }) => [
    ...(title
      ? [`${'  '.repeat(level)}- ${title}${pageIndex === undefined ? '' : ` (p. ${pageIndex + 1})`}`]
      : []),
    ...outlineLines(children ?? [], title ? level + 1 : level),
  ]);
}

function hasEmbeddedText(text: string) {
  let count = 0;
  for (const char of text) {
    if (/[^\s\p{C}\uFFFD]/u.test(char) && ++count === 30) return true;
  }
  return false;
}

export function describePdf(
  hash: string,
  pageCount: number,
  pages: DocumentPage[],
  outline: DocumentOutlineItem[],
): DocumentManifest {
  const embeddedText = pages.some(({ text }) => hasEmbeddedText(text));
  const headings = outlineLines(outline);
  const firstPage = pages.find(({ pageIndex }) => pageIndex === 0)?.text.trim() ?? '';
  const excerpt = firstPage.match(/^[\s\S]{1,600}/u)?.[0];
  return {
    hash,
    pageCount,
    embeddedText,
    outline,
    localOverview: [
      `Pages: ${pageCount}`,
      `Embedded text: ${embeddedText}`,
      ...(headings.length ? [`Outline:\n${headings.join('\n')}`] : []),
      ...(excerpt ? [`Page 1 excerpt:\n${excerpt}`] : []),
    ].join('\n'),
  };
}

const indexing = new Map<string, Promise<DocumentManifest>>();
async function extractPdfPages(engine: PdfEngine<Blob>, doc: PdfDocumentObject, hash: string) {
  const pages: DocumentPage[] = [];
  for (const { index: pageIndex } of doc.pages) {
    const text = await engine.extractText(doc, [pageIndex]).toPromise();
    pages.push({ hash, pageIndex, text: joinHyphenated(text).replace(/\r\n?/g, '\n').trim() });
  }
  return pages;
}

export async function readPdfPages(hash: string, readOnly: boolean) {
  const pages = await getDocumentPages(hash);
  if (pages.length) return pages;
  if (readOnly) return withPdf(hash, (engine, doc) => extractPdfPages(engine, doc, hash));
  await ensurePdfManifest(hash);
  return getDocumentPages(hash);
}

export function ensurePdfManifest(
  hash: string,
  source?: PdfDocumentObject | Blob,
): Promise<DocumentManifest> {
  const pending = indexing.get(hash);
  if (pending) return pending;
  const extract = async (engine: PdfEngine<Blob>, doc: PdfDocumentObject) => {
    const { bookmarks } = await engine.getBookmarks(doc).toPromise();
    const pages = await extractPdfPages(engine, doc, hash);
    const manifest = describePdf(hash, doc.pageCount, pages, pdfOutline(bookmarks, doc.pageCount));
    await putPdfIndex(manifest, pages);
    return manifest;
  };
  const work = (async () => {
    const manifest = await getManifest(hash);
    if (manifest) return manifest;
    if (source instanceof Blob || !source) return withPdf(hash, extract, source);
    return extract(await pdfEngine(), source);
  })().finally(() => indexing.delete(hash));
  indexing.set(hash, work);
  return work;
}

export function renderPdfPage(
  engine: PdfEngine<Blob>,
  doc: PdfDocumentObject,
  pageIndex: number,
  region?: Rect,
) {
  const page = doc.pages[pageIndex];
  if (!page) throw new Error('PDF 页码超出范围。');
  const { width, height } = page.size;
  const size = region ? { width: width * region.width, height: height * region.height } : page.size;
  const options = {
    scaleFactor: Math.min(1, 1280 / Math.max(size.width, size.height)),
    dpr: 1,
    rotation: page.rotation,
  };
  return (
    region
      ? engine.renderPageRect(
          doc,
          page,
          { origin: { x: region.x * width, y: region.y * height }, size },
          options,
        )
      : engine.renderPage(doc, page, options)
  ).toPromise();
}

export function readPdfImage(hash: string, pageIndex: number, region?: Rect) {
  return withPdf(hash, async (engine, doc) =>
    encodeModelImage(await renderPdfPage(engine, doc, pageIndex, region)),
  );
}
