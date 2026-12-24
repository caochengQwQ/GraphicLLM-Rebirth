import { isNativeApp, nativeModelFetch } from './native';

interface StreamEvent {
  id: string;
  kind: 'headers' | 'data' | 'done' | 'error';
  status?: number;
  contentType?: string;
  data?: string;
  message?: string;
}
declare global {
  interface Window {
    graphicllmDesktop?: {
      openCapture: () => Promise<void>;
      openMain: () => Promise<void>;
      captureScreen: () => Promise<void>;
      submitCapture: (item: import('./capture').CaptureItem) => Promise<void>;
      pendingCaptures: () => Promise<{ key: string; item?: unknown }[]>;
      ackCapture: (id: string) => Promise<void>;
      onCapturesReady: (listener: () => void) => () => void;
      onCaptureImage: (listener: (image: string) => void) => () => void;
      overlayImage: () => Promise<string>;
      finishCapture: (image: string) => Promise<void>;
      cancelCapture: () => Promise<void>;
      request: (payload: { id: string; url: string; body: string; key: string }) => void;
      cancel: (id: string) => void;
      subscribe: (listener: (event: StreamEvent) => void) => () => void;
      getSecret: (id: string) => Promise<string | undefined>;
      setSecret: (id: string, value: string) => Promise<void>;
      deleteSecret: (id: string) => Promise<void>;
      onShortcut: (listener: (command: import('../core/shortcuts').MenuCommand) => void) => () => void;
      edit: (command: 'undo' | 'redo' | 'paste' | 'selectAll') => void;
      openWorkspaceFile: () => Promise<
        { token: string; name: string; bytes: Uint8Array<ArrayBuffer> } | undefined
      >;
      bindWorkspaceFile: (id: string, token?: string) => Promise<void>;
      saveWorkspaceFile: (id: string, data: ArrayBuffer) => Promise<boolean>;
      printPdf: (name: string) => Promise<void>;
    };
  }
}

export function modelFetch(
  url: string,
  body: string | undefined,
  key: string,
  signal: AbortSignal,
): Promise<Response> {
  if (isNativeApp()) return nativeModelFetch(url, body ?? '', key, signal);
  const desktop = window.graphicllmDesktop;
  if (!desktop)
    return fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      headers: {
        ...(body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json' }),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      ...(body === undefined ? {} : { body }),
      signal,
    });
  return new Promise<Response>((resolve, reject) => {
    const id = crypto.randomUUID(),
      encoder = new TextEncoder();
    let controller: ReadableStreamDefaultController<Uint8Array>,
      done = false;
    const cleanup = () => {
      done = true;
      unsubscribe();
      signal.removeEventListener('abort', abort);
    };
    const stream = new ReadableStream<Uint8Array>({
      start(value) {
        controller = value;
      },
      cancel() {
        if (!done) {
          desktop.cancel(id);
          cleanup();
        }
      },
    });
    const abort = () => {
      if (done) return;
      desktop.cancel(id);
      controller.error(signal.reason);
      reject(signal.reason);
      cleanup();
    };
    const unsubscribe = desktop.subscribe((event) => {
      if (event.id !== id || done) return;
      if (event.kind === 'headers')
        resolve(
          new Response([204, 205, 304].includes(event.status ?? 200) ? null : stream, {
            status: event.status ?? 200,
            headers: { 'Content-Type': event.contentType ?? 'text/event-stream' },
          }),
        );
      if (event.kind === 'data') controller.enqueue(encoder.encode(event.data));
      if (event.kind === 'done') {
        controller.close();
        cleanup();
      }
      if (event.kind === 'error') {
        const error = new Error(event.message);
        controller.error(error);
        reject(error);
        cleanup();
      }
    });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
      return;
    }
    desktop.request({ id, url, body: body ?? '', key });
  });
}
