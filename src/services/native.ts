import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { installPencilInput, type PencilContact } from './pencilInput';
import { uid } from '../core/types';

interface NativeChunk {
  id: string;
  kind: 'headers' | 'data' | 'done' | 'error';
  status?: number;
  contentType?: string;
  base64?: string;
  message?: string;
}
interface NativePlugin {
  openCaptureWindow(): Promise<void>;
  openMainWindow(): Promise<void>;
  submitCapture(item: import('./capture').CaptureItem): Promise<void>;
  pendingCaptures(): Promise<{ items: { key: string; item?: unknown }[] }>;
  acknowledgeCapture(request: { id: string }): Promise<void>;
  pasteImage(): Promise<{ image: string }>;
  addListener(
    event: 'pencilContact',
    listener: (event: PencilContact) => void,
  ): Promise<PluginListenerHandle>;
  addListener(event: 'pencil', listener: (event: { action: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'capturesReady', listener: () => void): Promise<PluginListenerHandle>;
  readImportedFile(request: { url: string }): Promise<{ name: string; base64: string }>;
  renderPrintPDF(): Promise<{ base64: string }>;
  captureCanvas(rect: {
    x: number;
    y: number;
    width: number;
    height: number;
    viewportWidth: number;
  }): Promise<{ dataUrl: string }>;
  requestModel(request: { id: string; url: string; body: string; key: string }): Promise<void>;
  cancelModel(request: { id: string }): Promise<void>;
  getSecret(request: { id: string }): Promise<{ value?: string }>;
  setSecret(request: { id: string; value: string }): Promise<void>;
  deleteSecret(request: { id: string }): Promise<void>;
  addListener(event: 'modelChunk', listener: (event: NativeChunk) => void): Promise<PluginListenerHandle>;
  addListener(
    event: 'shortcut',
    listener: (event: { command: string }) => void,
  ): Promise<PluginListenerHandle>;
}
const plugin = registerPlugin<NativePlugin>('GraphicLLMNative');
export const nativeCapture = {
  open: () => plugin.openCaptureWindow(),
  main: () => plugin.openMainWindow(),
  submit: (item: import('./capture').CaptureItem) => plugin.submitCapture(item),
  pending: async () => (await plugin.pendingCaptures()).items,
  ack: (id: string) => plugin.acknowledgeCapture({ id }),
  paste: async () => (await plugin.pasteImage()).image,
};
export const isNativeApp = () => Capacitor.isNativePlatform();
export const nativeSecrets = {
  get: async (id: string) => (await plugin.getSecret({ id })).value,
  set: (id: string, value: string) => plugin.setSecret({ id, value }),
  delete: (id: string) => plugin.deleteSecret({ id }),
};
export async function saveNativePrint(filename: string) {
  const { base64 } = await plugin.renderPrintPDF();
  await writeNativeFile(base64, filename + '.pdf', true, 'Exports');
}
export async function captureNativeCanvas(element: HTMLElement) {
  document.documentElement.dataset.exporting = 'true';
  try {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const { x, y, width, height } = element.getBoundingClientRect();
    return (await plugin.captureCanvas({ x, y, width, height, viewportWidth: window.innerWidth })).dataUrl;
  } finally {
    delete document.documentElement.dataset.exporting;
  }
}
const importedFiles: File[] = [];
const fileListeners = new Set<(file: File) => void>();
export function onNativeFile(listener: (file: File) => void) {
  fileListeners.add(listener);
  for (const file of importedFiles.splice(0)) listener(file);
  return () => {
    fileListeners.delete(listener);
  };
}
const bytesFromBase64 = (value: string) =>
  Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
async function readNativeFile(url: string) {
  if (!url.startsWith('file://')) return;
  const { name, base64 } = await plugin.readImportedFile({ url });
  const file = new File([bytesFromBase64(base64)], name, {
    type: name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
  });
  if (fileListeners.size) fileListeners.forEach((listener) => listener(file));
  else importedFiles.push(file);
}
export async function initializeNative() {
  if (!isNativeApp()) return;
  document.documentElement.dataset.nativePlatform = Capacitor.getPlatform();
  const [{ App }, { Keyboard }] = await Promise.all([
    import('@capacitor/app'),
    import('@capacitor/keyboard'),
  ]);
  await Keyboard.addListener('keyboardDidShow', () => {
    document.documentElement.dataset.keyboard = 'visible';
    window.dispatchEvent(new Event('graphicllm:viewport'));
  });
  await Keyboard.addListener('keyboardDidHide', () => {
    delete document.documentElement.dataset.keyboard;
    window.dispatchEvent(new Event('graphicllm:viewport'));
  });
  await App.addListener('appUrlOpen', (event) => {
    void readNativeFile(event.url).catch((error) =>
      window.dispatchEvent(new CustomEvent('graphicllm:native-error', { detail: error.message })),
    );
  });
  await App.addListener('appStateChange', (state) => {
    if (!state.isActive) window.dispatchEvent(new Event('graphicllm:background'));
  });
  await plugin.addListener('shortcut', (event) =>
    window.dispatchEvent(new CustomEvent('graphicllm:native-shortcut', { detail: event.command })),
  );
  if (Capacitor.getPlatform() === 'ios' && window.graphicllmWindowRole !== 'capture') {
    let receive: ReturnType<typeof installPencilInput> | undefined;
    await plugin.addListener('pencilContact', (event) => receive?.(event));
    receive = installPencilInput();
  }
  await plugin.addListener('pencil', (event) =>
    window.dispatchEvent(new CustomEvent('graphicllm:pencil', { detail: event.action })),
  );
  await plugin.addListener('capturesReady', () => window.dispatchEvent(new Event('graphicllm:captures')));
  window.dispatchEvent(new Event('graphicllm:captures'));
  const initial = await App.getLaunchUrl();
  if (initial?.url) await readNativeFile(initial.url);
}

const base64FromBlob = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
export async function saveNativeFile(blob: Blob, filename: string, share = true, folder = 'Exports') {
  await writeNativeFile(await base64FromBlob(blob), filename, share, folder);
}
async function writeNativeFile(data: string, filename: string, share: boolean, folder: string) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const safeName = filename.replace(/[\\/:*?"<>|]/g, '_');
  const result = await Filesystem.writeFile({
    path: `${folder}/${safeName}`,
    directory: Directory.Documents,
    recursive: true,
    data,
  });
  if (share) {
    const { Share } = await import('@capacitor/share');
    try {
      await Share.share({ title: safeName, url: result.uri, dialogTitle: '导出' });
    } catch (error) {
      if (!/cancel|取消|dismiss/i.test((error as Error).message)) throw error;
    }
  }
}

export function nativeHttpResponse(stream: ReadableStream<Uint8Array>, status: number, contentType?: string) {
  return new Response([204, 205, 304].includes(status) ? null : stream, {
    status,
    headers: { 'Content-Type': contentType || 'text/event-stream' },
  });
}

export async function nativeModelFetch(
  url: string,
  body: string,
  key: string,
  signal: AbortSignal,
): Promise<Response> {
  signal.throwIfAborted();
  const id = uid();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let settled = false;
  let listener: PluginListenerHandle | undefined;
  let resolveResponse: (response: Response) => void, rejectResponse: (error: unknown) => void;
  const response = new Promise<Response>((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });
  // The caller can be waiting on listener registration when an abort is delivered.
  void response.catch(() => {});
  const cleanup = () => {
    settled = true;
    void listener?.remove();
    signal.removeEventListener('abort', abort);
  };
  const fail = (error: unknown) => {
    if (settled) return;
    controller.error(error);
    rejectResponse(error);
    cleanup();
  };
  const abort = () => {
    void plugin.cancelModel({ id }).catch(() => {});
    fail(signal.reason);
  };
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
    cancel() {
      if (!settled) {
        void plugin.cancelModel({ id }).catch(() => {});
        cleanup();
      }
    },
  });
  listener = await plugin.addListener('modelChunk', (event) => {
    if (settled || event.id !== id) return;
    if (event.kind === 'headers')
      resolveResponse(nativeHttpResponse(stream, event.status ?? 200, event.contentType));
    if (event.kind === 'data' && event.base64) controller.enqueue(bytesFromBase64(event.base64));
    if (event.kind === 'done') {
      controller.close();
      cleanup();
    }
    if (event.kind === 'error') fail(new Error(event.message || '模型连接失败。'));
  });
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  else void plugin.requestModel({ id, url, body, key }).catch(fail);
  return response;
}
