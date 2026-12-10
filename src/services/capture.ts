import { openDB } from 'idb';
import { uid, type GraphNode, type Workspace } from '../core/types';
import { isNativeApp, nativeCapture } from './native';

export interface CaptureItem {
  id: string;
  image: string;
  mode: 'image' | 'question' | 'ask';
  question: string;
  syncToCanvas?: boolean;
}
export function validateCapture(value: unknown): CaptureItem {
  const item = value as CaptureItem;
  if (
    !item ||
    !/^[a-zA-Z0-9-]{1,80}$/.test(item.id) ||
    !['image', 'question', 'ask'].includes(item.mode) ||
    typeof item.question !== 'string' ||
    (item.syncToCanvas !== undefined && typeof item.syncToCanvas !== 'boolean') ||
    item.question.length > 20000 ||
    typeof item.image !== 'string' ||
    item.image.length > 24 * 1024 * 1024 ||
    !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(item.image)
  )
    throw new Error('截图内容无效或过大。');
  if (item.mode === 'ask' && !item.question.trim()) throw new Error('请先输入问题。');
  return item;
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
export async function saveCaptureResult(id: string, node: GraphNode) {
  await (await inbox()).put('results', { id, node });
}
export async function readCaptureResult(id: string): Promise<GraphNode | undefined> {
  return (await (await inbox()).get('results', id))?.node;
}
const channel =
  typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('graphicllm-captures')
    : undefined;
declare global {
  interface Window {
    graphicllmWindowRole?: 'capture';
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
  channel?.postMessage('ready');
}
export async function pendingCaptures(): Promise<CaptureItem[]> {
  const items = isNativeApp()
    ? await nativeCapture.pending()
    : window.graphicllmDesktop
      ? await window.graphicllmDesktop.pendingCaptures()
      : await (await inbox()).getAll('items');
  return items.map(validateCapture);
}
export async function acknowledgeCapture(id: string) {
  if (isNativeApp()) return nativeCapture.ack(id);
  if (window.graphicllmDesktop) return window.graphicllmDesktop.ackCapture(id);
  await (await inbox()).delete('items', id);
}
export function onCapturesReady(callback: () => void) {
  const listener = () => callback();
  channel?.addEventListener('message', listener);
  window.addEventListener('graphicllm:captures', listener);
  window.addEventListener('focus', listener);
  const unsubscribe = window.graphicllmDesktop?.onCapturesReady(listener);
  return () => {
    channel?.removeEventListener('message', listener);
    window.removeEventListener('graphicllm:captures', listener);
    window.removeEventListener('focus', listener);
    unsubscribe?.();
  };
}
export function hasCapture(workspace: Workspace, id: string) {
  return workspace.canvases.some((canvas) => canvas.nodes.some((node) => node.captureId === id));
}
export async function imageFromFile(file: File): Promise<string> {
  if (file.size > 30 * 1024 * 1024) throw new Error('图片不能超过 30 MB。');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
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
