import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { emptyWorkspace, makeCanvas, makeNode } from '../../src/core/types';
import { encodeWorkspace } from '../../src/services/workspaceFile';
import { embeddedPng } from '../fixtures/markdown';
import { samplePdf } from '../fixtures/pdf';
import { workspaceFixture } from '../fixtures/workspace';
import { confirmImport, loadReadingWorkspace, readingState } from '../helpers/reading';

const drawer = (page: Page) => page.getByRole('complementary', { name: '工作区' });
const activeRow = (page: Page) => drawer(page).locator('.workspace-row[data-current="true"]');
const articles = (page: Page) => page.locator('.node-window');
const directory = (page: Page) => page.getByRole('button', { name: 'Canvas directory' });
const searchDialog = (page: Page) => page.getByRole('dialog', { name: '搜索', exact: true });
const searchBox = (page: Page) => searchDialog(page).getByRole('combobox', { name: '搜索', exact: true });

async function openDrawer(page: Page) {
  await page.getByRole('button', { name: '工作区', exact: true }).click();
  await expect(drawer(page)).toBeVisible();
  await expect(drawer(page)).toHaveCSS('width', '280px');
}

async function renameActive(page: Page, name: string) {
  await activeRow(page).getByRole('button', { name: '重命名', exact: true }).click();
  const field = activeRow(page).getByRole('textbox', { name: '重命名', exact: true });
  await field.fill(name);
  await field.press('Enter');
  await expect(activeRow(page).getByRole('button', { name, exact: true })).toBeVisible();
}

async function importMaterial(page: Page, name: string, buffer: Buffer, mimeType = 'text/plain') {
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page.locator('dialog input[type=file]').setInputFiles({ name, buffer, mimeType });
}

async function confirmDelete(page: Page) {
  const dialog = page.getByRole('dialog', { name: '确认删除' });
  await dialog.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

async function openExport(page: Page) {
  await page.locator('.sidebar').getByRole('button', { name: '导出', exact: true }).click();
  return page.getByRole('dialog', { name: '导出', exact: true });
}

async function exportedFile(page: Page, dialog: Locator) {
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloading;
  const path = await download.path();
  if (!path) throw new Error('The export did not produce a file.');
  await expect(dialog).toHaveCount(0);
  return { filename: download.suggestedFilename(), bytes: await readFile(path) };
}

test('new, renamed, copied, and deleted workspaces keep their own canvases and writer leases', async ({
  page,
}) => {
  await page.goto('/');
  await openDrawer(page);
  await renameActive(page, 'Atlas workspace');
  await drawer(page).getByRole('button', { name: 'Close', exact: true }).click();
  await importMaterial(page, 'atlas.txt', Buffer.from('Atlas material'));
  await expect(articles(page)).toContainText('Atlas material');
  const atlas = (await readingState(page)).id;

  await openDrawer(page);
  await drawer(page).getByRole('button', { name: '新建工作区', exact: true }).click();
  await expect(drawer(page)).toHaveCount(0);
  await expect(articles(page)).toHaveCount(0);
  await openDrawer(page);
  await renameActive(page, 'Bridge workspace');
  await drawer(page).getByRole('button', { name: 'Close', exact: true }).click();
  await importMaterial(page, 'bridge.txt', Buffer.from('Bridge material'));
  await expect(articles(page)).toContainText('Bridge material');

  await openDrawer(page);
  await drawer(page).getByRole('button', { name: 'Atlas workspace', exact: true }).click();
  await expect(articles(page)).toHaveCount(1);
  await expect(articles(page)).toContainText('Atlas material');
  expect((await readingState(page)).id).toBe(atlas);
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await navigator.locks.query()).held?.flatMap((lock) =>
          lock.name?.startsWith('graphicllm-ws-') ? [lock.name] : [],
        ),
      ),
    )
    .toEqual([`graphicllm-ws-${atlas}`]);
  const originalNode = await articles(page).getAttribute('data-node-id');

  await openDrawer(page);
  await activeRow(page).getByRole('button', { name: '复制副本', exact: true }).click();
  await expect(drawer(page)).toHaveCount(0);
  await expect(articles(page)).toContainText('Atlas material');
  expect(await articles(page).getAttribute('data-node-id')).not.toBe(originalNode);
  await openDrawer(page);
  await expect(
    activeRow(page).getByRole('button', { name: 'Atlas workspace（复制副本）', exact: true }),
  ).toBeVisible();
  await activeRow(page).getByRole('button', { name: '删除', exact: true }).click();
  await confirmDelete(page);
  await expect(drawer(page)).toHaveCount(0);
  await openDrawer(page);
  await expect(
    drawer(page).getByRole('button', { name: 'Atlas workspace（复制副本）', exact: true }),
  ).toHaveCount(0);
  await drawer(page).getByRole('button', { name: 'Bridge workspace', exact: true }).click();
  await expect(articles(page)).toContainText('Bridge material');
  await expect(articles(page)).toHaveCount(1);
});

test('restores the pre-import backup and replaces the last deleted workspace with a blank one', async ({
  page,
}) => {
  await page.goto('/');
  await importMaterial(page, 'original.txt', Buffer.from('Original notebook text'));
  await expect(articles(page)).toContainText('Original notebook text');
  const original = (await readingState(page)).id;
  const replacement = emptyWorkspace();
  replacement.workspace.name = 'Replacement workspace';
  const bundle = await encodeWorkspace(replacement);
  await page.locator('input[accept=".gllm,.json"]').setInputFiles({
    name: 'replacement.gllm',
    mimeType: 'application/x-graphicllm',
    buffer: Buffer.from(await bundle.arrayBuffer()),
  });
  await confirmImport(page, '替换当前工作区');
  await expect(articles(page)).toHaveCount(0);
  await openDrawer(page);
  await expect(
    activeRow(page).getByRole('button', { name: 'Replacement workspace', exact: true }),
  ).toBeVisible();
  const backups = drawer(page).getByRole('region', { name: '恢复备份' });
  await backups.getByRole('button', { name: '恢复', exact: true }).click();
  await expect(drawer(page)).toHaveCount(0);
  await expect(articles(page)).toContainText('Original notebook text');
  expect((await readingState(page)).id).toBe(original);

  await openDrawer(page);
  await activeRow(page).getByRole('button', { name: '删除', exact: true }).click();
  await confirmDelete(page);
  await expect(drawer(page)).toHaveCount(0);
  await expect(articles(page)).toHaveCount(0);
  expect((await readingState(page)).id).not.toBe(original);
  await openDrawer(page);
  await expect(drawer(page).locator('.workspace-row')).toHaveCount(1);
});

test('global search reopens closed canvases, restores archived nodes and reveals a PDF page hit', async ({
  page,
}) => {
  const records = workspaceFixture();
  const closed = makeCanvas(records.workspace.id, 'Offscreen canvas');
  records.canvases.push(closed);
  records.workspace.closedTabs = [{ canvasId: closed.id, index: 1 }];
  const hidden = {
    ...makeNode('document', { x: 2400, y: 720 }, 'Distant record'),
    canvasId: closed.id,
    seq: records.workspace.nextSeq++,
    content: 'The remote observation appears here.',
  };
  const archived = {
    ...makeNode('document', { x: 1800, y: 50 }, 'Archived record'),
    canvasId: closed.id,
    seq: records.workspace.nextSeq++,
    content: 'An archive-exclusive observation cites the remote observation.',
    archivedAt: new Date().toISOString(),
  };
  records.nodes.push(hidden, archived);
  await loadReadingWorkspace(page, records);

  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
  await importMaterial(page, 'Field report.pdf', samplePdf(), 'application/pdf');
  const pdfTitle = '新画布 1';
  await expect(page.locator('.pdf-text-layer').first()).toContainText('Independent branches');
  await page.getByRole('button', { name: `Close canvas: ${pdfTitle}`, exact: true }).click();

  await page.keyboard.press('ControlOrMeta+k');
  await expect(searchBox(page)).toBeFocused();
  await expect(searchDialog(page)).toHaveCSS('width', '640px');
  await searchBox(page).fill('remote observation');
  const matches = searchDialog(page).getByRole('option');
  await expect(matches).toHaveCount(2);
  await expect(matches.first()).toContainText('Offscreen canvas');
  await searchBox(page).press('ArrowDown');
  await expect(matches.nth(1)).toHaveAttribute('aria-selected', 'true');
  await searchBox(page).press('ArrowUp');
  await searchBox(page).press('Enter');
  await expect(page.locator('.canvas-tab.active')).toContainText('Offscreen canvas');
  const row = page.locator(`[data-node-id="${hidden.id}"]`);
  await expect(row.locator('.node-search-highlights [data-pulse=true]')).toBeVisible();
  await expect
    .poll(async () => {
      const card = await row.boundingBox();
      const stage = await page.getByTestId('canvas').boundingBox();
      return card && stage ? Math.abs(card.x + card.width / 2 - stage.x - stage.width / 2) : Infinity;
    })
    .toBeLessThan(8);

  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await searchDialog(page).getByRole('button', { name: '已归档', exact: true }).click();
  await searchBox(page).fill('archive-exclusive');
  await searchBox(page).press('Enter');
  await expect(articles(page).filter({ hasText: 'Archived record' })).toContainText(
    'An archive-exclusive observation',
  );

  await page.keyboard.press('ControlOrMeta+k');
  await searchDialog(page).getByRole('button', { name: '文档与 PDF', exact: true }).click();
  await searchBox(page).fill('Second page');
  await expect(searchDialog(page).getByRole('option')).toContainText('p.2');
  await searchBox(page).press('ArrowDown');
  await expect(searchDialog(page).getByRole('option', { selected: true })).toContainText('Field report');
  await searchBox(page).press('Enter');
  const pdf = articles(page).filter({ hasText: 'Field report' });
  await expect(page.locator('.canvas-tab.active')).toContainText(pdfTitle);
  await expect(pdf.locator('.node-search-highlights [data-pulse=true]')).toBeVisible();
  await expect(pdf.getByLabel('Page', { exact: true })).toHaveText('2 / 2');
  await expect(pdf.locator('.node-search-highlights [data-pulse=true]')).toHaveCount(0);

  await pdf.locator('.node-heading strong').click();
  await page.keyboard.press('ControlOrMeta+f');
  const find = pdf.getByRole('search', { name: '搜索' });
  await find.getByRole('searchbox').fill('Independent branches');
  await expect(find.locator('output')).toHaveText('1/1');
  await expect(pdf.getByLabel('Page', { exact: true })).toHaveText('1 / 2');
});

test('canvas directory distinguishes open and closed tabs and confirms permanent deletion', async ({
  page,
}) => {
  await loadReadingWorkspace(page, workspaceFixture());
  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
  await page.getByRole('button', { name: 'Close canvas: 阅读与探索', exact: true }).click();
  await directory(page).click();
  const menu = page.getByRole('menu', { name: '画布' });
  const closed = menu.getByRole('group', { name: 'Closed canvases' });
  await expect(menu.getByRole('group', { name: 'Open canvases' })).toContainText('新画布 1');
  await closed.getByRole('menuitem', { name: '阅读与探索' }).click();
  await expect(articles(page)).toHaveCount(3);
  await directory(page).click();
  const row = menu.locator('.canvas-directory-row').filter({ hasText: '阅读与探索' });
  await row.getByRole('menuitem', { name: '删除', exact: true }).click();
  await confirmDelete(page);
  await expect(articles(page)).toHaveCount(0);
  await directory(page).click();
  await expect(menu.getByText('阅读与探索', { exact: true })).toHaveCount(0);
  await expect
    .poll(async () => (await readingState(page)).canvases.map(({ title }) => title))
    .toEqual(['新画布 1']);
});

test('Cmd+F navigates node occurrences and searches the current canvas from blank space', async ({
  page,
}) => {
  await loadReadingWorkspace(page, workspaceFixture());
  const node = page.locator('[data-node-id=reading-notes]');
  await node.locator('.node-heading strong').click();
  await page.keyboard.press('ControlOrMeta+f');
  const find = node.getByRole('search', { name: '搜索' });
  await expect(find).toHaveCSS('width', '320px');
  await find.getByRole('searchbox').fill('Extended reading');
  await expect(find.locator('output')).toHaveText('1/12');
  await find.getByRole('button', { name: 'Previous match' }).click();
  await expect(find.locator('output')).toHaveText('12/12');
  await expect
    .poll(() => node.locator('.node-scroll').evaluate((element) => element.scrollTop))
    .toBeGreaterThan(140);
  await expect(node.locator('.node-search-highlights [data-active=true]')).toBeVisible();
  await find.getByRole('button', { name: 'Next match' }).click();
  await expect(find.locator('output')).toHaveText('1/12');
  await find.getByRole('searchbox').press('Escape');
  await expect(find).toHaveCount(0);

  await page.getByTestId('canvas').click({ position: { x: 1130, y: 650 } });
  await page.keyboard.press('ControlOrMeta+f');
  await expect(searchDialog(page).getByRole('button', { name: '当前画布', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await searchBox(page).press('Escape');
  await expect(searchDialog(page)).toHaveCount(0);
});

test('unified export emits a workspace, referenced Markdown, selectable print content and 2x PNG', async ({
  page,
}) => {
  const records = workspaceFixture();
  records.nodes[2].turns[0].answer += '\n\nThe computed result is $x^2$.\n\n' + `![Evidence](${embeddedPng})`;
  await loadReadingWorkspace(page, records);

  let dialog = await openExport(page);
  await expect(dialog).toHaveCSS('width', '540px');
  await expect(dialog.getByRole('button', { name: '选中节点', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: '整个工作区', exact: true }).click();
  const gllm = await exportedFile(page, dialog);
  const manifest = JSON.parse(strFromU8(unzipSync(gllm.bytes)['workspace.json']));
  expect(gllm.filename).toMatch(/\.gllm$/);
  expect(manifest.version).toBe(2);
  expect(manifest.nodes).toHaveLength(3);

  dialog = await openExport(page);
  await dialog.getByRole('button', { name: 'Markdown (.md)', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '整个工作区', exact: true })).toBeDisabled();
  const markdown = await exportedFile(page, dialog);
  expect(markdown.filename).toMatch(/\.zip$/);
  const files = unzipSync(markdown.bytes);
  const body = strFromU8(files['index.md']);
  expect(body).toContain('> 引用自《Reading notes》');
  expect(body.indexOf('## Reading notes')).toBeLessThan(body.indexOf('## Branch reasoning'));
  expect(files['assets/embedded-1.png']).toBeDefined();

  await page.evaluate(() => {
    window.print = () => {
      document.documentElement.dataset.printRequested = 'true';
    };
  });
  dialog = await openExport(page);
  await dialog.getByRole('button', { name: '打印 / 导出 PDF', exact: true }).click();
  await dialog.getByRole('button', { name: '导出', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-print-requested', 'true');
  await page.emulateMedia({ media: 'print' });
  const print = page.locator('.print-pages');
  await expect(print).toBeVisible();
  await expect(print.locator('.katex')).toHaveCount(1);
  await expect(print.locator('blockquote')).toContainText('引用自《Reading notes》');
  const selectable = await print
    .locator('.print-turn p')
    .first()
    .evaluate((paragraph) => {
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return selection?.toString();
    });
  expect(selectable).toContain('separate observations');
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.emulateMedia({ media: 'screen' });
  await expect(dialog).toHaveCount(0);

  dialog = await openExport(page);
  await dialog.getByRole('button', { name: '画布图像 (.png)', exact: true }).click();
  await dialog.getByRole('button', { name: 'White', exact: true }).click();
  const png = await exportedFile(page, dialog);
  expect(png.filename).toMatch(/\.png$/);
  expect(png.bytes.subarray(1, 4).toString()).toBe('PNG');
  expect(png.bytes.readUInt32BE(16)).toBe(2134);
  expect(png.bytes.readUInt32BE(20)).toBe(1742);
});
