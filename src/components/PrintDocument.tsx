import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { isNativeApp, saveNativePrint } from '../services/native';
import { assetBlob } from '../services/assets';
import {
  citationText,
  exportCitations,
  exportImageAsset,
  exportOrder,
  UNFINISHED_ANSWER,
  type ExportContent,
  type ExportPages,
} from '../services/workspaceExport';
import { Markdown } from './Markdown';

function PrintDocument({
  content,
  pages,
  images,
}: {
  content: ExportContent;
  pages: ExportPages;
  images: Map<string, string>;
}) {
  const image = (hash: string) => <img key={hash} src={images.get(hash)} alt="" />;
  return (
    <main className="print-pages prose">
      <h1>{content.canvas.title}</h1>
      {exportOrder(content.nodes).map((node) => (
        <article className="print-node" key={node.id}>
          <h2>{node.title}</h2>
          <Markdown plainText={node.documentFormat === 'text'}>{node.content}</Markdown>
          {node.imageAssetId && image(node.imageAssetId)}
          {node.assetId &&
            pages.get(node.assetId)?.map(({ pageIndex, text }) => (
              <section key={pageIndex}>
                <h3>p.{pageIndex + 1}</h3>
                <div className="plain-text-content">{text}</div>
              </section>
            ))}
          {node.turns.map((turn) => (
            <section className="print-turn" key={turn.id}>
              <h3 className="question-text">{turn.question}</h3>
              {turn.imageAssetIds?.map(image)}
              <Markdown>{turn.answer}</Markdown>
              {turn.status !== 'answered' && <p>{UNFINISHED_ANSWER}</p>}
            </section>
          ))}
          {exportCitations(node, content.sources).map(({ title, selection, imageAssetId }, index) => (
            <blockquote key={index}>
              <strong>{citationText(title, selection)}</strong>
              {selection.quote && <p className="plain-text-content">{selection.quote}</p>}
              {imageAssetId && image(imageAssetId)}
            </blockquote>
          ))}
        </article>
      ))}
    </main>
  );
}

export async function printExport(content: ExportContent, pages: ExportPages, filename: string) {
  const hashes = new Set(
    content.nodes.flatMap((node) => [
      ...(node.imageAssetId ? [node.imageAssetId] : []),
      ...node.turns.flatMap((turn) => turn.imageAssetIds ?? []),
      ...exportCitations(node, content.sources).flatMap(({ imageAssetId }) => imageAssetId ?? []),
    ]),
  );
  const assets = await Promise.all([...hashes].map(exportImageAsset));
  const images = new Map(assets.map((asset) => [asset.hash, URL.createObjectURL(assetBlob(asset))]));
  const host = document.createElement('div');
  host.className = 'print-document';
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<PrintDocument content={content} pages={pages} images={images} />));
    await Promise.all(
      [...host.querySelectorAll('img')].map((element) => {
        if (element.complete) return;
        return new Promise<void>((resolve) => {
          const done = () => {
            element.removeEventListener('load', done);
            element.removeEventListener('error', done);
            resolve();
          };
          element.addEventListener('load', done);
          element.addEventListener('error', done);
        });
      }),
    );
    await document.fonts.ready;
    if (window.graphicllmDesktop) {
      await window.graphicllmDesktop.printPdf(filename);
    } else if (isNativeApp()) {
      await saveNativePrint(filename);
    } else {
      let done = () => {};
      const printed = new Promise<void>((resolve) => {
        done = resolve;
      });
      window.addEventListener('afterprint', done, { once: true });
      try {
        window.print();
        await printed;
      } finally {
        window.removeEventListener('afterprint', done);
      }
    }
  } finally {
    root.unmount();
    host.remove();
    for (const url of images.values()) URL.revokeObjectURL(url);
  }
}
