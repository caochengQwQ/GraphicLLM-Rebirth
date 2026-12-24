import { INTERRUPTED, type CaptureResult, type ProviderSettings } from '../core/types';
import { generate } from './ai';
import { encodeModelImage, parseDataUrl } from './assets';
import { readCaptureResult, saveCaptureResult, type CaptureItem } from './capture';

const completed = new Set<string>();

export async function processDetachedCapture(
  item: CaptureItem,
  settings: ProviderSettings,
  apiKey: string,
  signal: AbortSignal,
  onError: (error: Error) => void,
) {
  if (completed.has(item.id)) return;
  const read = await readCaptureResult(item.id).catch((error: Error) => {
    onError(error);
  });
  if (read) {
    if (read.status === 'streaming')
      await saveCaptureResult({ ...read, status: 'error', error: INTERRUPTED }).catch(onError);
    completed.add(item.id);
    return;
  }
  const result: CaptureResult = {
    id: item.id,
    question: item.question,
    answer: '',
    status: item.mode === 'ask' ? 'streaming' : 'answered',
    image: item.image,
    createdAt: new Date().toISOString(),
  };
  if (item.mode === 'ask') {
    void saveCaptureResult({ ...result }).catch(onError);
    try {
      const image = await encodeModelImage(parseDataUrl(item.image));
      await generate(
        settings,
        apiKey,
        {
          materials: '',
          tail: `[TITLES]\n\n[QUESTION]\n${item.question}`,
          upstreamImages: [],
          turnImages: [image],
        },
        signal,
        (delta) => {
          result.answer += delta;
        },
        {
          onResetAnswer: () => {
            result.answer = '';
          },
        },
      );
      result.status = 'answered';
    } catch (error) {
      const message = (error as Error).message;
      result.status = 'error';
      result.error = apiKey ? message.replaceAll(apiKey, '[redacted]') : message;
    }
  }
  completed.add(item.id);
  await saveCaptureResult(result).catch(onError);
}
