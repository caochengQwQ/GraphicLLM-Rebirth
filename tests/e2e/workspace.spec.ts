import { mockModel } from '../helpers/model';
import { confirmImport } from '../helpers/reading';
import { workspaceFixture } from '../fixtures/workspace';
import { loadReadingWorkspace, readingState as state } from '../helpers/reading';
import { test, expect, type Page, type Locator } from '@playwright/test';
import { samplePdf } from '../fixtures/pdf';

const nodes = (page: Page) => page.locator('[data-node-id]');
const questions = (page: Page) => page.locator('[data-kind="dialog"]:not([data-node-id="related"])');
async function drag(page: Page, from: Locator, to: { x: number; y: number }) {
  const b = await from.boundingBox();
  if (!b) throw new Error('Missing source');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}
async function blank(page: Page) {
  await drag(page, page.getByRole('button', { name: 'Reference: Reading notes', exact: true }), {
    x: 685,
    y: 705,
  });
  const draft = page.locator('[data-status="draft"][data-kind="dialog"]');
  await expect(draft).toHaveCount(1);
  return page.locator(`[data-node-id="${await draft.getAttribute('data-node-id')}"]`);
}
async function clearCanvas(page: Page) {
  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
  await expect(nodes(page)).toHaveCount(0);
}
async function pasteSource(page: Page, title: string, content: string) {
  await page.getByRole('button', { name: 'Canvas menu', exact: true }).click();
  await page.getByRole('menuitem', { name: '导入文档', exact: true }).click();
  await page.getByRole('button', { name: '粘贴内容', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Content', { exact: true }).fill(content);
  await page.getByRole('button', { name: '保存', exact: false }).click();
}

test.beforeEach(async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
});

test('creates focused blank questions and adds a second source without submitting', async ({ page }) => {
  const draft = await blank(page);
  await expect(draft.getByRole('textbox', { name: '输入问题…' })).toBeFocused();
  await draft.getByRole('textbox').fill('Compare both sources');
  const box = (await draft.boundingBox())!;
  await drag(page, page.getByRole('button', { name: 'Reference: Related material', exact: true }), {
    x: box.x + 30,
    y: box.y + 50,
  });
  await expect(questions(page)).toHaveCount(2);
  await expect(draft.locator('.reference-chip')).toHaveCount(2);
  await expect(draft.getByRole('textbox')).toHaveValue('Compare both sources');
  await draft.getByRole('button', { name: /处引用/ }).click();
  await expect(page.getByRole('dialog')).toContainText('分支来源');
  await expect(page.getByRole('dialog')).not.toContainText('Branch reasoning');
});

test('answered targets enter pending placement until a subsequent press, and Escape cancels', async ({
  page,
}) => {
  const answer = questions(page).first(),
    original = await answer.locator('.node-content').innerText();
  const box = (await answer.boundingBox())!;
  await drag(page, page.getByRole('button', { name: 'Reference: Related material', exact: true }), {
    x: box.x + 60,
    y: box.y + 130,
  });
  await expect(page.locator('.placement-banner')).toBeVisible();
  await expect(questions(page)).toHaveCount(1);
  await page.mouse.click(box.x + 80, box.y + 120);
  await expect(page.locator('.placement-banner')).toBeVisible();
  await expect(questions(page)).toHaveCount(1);
  await page.mouse.move(900, 705);
  await expect(questions(page)).toHaveCount(1);
  await page.mouse.down();
  await expect(questions(page)).toHaveCount(2);
  await page.mouse.up();
  const draft = page.locator('[data-status="draft"][data-kind="dialog"]');
  await expect(draft.locator('.reference-chip')).toHaveCount(2);
  await expect(draft.getByRole('textbox')).toBeFocused();
  expect(await answer.locator('.node-content').innerText()).toBe(original);
  await drag(page, page.getByRole('button', { name: 'Reference: Related material', exact: true }), {
    x: box.x + 60,
    y: box.y + 130,
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('.placement-banner')).toHaveCount(0);
  await expect(questions(page)).toHaveCount(2);
  await drag(page, page.getByRole('button', { name: 'Reference: Related material', exact: true }), {
    x: box.x + 60,
    y: box.y + 130,
  });
  await page.getByRole('button', { name: 'Esc 取消', exact: true }).click();
  await expect(page.locator('.placement-banner')).toHaveCount(0);
  await expect(questions(page)).toHaveCount(2);
});

test('selects a passage inside an answer and retains its upstream path', async ({ page }) => {
  const answer = questions(page).first();
  await answer
    .locator('.node-content strong')
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    });
  await answer
    .locator('.node-content')
    .dispatchEvent('pointerup', { pointerId: 1, pointerType: 'mouse', bubbles: true });
  await expect(page.getByRole('button', { name: '引出提问' })).toBeVisible();
  await drag(page, page.getByRole('button', { name: '引出提问' }), { x: 880, y: 680 });
  const draft = page.locator('[data-status="draft"][data-kind="dialog"]');
  await expect(draft.locator('.reference-chip')).toContainText('Shared background');
  await draft.getByRole('button', { name: /处引用/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Reading notes');
});

test('streams an answer in the node and persists it across reloads', async ({ page }) => {
  await mockModel(page, 'The model sees the referenced evidence.');
  const draft = await blank(page);
  await draft.getByRole('textbox').fill('Explain context isolation');
  await draft.getByRole('textbox').press('Control+Enter');
  await expect(questions(page).filter({ has: page.locator('.output-port') })).toHaveCount(2);
  await expect(questions(page).last()).toContainText('The model sees the referenced evidence.');
  await expect
    .poll(async () => (await state(page)).canvases[0].nodes.at(-1)?.turns.at(-1)?.status)
    .toBe('answered');
  await page.reload();
  await expect(questions(page)).toHaveCount(2);
  await expect(questions(page).last()).toContainText('Explain context isolation');
});

test('archives and restores a source on a separate page without removing downstream context', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Node menu: Reading notes', exact: true }).click();
  await page.locator('.node-menu').getByRole('button', { name: '归档', exact: true }).click();
  await expect(nodes(page)).toHaveCount(2);
  await questions(page)
    .getByRole('button', { name: /处引用/ })
    .click();
  await expect(page.getByRole('dialog')).toContainText('Reading notes');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('.sidebar').getByRole('button', { name: '归档', exact: true }).click();
  await expect(page.locator('.archive-page')).toBeVisible();
  await expect(page.getByTestId('canvas')).toHaveCount(0);
  await page.getByRole('button', { name: '恢复', exact: true }).click();
  await expect(page.locator('.archive-row')).toHaveCount(0);
  await page.getByRole('button', { name: '画布', exact: true }).click();
  await expect(nodes(page)).toHaveCount(3);
});

test('collapses an intermediate answer onto an expandable connecting marker', async ({ page }) => {
  await drag(page, questions(page).getByRole('button', { name: /^Reference:/ }), { x: 880, y: 680 });
  await page.getByRole('button', { name: 'Node menu: Branch reasoning', exact: true }).click();
  await page.locator('.node-menu').getByRole('button', { name: '折叠', exact: true }).click();
  await expect(questions(page)).toHaveCount(1);
  const marker = page.getByRole('button', { name: '已折叠 1 个节点' }).and(page.locator('.collapsed-marker'));
  await expect(marker).toBeVisible();
  await marker.click();
  await expect(questions(page)).toHaveCount(2);
});

test('keeps canvases independent, imports a source and restores the original tab', async ({ page }) => {
  await clearCanvas(page);
  await pasteSource(page, 'Separate material', 'This source belongs only to canvas two.');
  await expect(nodes(page)).toHaveCount(1);
  await expect(nodes(page)).toContainText('Separate material');
  await page.getByRole('button', { name: '阅读与探索', exact: true }).click();
  await expect(nodes(page)).toHaveCount(3);
  await expect(page.getByText('Separate material', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '新画布 1', exact: true }).click();
  await expect(nodes(page)).toHaveCount(1);
});

test('supports rectangle content selection, native text selection, and whole-node marquee in the same tool', async ({
  page,
}) => {
  const content = (await page.locator('[data-kind="document"] .node-content').boundingBox())!;
  await page.keyboard.down('Alt');
  await page.mouse.move(content.x + 5, content.y + 7);
  await page.mouse.down();
  await page.mouse.move(content.x + 330, content.y + 85, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(page.locator('.selection-popover')).toHaveText('引出提问');
  await drag(page, page.getByRole('button', { name: '引出提问' }), { x: 880, y: 680 });
  await expect(page.locator('[data-status="draft"][data-kind="dialog"] .reference-chip')).toContainText(
    'Reading notes',
  );
  await page.keyboard.press('Escape');
  const source = (await page.locator('[data-kind="document"]').boundingBox())!;
  await page.mouse.move(source.x - 12, source.y - 12);
  await page.mouse.down();
  await page.mouse.move(600, 605, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.node-selected')).toHaveCount(1);
  await expect(page.locator('.selection-actions')).toBeVisible();
});

test('drawn arrows trigger the same destination semantics and ordinary ink stays ink', async ({ page }) => {
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  await page.mouse.move(600, 810);
  await page.mouse.down();
  await page.mouse.move(720, 810, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).canvases[0].ink.length).toBe(1);
  await expect(questions(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Recognize gestures', exact: true }).click();
  await page.mouse.move(450, 430);
  await page.mouse.down();
  await page.mouse.move(645, 465, { steps: 12 });
  await page.mouse.move(620, 445, { steps: 3 });
  await page.mouse.move(645, 465, { steps: 3 });
  await page.mouse.move(615, 478, { steps: 3 });
  await page.mouse.up();
  await expect(questions(page)).toHaveCount(2);
  await expect(page.getByRole('button', { name: '保留为笔迹' })).toBeVisible();
});

test('PDFium renders local PDFs, anchors region snapshots, rotates pages and persists assets', async ({
  page,
}) => {
  await clearCanvas(page);
  await page.getByRole('button', { name: 'Canvas menu', exact: true }).click();
  await page.getByRole('menuitem', { name: '导入文档', exact: true }).click();
  await page
    .locator('dialog input[type="file"]')
    .setInputFiles({ name: 'sample.pdf', mimeType: 'application/pdf', buffer: samplePdf() });
  const pdf = page.locator('[data-kind="document"]');
  await expect(pdf.locator('.pdf-text-layer').first()).toContainText('Independent branches', {
    timeout: 25000,
  });
  await expect(pdf.locator('.pdf-page-frame')).toHaveCount(2);
  await expect(pdf.getByRole('button', { name: 'Next page', exact: true })).toHaveCount(0);
  await expect(pdf.locator('canvas').first()).toHaveAttribute('width', /[1-9]/);
  const coloredPixels = await pdf
    .locator('canvas')
    .first()
    .evaluate((canvas) => {
      const element = canvas as HTMLCanvasElement;
      const pixels = element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i + 1] > pixels[i] + 60 && pixels[i + 1] > pixels[i + 2]) count++;
      return count;
    });
  expect(coloredPixels).toBeGreaterThan(1000);
  const surface = (await pdf.locator('[data-source-surface]').first().boundingBox())!;
  await page.mouse.move(surface.x + 20, surface.y + 30);
  await page.mouse.down();
  await page.mouse.move(surface.x + 340, surface.y + 235, { steps: 12 });
  await page.mouse.up();
  await drag(page, page.getByRole('button', { name: '引出提问' }), { x: 850, y: 400 });
  await expect(questions(page)).toHaveCount(1);
  await questions(page)
    .getByRole('button', { name: /处引用/ })
    .click();
  await expect(page.locator('.context-image')).toBeVisible();
  await page.screenshot({ path: 'test-results/pdf-selection-context.png' });
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect.poll(async () => (await state(page)).canvases[1]?.nodes.length).toBe(2);
  const originalRef = (await state(page)).canvases[1].nodes[1].references[0];
  expect(originalRef.selection.pageIndex).toBe(0);
  expect(originalRef.selection.imageAssetId).toMatch(/^[a-f0-9]{64}$/);
  await pdf.getByTitle('Rotate page', { exact: true }).click();
  await expect(pdf.locator('[data-source-surface]').first()).toHaveAttribute('data-rotation', '90');
  await pdf.locator('.pdf-scroll').evaluate((element) => {
    element.scrollTop = (element.querySelector('[data-page-frame="1"]') as HTMLElement).offsetTop;
  });
  await expect(pdf.locator('.pdf-text-layer').nth(1)).toContainText('Second page');
  await expect
    .poll(
      async () =>
        (await state(page)).canvases[1].view.nodes[(await state(page)).canvases[1].nodes[0].id]?.pageIndex,
    )
    .toBe(1);
  await page.reload();
  await expect(page.locator('.pdf-text-layer').nth(1)).toContainText('Second page', { timeout: 25000 });
  const persisted = (await state(page)).canvases[1].nodes[1].references[0];
  expect(persisted).toEqual(originalRef);
  await page.screenshot({ path: 'test-results/pdf-workspace.png' });
  const exported = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const exportDialog = page.getByRole('dialog', { name: '导出', exact: true });
  await exportDialog.getByRole('button', { name: '整个工作区', exact: true }).click();
  await exportDialog.getByRole('button', { name: '导出', exact: true }).click();
  const bundle = await (await exported).path();
  await clearCanvas(page);
  await page.locator('input[type="file"][accept=".gllm,.json"]').setInputFiles(bundle!);
  await confirmImport(page);
  await expect(page.locator('.pdf-text-layer').nth(1)).toContainText('Second page');
  expect(
    (await state(page)).canvases.find((canvas) => canvas.nodes.some((node) => node.assetId))?.nodes[1]
      .references[0].selection,
  ).toEqual(originalRef.selection);
});

test('streams a configured model, shows failures, retries, and excludes API keys from stored state', async ({
  page,
}) => {
  let payload: Record<string, unknown> | undefined,
    requests = 0;
  await page.route('https://model.test/v1/responses', async (route) => {
    requests++;
    payload = route.request().postDataJSON();
    if (requests === 1)
      return route.fulfill({
        status: 401,
        json: { error: { message: 'Invalid test credential: test-secret' } },
      });
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'data: {"type":"response.output_text.delta","delta":"A real protocol response"}\n\ndata: {"type":"response.completed"}\n\n',
    });
  });
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByLabel('Base URL', { exact: true }).fill('https://model.test/v1');
  await page.getByLabel('Model ID', { exact: true }).fill('test-model');
  await page.getByLabel('API Key', { exact: true }).fill('test-secret');
  await page.getByRole('button', { name: '保存' }).click();
  const draft = await blank(page);
  await draft.getByRole('textbox').fill('Summarize the source');
  await draft.getByRole('textbox').press('Control+Enter');
  await expect(draft.locator('.inline-error')).toContainText('401');
  await expect(draft.locator('.inline-error')).not.toContainText('test-secret');
  await expect
    .poll(async () => (await state(page)).canvases[0].nodes.at(-1)?.turns.at(-1)?.status)
    .toBe('error');
  expect(JSON.stringify(await state(page))).not.toContain('test-secret');
  await draft.getByRole('button', { name: '重试', exact: true }).click();
  await expect(questions(page).last()).toContainText('A real protocol response');
  expect(payload?.model).toBe('test-model');
  expect(JSON.stringify(payload)).not.toContain('Branch reasoning');
  expect(JSON.stringify(await state(page))).not.toContain('test-secret');
});

test('exports and restores a complete workspace bundle', async ({ page }) => {
  await pasteSource(page, 'Exported source', 'Persistent evidence');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const exportDialog = page.getByRole('dialog', { name: '导出', exact: true });
  await exportDialog.getByRole('button', { name: '整个工作区', exact: true }).click();
  await exportDialog.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise,
    file = await download.path();
  expect(file).toBeTruthy();
  await clearCanvas(page);
  await expect(nodes(page)).toHaveCount(0);
  await page.locator('input[type="file"][accept=".gllm,.json"]').setInputFiles(file!);
  await confirmImport(page);
  await expect(nodes(page)).toHaveCount(4);
  await expect(nodes(page).last()).toContainText('Exported source');
});

test('initial workspace has no runtime exceptions and produces a review screenshot', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('button', { name: 'Fit canvas', exact: true }).click();
  await page.screenshot({ path: 'test-results/workspace.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('pen dragging uses both empty-space and answered-node placement rules', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  const port = (await page
    .getByRole('button', { name: 'Reference: Reading notes', exact: true })
    .boundingBox())!;
  const pen = async (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: type === 'mouseMoved' ? 0 : 1,
      pointerType: 'pen',
      force: 0.6,
    });
  await pen('mousePressed', port.x + 12, port.y + 12);
  await pen('mouseMoved', 685, 705);
  await pen('mouseReleased', 685, 705);
  await expect(questions(page)).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: '输入问题…', exact: true })).toBeFocused();
  await pen('mousePressed', port.x + 12, port.y + 12);
  await pen('mouseMoved', 800, 410);
  await pen('mouseReleased', 800, 410);
  await expect(page.locator('.placement-banner')).toBeVisible();
  await expect(questions(page)).toHaveCount(2);
  await pen('mousePressed', 1180, 220);
  await expect(questions(page)).toHaveCount(3);
  await pen('mouseReleased', 1180, 220);
  await expect(questions(page).last().locator('.reference-chip')).toHaveCount(2);
});

test('source moves, resizes and arrow routing preserve context and quotes', async ({ page }) => {
  const before = (await state(page)).canvases[0].nodes.map((n) => ({
    id: n.id,
    references: n.references,
    content: n.content,
    turns: n.turns,
  }));
  const document = page.locator('[data-kind="document"]');
  await drag(page, document.locator('.node-header'), { x: 350, y: 340 });
  const handle = (await document.locator('.resize-handle').boundingBox())!;
  await drag(page, document.locator('.resize-handle'), { x: handle.x + 70, y: handle.y + 40 });
  const route = page.locator('.route-handle').first();
  await expect(route).toHaveCSS('opacity', '0');
  await route.hover();
  await expect(route).toHaveCSS('opacity', '1');
  await drag(page, route, { x: 635, y: 530 });
  await expect.poll(async () => (await state(page)).canvases[0].nodes[2].references[0].route).toBeDefined();
  const after = (await state(page)).canvases[0].nodes.map((n) => ({
    id: n.id,
    references: n.references.map(({ route: _route, ...r }) => r),
    content: n.content,
    turns: n.turns,
  }));
  expect(after).toEqual(before);
  await page.getByRole('button', { name: 'Canvas menu', exact: true }).click();
  await page.getByRole('menuitem', { name: '自动布局', exact: true }).click();
  const laidOut = (await state(page)).canvases[0].nodes[2].references[0];
  expect(laidOut.sourceId).toBe(before[0].id);
});

test('continuous PDF windows retain independent scroll positions', async ({ page }) => {
  await clearCanvas(page);
  await page.getByRole('button', { name: 'Canvas menu', exact: true }).click();
  await page.getByRole('menuitem', { name: '导入文档', exact: true }).click();
  await page.locator('dialog input[type="file"]').setInputFiles([
    { name: 'first.pdf', mimeType: 'application/pdf', buffer: samplePdf() },
    { name: 'second.pdf', mimeType: 'application/pdf', buffer: samplePdf(90) },
  ]);
  const first = page.locator('[data-kind="document"]').first();
  const second = page.locator('[data-kind="document"]').nth(1);
  await expect(page.locator('.pdf-text-layer')).toHaveCount(4);
  await expect(second.locator('.pdf-text-layer').first()).toContainText('Independent branches');
  await expect(second.locator('.pdf-page').first()).toHaveAttribute('data-rotation', '90');
  await second.locator('.pdf-scroll').evaluate((element) => {
    element.scrollTop = (element.querySelector('[data-page-frame="1"]') as HTMLElement).offsetTop;
  });
  await expect(second.locator('.pdf-text-layer').nth(1)).toContainText('Second page');
  await expect(second.locator('.pdf-page').nth(1)).toHaveAttribute('data-rotation', '0');
  await expect(first.locator('.pdf-text-layer').first()).toContainText('Independent branches');
  expect(await first.locator('.pdf-scroll').evaluate((element) => element.scrollTop)).toBe(0);
  expect(await second.locator('.pdf-scroll').evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
});

test('touch pinch zooms the canvas while preserving the world point under the gesture center', async ({
  page,
}) => {
  await clearCanvas(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: 400, y: 400, id: 1 },
      { x: 600, y: 400, id: 2 },
    ],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      { x: 300, y: 400, id: 1 },
      { x: 700, y: 400, id: 2 },
    ],
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => (await state(page)).canvases[1]?.view.viewport.zoom).toBeCloseTo(2, 1);
  await expect(nodes(page)).toHaveCount(0);
});
