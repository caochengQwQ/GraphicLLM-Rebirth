import { describe, expect, it, vi } from 'vitest';
import { endpoint, generate, requestBody, sseEvents } from '../../src/services/ai';
import { buildContext, createQuestion } from '../../src/core/graph';
import { initialWorkspace } from '../../src/core/seed';
import type { ProviderSettings } from '../../src/core/types';

const settings: ProviderSettings = {
  mode: 'remote',
  protocol: 'responses',
  baseUrl: 'https://api.openai.com/v1',
  model: 'configured-model',
};
function plan() {
  const canvas = initialWorkspace().canvases[0];
  const result = createQuestion(
    canvas,
    [
      {
        sourceId: canvas.nodes[0].id,
        selection: { kind: 'rect', quote: '', pageIndex: 2, image: 'data:image/png;base64,AQ==' },
      },
    ],
    { x: 1, y: 1 },
  );
  return buildContext(result.canvas, result.node.id);
}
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
    const responseBody = requestBody(settings, plan(), 'What is in the figure?');
    expect(responseBody.model).toBe('configured-model');
    expect(responseBody.store).toBe(false);
    expect(JSON.stringify(responseBody)).toContain('input_image');
    expect(JSON.stringify(responseBody)).toContain('page 3');
    const chatBody = requestBody({ ...settings, protocol: 'chat' }, plan(), 'Compare');
    expect(JSON.stringify(chatBody)).toContain('image_url');
    expect(JSON.stringify(chatBody)).toContain('sharedBackground');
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
      'Q',
      new AbortController().signal,
      (delta) => (output += delta),
    );
    expect(output).toBe('Hello');
    await expect(generate(settings, '', plan(), 'Q', new AbortController().signal, () => {})).rejects.toThrow(
      /中断/,
    );
    vi.unstubAllGlobals();
  });
  it('surfaces remote failures instead of silently switching to a demo answer', async () => {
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
      generate(settings, 'invalid', plan(), 'Q', new AbortController().signal, () => {}),
    ).rejects.toThrow('401');
    vi.unstubAllGlobals();
  });
});
