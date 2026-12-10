import { test, expect } from '@playwright/test';
import { multipagePdf } from '../fixtures/pdf';
import { configureSelection } from '../helpers/selection';
import { readingState } from '../helpers/reading';

test('continuous PDF pages render near the viewport and offscreen citations can be relocated', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await page.getByRole('button', { name: '添加来源', exact: true }).click();
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name: 'continuous.pdf', mimeType: 'application/pdf', buffer: multipagePdf() });
  const pdf = page.locator('[data-kind=document]');
  await expect(pdf.locator('.pdf-page-frame')).toHaveCount(12);
  await expect(pdf.locator('.pdf-text-layer').first()).toContainText('Continuous page 1', { timeout: 25000 });
  await expect(pdf.locator('canvas').last()).toHaveAttribute('width', '0');
  await pdf.locator('.pdf-scroll').evaluate((element) => {
    element.scrollTop = (element.querySelector('[data-page-frame="11"]') as HTMLElement).offsetTop;
  });
  await expect(pdf.locator('.pdf-text-layer').last()).toContainText('Continuous page 12');
  await expect(pdf.locator('canvas').first()).toHaveAttribute('width', '0');
  await expect(pdf.locator('.pdf-page-indicator')).toHaveText('12 / 12');
  await configureSelection(page, '矩形', { nodes: false, ink: false });
  const surface = (await pdf.locator('.pdf-page').last().boundingBox())!;
  await page.mouse.move(surface.x + 20, surface.y + 30);
  await page.mouse.down();
  await page.mouse.move(surface.x + 210, surface.y + 145, { steps: 12 });
  await page.mouse.up();
  await page.getByRole('button', { name: '从选区引出引用' }).click();
  const draft = page.locator('[data-kind=question]');
  await expect(draft).toHaveCount(1);
  await expect
    .poll(
      async () => (await readingState(page)).canvases.at(-1)!.nodes.at(-1)!.references[0].selection.pageIndex,
    )
    .toBe(11);
  await expect(pdf.locator('.pdf-page').last().locator('.reference-highlight rect')).toHaveCount(1);
  await pdf.locator('.pdf-scroll').evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(pdf.locator('.pdf-page-indicator')).toHaveText('1 / 12');
  await draft.locator('.reference-chip > button').first().click();
  await expect(pdf.locator('.pdf-page-indicator')).toHaveText('12 / 12');
  await expect(pdf.locator('.pdf-text-layer').last()).toContainText('Continuous page 12');
  const reference = (await readingState(page)).canvases.at(-1)!.nodes.at(-1)!.references[0];
  const color = await pdf
    .locator('.reference-highlight')
    .last()
    .evaluate((element) => getComputedStyle(element).fill);
  const arrowColor = await page
    .locator(`.reference-edge[data-reference-id="${reference.id}"] path`)
    .evaluate((element) => getComputedStyle(element).stroke);
  expect(arrowColor).toBe(color);
  await page.reload();
  await expect(pdf.locator('.pdf-text-layer').last()).toContainText('Continuous page 12', { timeout: 25000 });
  await expect(pdf.locator('.pdf-page').last().locator('.reference-highlight rect')).toHaveCount(1);
  // Older releases stored Blob records. Current releases must read both representations.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('graphicllm');
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction('assets', 'readwrite');
          const records = transaction.objectStore('assets').getAll();
          records.onsuccess = () => {
            for (const record of records.result)
              transaction
                .objectStore('assets')
                .put({ ...record, data: new Blob([record.data], { type: 'application/pdf' }) });
          };
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onerror = reject;
        };
        request.onerror = reject;
      }),
  );
  await page.reload();
  await expect(pdf.locator('.pdf-text-layer').last()).toContainText('Continuous page 12', { timeout: 25000 });
});

test('handwriting remains attached to the correct page in a continuous document', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await page.getByRole('button', { name: '添加来源', exact: true }).click();
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name: 'ink-pages.pdf', mimeType: 'application/pdf', buffer: multipagePdf(6) });
  const pdf = page.locator('[data-kind=document]');
  await expect(pdf.locator('.pdf-text-layer').first()).toContainText('Continuous page 1', { timeout: 25000 });
  await page.getByRole('button', { name: '手写', exact: true }).click();
  const draw = async (index: number) => {
    const box = (await pdf.locator('.pdf-page').nth(index).boundingBox())!;
    await page.mouse.move(box.x + 80, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 180, box.y + 120, { steps: 15 });
    await page.mouse.up();
  };
  const visibleInk = () =>
    page
      .locator('.ink-layer canvas')
      .first()
      .evaluate((element) => {
        const canvas = element as HTMLCanvasElement;
        return [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data].some(
          (value, i) => i % 4 === 3 && value > 0,
        );
      });
  await draw(0);
  await expect.poll(visibleInk).toBe(true);
  await pdf.locator('.pdf-scroll').evaluate((element) => {
    element.scrollTop = (element.querySelector('[data-page-frame="5"]') as HTMLElement).offsetTop;
  });
  await expect(pdf.locator('.pdf-text-layer').last()).toContainText('Continuous page 6');
  await expect.poll(visibleInk).toBe(false);
  await draw(5);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
  await expect.poll(visibleInk).toBe(true);
  const ink = (await readingState(page)).canvases.at(-1)!.ink;
  expect(ink[0].points.every((point) => point.anchor?.pageIndex === 0)).toBe(true);
  expect(ink[1].points.every((point) => point.anchor?.pageIndex === 5)).toBe(true);
  await pdf.locator('.pdf-scroll').evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect.poll(visibleInk).toBe(true);
});
