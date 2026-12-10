import { expect, test, type Locator } from '@playwright/test';
import { emptyWorkspace, makeNode, wholeSource } from '../../src/core/types';
import { multipagePdf } from '../fixtures/pdf';
import { configureModel, sseAnswer } from '../helpers/model';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

const send = async (dialog: Locator, question: string) => {
  await dialog.getByRole('textbox').fill(question);
  await dialog.getByRole('button', { name: '发送', exact: true }).click();
};

const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;

interface WireItem {
  type?: string;
  call_id?: string;
  output?: string;
  content?: { text?: string }[];
}

interface PdfRequest {
  tools: { name: string }[];
  input: WireItem[];
}

test('a selected passage in a 300-page PDF sends only focused evidence and can retrieve another page through tools', async ({
  page,
}) => {
  await page.goto('/');
  const baseUrl = 'https://pdf.wave2.test/v1';
  await configureModel(page, baseUrl);
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name: 'book.pdf', mimeType: 'application/pdf', buffer: multipagePdf(300) });
  const pdf = page.locator('[data-kind=document]');
  await expect(pdf.locator('.pdf-page-frame')).toHaveCount(300, { timeout: 25_000 });
  const sourceId = await pdf.getAttribute('data-node-id');
  expect(sourceId).toBeTruthy();
  const pages = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('graphicllm-v2');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction('document_pages');
      return await new Promise<number>((resolve, reject) => {
        const count = tx.objectStore('document_pages').count();
        count.onsuccess = () => resolve(count.result);
        count.onerror = () => reject(count.error);
      });
    } finally {
      db.close();
    }
  });
  expect(pages).toBe(300);

  const call = {
    type: 'function_call',
    id: 'item-search',
    call_id: 'call-search',
    name: 'search_source',
    arguments: JSON.stringify({
      source_id: sourceId,
      query: 'A selected passage on page 250.',
      max_results: 1,
    }),
    status: 'completed',
  };
  const requests: PdfRequest[] = [];
  await page.route(`${baseUrl}/responses`, (route) => {
    requests.push(route.request().postDataJSON() as PdfRequest);
    const body =
      requests.length === 1
        ? event({ type: 'response.output_item.done', output_index: 0, item: call }) +
          event({ type: 'response.completed', response: { output: [call] } })
        : event({ type: 'response.output_text.delta', delta: 'The selection and page 250 agree.' }) +
          event({
            type: 'response.completed',
            response: { usage: { prompt_tokens: 512, prompt_tokens_details: { cached_tokens: 128 } } },
          });
    return route.fulfill({ contentType: 'text/event-stream', body });
  });
  await pdf.locator('.pdf-scroll').evaluate((element) => {
    const frame = element.querySelector<HTMLElement>('[data-page-frame="149"]');
    if (!frame) throw new Error('Expected the page 150 frame.');
    element.scrollTop = frame.offsetTop;
  });
  const passage = pdf
    .locator('[data-page-index="149"] .pdf-text-layer span')
    .filter({ hasText: 'A selected passage on page 150.' });
  await expect(passage).toBeVisible();
  await passage.selectText();
  await page.getByRole('button', { name: '引出提问' }).click();
  const dialog = page.locator('[data-kind=dialog]');
  await send(dialog, 'Compare the selected passage with page 250.');
  await expect(dialog).toContainText('The selection and page 250 agree.');
  expect(requests).toHaveLength(2);
  expect(requests[0].tools.map(({ name }) => name)).toEqual(['search_source', 'read_pages']);
  const [materials, question] = requests[0].input.map(({ content }) => content?.[0]?.text ?? '');
  expect(materials).toContain(`id=${sourceId} type=file pages=300 embeddedText=true`);
  expect(materials).toContain('Continuous page 1');
  expect(materials).not.toContain('Continuous page 150');
  expect(question).toContain('"pageIndex":149');
  expect(question).toContain('A selected passage on page 150.');
  expect(question).not.toContain('A selected passage on page 250.');
  expect(`${materials}${question}`).not.toContain('Continuous page 300');
  const callResult = requests[1].input.find(
    ({ call_id, type }) => call_id === call.call_id && type === 'function_call_output',
  );
  expect(JSON.parse(callResult?.output ?? '{}')).toMatchObject({
    matches: [{ page: 250, snippet: expect.stringContaining('A selected passage on page 250.') }],
  });
  await dialog.getByRole('button', { name: '1 处引用' }).click();
  await expect(page.getByRole('dialog', { name: '上下文' })).toContainText('Cached tokens 128 / 512');
});

test('renaming an inherited node preserves every request byte before the dynamic titles message', async ({
  page,
}) => {
  const records = emptyWorkspace();
  const canvasId = records.workspace.activeCanvasId;
  const source = {
    ...makeNode('document', { x: 70, y: 115 }, 'Original source title'),
    id: 'prefix-source',
    canvasId,
    seq: 1,
    content: 'This unchanged evidence belongs to the inherited source.',
  };
  const draft = (id: string, y: number, seq: number) => ({
    ...makeNode('dialog', { x: 560, y }),
    id,
    canvasId,
    seq,
    height: 300,
    references: [{ id: `${id}-ref`, ...wholeSource(source) }],
  });
  records.nodes = [source, draft('prefix-first', 125, 2), draft('prefix-second', 490, 3)];
  records.workspace.nextSeq = 4;
  await loadReadingWorkspace(page, records);
  const url = 'https://api.openai.com/v1';
  const raw: string[] = [];
  await page.route(`${url}/responses`, (route) => {
    raw.push(route.request().postData() ?? '');
    return route.fulfill({ contentType: 'text/event-stream', body: sseAnswer('Prefix verified.') });
  });
  await configureModel(page, url);
  const first = page.locator('[data-node-id=prefix-first]');
  await send(first, 'Explain the evidence.');
  await expect(first).toContainText('Prefix verified.');
  await expect
    .poll(
      async () =>
        (await readingState(page)).canvases[0].nodes.find(({ id }) => id === 'prefix-first')?.turns[0]
          ?.status,
    )
    .toBe('answered');

  await page.evaluate(
    async ({ id, title }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('graphicllm-v2');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('nodes', 'readwrite');
          const store = tx.objectStore('nodes');
          const node = store.get(id);
          node.onsuccess = () => store.put({ ...node.result, title });
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { id: source.id, title: 'Renamed source title' },
  );
  await page.reload();
  await expect(page.locator('[data-node-id=prefix-source] .node-heading')).toHaveText('Renamed source title');
  await configureModel(page, url);
  const second = page.locator('[data-node-id=prefix-second]');
  await send(second, 'Explain the evidence.');
  await expect(second).toContainText('Prefix verified.');

  const marker = '{"role":"user","content":[{"type":"input_text","text":"[TITLES]';
  const prefix = (body: string) => Buffer.from(body.slice(0, body.indexOf(marker)), 'utf8');
  expect(raw).toHaveLength(2);
  expect(raw[0].indexOf(marker)).toBeGreaterThan(0);
  expect(raw[1].indexOf(marker)).toBeGreaterThan(0);
  expect(prefix(raw[0])).toEqual(prefix(raw[1]));
  expect(JSON.parse(raw[0]).prompt_cache_key).toMatch(/^[0-9a-f]{32}$/);
  expect(raw[0]).toContain('Original source title');
  expect(raw[1]).toContain('Renamed source title');
});

test('provider presets fill the endpoint and protocol, and connection testing shows the server result', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '模型设置' });
  const preset = modal.getByRole('combobox', { name: 'Provider', exact: true });
  await expect(preset.locator('option')).toHaveText([
    'OpenAI',
    'DeepSeek',
    'Anthropic（兼容接口）',
    'OpenRouter',
    'Ollama（本机）',
    '自定义兼容服务',
  ]);
  await preset.selectOption('openai');
  await expect(modal.getByLabel('Base URL', { exact: true })).toHaveValue('https://api.openai.com/v1');
  await expect(modal.getByRole('combobox', { name: 'Protocol', exact: true })).toHaveValue('responses');
  await preset.selectOption('ollama');
  await expect(modal.getByLabel('Base URL', { exact: true })).toHaveValue('http://localhost:11434/v1');
  await expect(modal.getByRole('combobox', { name: 'Protocol', exact: true })).toHaveValue('chat');
  await preset.selectOption('deepseek');
  await expect(modal.getByLabel('Base URL', { exact: true })).toHaveValue('https://api.deepseek.com/v1');
  await modal.getByLabel('Model ID', { exact: true }).fill('test-chat');
  await modal.getByLabel('Context window', { exact: true }).fill('96000');
  const key = 'wave2-memory-only-test-key';
  await modal.getByLabel('API Key', { exact: true }).fill(key);
  const attempts: string[] = [];
  await page.route('https://api.deepseek.com/v1/chat/completions', async (route) => {
    attempts.push((await route.request().headerValue('authorization')) ?? '');
    return attempts.length === 1
      ? route.fulfill({ status: 401, json: { error: { message: 'The service rejected the key.' } } })
      : route.fulfill({
          contentType: 'text/event-stream',
          body:
            event({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n',
        });
  });
  const probe = modal.getByRole('button', { name: '测试连接', exact: true });
  await probe.click();
  await expect(modal.getByText('The service rejected the key.', { exact: true })).toBeVisible();
  await probe.click();
  await expect(modal.getByRole('status')).toHaveText('连接成功');
  expect(attempts).toEqual([`Bearer ${key}`, `Bearer ${key}`]);
  await modal.getByRole('button', { name: '保存', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect
    .poll(async () => (await readingState(page)).provider)
    .toEqual({
      preset: 'deepseek',
      protocol: 'chat',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'test-chat',
      contextWindow: 96_000,
    });
  await page.reload();
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await expect(modal.getByLabel('API Key', { exact: true })).toHaveValue('');
  await expect(modal.getByLabel('Context window', { exact: true })).toHaveValue('96000');
});
