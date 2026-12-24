import { SYSTEM_INSTRUCTIONS } from '../core/context';
import { estimateTokens, SUMMARY_HEADINGS } from '../core/compression';
import { MODEL_REQUIRED, type ProviderSettings } from '../core/types';
import { hashText } from './assets';
import {
  chatPdfTools,
  pdfToolError,
  responsesPdfTools,
  type PdfToolResult,
  type PdfToolRunner,
} from './pdfTools';
import { modelFetch } from './transport';

function parseAddress(baseUrl: string) {
  const value = baseUrl.trim();
  return URL.canParse(value) ? new URL(value) : null;
}
export function isLocalhost(baseUrl: string) {
  const url = parseAddress(baseUrl);
  return url !== null && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function modelConfigured({ baseUrl, model }: ProviderSettings, apiKey: string) {
  return Boolean(baseUrl.trim() && model.trim() && (isLocalhost(baseUrl) || apiKey.trim()));
}

export function modelsEndpointAddress(baseUrl: string): { url: string } | { error: string } {
  const url = parseAddress(baseUrl);
  if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalhost(baseUrl))))
    return { error: '服务地址需要使用 HTTPS；本机服务可以使用 HTTP。' };
  if (url.username || url.password || url.search || url.hash)
    return { error: '请填写不含凭据、查询参数或片段的服务地址。' };
  return { url: url.href.replace(/\/$/, '') + '/models' };
}

export function endpointAddress(settings: ProviderSettings): { url: string } | { error: string } {
  const url = parseAddress(settings.baseUrl);
  if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalhost(settings.baseUrl))))
    return { error: '服务地址需要使用 HTTPS；本机服务可以使用 HTTP。' };
  if (url.username || url.password || url.search || url.hash)
    return { error: '请填写不含凭据、查询参数或片段的服务地址。' };
  return {
    url:
      url.href.replace(/\/$/, '') + (settings.protocol === 'responses' ? '/responses' : '/chat/completions'),
  };
}

export function endpoint(settings: ProviderSettings): string {
  const address = endpointAddress(settings);
  if ('error' in address) throw new Error(address.error);
  return address.url;
}

export interface ModelContext {
  materials: string;
  tail: string;
  upstreamImages: string[];
  turnImages: string[];
  workspaceId?: string;
  firstLayer2BlockId?: string;
  runTool?: PdfToolRunner;
  withoutTools?: () => Promise<ModelContext>;
  withoutImages?: () => Promise<ModelContext>;
}

export interface RequestStats {
  estimatedTokens: number;
  promptTokens?: number;
  cachedTokens?: number;
}

const openAIAddress = (settings: ProviderSettings) =>
  settings.preset === 'openai' || parseAddress(settings.baseUrl)?.hostname === 'api.openai.com';

export async function promptCacheKey(
  settings: ProviderSettings,
  { workspaceId, firstLayer2BlockId }: ModelContext,
) {
  if (openAIAddress(settings) && workspaceId && firstLayer2BlockId)
    return (await hashText(`${workspaceId}:${firstLayer2BlockId}`)).slice(0, 32);
}

function contentParts(protocol: ProviderSettings['protocol'], text: string, images: string[]): WireItem[] {
  return protocol === 'responses'
    ? [
        { type: 'input_text', text },
        ...images.map((image_url) => ({ type: 'input_image', image_url, detail: 'auto' })),
      ]
    : [{ type: 'text', text }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))];
}

type WireItem = Record<string, unknown>;
interface WireRequest {
  tools?: typeof chatPdfTools | typeof responsesPdfTools;
  tool_choice?: 'none';
  model: string;
  stream: true;
  store?: false;
  include?: string[];
  instructions?: string;
  temperature?: 0;
  prompt_cache_key?: string;
  stream_options?: { include_usage: true };
  input?: WireItem[];
  messages?: WireItem[];
}

export function requestBody(
  settings: ProviderSettings,
  context: ModelContext,
  {
    tools = true,
    include = true,
    cacheKey,
    temperature,
  }: { tools?: boolean; include?: boolean; cacheKey?: string; temperature?: 0 } = {},
): WireRequest {
  const { protocol } = settings;
  const input = [
    ...(context.materials || context.upstreamImages.length
      ? [{ role: 'user', content: contentParts(protocol, context.materials, context.upstreamImages) }]
      : []),
    { role: 'user', content: contentParts(protocol, context.tail, context.turnImages) },
  ];
  const common = {
    model: settings.model.trim(),
    stream: true as const,
    ...(cacheKey ? { prompt_cache_key: cacheKey } : {}),
    ...(temperature === undefined ? {} : { temperature }),
  };
  return protocol === 'responses'
    ? {
        ...(tools ? { tools: responsesPdfTools } : {}),
        ...common,
        store: false,
        ...(include ? { include: ['reasoning.encrypted_content'] } : {}),
        instructions: SYSTEM_INSTRUCTIONS,
        input,
      }
    : {
        ...(tools ? { tools: chatPdfTools } : {}),
        ...common,
        ...(openAIAddress(settings) ||
        settings.preset === 'deepseek' ||
        parseAddress(settings.baseUrl)?.hostname === 'api.deepseek.com'
          ? { stream_options: { include_usage: true } }
          : {}),
        messages: [{ role: 'system', content: SYSTEM_INSTRUCTIONS }, ...input],
      };
}

/** Parse across arbitrary transport chunks, including CRLF and multiple data lines. */
export async function* sseEvents(
  body: ReadableStream<Uint8Array>,
  onChunk?: () => void,
): AsyncGenerator<string> {
  const reader = body.getReader(),
    decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read().catch((error: unknown) => {
        // 浏览器用 TypeError 表示连接中途断开，取消和超时则是 DOMException。
        throw error instanceof TypeError ? new Error('连接已断开，回答不完整，可以重试。') : error;
      });
      if (value) onChunk?.();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n');
        if (data) yield data;
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const data = buffer
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (data) yield data;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

class ModelHttpError extends Error {
  readonly serviceMessage: string;

  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    let message: string | undefined;
    try {
      message = JSON.parse(detail)?.error?.message;
    } catch {
      /* Plain-text errors are supported. */
    }
    super(`服务返回 ${status}：${message ?? detail.slice(0, 240)}`);
    this.serviceMessage = message ?? detail;
  }
}

interface FunctionCall {
  id: string;
  name: string;
  args: string;
}

interface OutputItem extends WireItem {
  type: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: { type: string; text?: string; refusal?: string }[];
}

interface Usage {
  prompt_tokens?: number;
  input_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  input_tokens_details?: { cached_tokens?: number };
  prompt_cache_hit_tokens?: number;
}

interface StreamEvent {
  type?: string;
  message?: string;
  error?: { message?: string };
  delta?: string;
  item?: OutputItem;
  output_index?: number;
  response?: { error?: { message?: string }; output?: OutputItem[]; usage?: Usage };
  usage?: Usage;
  choices?: {
    delta?: {
      content?: string;
      reasoning_content?: string;
      tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason?: string;
  }[];
}

async function readRound(
  body: ReadableStream<Uint8Array>,
  onDelta: (delta: string) => void,
  onChunk: () => void,
) {
  let text = '';
  let reasoning = '';
  let completed = false;
  let promptTokens: number | undefined;
  let cachedTokens: number | undefined;
  const chatCalls = new Map<number, FunctionCall>();
  const items = new Map<number, OutputItem>();
  const append = (delta?: string) => {
    if (typeof delta !== 'string' || !delta) return;
    text += delta;
    onDelta(delta);
  };

  for await (const data of sseEvents(body, onChunk)) {
    if (data === '[DONE]') {
      completed = true;
      break;
    }
    const event = JSON.parse(data) as StreamEvent;
    if (event.error || event.type === 'response.failed' || event.type === 'error')
      throw new Error(
        event.error?.message ?? event.response?.error?.message ?? event.message ?? '生成失败。',
      );
    if (event.type === 'response.incomplete') throw new Error('服务未完成回答，请检查模型输出限制后重试。');
    const usage = event.response?.usage ?? event.usage;
    promptTokens = usage?.prompt_tokens ?? usage?.input_tokens ?? promptTokens;
    cachedTokens =
      usage?.prompt_tokens_details?.cached_tokens ??
      usage?.prompt_cache_hit_tokens ??
      usage?.input_tokens_details?.cached_tokens ??
      cachedTokens;
    if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta')
      append(event.delta);
    if (event.type === 'response.output_item.done' && event.item && event.output_index !== undefined)
      items.set(event.output_index, event.item);
    if (event.type === 'response.completed') {
      event.response?.output?.forEach((item, index) => {
        const streamed = items.get(index);
        const preserveReasoning =
          item.type === 'reasoning' &&
          streamed?.type === 'reasoning' &&
          item.id === streamed.id &&
          typeof streamed.encrypted_content === 'string' &&
          !item.encrypted_content;
        items.set(index, preserveReasoning ? streamed : item);
      });
      completed = true;
      break;
    }
    const choice = event.choices?.[0];
    append(choice?.delta?.content);
    reasoning += choice?.delta?.reasoning_content ?? '';
    for (const fragment of choice?.delta?.tool_calls ?? []) {
      const call = chatCalls.get(fragment.index) ?? { id: '', name: '', args: '' };
      if (fragment.id && fragment.id !== call.id) call.id += fragment.id;
      call.name += fragment.function?.name ?? '';
      call.args += fragment.function?.arguments ?? '';
      chatCalls.set(fragment.index, call);
    }
    if (choice?.finish_reason === 'stop' || choice?.finish_reason === 'tool_calls') completed = true;
    if (choice?.finish_reason === 'length' || choice?.finish_reason === 'content_filter')
      throw new Error('回答被服务截断，可以调整模型设置后重试。');
  }
  if (!completed) throw new Error('连接在回答完成前中断，已保留收到的内容。');
  const inOrder = <T>(entries: Map<number, T>) =>
    [...entries].sort(([a], [b]) => a - b).map(([, item]) => item);
  const output = inOrder(items);
  if (!text) {
    append(
      output
        .filter(({ type }) => type === 'message')
        .flatMap(({ content }) => content ?? [])
        .map(({ text, refusal }) => text ?? refusal ?? '')
        .join(''),
    );
  }
  const calls = [
    ...inOrder(chatCalls),
    ...output
      .filter(({ type }) => type === 'function_call')
      .map((item) => ({
        id: item.call_id ?? '',
        name: item.name ?? '',
        args: item.arguments ?? '',
      })),
  ];
  if (calls.some(({ id, name }) => !id || !name)) throw new Error('模型返回了无效的工具调用。');
  return { text, reasoning, output, calls, promptTokens, cachedTokens };
}

const FIRST_CHUNK_TIMEOUT = 900_000;
const IDLE_TIMEOUT = 90_000;
const MAX_TOOL_ROUNDS = 20;
const MAX_PARALLEL_CALLS = 4;
const noTools = new Set<string>();
const noImages = new Set<string>();
const noInclude = new Set<string>();
const unsupportedImages = (detail: string) =>
  /image_url|input_image|\bvision\b|multimodal|does not support image|image.*(?:not supported|unsupported)|unsupported.*image|unknown variant.*image|\bexpected\b.*\btext\b/i.test(
    detail,
  );
const unsupportedInclude = (detail: string) =>
  /\binclude\b|reasoning\.encrypted_content/i.test(detail) &&
  /unknown|unsupported|not supported|does not support|invalid|unexpected|unrecogni[sz]ed|extra|not (allowed|permitted)/i.test(
    detail,
  );

async function requestRound(
  address: string,
  request: WireRequest,
  apiKey: string,
  signal: AbortSignal,
  onDelta: (delta: string) => void,
) {
  signal.throwIfAborted();
  const body = JSON.stringify(request);
  if (new TextEncoder().encode(body).byteLength > 24 * 1024 * 1024)
    throw new Error('当前上下文超过 24 MB，请缩小来源范围后重试。');
  const roundAbort = new AbortController();
  let firstChunkTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(
    () => roundAbort.abort(new DOMException('等待模型响应超时（900 秒）。', 'TimeoutError')),
    FIRST_CHUNK_TIMEOUT,
  );
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await modelFetch(
      address,
      body,
      apiKey,
      AbortSignal.any([signal, roundAbort.signal]),
    ).catch((error: unknown) => {
      throw friendlyNetworkError(error);
    });
    if (!response.ok) throw new ModelHttpError(response.status, await response.text());
    if (!response.body) throw new Error('服务没有返回响应流。');
    return await readRound(response.body, onDelta, () => {
      clearTimeout(firstChunkTimer);
      firstChunkTimer = undefined;
      clearTimeout(watchdog);
      watchdog = setTimeout(
        () => roundAbort.abort(new DOMException('模型输出已空闲超过 90 秒，连接已中断。', 'TimeoutError')),
        IDLE_TIMEOUT,
      );
    });
  } finally {
    clearTimeout(firstChunkTimer);
    clearTimeout(watchdog);
  }
}

async function executeCalls(
  calls: FunctionCall[],
  runTool: PdfToolRunner | undefined,
  onToolStatus?: (status?: string) => void,
) {
  const active: (string | undefined)[] = [];
  const update = (index: number, status?: string) => {
    active[index] = status;
    onToolStatus?.(active.find(Boolean));
  };
  return Promise.all(
    calls.map(async ({ name, args }, index) => {
      if (index >= MAX_PARALLEL_CALLS) return pdfToolError('At most four tool calls are allowed per round.');
      if (!runTool) return pdfToolError('This question has no inherited files.');
      try {
        return await runTool(name, args, (status) => update(index, status));
      } catch (error) {
        return pdfToolError((error as Error).message);
      } finally {
        if (active[index]) update(index);
      }
    }),
  );
}

function appendToolRound(
  body: WireRequest,
  round: Awaited<ReturnType<typeof readRound>>,
  results: PdfToolResult[],
) {
  const { calls, output, text, reasoning } = round;
  if (body.input) {
    body.input.push(
      ...output,
      ...calls.map(({ id }, index) => ({
        type: 'function_call_output',
        call_id: id,
        output: results[index].image
          ? contentParts('responses', results[index].text, [results[index].image])
          : results[index].text,
      })),
    );
  } else if (body.messages) {
    body.messages.push(
      {
        role: 'assistant',
        content: text || null,
        ...(reasoning ? { reasoning_content: reasoning } : {}),
        tool_calls: calls.map(({ id, name, args }) => ({
          id,
          type: 'function',
          function: { name, arguments: args },
        })),
      },
      ...calls.map(({ id }, index) => ({ role: 'tool', tool_call_id: id, content: results[index].text })),
    );
    const images = results.flatMap(({ image, text }, index) =>
      image ? contentParts('chat', `Tool result ${calls[index].id}: ${text}`, [image]) : [],
    );
    if (images.length) body.messages.push({ role: 'user', content: images });
  }
}

interface GenerationOptions {
  onToolStatus?: (status?: string) => void;
  onStats?: (stats: RequestStats) => void;
  onResetAnswer?: () => void;
}

export function generate(
  settings: ProviderSettings,
  apiKey: string,
  context: ModelContext,
  signal: AbortSignal,
  onDelta: (delta: string) => void,
  options: GenerationOptions = {},
) {
  return complete(settings, apiKey, context, signal, onDelta, options);
}

async function complete(
  settings: ProviderSettings,
  apiKey: string,
  context: ModelContext,
  signal: AbortSignal,
  onDelta: (delta: string) => void,
  {
    onToolStatus,
    onStats,
    onResetAnswer,
    tools = true,
    temperature,
  }: GenerationOptions & { tools?: boolean; temperature?: 0 },
) {
  if (!modelConfigured(settings, apiKey)) throw new Error(MODEL_REQUIRED);
  const address = endpoint(settings);
  const providerModel = JSON.stringify([
    parseAddress(settings.baseUrl)?.href.replace(/\/$/, ''),
    settings.model.trim(),
  ]);
  const includeKey = JSON.stringify([address, settings.model.trim()]);
  let activeContext = context;
  let allowTools = tools && !noTools.has(providerModel);
  let allowImages = !noImages.has(providerModel);
  let hasImages = false;
  const build = async () => {
    if (!allowTools && activeContext.withoutTools) activeContext = await activeContext.withoutTools();
    if (!allowImages) {
      activeContext = activeContext.withoutImages
        ? await activeContext.withoutImages()
        : { ...activeContext, upstreamImages: [], turnImages: [] };
    }
    hasImages = activeContext.upstreamImages.length > 0 || activeContext.turnImages.length > 0;
    return requestBody(settings, activeContext, {
      tools: allowTools,
      include: !noInclude.has(includeKey),
      cacheKey: await promptCacheKey(settings, activeContext),
      temperature,
    });
  };
  let body = await build();
  let rounds = 0;
  while (true) {
    let round;
    try {
      round = await requestRound(address, body, apiKey.trim(), signal, onDelta);
    } catch (error) {
      if (!(error instanceof ModelHttpError)) throw error;
      if (body.include && error.status === 400 && unsupportedInclude(error.detail)) {
        console.warn('The model endpoint rejected the Responses include parameter. Retrying without it.');
        noInclude.add(includeKey);
        delete body.include;
        continue;
      }
      if (![400, 422].includes(error.status)) throw error;
      if (unsupportedImages(error.detail)) {
        if (!allowImages || !hasImages) throw error;
        noImages.add(providerModel);
        allowImages = false;
      } else if (allowTools && /tool|function|unsupported/i.test(error.detail)) {
        noTools.add(providerModel);
        allowTools = false;
      } else throw error;
      body = await build();
      continue;
    }
    if (onStats) {
      const { promptTokens, cachedTokens } = round;
      const text = JSON.stringify(body, (key, value) =>
        ['image_url', 'encrypted_content'].includes(key) ? undefined : value,
      );
      onStats({
        estimatedTokens: Math.ceil(estimateTokens(text, body.input?.length ?? body.messages?.length)),
        promptTokens,
        cachedTokens,
      });
    }
    if (!round.calls.length || !allowTools || body.tool_choice === 'none') {
      if (!round.text) throw new Error('服务没有返回文本，请检查模型与接口类型。');
      return;
    }
    if (round.text) onResetAnswer?.();
    const results = await executeCalls(round.calls, activeContext.runTool, onToolStatus);
    signal.throwIfAborted();
    hasImages ||= results.some((result) => result.image);
    appendToolRound(body, round, results);
    rounds++;
    if (rounds === MAX_TOOL_ROUNDS) body.tool_choice = 'none';
  }
}

export function parseModelList(payload: unknown): string[] {
  const items = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? Array.isArray((payload as { data?: unknown }).data)
        ? (payload as { data: unknown[] }).data
        : Array.isArray((payload as { models?: unknown }).models)
          ? (payload as { models: unknown[] }).models
          : []
      : [];
  const names = new Set<string>();
  for (const item of items) {
    if (typeof item === 'string' && item.trim()) names.add(item.trim());
    else if (item && typeof item === 'object') {
      const id = (item as { id?: unknown; name?: unknown }).id ?? (item as { name?: unknown }).name;
      if (typeof id === 'string' && id.trim()) names.add(id.trim());
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

function friendlyNetworkError(error: unknown): Error {
  if (error instanceof Error && /^(failed to fetch|load failed|networkerror)/i.test(error.message.trim())) {
    return new Error('无法连接到服务地址，请检查网络、服务地址或跨域（CORS）设置。');
  }
  return error instanceof Error ? error : new Error(String(error));
}

export async function fetchAvailableModels(
  settings: ProviderSettings,
  apiKey: string,
  signal: AbortSignal,
): Promise<string[]> {
  if (!settings.baseUrl.trim()) throw new Error('请先填写服务地址。');
  if (!isLocalhost(settings.baseUrl) && !apiKey.trim()) throw new Error('请先填写 API Key。');
  const address = modelsEndpointAddress(settings.baseUrl);
  if ('error' in address) throw new Error(address.error);
  let response: Response;
  try {
    response = await modelFetch(address.url, undefined, apiKey.trim(), signal);
  } catch (error) {
    if (signal.aborted) throw error;
    throw friendlyNetworkError(error);
  }
  const text = await response.text();
  if (!response.ok) {
    let detail = '';
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      detail =
        (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) || parsed.message || '';
    } catch {
      detail = text.trim().slice(0, 200);
    }
    throw new Error(
      detail ? `获取模型失败（${response.status}）：${detail}` : `获取模型失败（${response.status}）。`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('模型列表返回格式无效。');
  }
  const models = parseModelList(parsed);
  if (!models.length) throw new Error('未获取到可用模型。');
  return models;
}

export async function testModelConnection(settings: ProviderSettings, apiKey: string, signal: AbortSignal) {
  try {
    await complete(
      settings,
      apiKey,
      { materials: '', tail: 'Reply with OK.', upstreamImages: [], turnImages: [] },
      signal,
      () => {},
      { tools: false },
    );
  } catch (error) {
    if (error instanceof ModelHttpError) throw new Error(error.serviceMessage || error.message);
    if (signal.aborted) throw error;
    throw friendlyNetworkError(error);
  }
}

export async function summarizeTurns(
  settings: ProviderSettings,
  apiKey: string,
  text: string,
  signal: AbortSignal,
) {
  let summary = '';
  await complete(
    settings,
    apiKey,
    {
      materials: text,
      tail:
        'Summarize the inherited turns in their original language. Preserve established facts, exact data and formulas, ' +
        'and questions still open. Do not add timestamps. Use at most 1,000 tokens and these exact headings in order, each on its own line:\n' +
        SUMMARY_HEADINGS.join('\n'),
      upstreamImages: [],
      turnImages: [],
    },
    signal,
    (delta) => {
      summary += delta;
    },
    { tools: false, temperature: 0 },
  );
  return summary;
}
