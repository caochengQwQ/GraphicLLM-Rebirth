import { leaveReading } from '../components/reading/readingActions';
import { flushSync } from 'react-dom';
import type { ExportFormat } from '../components/ExportDialog';
import { printExport } from '../components/PrintDocument';
import { store } from '../core/store';
import type { Canvas, WorkspaceMeta } from '../core/types';
import { assetBlob } from '../services/assets';
import { encodeCanvasImage, type CanvasBackground } from '../services/canvasImage';
import { download } from '../services/persistence';
import { exportWorkspace } from '../services/workspaceFile';
import {
  encodeMarkdown,
  exportImageAsset,
  exportContent,
  exportName,
  exportPages,
  scopedWorkspace,
  type ExportScope,
} from '../services/workspaceExport';
import type { CanvasNavigation } from './useCanvasNavigation';

export async function runExport(
  scope: ExportScope,
  format: ExportFormat,
  background: CanvasBackground,
  {
    workspace,
    canvas,
    readOnly,
    page,
    setPage,
  }: { workspace: WorkspaceMeta; canvas: Canvas; readOnly: boolean } & Pick<
    CanvasNavigation,
    'page' | 'setPage'
  >,
) {
  const records = store.records();
  const selected = store.get().interaction.selectedNodeIds;
  if (format === 'gllm') {
    const filename = exportName(scope === 'workspace' ? workspace.name : canvas.title);
    await exportWorkspace(scopedWorkspace(records, scope, selected), `${filename}.gllm`);
    return;
  }
  if (scope === 'workspace') return;
  const content = exportContent(records, scope, selected);
  const shown = content.nodes.filter((node) => !node.archivedAt && !node.collapsed);
  const pages = await exportPages(format === 'png' ? { ...content, nodes: shown } : content, readOnly);
  const filename = exportName(content.canvas.title);
  if (format === 'markdown') {
    const { blob, extension } = await encodeMarkdown(content, pages);
    await download(blob, `${filename}.${extension}`);
  } else if (format === 'pdf') {
    await printExport(content, pages, filename);
  } else {
    if (page !== 'canvas' || canvas.view.reading)
      flushSync(() => {
        leaveReading(canvas.id);
        setPage('canvas');
      });
    const stage = document.querySelector<HTMLElement>('.canvas');
    if (!stage) throw new Error('无法读取本地工作区');
    // 绘制会占住主线程，先让“处理中”显示出来。
    await new Promise((resolve) => setTimeout(resolve, 50));
    const images = new Map<string, ImageBitmap>();
    try {
      for (const { imageAssetId } of shown)
        if (imageAssetId && !images.has(imageAssetId))
          images.set(imageAssetId, await createImageBitmap(assetBlob(await exportImageAsset(imageAssetId))));
      const blob = await encodeCanvasImage(
        canvas,
        stage,
        pages,
        images,
        background,
        records.drafts,
        scope === 'selection' ? selected : undefined,
      );
      await download(blob, `${filename}.png`);
    } finally {
      for (const image of images.values()) image.close();
    }
  }
}
