import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate, summarizeTurns, type ModelContext, type RequestStats } from '../../src/services/ai';
import type { ProviderSettings } from '../../src/core/types';

const settings = (protocol: ProviderSettings['protocol'], host: string = protocol): ProviderSettings => ({
  protocol,
  baseUrl: `https://${host}.wave2.test/v1`,
  model: 'test-model',
});
const context: ModelContext = {
  materials: '[BLOCK id=file type=file pages=300 embeddedText=true]\nPages: 300',
  tail: '[QUESTION]\nWhat does the figure show?',
  upstreamImages: [],
  turnImages: [],
};
const signal = () => new AbortController().signal;
const image = 'data:image/png;base64,AQ==';
const search = JSON.stringify({ source_id: 'file', query: 'figure' });
const readImage = JSON.stringify({ source_id: 'file', start_page: 2, end_page: 2, mode: 'image' });
const events = (...values: (object | '[DONE]')[]) =>
  new Response(
    values.map((value) => `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`).join(''),
  );
const answer = () =>
  events({ type: 'response.output_text.delta', delta: 'Answer' }, { type: 'response.completed' });
const chatDelta = (delta: object, finish_reason?: string) => ({ choices: [{ delta, finish_reason }] });
const outputCall = (id: string, name: string, args: string) => ({
  type: 'function_call',
  id: `item_${id}`,
  call_id: id,
  name,
  arguments: args,
  status: 'completed',
});

const fetchMock = vi.fn<typeof fetch>();
const request = (index: number) => JSON.parse(String(fetchMock.mock.calls[index][1]?.body));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Chat Completions tool rounds', () => {
  it('joins indexed fragments, runs at most four calls in parallel, and puts all images after all tool messages', async () => {
    fetchMock
      .mockResolvedValueOnce(
        events(
          chatDelta({
            reasoning_content: 'Use the file.',
            tool_calls: [
              { index: 2, id: 'third', function: { name: 'read_pages', arguments: readImage } },
              { index: 0, id: 'fi', function: { name: 'search_', arguments: search.slice(0, 15) } },
            ],
          }),
          chatDelta({
            tool_calls: [
              { index: 1, id: 'second', function: { name: 'read_pages', arguments: readImage } },
              { index: 0, id: 'rst', function: { name: 'source', arguments: search.slice(15) } },
              { index: 3, id: 'fourth', function: { name: 'search_source', arguments: search } },
              { index: 4, id: 'fifth', function: { name: 'read_pages', arguments: readImage } },
            ],
          }),
          chatDelta({}, 'tool_calls'),
          '[DONE]',
        ),
      )
      .mockResolvedValueOnce(
        events(
          chatDelta({ content: 'Answered' }, 'stop'),
          { choices: [], usage: { prompt_tokens: 400, prompt_cache_hit_tokens: 128 } },
          '[DONE]',
        ),
      );
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runTool = vi.fn<NonNullable<ModelContext['runTool']>>(async (name, args, status) => {
      status(name);
      await gate;
      return args === readImage ? { text: 'PDF figure', image } : { text: 'PDF passage' };
    });
    const stats = vi.fn<(x: RequestStats) => void>();
    const delta = vi.fn();
    const onToolStatus = vi.fn();
    const generation = generate(settings('chat'), 'key', { ...context, runTool }, signal(), delta, {
      onStats: stats,
      onToolStatus,
    });
    await vi.waitFor(() => expect(runTool).toHaveBeenCalledTimes(4));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onToolStatus).toHaveBeenLastCalledWith('search_source');
    release();
    await generation;
    expect(onToolStatus).toHaveBeenLastCalledWith(undefined);
    expect(delta).toHaveBeenCalledExactlyOnceWith('Answered');
    const next = request(1);
    expect(next.tools).toEqual(request(0).tools);
    const messages = next.messages.slice(3);
    expect(messages.map(({ role }: { role: string }) => role)).toEqual([
      'assistant',
      'tool',
      'tool',
      'tool',
      'tool',
      'tool',
      'user',
    ]);
    expect(messages[0]).toMatchObject({
      reasoning_content: 'Use the file.',
      tool_calls: [
        { id: 'first', type: 'function', function: { name: 'search_source', arguments: search } },
        ...['second', 'third'].map((id) => ({
          id,
          type: 'function',
          function: { name: 'read_pages', arguments: readImage },
        })),
        { id: 'fourth', type: 'function', function: { name: 'search_source', arguments: search } },
        { id: 'fifth', type: 'function', function: { name: 'read_pages', arguments: readImage } },
      ],
    });
    expect(messages.slice(1, 6).map(({ tool_call_id }: { tool_call_id: string }) => tool_call_id)).toEqual([
      'first',
      'second',
      'third',
      'fourth',
      'fifth',
    ]);
    expect(messages[5].content).toContain('four tool calls');
    expect(messages[6].content.filter(({ type }: { type: string }) => type === 'image_url')).toEqual([
      { type: 'image_url', image_url: { url: image } },
      { type: 'image_url', image_url: { url: image } },
    ]);
    expect(stats).toHaveBeenLastCalledWith({
      estimatedTokens: expect.any(Number),
      promptTokens: 400,
      cachedTokens: 128,
    });
  });
});

describe('stateless Responses tool rounds', () => {
  it.each(['items', 'completed', 'both'])(
    'replays complete output from %s including encrypted reasoning before tool results',
    async (source) => {
      const output = [
        {
          type: 'reasoning',
          id: 'reasoning_1',
          summary: [],
          encrypted_content: 'opaque',
          metadata: { preserve: true },
        },
        {
          type: 'message',
          id: 'message_1',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', annotations: [], text: 'I found a figure.' }],
        },
        outputCall('a', 'search_source', search),
        outputCall('b', 'read_pages', readImage),
      ];
      const terminal =
        source === 'items'
          ? {}
          : {
              output:
                source === 'completed'
                  ? output
                  : output.map((item) =>
                      item.type === 'reasoning' ? { ...item, encrypted_content: undefined } : item,
                    ),
            };
      fetchMock
        .mockResolvedValueOnce(
          events(
            ...(source !== 'completed'
              ? output
                  .map((item, output_index) => ({ type: 'response.output_item.done', item, output_index }))
                  .reverse()
              : []),
            { type: 'response.completed', response: terminal },
          ),
        )
        .mockResolvedValueOnce(
          events(
            {
              type: 'response.output_text.delta',
              delta: 'Final answer',
              ...(source === 'both' ? { usage: { prompt_tokens_details: { cached_tokens: 256 } } } : {}),
            },
            {
              type: 'response.completed',
              response: {
                usage: {
                  input_tokens: 500,
                  ...(source === 'both' ? {} : { input_tokens_details: { cached_tokens: 256 } }),
                },
              },
            },
          ),
        );
      const runTool = vi.fn(async (_name: string, args: string) =>
        args === readImage ? { text: 'image', image } : { text: 'passage' },
      );
      const stats = vi.fn<(x: RequestStats) => void>();
      await generate(settings('responses'), 'key', { ...context, runTool }, signal(), vi.fn(), {
        onStats: stats,
      });
      expect(request(0)).toMatchObject({ store: false, include: ['reasoning.encrypted_content'] });
      const next = request(1);
      expect(next).toMatchObject({ store: false, include: ['reasoning.encrypted_content'] });
      expect(next.input).toEqual([
        ...request(0).input,
        ...output,
        { type: 'function_call_output', call_id: 'a', output: 'passage' },
        {
          type: 'function_call_output',
          call_id: 'b',
          output: [
            { type: 'input_text', text: 'image' },
            { type: 'input_image', image_url: image, detail: 'auto' },
          ],
        },
      ]);
      expect(stats).toHaveBeenLastCalledWith({
        estimatedTokens: expect.any(Number),
        promptTokens: 500,
        cachedTokens: 256,
      });
    },
  );

  it('logs a rejected include option and retries without it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Unknown parameter: include' } }), { status: 400 }),
      )
      .mockResolvedValueOnce(answer());
    await generate(settings('responses', 'no-include'), 'key', context, signal(), vi.fn());
    expect(warn).toHaveBeenCalledTimes(1);
    expect(request(0).include).toEqual(['reasoning.encrypted_content']);
    expect(request(1)).toEqual(
      Object.fromEntries(Object.entries(request(0)).filter(([key]) => key !== 'include')),
    );
  });
});

it.each(['chat', 'responses'] as const)(
  'ends %s tool execution after 20 rounds with a tool_choice none request',
  async (protocol) => {
    const runTool = vi.fn(async () => ({ text: 'evidence' }));
    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.tool_choice === 'none')
        return protocol === 'chat' ? events(chatDelta({ content: 'Final' }, 'stop')) : answer();
      const id = `call-${fetchMock.mock.calls.length}`;
      return protocol === 'chat'
        ? events(
            chatDelta(
              { tool_calls: [{ index: 0, id, function: { name: 'search_source', arguments: search } }] },
              'tool_calls',
            ),
          )
        : events({
            type: 'response.completed',
            response: { output: [outputCall(id, 'search_source', search)] },
          });
    });
    await generate(settings(protocol), 'key', { ...context, runTool }, signal(), vi.fn());
    expect(runTool).toHaveBeenCalledTimes(20);
    expect(fetchMock).toHaveBeenCalledTimes(21);
    expect(request(19)).not.toHaveProperty('tool_choice');
    const final = request(20);
    expect(final).toMatchObject({ tool_choice: 'none', tools: request(0).tools });
    const items = (final.input ?? final.messages) as { role?: string; type?: string }[];
    expect(items.filter((item) => item.role === 'tool' || item.type === 'function_call_output')).toHaveLength(
      20,
    );
  },
);

it('retries a tool rejection once with local evidence and remembers the base URL and model', async () => {
  const provider = settings('responses', 'tool-incompatible');
  const local = { ...context, tail: 'Selected passage, neighboring pages and BM25 snippets' };
  const withoutTools = vi.fn(async () => local);
  fetchMock
    .mockResolvedValueOnce(new Response('Function tools unsupported', { status: 400 }))
    .mockImplementation(async () => answer());
  for (const config of [provider, { ...provider, baseUrl: `${provider.baseUrl}/` }])
    await generate(config, 'key', { ...context, withoutTools }, signal(), vi.fn());
  await generate(
    { ...provider, model: 'other-model' },
    'key',
    { ...context, withoutTools },
    signal(),
    vi.fn(),
  );
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(withoutTools).toHaveBeenCalledTimes(2);
  expect(request(0).tools).toHaveLength(2);
  expect(request(1)).not.toHaveProperty('tools');
  expect(request(2)).toEqual(request(1));
  expect(JSON.stringify(request(1))).toContain(local.tail);
  expect(request(3).tools).toHaveLength(2);
});

it.each(['chat', 'responses'] as const)(
  '%s 拒绝图片后保留工具，按服务与模型缓存纯文本回落',
  async (protocol) => {
    const config = settings(protocol, `text-only-${protocol}`);
    const withoutImages = vi.fn(async () => ({ ...context, tail: '选区和整页文本' }));
    const input = { ...context, upstreamImages: [image], turnImages: [image], withoutImages };
    const rejection = protocol === 'chat' ? 'Unsupported image_url' : 'unknown variant input_image';
    fetchMock
      .mockResolvedValueOnce(new Response(rejection, { status: protocol === 'chat' ? 400 : 422 }))
      .mockImplementation(async () => answer());
    for (const provider of [
      config,
      { ...config, baseUrl: `${config.baseUrl}/` },
      { ...config, model: '另一个模型' },
    ])
      await generate(provider, 'key', input, signal(), vi.fn());
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(withoutImages).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(request(0))).toContain(image);
    expect(request(1).tools).toHaveLength(2);
    expect(JSON.stringify(request(1))).not.toContain('image_url');
    expect(JSON.stringify(request(1))).toContain('选区和整页文本');
    expect(request(2)).toEqual(request(1));
    expect(JSON.stringify(request(3))).toContain(image);
  },
);

it.each([true, false])('图片和工具依次被拒绝时保留先前的回落状态，图片优先拒绝为 %s', async (imagesFirst) => {
  const config = settings('responses', `both-${imagesFirst}`);
  const imageError = new Response('Model does not support images', { status: 400 });
  const toolError = new Response('Function tools unsupported', { status: 422 });
  fetchMock
    .mockResolvedValueOnce(imagesFirst ? imageError : toolError)
    .mockResolvedValueOnce(imagesFirst ? toolError : imageError)
    .mockImplementation(async () => answer());
  const input = { ...context, turnImages: [image] };
  await generate(config, 'key', input, signal(), vi.fn());
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(!!request(1).tools).toBe(imagesFirst);
  expect(JSON.stringify(request(1)).includes(image)).toBe(!imagesFirst);
  expect(request(2)).not.toHaveProperty('tools');
  expect(JSON.stringify(request(2))).not.toContain(image);
});

it('只有 PDF 工具返回的图片被拒绝时也能回落，保留文本工具', async () => {
  const config = settings('responses', 'tool-image');
  const call = () =>
    events({
      type: 'response.completed',
      response: { output: [outputCall('read', 'read_pages', readImage)] },
    });
  fetchMock
    .mockResolvedValueOnce(call())
    .mockResolvedValueOnce(new Response('Vision not supported', { status: 422 }))
    .mockResolvedValueOnce(call())
    .mockResolvedValueOnce(answer());
  const input = {
    ...context,
    runTool: async () => ({ text: '截图', image }),
    withoutImages: async () => ({ ...context, runTool: async () => ({ text: '页面文本' }) }),
  };
  await generate(config, 'key', input, signal(), vi.fn());
  expect(JSON.stringify(request(1))).toContain(image);
  expect(request(3).tools).toHaveLength(2);
  expect(JSON.stringify(request(3))).not.toContain(image);
  expect(JSON.stringify(request(3))).toContain('页面文本');
});

it('纯文本重试仍被拒绝时直接返回错误，不再禁用工具', async () => {
  fetchMock.mockImplementation(async () => new Response('Unsupported input_image', { status: 400 }));
  const config = settings('responses', 'repeated-image-error');
  await expect(
    generate(config, 'key', { ...context, turnImages: [image] }, signal(), vi.fn()),
  ).rejects.toThrow('400');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('sends the hashed cache key only with a first material block on an OpenAI host or preset', async () => {
  const planned = { ...context, workspaceId: 'work', firstLayer2BlockId: 'file' };
  const expected = createHash('sha256').update('work:file').digest('hex').slice(0, 32);
  const origin = { ...settings('responses'), baseUrl: 'https://api.openai.com/v1' };
  fetchMock.mockImplementation(async () => answer());
  const choices = [
    origin,
    { ...settings('responses'), preset: 'openai' as const },
    { ...origin, baseUrl: 'https://api.openai.com.other.test/v1' },
  ];
  for (const config of choices) await generate(config, 'key', planned, signal(), vi.fn());
  await generate(origin, 'key', { ...planned, firstLayer2BlockId: undefined }, signal(), vi.fn());
  expect(request(0).prompt_cache_key).toBe(expected);
  expect(request(1).prompt_cache_key).toBe(expected);
  expect(request(2)).not.toHaveProperty('prompt_cache_key');
  expect(request(3)).not.toHaveProperty('prompt_cache_key');
});

it('requests a structured turn summary from the configured model at temperature zero', async () => {
  fetchMock.mockResolvedValueOnce(answer());
  await summarizeTurns(settings('responses'), 'key', 'Older question and answer', signal());
  expect(request(0)).toMatchObject({ model: 'test-model', temperature: 0, store: false });
  expect(request(0)).not.toHaveProperty('tools');
  const input = request(0).input;
  expect(input[0].content[0].text).toBe('Older question and answer');
  expect(input[1].content[0].text).toContain('[背景与定义]\n[已确立结论]\n[关键数据/公式]\n[未决问题]');
});

function pendingStream() {
  let write = (_text: string) => {};
  let active: AbortSignal | undefined | null;
  fetchMock.mockImplementation(async (_url, init) => {
    active = init?.signal;
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          active?.addEventListener('abort', () => controller.error(active?.reason), { once: true });
          write = (text) => controller.enqueue(new TextEncoder().encode(text));
        },
      }),
    );
  });
  return { write: (text: string) => write(text), aborted: () => active?.aborted };
}

it('arms the 90-second watchdog only after the first SSE chunk and resets it on every chunk', async () => {
  vi.useFakeTimers();
  const stream = pendingStream();
  const error = generate(settings('responses'), 'key', context, signal(), vi.fn()).catch(
    (error: Error) => error,
  );
  await vi.advanceTimersByTimeAsync(120_000);
  expect(stream.aborted()).toBe(false);
  stream.write(': keepalive\n');
  await vi.advanceTimersByTimeAsync(89_999);
  expect(stream.aborted()).toBe(false);
  stream.write('\n');
  await vi.advanceTimersByTimeAsync(89_999);
  expect(stream.aborted()).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await error).toMatchObject({ name: 'TimeoutError', message: expect.stringContaining('90 秒') });
});

it('limits pre-first-chunk waiting to 900 seconds when the first chunk never arrives', async () => {
  vi.useFakeTimers();
  const stream = pendingStream();
  const error = generate(settings('responses'), 'key', context, signal(), vi.fn()).catch(
    (error: Error) => error,
  );
  await vi.advanceTimersByTimeAsync(899_999);
  expect(stream.aborted()).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await error).toMatchObject({ name: 'TimeoutError', message: expect.stringContaining('900 秒') });
});

it('keeps an active stream alive past 900 seconds once chunks arrive regularly', async () => {
  vi.useFakeTimers();
  const stream = pendingStream();
  let answer = '';
  const done = generate(settings('responses'), 'key', context, signal(), (delta) => {
    answer += delta;
  });
  await vi.advanceTimersByTimeAsync(500);
  for (let i = 0; i < 16; i++) {
    stream.write(': keepalive\n');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(stream.aborted()).toBe(false);
  }
  stream.write(
    'data: ' +
      JSON.stringify({ type: 'response.output_text.delta', delta: 'Long active answer' }) +
      '\n\n' +
      'data: ' +
      JSON.stringify({ type: 'response.completed', response: { output: [] } }) +
      '\n\n',
  );
  await done;
  expect(answer).toBe('Long active answer');
});

it('discards preamble text from intermediate tool-call rounds and keeps only the final answer', async () => {
  let call = 0;
  fetchMock.mockImplementation(async () => {
    call++;
    if (call === 1) {
      return events(
        chatDelta({ content: '我先查一下文档…' }),
        chatDelta(
          {
            tool_calls: [
              {
                index: 0,
                id: 'call_1',
                function: { name: 'search_source', arguments: '{"source_id":"doc","query":"x"}' },
              },
            ],
          },
          'tool_calls',
        ),
        '[DONE]',
      );
    }
    return events(chatDelta({ content: '最终正文回答。' }, 'stop'), '[DONE]');
  });
  let answer = '';
  const reset = vi.fn(() => {
    answer = '';
  });
  await generate(
    settings('chat'),
    'key',
    { ...context, runTool: async () => ({ text: 'hit' }) },
    signal(),
    (delta) => {
      answer += delta;
    },
    { onResetAnswer: reset },
  );
  expect(reset).toHaveBeenCalledTimes(1);
  expect(answer).toBe('最终正文回答。');
});
