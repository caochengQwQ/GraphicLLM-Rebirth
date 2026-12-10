import { test, expect, type Page } from '@playwright/test';
import { configureSelection } from '../helpers/selection';
import type { Workspace } from '../../src/core/types';

async function readWorkspace(page: Page): Promise<Workspace> {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open('graphicllm');
        request.onsuccess = () => {
          const read = request.result.transaction('workspace').objectStore('workspace').get('current');
          read.onsuccess = () => {
            resolve(read.result);
            request.result.close();
          };
        };
      }),
  );
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
});

test('selection shape and target filters are separate controls shared with the Pencil palette', async ({
  page,
}) => {
  await page.getByRole('button', { name: '选择方式', exact: true }).click();
  const menu = page.getByRole('menu', { name: '选择方式菜单', exact: true });
  await expect(menu.getByRole('radio')).toHaveCount(3);
  await expect(menu.getByRole('switch')).toHaveCount(2);
  await expect(menu.getByRole('radio', { name: '文本', exact: true })).toBeChecked();
  await menu.getByRole('radio', { name: '自由', exact: true }).check();
  await menu.getByRole('switch', { name: '框选笔迹' }).check();
  await expect(menu.getByRole('radio', { name: '自由', exact: true })).toBeChecked();
  await expect(menu.locator('p')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/selection-options.png' });
  await page.getByRole('button', { name: '选择方式', exact: true }).click();
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('graphicllm:pencil', { detail: 'palette' })),
  );
  const palette = page.getByRole('menu', { name: '画笔选项', exact: true });
  await expect(palette.getByRole('radio', { name: '自由', exact: true })).toBeChecked();
  await expect(palette.getByRole('switch', { name: '框选节点' })).toBeChecked();
  await expect(palette.getByRole('switch', { name: '框选笔迹' })).toBeChecked();
  await palette.getByRole('switch', { name: '框选节点' }).uncheck();
  await palette.getByRole('radio', { name: '矩形', exact: true }).check();
  await page.getByRole('button', { name: '画笔选项', exact: true }).click();
  await page.getByRole('button', { name: '选择方式', exact: true }).click();
  await expect(menu.getByRole('radio', { name: '矩形', exact: true })).toBeChecked();
  await expect(menu.getByRole('switch', { name: '框选节点' })).not.toBeChecked();
});

test('text mode uses native glyph selection and creates a text-focused question', async ({ page }) => {
  const paragraph = page.locator('[data-kind=document] .node-content p').first();
  const positions = await paragraph.evaluate((element) => {
    const text = element.firstChild!;
    const position = (offset: number) => {
      const range = document.createRange();
      range.setStart(text, offset);
      range.setEnd(text, offset + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.x + rect.width * 0.2, y: rect.y + rect.height / 2 };
    };
    return { from: position(0), to: position(15) };
  });
  await page.mouse.move(positions.from.x, positions.from.y);
  await page.mouse.down();
  await page.mouse.move(positions.to.x, positions.to.y, { steps: 15 });
  await expect(page.locator('.marquee')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('.selection-popover')).toContainText('文字片段');
  await page.getByRole('button', { name: '从选区引出引用' }).click();
  const workspace = await readWorkspace(page);
  expect(workspace.canvases[0].nodes.at(-1)!.references[0].selection.kind).toBe('text');
  await expect(page.locator('[data-kind=question][data-status=draft] textarea')).toBeFocused();
});

test('text mode falls back to a visible rectangle in whitespace inside a material', async ({ page }) => {
  await configureSelection(page, '文本', { nodes: false, ink: false });
  const source = page.locator('[data-kind=document]');
  const surface = (await source.locator('.node-content').boundingBox())!;
  const heading = (await source.locator('h1').boundingBox())!;
  const from = { x: surface.x + surface.width - 5, y: heading.y + 8 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 110, from.y + 100, { steps: 8 });
  await expect(page.locator('.gesture-layer .marquee')).toBeVisible();
  await expect(page.getByTestId('canvas')).toHaveAttribute('data-selection-shape', 'text');
  await page.mouse.up();
  await expect(page.locator('.selection-popover')).toContainText('区域选区');
  await expect(source).not.toHaveClass(/node-selected/);
});

test('node and ink filters support mixed selection, movement, deletion, and one-step undo', async ({
  page,
}) => {
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await page.getByRole('button', { name: '添加来源', exact: true }).click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'selection.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Selection material\n\nA short paragraph.'),
  });
  const source = page.locator('[data-kind=document]');
  const box = (await source.boundingBox())!;
  await page.getByRole('button', { name: '手写', exact: true }).click();
  await drag(page, { x: box.x + 80, y: box.y + 105 }, { x: box.x + 180, y: box.y + 110 });
  const inkStart = { x: box.x + box.width + 45, y: box.y + 230 };
  await drag(page, inkStart, { x: inkStart.x + 90, y: inkStart.y + 30 });
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
  const from = { x: box.x - 20, y: box.y - 15 },
    to = { x: inkStart.x + 125, y: box.y + box.height + 20 };
  for (const targets of [
    { nodes: true, ink: false },
    { nodes: false, ink: true },
    { nodes: false, ink: false },
    { nodes: true, ink: true },
  ]) {
    await configureSelection(page, '矩形', targets);
    await drag(page, from, to);
    await expect(source).toHaveClass(targets.nodes ? /node-selected/ : /^(?!.*node-selected)/);
    await expect(page.locator('.ink-selection-actions')).toHaveCount(targets.ink ? 1 : 0);
    await expect(page.locator('.selection-actions')).toHaveCount(targets.nodes || targets.ink ? 1 : 0);
  }
  const before = (await readWorkspace(page)).canvases.at(-1)!;
  expect(before.ink[0].points[0].anchor?.sourceId).toBe(before.nodes[0].id);
  const header = (await source.locator('.node-header').boundingBox())!;
  await drag(page, { x: header.x + 90, y: header.y + 25 }, { x: header.x + 130, y: header.y + 55 });
  await expect
    .poll(async () => (await readWorkspace(page)).canvases.at(-1)!.nodes[0].x)
    .toBeCloseTo(before.nodes[0].x + 40, 0);
  const moved = (await readWorkspace(page)).canvases.at(-1)!;
  expect(moved.ink[0].points[0].x).toBeCloseTo(before.ink[0].points[0].x + 40, 0);
  expect(moved.ink[0].points[0].anchor!.point.x).toBeCloseTo(before.ink[0].points[0].anchor!.point.x, 5);
  expect(moved.ink[1].points[0].x).toBeCloseTo(before.ink[1].points[0].x + 40, 0);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect
    .poll(async () => (await readWorkspace(page)).canvases.at(-1)!.nodes[0].x)
    .toBe(before.nodes[0].x);
  expect((await readWorkspace(page)).canvases.at(-1)!.ink).toEqual(before.ink);
  await page.getByRole('button', { name: '删除选中内容', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(0);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '0');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(1);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
});
