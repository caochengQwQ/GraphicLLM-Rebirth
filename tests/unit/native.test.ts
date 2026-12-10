import { beforeEach, describe, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => ({
  listeners: new Map<string, (event: Record<string, unknown>) => void>(),
  requestModel: vi.fn(),
  cancelModel: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({
    requestModel: native.requestModel,
    cancelModel: native.cancelModel,
    addListener: async (_: string, callback: (event: Record<string, unknown>) => void) => {
      native.listeners.set('stream', callback);
      return { remove: native.remove };
    },
  }),
}));
import { nativeModelFetch } from '../../src/services/native';
const emit = (event: Record<string, unknown>) =>
  native.listeners.get('stream')?.({ id: native.requestModel.mock.calls.at(-1)?.[0].id, ...event });

beforeEach(() => {
  vi.clearAllMocks();
  native.listeners.clear();
  native.requestModel.mockResolvedValue(undefined);
  native.cancelModel.mockResolvedValue(undefined);
});
describe('iPad native streaming adapter', () => {
  it('preserves UTF-8 across native chunk boundaries and releases the listener', async () => {
    const request = nativeModelFetch(
      'https://model.test/v1/responses',
      '{}',
      'test',
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(native.requestModel).toHaveBeenCalled());
    emit({ kind: 'headers', status: 200, contentType: 'text/event-stream' });
    const response = await request;
    const bytes = new TextEncoder().encode('data: 中文\n\n');
    emit({ kind: 'data', base64: Buffer.from(bytes.slice(0, 7)).toString('base64') });
    emit({ kind: 'data', base64: Buffer.from(bytes.slice(7)).toString('base64') });
    emit({ kind: 'done' });
    expect(await response.text()).toBe('data: 中文\n\n');
    expect(native.remove).toHaveBeenCalledOnce();
  });
  it('preserves error status and JSON body', async () => {
    const request = nativeModelFetch(
      'https://model.test/v1/responses',
      '{}',
      '',
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(native.requestModel).toHaveBeenCalled());
    emit({ kind: 'headers', status: 401, contentType: 'application/json' });
    emit({ kind: 'data', base64: btoa('{"error":"unauthorized"}') });
    emit({ kind: 'done' });
    const response = await request;
    expect(response.ok).toBe(false);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
  });
  it('cancels before headers and rejects without hanging', async () => {
    const abort = new AbortController();
    const request = nativeModelFetch('https://model.test/v1/responses', '{}', '', abort.signal);
    await vi.waitFor(() => expect(native.requestModel).toHaveBeenCalled());
    abort.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(native.cancelModel).toHaveBeenCalledOnce();
    expect(native.remove).toHaveBeenCalledOnce();
  });
  it('cancels an active response stream and ignores late chunks', async () => {
    const abort = new AbortController();
    const request = nativeModelFetch('https://model.test/v1/responses', '{}', '', abort.signal);
    await vi.waitFor(() => expect(native.requestModel).toHaveBeenCalled());
    emit({ kind: 'headers', status: 200 });
    const response = await request;
    abort.abort();
    emit({ kind: 'data', base64: btoa('late') });
    await expect(response.text()).rejects.toMatchObject({ name: 'AbortError' });
    expect(native.remove).toHaveBeenCalledOnce();
  });
});
