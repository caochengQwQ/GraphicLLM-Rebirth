import { workspaceFixture } from '../fixtures/workspace';
import { loadReadingWorkspace } from '../helpers/reading';
import { expect, test, type Page } from '@playwright/test';

async function stroke(page: Page, y: number) {
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  await page.mouse.move(500, y);
  await page.mouse.down();
  await page.mouse.move(820, y + 35, { steps: 32 });
  await page.mouse.up();
}
test.beforeEach(async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
});

test('menus dismiss outside and stay beside their trigger after canvas zoom', async ({ page }) => {
  await page.getByRole('button', { name: 'Selection shape', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Selection shape' })).toBeVisible();
  await page.mouse.click(1300, 850);
  await expect(page.getByRole('menu', { name: 'Selection shape' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Canvas menu', exact: true }).click();
  await page.getByRole('button', { name: 'Canvas menu', exact: true }).click();
  await expect(page.getByRole('menu', { name: '画布' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  const trigger = page.locator('[data-kind=document]').getByRole('button', { name: /^Node menu:/ });
  await trigger.click();
  const anchor = (await trigger.boundingBox())!,
    menu = page.locator('.node-menu');
  const rect = (await menu.boundingBox())!;
  expect(Math.abs(rect.y - anchor.y - anchor.height)).toBeLessThan(20);
  expect(rect.width).toBe(208);
  await expect(menu.locator('.dock-options button')).toHaveText(['浮动', '贴左', '贴右']);
  await expect(menu.locator('.menu-divider + button')).toHaveText('删除');
  await expect(trigger).toHaveCSS('outline-style', 'none');
  expect(rect.x).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('eraser sweeps strokes, undo restores them, and a marquee can move, copy and delete ink', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
  await stroke(page, 600);
  await stroke(page, 730);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
  await page.getByRole('button', { name: 'Eraser', exact: true }).click();
  await page.mouse.move(650, 550);
  await page.mouse.down();
  await page.mouse.move(650, 680);
  await page.mouse.up();
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '1');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.mouse.move(470, 570);
  await page.mouse.down();
  await page.mouse.move(850, 660, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: '删除', exact: true })).toBeVisible();
  await page.mouse.move(660, 620);
  await page.mouse.down();
  await page.mouse.move(710, 590, { steps: 5 });
  await page.mouse.up();
  await page.getByRole('button', { name: '复制', exact: true }).click();
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '3');
  await page.getByRole('button', { name: '引出提问', exact: true }).click();
  await expect(page.locator('[data-kind=dialog] .node-attached-image')).toBeVisible();
  await expect(page.locator('[data-kind=dialog] .reference-chip')).toHaveCount(0);
});

test('a long stroke does not read layout or rebuild DOM per sample', async ({ page }) => {
  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  const result = await page.evaluate(async () => {
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
    const root = document.querySelector('.canvas')!;
    const emit = (type: string, x: number, y: number) =>
      root.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerType: 'pen',
          pointerId: 77,
          clientX: x,
          clientY: y,
          pressure: 0.6,
          button: 0,
        }),
      );
    emit('pointerdown', 400, 650);
    await new Promise(requestAnimationFrame);
    const original = Element.prototype.getBoundingClientRect;
    let reads = 0,
      changes = 0;
    Element.prototype.getBoundingClientRect = function () {
      reads++;
      return original.call(this);
    };
    const observer = new MutationObserver((items) => {
      changes += items.filter((item) => !(item.target instanceof HTMLCanvasElement)).length;
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true });
    const start = performance.now();
    for (let i = 0; i < 1200; i++) emit('pointermove', 400 + i * 0.5, 650 + Math.sin(i / 30) * 30);
    const samplingMs = performance.now() - start,
      samplingReads = reads;
    await new Promise(requestAnimationFrame);
    const during = { reads: samplingReads, changes, samplingMs };
    Element.prototype.getBoundingClientRect = original;
    observer.disconnect();
    emit('pointerup', 1000, 650);
    return during;
  });
  expect(result.reads).toBe(0);
  expect(result.changes).toBe(0);
  expect(result.samplingMs).toBeLessThan(500);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '1');
});

test('independent capture window crops and hands off an image question without overwriting the main workspace', async ({
  page,
}) => {
  const requests: Record<string, unknown>[] = [];
  await page.route('https://capture.test/v1/responses', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"response.output_text.delta","delta":"Image received"}\n\ndata: {"type":"response.completed"}\n\n',
    });
  });
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByLabel('Base URL', { exact: true }).fill('https://capture.test/v1');
  await page.getByLabel('Model ID', { exact: true }).fill('vision-test');
  await page.getByLabel('API Key', { exact: true }).fill('test-secret');
  await page.getByRole('button', { name: '保存' }).click();
  const popupEvent = page.waitForEvent('popup');
  await page.getByRole('button', { name: '摘录窗口', exact: true }).click();
  const popup = await popupEvent;
  await expect(popup.locator('.capture-window')).toBeVisible();
  await expect(popup.locator('.app-shell')).toHaveCount(0);
  await expect(popup.getByRole('switch', { name: 'Sync to canvas' })).not.toBeChecked();
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 240;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#e45151';
    ctx.fillRect(0, 0, 200, 240);
    ctx.fillStyle = '#3775c8';
    ctx.fillRect(200, 0, 200, 240);
    return canvas.toDataURL();
  });
  await popup.locator('input[type=file]').setInputFiles({
    name: 'screen.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image.split(',')[1], 'base64'),
  });
  const box = (await popup.getByAltText('Capture preview').boundingBox())!;
  await popup.mouse.move(box.x + 5, box.y + 5);
  await popup.mouse.down();
  await popup.mouse.move(box.x + box.width * 0.45, box.y + box.height - 5);
  await popup.mouse.up();
  await popup.getByRole('textbox', { name: '输入问题…' }).fill('Explain the red part');
  await popup.getByRole('button', { name: '发送', exact: true }).click();
  await expect(popup.getByLabel('摘录窗口')).toContainText('Image received');
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
  await popup.getByRole('button', { name: 'Edit capture', exact: true }).click();
  await popup.getByRole('switch', { name: 'Sync to canvas' }).check();
  await popup.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(4);
  const question = page.locator('[data-kind=dialog]').last();
  await expect(question).toHaveAttribute('data-status', 'answered');
  await expect(question).toContainText('Image received');
  await expect(popup.getByLabel('摘录窗口')).toContainText('Image received');
  await expect(question.locator('.reference-chip')).toHaveCount(0);
  expect(JSON.stringify(requests)).toContain('input_image');
  expect(JSON.stringify(requests)).toContain('Explain the red part');
  const dimensions = await question
    .locator('img')
    .evaluate((img: HTMLImageElement) => ({ width: img.naturalWidth, height: img.naturalHeight }));
  expect(dimensions.width).toBeLessThan(200);
  expect(dimensions.height).toBeGreaterThan(200);
  await popup.reload();
  await page.reload();
  await expect(page.locator('[data-node-id]')).toHaveCount(4);
});

test('Pencil actions switch the previous tool and dismiss the palette normally', async ({ page }) => {
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  await page.getByRole('button', { name: 'Pan', exact: true }).click();
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('graphicllm:pencil', { detail: 'previous' })),
  );
  await expect(page.getByTestId('canvas')).toHaveClass(/tool-pen/);
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('graphicllm:pencil', { detail: 'palette' })),
  );
  await expect(page.getByRole('menu', { name: 'Pen options', exact: true })).toBeVisible();
  await page.mouse.click(1300, 800);
  await expect(page.getByRole('menu', { name: 'Pen options', exact: true })).toHaveCount(0);
});
