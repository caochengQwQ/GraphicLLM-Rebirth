import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { makeNode, type GraphNode, type InkStroke } from '../../src/core/types';
import { linesPdf, lockedPdf, multipagePdf, samplePdf } from '../fixtures/pdf';
import { workspaceFixture } from '../fixtures/workspace';
import { configureModel } from '../helpers/model';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

// 默认会隐藏滚动条，无法覆盖“按住滚动条拖动”。
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const paragraphs = Array.from({ length: 60 }, (_, index) => `Paragraph ${index} of the notes.`).join('\n\n');
const doc = (id: string, x: number, y: number, extra: Partial<GraphNode> = {}): GraphNode => ({
  ...makeNode('document', { x, y }, id),
  id,
  content: paragraphs,
  ...extra,
});
const turn = (answer: string, extra: Partial<GraphNode['turns'][number]> = {}) => ({
  id: 'turn',
  seq: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  status: 'answered' as const,
  question: 'Question',
  answer,
  ...extra,
});

async function load(
  page: Page,
  nodes: GraphNode[],
  { ink = [], dock }: { ink?: Omit<InkStroke, 'canvasId'>[]; dock?: { left?: string } } = {},
) {
  const records = workspaceFixture();
  const canvasId = records.workspace.activeCanvasId;
  let seq = 1;
  records.nodes = nodes.map((node) => ({
    ...node,
    canvasId,
    seq: seq++,
    turns: node.turns.map((item) => ({ ...item, seq: seq++ })),
  }));
  records.workspace.nextSeq = seq;
  records.ink = ink.map((stroke) => ({ ...stroke, canvasId }));
  records.viewStates[0].viewport = { x: 0, y: 0, zoom: 1 };
  if (dock) records.viewStates[0].dock = { ...records.viewStates[0].dock, ...dock };
  await loadReadingWorkspace(page, records);
}
const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
const box = async (locator: ReturnType<Page['locator']>) => (await locator.boundingBox())!;
const selectedText = (page: Page) => page.evaluate(() => window.getSelection()!.toString());

async function importPdf(page: Page, buffer: Buffer) {
  await page.goto('/');
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name: 'paper.pdf', mimeType: 'application/pdf', buffer });
  const pdf = page.locator('[data-kind=document]');
  await expect(pdf.locator('.pdf-text-layer span').first()).toBeAttached({ timeout: 25_000 });
  return pdf;
}

test('重新打开后不用点击就能看到文档里的笔迹', async ({ page }) => {
  const points = [0, 30, 60].map((x) => ({ x, y: 0, pressure: 0.5 }));
  const anchor = {
    kind: 'text' as const,
    sourceId: 'notes',
    blockIndex: 0,
    charStart: 0,
    charEnd: 9,
    offsetPx: { x: 0, y: 10 },
  };
  await load(page, [doc('notes', 60, 60)], {
    ink: [{ id: 'mark', color: '#B42318', width: 3, points, anchor }],
  });
  await expect(card(page, 'notes').locator('.document-ink path[data-ink-id="mark"]')).toBeAttached();
});

test('画布笔迹不会画到停靠的正文上', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await load(page, [doc('notes', 60, 60)], {
    ink: [
      {
        id: 'line',
        color: '#B42318',
        width: 6,
        points: Array.from({ length: 60 }, (_, index) => ({ x: 20 + index * 19, y: 300, pressure: 0.5 })),
      },
    ],
    dock: { left: 'notes' },
  });
  const edge = await box(card(page, 'notes'));
  const painted = () =>
    page.evaluate((right) => {
      const layer = document.querySelector<HTMLCanvasElement>('.ink-layer canvas')!;
      const bounds = layer.getBoundingClientRect();
      const ratio = layer.width / bounds.width;
      const { data } = layer.getContext('2d')!.getImageData(0, Math.round(300 * ratio), layer.width, 1);
      const columns = Array.from({ length: layer.width }, (_, x) => x).filter((x) => data[x * 4 + 3]);
      return { over: columns.some((x) => x / ratio + bounds.x < right - 4), beside: columns.length > 0 };
    }, edge.x + edge.width);
  await expect.poll(painted).toEqual({ over: false, beside: true });
});

test('分屏时方向键和全选作用于正在读的正文', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await load(page, [doc('notes', 60, 60), doc('other', 800, 80)], { dock: { left: 'notes' } });
  const pane = card(page, 'notes').locator('.node-scroll');
  const top = () => pane.evaluate((element) => element.scrollTop);
  const { view } = (await readingState(page)).canvases[0];
  await pane.getByText('Paragraph 2 of').click();
  await page.keyboard.press('ArrowDown');
  await expect.poll(top).toBe(60);
  await page.keyboard.press('PageDown');
  await expect.poll(top).toBeGreaterThan(400);
  await page.keyboard.press('Home');
  await expect.poll(top).toBe(0);

  await page.keyboard.press('ControlOrMeta+a');
  expect(await selectedText(page)).toContain('Paragraph 59 of');
  await expect(page.locator('.node-selected')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // 点回画布后，同样的按键又作用于画布。
  const stage = await box(page.getByTestId('canvas'));
  await page.mouse.click(stage.x + stage.width - 60, stage.y + stage.height - 160);
  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.locator('.node-selected')).not.toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.viewport.y)
    .not.toBe(view.viewport.y);
  expect(await top()).toBe(0);
});

test('按住 PDF 滚动条拖动只滚动，不会框选提问', async ({ page }) => {
  const pdf = await importPdf(page, multipagePdf());
  // macOS 的滚动条默认浮在内容上、不占位置，这里换成 Windows 那种占位的样式。
  await page.addStyleTag({
    content:
      '*{scrollbar-width:auto!important;scrollbar-color:auto!important}::-webkit-scrollbar{width:15px;height:15px}',
  });
  const pane = pdf.locator('.pdf-scroll');
  const area = await box(pane);
  const { bar, scale } = await pane.evaluate((element: HTMLElement) => ({
    bar: element.offsetWidth - element.clientWidth,
    scale: element.getBoundingClientRect().width / element.offsetWidth,
  }));
  expect(bar).toBeGreaterThan(5);
  const x = area.x + area.width - (bar * scale) / 2;
  await page.mouse.move(x, area.y + 30);
  await page.mouse.down();
  await page.mouse.move(x - 60, area.y + 160, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => pane.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByText('引出提问', { exact: true })).toHaveCount(0);
});

test('打印生成的 PDF 能按词选择和搜索，引用里没有乱码', async ({ page, context }) => {
  const maker = await context.newPage();
  await maker.setContent(
    '<h1>Fixture document</h1><p>Intro text 中文内容 mixed.</p><p>Marker GraphicLLM-fixture-B end</p>',
  );
  const buffer = await maker.pdf({ format: 'A4' });
  await maker.close();
  const pdf = await importPdf(page, buffer);
  const spans = pdf.locator('.pdf-text-layer span');
  await expect(spans).toHaveText([
    'Fixture document',
    'Intro text 中文内容 mixed.',
    'Marker GraphicLLM-fixture-B end',
  ]);

  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox').fill('fixture-B');
  await page.getByRole('option').first().click();
  const highlight = page.locator('.node-search-highlights span[data-active=true]');
  await expect(highlight).toHaveCount(1);
  const [mark, line] = [await box(highlight), await box(spans.last())];
  expect(mark.width).toBeLessThan(line.width / 2);
  expect(mark.y + mark.height / 2).toBeGreaterThan(line.y);
  expect(mark.y + mark.height / 2).toBeLessThan(line.y + line.height);

  await spans.nth(1).evaluate((element) => window.getSelection()!.selectAllChildren(element));
  await page.keyboard.press('ControlOrMeta+a');
  const text = await selectedText(page);
  expect(text).toContain('Fixture document');
  expect(text).toContain('Marker GraphicLLM-fixture-B end');
  expect(text).not.toMatch(/[^\P{C}\n]/u);
});

test('PDF 在卡片里旋转后，阅读视图保持同样的方向', async ({ page }) => {
  const pdf = await importPdf(page, samplePdf());
  await pdf.getByRole('button', { name: '旋转页面' }).click();
  await pdf.locator('.node-menu-toggle').click();
  await page.locator('.node-menu').getByText('阅读').click();
  const frame = page.locator('.reading-paper [data-page-frame="0"]');
  await expect(frame.locator('.pdf-text-layer span').first()).toBeAttached({ timeout: 25_000 });
  const rect = await box(frame);
  expect(rect.width).toBeGreaterThan(rect.height);
});

test('切换卡片尺寸后仍停在刚才读到的段落', async ({ page }) => {
  const node: GraphNode = {
    ...makeNode('dialog', { x: 60, y: 60 }, 'Long answer'),
    id: 'long',
    width: 680,
    height: 600,
    turns: [
      turn(
        Array.from(
          { length: 30 },
          (_, index) => `Section ${index}. ${'Some longer text here. '.repeat(14)}`,
        ).join('\n\n'),
      ),
    ],
  };
  await load(page, [node]);
  const pane = card(page, 'long').locator('.node-scroll');
  const first = () =>
    pane.evaluate((element) => {
      const { top } = element.getBoundingClientRect();
      return [...element.querySelectorAll('.node-content p')]
        .find((item) => item.getBoundingClientRect().bottom > top + 1)!
        .textContent!.split('.')[0];
    });
  await pane.evaluate((element) => {
    const target = element.querySelectorAll('.node-content p')[12];
    element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top;
  });
  expect(await first()).toBe('Section 12');
  for (const size of ['S', 'L']) {
    await card(page, 'long').getByRole('button', { name: size, exact: true }).click();
    await expect.poll(first).toBe('Section 12');
  }
});

test('回答里的单个换行显示为换行，硬换行不会多出空行', async ({ page }) => {
  await load(page, [
    {
      ...makeNode('dialog', { x: 60, y: 60 }, 'Lines'),
      id: 'lines',
      turns: [turn('first\nsecond\n\nthird  \nfourth\n\nsingle')],
    },
  ]);
  const heights = await card(page, 'lines')
    .locator('.node-content p')
    .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
  expect(heights[0]).toBeCloseTo(heights[2] * 2, 0);
  expect(heights[1]).toBeCloseTo(heights[2] * 2, 0);
});

test('等待回答时显示处理中，重试失败后保留上次的部分回答', async ({ page }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('https://model.test/**', async (route) => {
    await held;
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: '{"error":{"message":"bad"}}',
    });
  });
  await load(page, [
    {
      ...makeNode('dialog', { x: 60, y: 60 }, 'Interrupted'),
      id: 'broken',
      turns: [turn('Partial answer so far.', { status: 'error', error: '已中断' })],
    },
  ]);
  await configureModel(page, 'https://model.test/v1');
  const dialog = card(page, 'broken');
  await expect(dialog).toContainText('Partial answer so far.');
  await dialog.getByRole('button', { name: '重试', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('处理中');
  release();
  await expect(dialog.getByRole('button', { name: '重试', exact: true })).toBeVisible();
  await expect(dialog).toContainText('Partial answer so far.');
  await expect
    .poll(async () => (await readingState(page)).canvases[0].nodes[0].turns[0])
    .toMatchObject({ status: 'error', answer: 'Partial answer so far.' });
});

test('搜索摘要不显示 Markdown 标记，粘贴的内容用首行作标题', async ({ page }) => {
  await load(page, [
    doc('notes', 60, 60, { content: '## Heading\n\nSome **bold** words and `code` nearby.' }),
  ]);
  await page.getByTestId('canvas').focus();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', '\n  First line of the clip\nsecond line');
    document.activeElement!.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.locator('.node-heading strong', { hasText: 'First line of the clip' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox').fill('words');
  await expect(page.getByRole('option').first().locator('.search-result-text > span')).toHaveText(
    /Heading\s+Some bold words and code nearby\./,
  );
});

test('点对话框的内边距不会关闭它，点外面才关闭', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '粘贴内容', exact: true }).click();
  const content = dialog.getByLabel('内容', { exact: true });
  await content.fill('typed text');
  const area = await box(dialog);
  await page.mouse.click(area.x + 8, area.y + area.height / 2);
  await expect(content).toHaveValue('typed text');
  await page.mouse.click(area.x - 20, area.y + area.height / 2);
  await expect(dialog).toHaveCount(0);
});

test('一个文件有问题时，其余文件照常导入', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  const file = (name: string, text: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await page
    .locator('dialog input[type=file]')
    .setInputFiles([
      file('first.md', 'one'),
      file('broken.json', '{'),
      file('table.csv', 'a,b'),
      file('last.md', 'two'),
    ]);
  await expect(page.locator('[data-kind=document]')).toHaveCount(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText(
    '“broken.json”未导入：不是有效的 JSON 文件，请检查内容是否完整。\n“table.csv”未导入：支持 PDF、Markdown、纯文本与对话 JSON 文件。',
  );
});

test('PDF 跨行划词时词与词分开、断词相连，底色不重叠', async ({ page }) => {
  const pdf = await importPdf(
    page,
    linesPdf(['Our scheduler reduces', 'median latency while keep-', 'ing pace']),
  );
  await pdf.locator('.pdf-text-layer').evaluate((layer) => {
    const range = document.createRange();
    range.setStart(layer.firstElementChild!.firstChild!, 4);
    range.setEnd(layer.lastElementChild!.firstChild!, 3);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  await page.getByRole('button', { name: '引出提问' }).click();
  const selection = async () =>
    (await readingState(page)).canvases[0].nodes.find((node) => node.kind === 'dialog')?.references[0]
      .selection;
  await expect
    .poll(async () => (await selection())?.quote)
    .toBe('scheduler reduces median latency while keeping');
  expect((await selection())!.rects).toHaveLength(3);
});

test('自动布局后第一行卡片在视野内', async ({ page }) => {
  await load(page, [doc('a', 60, 900), doc('b', 700, 1500)]);
  await page.getByTestId('canvas').focus();
  const area = await box(page.getByTestId('canvas'));
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.wheel(0, 700);
  await page.mouse.click(area.x + area.width - 60, area.y + area.height - 150, { button: 'right' });
  await page.getByRole('menuitem', { name: '自动布局', exact: true }).click();
  const toolbar = await box(page.locator('.canvas-toolbar'));
  await expect
    .poll(async () => (await box(card(page, 'a'))).y)
    .toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
});

test('窄卡片里的表格不会把单词拆成两行', async ({ page }) => {
  await load(page, [
    doc('table', 60, 60, {
      width: 340,
      content: `| Parameter | Notes |\n| --- | --- |\n| max_batch | ${'a longer explanation '.repeat(12)}|`,
    }),
  ]);
  const lines = await card(page, 'table')
    .locator('td')
    .first()
    .evaluate((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    });
  expect(lines).toBe(1);
});

test('模型设置里的模型输入框和下一项之间有间距', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  const field = page.locator('.model-field');
  const gap = await field.evaluate(
    (element) =>
      element.nextElementSibling!.getBoundingClientRect().top - element.getBoundingClientRect().bottom,
  );
  expect(gap).toBeGreaterThanOrEqual(8);
});

async function drop(
  page: Page,
  files: { name: string; type: string; base64: string }[],
  at: { x: number; y: number },
) {
  const dataTransfer = await page.evaluateHandle((files) => {
    const data = new DataTransfer();
    for (const { name, type, base64 } of files)
      data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
    return data;
  }, files);
  await page.getByTestId('canvas').dispatchEvent('drop', { dataTransfer, clientX: at.x, clientY: at.y });
}
const textFile = (name: string) => ({ name, type: 'text/plain', base64: btoa(name) });
const picture = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 200;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ff0000';
    context.fillRect(0, 0, 300, 200);
    return canvas.toDataURL('image/png').split(',')[1];
  });

test('拖入的文件落在松手的位置，图片用文件名作标题', async ({ page }) => {
  await page.goto('/');
  const area = await box(page.getByTestId('canvas'));
  const at = { x: area.x + 420, y: area.y + 160 };
  await drop(page, [{ name: '实验结果.png', type: 'image/png', base64: await picture(page) }], at);
  const card = page.locator('.node-window');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.node-header')).toContainText('实验结果');
  const placed = await box(card);
  expect(Math.abs(placed.x - at.x)).toBeLessThan(2);
  expect(Math.abs(placed.y - at.y)).toBeLessThan(2);
});

test('一次导入多个文件后，每张卡片都在视野内', async ({ page }) => {
  await page.goto('/');
  const area = await box(page.getByTestId('canvas'));
  const files = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'].map(textFile);
  await drop(page, files, { x: area.x + 300, y: area.y + 300 });
  const cards = page.locator('.node-window');
  await expect(cards).toHaveCount(5);
  await expect
    .poll(async () => {
      const boxes = await Promise.all((await cards.all()).map(box));
      return boxes.every(
        (card) =>
          card.x >= area.x &&
          card.y >= area.y &&
          card.x + card.width <= area.x + area.width &&
          card.y + card.height <= area.y + area.height,
      );
    })
    .toBe(true);
});

test('损坏或加密的文件用中文说明原因，GBK 文本正常显示', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  const file = (name: string, buffer: Buffer, mimeType = '') => ({ name, mimeType, buffer });
  await page
    .locator('dialog input[type=file]')
    .setInputFiles([
      file('cut.pdf', Buffer.from('%PDF-1.4 cut')),
      file('locked.pdf', lockedPdf()),
      file('bad.png', Buffer.from('not an image'), 'image/png'),
      file('binary.txt', Buffer.from([0x81, 0xff, 0x00, 0x82])),
      file('旧笔记.txt', Buffer.from('d6d0cec4b1cabcc7a3aca1b0bbbacbf4a1b1b2bbd5a6d3c3', 'hex')),
    ]);
  await expect(page.locator('.toast')).toHaveText(
    [
      '“cut.pdf”未导入：PDF 已损坏或不完整，无法打开。',
      '“locked.pdf”未导入：PDF 已加密，请先解除密码保护再导入。',
      '“bad.png”未导入：无法读取这张图片，文件可能已损坏，或格式不受支持。',
      '“binary.txt”未导入：无法识别这个文件的文字编码，请另存为 UTF-8 后再导入。',
    ].join('\n'),
  );
  await expect(page.locator('.node-window .node-content')).toContainText('中文笔记，');
});

test('相邻两行的引用底色重叠处不会更深', async ({ page }) => {
  const source = doc('source', 60, 100, { content: 'unused' });
  const rects = [
    { x: 0.1, y: 0.1, width: 0.5, height: 0.1 },
    { x: 0.1, y: 0.18, width: 0.5, height: 0.1 },
  ];
  const branch: GraphNode = {
    ...makeNode('dialog', { x: 700, y: 100 }, 'branch'),
    id: 'branch',
    references: [{ id: 'ref', sourceId: 'source', selection: { kind: 'rect', quote: 'unused', rects } }],
  };
  await load(page, [source, branch]);
  const group = page.locator('[data-reference-id="ref"].reference-highlight');
  await expect(group.locator('rect')).toHaveCount(2);
  // 透明度只能在整组上，单个矩形必须不透明。
  const style = await group.evaluate((element) => ({
    opacity: Number(getComputedStyle(element).opacity),
    fill: getComputedStyle(element.querySelector('rect')!).fill,
  }));
  expect(style.opacity).toBeLessThan(1);
  expect(style.fill).not.toMatch(/rgba|\//);
});

test('画布图像里能看到图片卡片的图片', async ({ page }) => {
  await page.goto('/');
  const area = await box(page.getByTestId('canvas'));
  await drop(page, [{ name: 'red.png', type: 'image/png', base64: await picture(page) }], {
    x: area.x + 420,
    y: area.y + 160,
  });
  await expect(page.locator('.node-window')).toHaveCount(1);
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导出', exact: true });
  await dialog.getByRole('button', { name: '画布图像 (.png)', exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '导出', exact: true }).click();
  const base64 = (await readFile((await (await downloaded).path())!)).toString('base64');
  const red = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 250 && data[i + 1] < 5) count++;
    return count;
  }, base64);
  // 300×200 的图片按 2 倍导出。
  expect(red).toBeGreaterThan(300 * 200 * 4 * 0.98);
});
