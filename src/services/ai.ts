import { SYSTEM_INSTRUCTIONS } from '../core/context';
import { MODEL_REQUIRED, type ProviderSettings } from '../core/types';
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
}

export function requestBody(settings: ProviderSettings, context: ModelContext) {
  const parts = (text: string, images: string[]) => {
    if (settings.protocol === 'responses')
      return [
        { type: 'input_text', text },
        ...images.map((image_url) => ({ type: 'input_image', image_url, detail: 'auto' })),
      ];
    return [{ type: 'text', text }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))];
  };
  const input = [
    ...(context.materials || context.upstreamImages.length
      ? [{ role: 'user', content: parts(context.materials, context.upstreamImages) }]
      : []),
    { role: 'user', content: parts(context.tail, context.turnImages) },
  ];
  return settings.protocol === 'responses'
    ? { model: settings.model.trim(), stream: true, store: false, instructions: SYSTEM_INSTRUCTIONS, input }
    : {
        model: settings.model.trim(),
        stream: true,
        messages: [{ role: 'system', content: SYSTEM_INSTRUCTIONS }, ...input],
      };
}

/** Parse across arbitrary transport chunks, including CRLF and multiple data lines. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader(),
    decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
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

export async function generate(
  settings: ProviderSettings,
  apiKey: string,
  context: ModelContext,
  signal: AbortSignal,
  onDelta: (delta: string) => void,
) {
  if (!modelConfigured(settings, apiKey)) throw new Error(MODEL_REQUIRED);
  const body = JSON.stringify(requestBody(settings, context));
  if (new TextEncoder().encode(body).byteLength > 24 * 1024 * 1024)
    throw new Error('当前上下文超过 24 MB，请缩小来源范围后重试。');
  const response = await modelFetch(
    endpoint(settings),
    body,
    apiKey.trim(),
    AbortSignal.any([signal, AbortSignal.timeout(180000)]),
  );
  if (!response.ok) {
    const detail = await response.text();
    let message = detail.slice(0, 240);
    try {
      message = JSON.parse(detail).error?.message ?? message;
    } catch {
      /* Plain-text errors are supported. */
    }
    throw new Error(`服务返回 ${response.status}：${message}`);
  }
  if (!response.body) throw new Error('服务没有返回响应流。');
  let received = false,
    completed = false;
  for await (const data of sseEvents(response.body)) {
    if (data === '[DONE]') {
      completed = true;
      break;
    }
    const event = JSON.parse(data);
    if (event.error || event.type === 'response.failed' || event.type === 'error')
      throw new Error(
        event.error?.message ?? event.response?.error?.message ?? event.message ?? '生成失败。',
      );
    if (event.type === 'response.incomplete') throw new Error('服务未完成回答，请检查模型输出限制后重试。');
    const delta =
      settings.protocol === 'responses'
        ? event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta'
          ? event.delta
          : ''
        : event.choices?.[0]?.delta?.content;
    if (typeof delta === 'string' && delta) {
      received = true;
      onDelta(delta);
    }
    if (event.type === 'response.completed' || event.choices?.[0]?.finish_reason === 'stop') completed = true;
    if (['length', 'content_filter'].includes(event.choices?.[0]?.finish_reason))
      throw new Error('回答被服务截断，可以调整模型设置后重试。');
  }
  if (!received) throw new Error('服务没有返回文本，请检查模型与接口类型。');
  if (!completed) throw new Error('连接在回答完成前中断，已保留收到的内容。');
}
