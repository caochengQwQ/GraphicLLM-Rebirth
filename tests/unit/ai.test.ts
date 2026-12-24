import { describe, expect, it, vi } from 'vitest';
import { endpoint, generate, requestBody, sseEvents } from '../../src/services/ai';
import { SYSTEM_INSTRUCTIONS } from '../../src/core/context';
import { modelConfigured, type ModelContext } from '../../src/services/ai';
import type { ProviderSettings } from '../../src/core/types';

const settings: ProviderSettings = {
  protocol: 'responses',
  baseUrl: 'https://api.openai.com/v1',
  model: 'configured-model',
};
const plan = (): ModelContext => ({
  materials: '[BLOCK id=source type=text]\nEvidence',
  tail: '[TITLES]\nsource: The source\n\n[FOCUS]\n{"sourceId":"source","pageIndex":2}\n\n[QUESTION]\nWhat is in the figure?',
  upstreamImages: [],
  turnImages: ['data:image/png;base64,AQ=='],
});
const stream = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(new TextEncoder().encode(chunk)));
      controller.close();
    },
  });

describe('model protocol', () => {
  it('handles split SSE frames, CRLF, comments, UTF-8 and final data', async () => {
    const bytes = new TextEncoder().encode(': comment\r\ndata: {"delta":"中文"}\r\n\r\ndata: [DONE]\n\n');
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const byte of bytes) c.enqueue(new Uint8Array([byte]));
        c.close();
      },
    });
    const events = [];
    for await (const event of sseEvents(body)) events.push(event);
    expect(events).toEqual(['{"delta":"中文"}', '[DONE]']);
  });
  it('includes selected region images and branch identity in both supported protocols', () => {
    const responseBody = requestBody(settings, plan());
    expect(responseBody.model).toBe('configured-model');
    expect(responseBody).toMatchObject({ store: false, instructions: SYSTEM_INSTRUCTIONS });
    expect(JSON.stringify(responseBody)).toContain('input_image');
    expect(JSON.stringify(responseBody)).toContain('pageIndex');
    const chatBody = requestBody({ ...settings, protocol: 'chat' }, plan());
    expect(JSON.stringify(chatBody)).toContain('image_url');
    expect(chatBody.messages?.[0]).toEqual({ role: 'system', content: SYSTEM_INSTRUCTIONS });
  });
  it('permits HTTPS and local HTTP services while rejecting credentialed or unsafe URLs', () => {
    expect(endpoint(settings)).toBe('https://api.openai.com/v1/responses');
    expect(endpoint({ ...settings, baseUrl: 'http://localhost:11434/v1', protocol: 'chat' })).toBe(
      'http://localhost:11434/v1/chat/completions',
    );
    for (const baseUrl of [
      'file:///etc',
      'http://example.com',
      'https://key@example.com',
      'https://example.com?v=key',
    ])
      expect(() => endpoint({ ...settings, baseUrl })).toThrow();
  });
  it('explains an unreachable service and a dropped connection in Chinese', async () => {
    vi.stubGlobal('window', {});
    const dropped = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new TypeError('network error'));
      },
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(new Response(dropped)),
    );
    const ask = () => generate(settings, 'key', plan(), new AbortController().signal, () => {});
    await expect(ask()).rejects.toThrow('无法连接到服务地址');
    await expect(ask()).rejects.toThrow('连接已断开，回答不完整，可以重试。');
  });
  it('streams a completed response and rejects premature disconnections', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            stream([
              'data: {"type":"response.output_text.delta","delta":"Hello"}\n\n',
              'data: {"type":"response.completed"}\n\n',
            ]),
          ),
        )
        .mockResolvedValueOnce(
          new Response(stream(['data: {"type":"response.output_text.delta","delta":"Partial"}\n\n'])),
        ),
    );
    let output = '';
    await generate(
      settings,
      'test-only-key',
      plan(),
      new AbortController().signal,
      (delta) => (output += delta),
    );
    expect(output).toBe('Hello');
    await expect(
      generate(settings, 'test-only-key', plan(), new AbortController().signal, () => {}),
    ).rejects.toThrow(/中断/);
    vi.unstubAllGlobals();
  });
  it('surfaces remote failures', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 }),
        ),
    );
    await expect(
      generate(settings, 'invalid', plan(), new AbortController().signal, () => {}),
    ).rejects.toThrow('401');
    vi.unstubAllGlobals();
  });
});

it('requires an API key for remote models and accepts a named localhost model without a key', () => {
  expect(modelConfigured(settings, '')).toBe(false);
  expect(modelConfigured(settings, ' secret ')).toBe(true);
  expect(modelConfigured({ ...settings, baseUrl: ' http://localhost:11434/v1 ' }, '')).toBe(true);
  expect(modelConfigured({ ...settings, model: '  ' }, 'secret')).toBe(false);
  expect(modelConfigured({ ...settings, baseUrl: '  ' }, 'secret')).toBe(false);
});
