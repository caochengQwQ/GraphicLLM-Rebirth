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
export async function inspectPdf(id: string, data: Blob): Promise<number> {
  const engine = await pdfEngine();
  const document = await openPdf(id, data);
  const count = document.pageCount;
  await engine.closeDocument(document).toPromise();
  return count;
}
