import { openDB } from 'idb';
import { uid, type CaptureResult, type WorkspaceRecords } from '../core/types';
import { validImageData } from './assets';
import { isNativeApp, nativeCapture } from './native';

export interface CaptureItem {
  id: string;
  image: string;
  mode: 'image' | 'question' | 'ask';
  question: string;
  syncToCanvas?: boolean;
  /** 提交时所在的工作区。只有它能接收并发送这张截图。 */
  workspaceId?: string;
}
function isCapture(value: unknown): value is CaptureItem {
  const item = value as CaptureItem;
  return Boolean(
    item &&
    typeof item.id === 'string' &&
    /^[a-zA-Z0-9-]{1,80}$/.test(item.id) &&
    ['image', 'question', 'ask'].includes(item.mode) &&
    typeof item.question === 'string' &&
    (item.syncToCanvas === undefined || typeof item.syncToCanvas === 'boolean') &&
    (item.workspaceId === undefined || typeof item.workspaceId === 'string') &&
    item.question.length <= 20000 &&
    typeof item.image === 'string' &&
    item.image.length <= 24 * 1024 * 1024 &&
    validImageData(item.image) &&
    (item.mode !== 'ask' || item.question.trim()),
  );
}
export function validateCapture(value: unknown): CaptureItem {
  if (!isCapture(value)) throw new Error('截图内容无效或过大。');
  return value;
}
let captureConnection: ReturnType<typeof openDB> | undefined;
const inbox = () =>
  (captureConnection ??= openDB('graphicllm-captures', 2, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('results')) db.createObjectStore('results', { keyPath: 'id' });
    },
    blocking() {
      void captureConnection?.then((db) => db.close());
      captureConnection = undefined;
    },
    terminated() {
      captureConnection = undefined;
    },
  }).catch((error) => {
    captureConnection = undefined;
    throw error;
  }));
const recentLimit = 20;
export async function saveCaptureResult(result: CaptureResult) {
  const tx = (await inbox()).transaction('results', 'readwrite');
  const saved: CaptureResult[] = (await tx.store.getAll()).filter(({ id }) => id !== result.id);
  // 图片较大，只保留最近的摘录。
  const expired = saved
    .filter(({ image }) => image)
    .sort(newestFirst)
    .slice(recentLimit - 1);
  await Promise.all([tx.store.put(result), ...expired.map(({ id }) => tx.store.delete(id)), tx.done]);
}
const newestFirst = (a: CaptureResult, b: CaptureResult) =>
  (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
/** 未同步到画布的摘录只存在这里，重新打开摘录窗口时要能找回。 */
export async function recentCaptureResults(): Promise<CaptureResult[]> {
  const saved: CaptureResult[] = await (await inbox()).getAll('results');
  return saved
    .filter(({ image }) => image)
    .sort(newestFirst)
    .slice(0, recentLimit);
}
export async function readCaptureResult(id: string): Promise<CaptureResult | undefined> {
  const result = await (await inbox()).get('results', id);
  return result && ['streaming', 'answered', 'error'].includes(result.status) ? result : undefined;
}
declare global {
  interface Window {
    graphicllmWindowRole?: 'capture';
    graphicllmWorkspaceId?: string;
  }
}
export const captureWindow = () =>
  window.graphicllmWindowRole === 'capture' || new URLSearchParams(location.search).has('capture');
export const captureOverlay = () => new URLSearchParams(location.search).has('overlay');
export function openCaptureWindow() {
  if (isNativeApp()) return nativeCapture.open();
  if (window.graphicllmDesktop) return window.graphicllmDesktop.openCapture();
  const url = new URL(location.href);
  url.search = '?capture=1';
  const popup = window.open(url, 'GraphicLLM-Capture', 'popup,width=440,height=690');
  if (!popup) throw new Error('请允许弹出窗口，再打开独立摘录窗口。');
  popup.focus();
}
export function openMainWindow() {
  if (isNativeApp()) return nativeCapture.main();
  if (window.graphicllmDesktop) return window.graphicllmDesktop.openMain();
  if (window.opener && !window.opener.closed) window.opener.focus();
  else {
    const url = new URL(location.href);
    url.search = '';
    window.open(url, 'GraphicLLM-Workspace');
  }
}
export async function submitCapture(input: CaptureItem) {
  const item = validateCapture(input);
  if (isNativeApp()) return nativeCapture.submit(item);
  if (window.graphicllmDesktop) return window.graphicllmDesktop.submitCapture(item);
  await (await inbox()).put('items', item);
  window.opener?.postMessage('graphicllm:captures-ready', location.origin);
}
export async function pendingCaptures(): Promise<{ key: IDBValidKey; item?: CaptureItem }[]> {
  if (isNativeApp() || window.graphicllmDesktop) {
    const items = isNativeApp()
      ? await nativeCapture.pending()
      : ((await window.graphicllmDesktop?.pendingCaptures()) ?? []);
    return items.map(({ key, item }) => ({
      key,
      item: isCapture(item) && item.id === key ? item : undefined,
    }));
  }
  const tx = (await inbox()).transaction('items');
  const [keys, items] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll()]);
  await tx.done;
  return keys.map((key, index) => ({ key, item: isCapture(items[index]) ? items[index] : undefined }));
}
export async function acknowledgeCapture(key: IDBValidKey) {
  if (isNativeApp()) return nativeCapture.ack(String(key));
  if (window.graphicllmDesktop) return window.graphicllmDesktop.ackCapture(String(key));
  await (await inbox()).delete('items', key);
}
export function onCapturesReady(callback: () => void) {
  const listener = (event: MessageEvent) => {
    if (event.origin === location.origin && event.data === 'graphicllm:captures-ready') callback();
  };
  window.addEventListener('message', listener);
  window.addEventListener('graphicllm:captures', callback);
  window.addEventListener('focus', callback);
  const unsubscribe = window.graphicllmDesktop?.onCapturesReady(callback);
  return () => {
    window.removeEventListener('message', listener);
    window.removeEventListener('graphicllm:captures', callback);
    window.removeEventListener('focus', callback);
    unsubscribe?.();
  };
}
export function hasCapture(workspace: WorkspaceRecords, id: string) {
  return workspace.nodes.some((node) => node.captureId === id);
}
export async function imageFromFile(file: File): Promise<string> {
  if (file.size > 30 * 1024 * 1024) throw new Error('图片不能超过 30 MB。');
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('无法读取这张图片，文件可能已损坏，或格式不受支持。');
  });
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    bitmap.close();
  }
}
export async function cropImage(
  image: string,
  region: { x: number; y: number; width: number; height: number },
) {
  const bitmap = await createImageBitmap(await (await fetch(image)).blob());
  try {
    const x = Math.round(Math.max(0, region.x) * bitmap.width),
      y = Math.round(Math.max(0, region.y) * bitmap.height);
    const width = Math.min(bitmap.width - x, Math.round(region.width * bitmap.width)),
      height = Math.min(bitmap.height - y, Math.round(region.height * bitmap.height));
    if (width < 3 || height < 3) throw new Error('请框选更大的区域。');
    const scale = Math.min(1, 2000 / Math.max(width, height)),
      canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, x, y, width, height, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    bitmap.close();
  }
}
export async function screenImage(): Promise<string | undefined> {
  if (window.graphicllmDesktop) {
    await window.graphicllmDesktop.captureScreen();
    return;
  }
  if (isNativeApp() || !navigator.mediaDevices?.getDisplayMedia)
    throw new Error('在 iPad 上先进行系统截图，拷贝后点击「粘贴图片」，或把截图拖入窗口。');
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    await video.play();
    await new Promise<void>((resolve) => video.requestVideoFrameCallback(() => resolve()));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    video.srcObject = null;
    return canvas.toDataURL('image/png');
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}
export { uid };
