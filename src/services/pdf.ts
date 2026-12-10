import type { PdfDocumentObject, PdfEngine } from '@embedpdf/models';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';

let enginePromise: Promise<PdfEngine<Blob>> | undefined;
export function pdfEngine(): Promise<PdfEngine<Blob>> {
  return (enginePromise ??= import('@embedpdf/engines/pdfium-worker-engine').then(({ createPdfiumEngine }) =>
    createPdfiumEngine(new URL(wasmUrl, location.href).href, { fontFallback: null }),
  ));
}
export async function openPdf(id: string, data: Blob): Promise<PdfDocumentObject> {
  return (await pdfEngine())
    .openDocumentBuffer({ id, content: await data.arrayBuffer() }, { normalizeRotation: true })
    .toPromise();
}
export async function inspectPdf(id: string, data: Blob): Promise<{ content: string; pageCount: number }> {
  const engine = await pdfEngine(),
    document = await openPdf(id, data);
  try {
    const pages: string[] = [];
    for (const page of document.pages) {
      const text = await engine.extractText(document, [page.index]).toPromise();
      pages.push(
        `[Page ${page.index + 1}]\n${text || '[No embedded text. Select a region to include a page image.]'}`,
      );
    }
    return { content: pages.join('\n\n'), pageCount: document.pageCount };
  } finally {
    await engine.closeDocument(document).toPromise();
  }
}
