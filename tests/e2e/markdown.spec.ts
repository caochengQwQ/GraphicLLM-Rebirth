import { confirmImport, readingState } from '../helpers/reading';
import { test, expect, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { markdownDocument, embeddedPng } from '../fixtures/markdown';

async function addSource(page: Page) {
  await page.getByRole('button', { name: 'Canvas menu', exact: true }).click();
  await page.getByRole('menuitem', { name: '导入文档', exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
});

test('imports Markdown, renders offline, follows a local heading, and survives portable save/restore', async ({
  page,
}) => {
  await addSource(page);
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'Reading.MARKDOWN',
    mimeType: 'text/markdown',
    buffer: Buffer.from(markdownDocument),
  });
  const node = page.locator('[data-kind=document]');
  await expect(node.locator('h1')).toHaveText('Markdown reading');
  await expect(node.locator('table tbody tr')).toHaveCount(2);
  await expect(node.locator('input[type=checkbox]')).toHaveCount(2);
  await expect(node.locator('.hljs-keyword')).toHaveText('const');
  await expect(node.locator('.katex-display')).toHaveCount(1);
  await expect(node.locator('.markdown-image')).toHaveJSProperty('naturalWidth', 1);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        await document.fonts.ready;
        return document.fonts.check('16px KaTeX_Main');
      }),
    )
    .toBe(true);
  await node.getByRole('link', { name: 'Jump to details' }).click();
  await expect
    .poll(() => node.locator('.node-scroll').evaluate((element) => element.scrollTop))
    .toBeGreaterThan(100);
  await expect(page).toHaveURL('/');
  await node.locator('.node-scroll').evaluate((element) => (element.scrollTop = 0));
  await page.screenshot({ path: 'test-results/markdown-document.png' });

  await page.getByRole('button', { name: '导出', exact: true }).click();
  const saving = page.waitForEvent('download');
  await page
    .getByRole('dialog', { name: '导出', exact: true })
    .getByRole('button', { name: '导出', exact: true })
    .click();
  const bundle = (await (await saving).path())!;
  const manifest = JSON.parse(strFromU8(unzipSync(await readFile(bundle))['workspace.json']));
  const saved = manifest.nodes.find(
    (item: { canvasId: string }) => item.canvasId === manifest.workspace.activeCanvasId,
  );
  expect(saved).toMatchObject({ content: markdownDocument, documentFormat: 'markdown' });
  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
  await page.locator('input[accept=".gllm,.json"]').setInputFiles(bundle);
  await confirmImport(page);
  await expect(node.locator('table')).toHaveCount(1);
  await expect(node.locator('.katex-display')).toHaveCount(1);
  await page.reload();
  await expect(node.locator('h1')).toHaveText('Markdown reading');
});

test('previews pasted documents and preserves plain-text formatting', async ({ page }) => {
  await addSource(page);
  await page.getByRole('button', { name: '粘贴内容', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Pasted reading');
  await page.getByLabel('Content', { exact: true }).fill(markdownDocument);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByLabel('Preview').locator('table')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Format', exact: true }).selectOption('text');
  await expect(page.getByLabel('Preview').locator('table')).toHaveCount(0);
  await expect(page.getByLabel('Preview')).toContainText('# Markdown reading');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Content', { exact: true })).toHaveValue(markdownDocument);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  const node = page.locator('[data-kind=document]');
  await expect(node.locator('.plain-text-content')).toContainText('# Markdown reading');
  await expect.poll(async () => (await readingState(page)).canvases.at(-1)?.nodes.length).toBe(1);
  await page.reload();
  await expect(node.locator('.plain-text-content')).toContainText('**formatted evidence**');
});

test('blocks external Markdown images and keeps text reference offsets stable', async ({ page }) => {
  let requests = 0;
  await page.route('https://images.example.test/figure.png', (route) => {
    requests++;
    return route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(embeddedPng.split(',')[1], 'base64'),
    });
  });
  const content =
    '![Remote figure](https://images.example.test/figure.png)\n\nA stable passage to reference.\n';
  await addSource(page);
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name: 'references.md', mimeType: 'text/markdown', buffer: Buffer.from(content) });
  const node = page.locator('[data-kind=document]');
  await expect(node.locator('.image-placeholder')).toHaveText('Remote figure');
  expect(requests).toBe(0);
  await node.locator('p').last().selectText();
  await node.locator('p').last().dispatchEvent('pointerup', { pointerType: 'mouse' });
  await expect(page.locator('.selection-popover')).toHaveText('引出提问');
  const handle = (await page.getByRole('button', { name: '引出提问' }).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(1000, 420, { steps: 12 });
  await page.mouse.up();
  const reference = page.locator('.reference-chip button').first();
  await expect(reference).toContainText('A stable passage to reference.');
  await expect(node.locator('.markdown-image')).toHaveCount(0);
  expect(requests).toBe(0);
  await reference.click();
  const highlight = (await node.locator('.text-selection-highlight').boundingBox())!;
  const paragraph = await node
    .locator('p')
    .last()
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().toJSON();
    });
  expect(highlight.y).toBeCloseTo(paragraph.y, 0);
  expect(highlight.height).toBeGreaterThan(0);
  expect(highlight.width).toBeGreaterThan(50);
});
