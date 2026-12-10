import { buildContext } from '../core/graph';
import { makeCanvas, makeNode, type ProviderSettings } from '../core/types';
import { generate } from './ai';
import { readCaptureResult, saveCaptureResult, type CaptureItem } from './capture';

/** Detached receipts never enter the workspace, graph history, or portable exports. */
export async function processDetachedCapture(
  item: CaptureItem,
  settings: ProviderSettings,
  apiKey: string,
  signal: AbortSignal,
) {
  const existing = await readCaptureResult(item.id);
  if (existing && existing.status !== 'generating') return;
  const node = makeNode(
    item.mode === 'image' ? 'document' : 'question',
    { x: 0, y: 0 },
    item.mode === 'image' ? '图片摘录' : '关于图片的问题',
  );
  node.image = item.image;
  node.captureId = item.id;
  if (item.mode === 'image') node.content = item.question;
  else node.question = item.question;
  node.answerMode = settings.mode;
  if (item.mode === 'ask') node.status = 'generating';
  await saveCaptureResult(item.id, node);
  if (item.mode !== 'ask') return;
  const canvas = makeCanvas();
  canvas.nodes = [node];
  let writes: Promise<unknown> = Promise.resolve();
  try {
    await generate(settings, apiKey, buildContext(canvas, node.id), item.question, signal, (delta) => {
      node.answer += delta;
      const snapshot = structuredClone(node);
      writes = writes.then(() => saveCaptureResult(item.id, snapshot));
    });
    node.status = 'answered';
  } catch (error) {
    node.status = 'error';
    node.error = (error as Error).message || '生成失败，请重试。';
  }
  await writes;
  await saveCaptureResult(item.id, node);
}
