import { workspaceFixture } from '../fixtures/workspace';
import { loadReadingWorkspace, readingState as readWorkspace } from '../helpers/reading';
import { test, expect, type Page } from '@playwright/test';

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}
test.beforeEach(async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
});

test('the selection menu exposes only the free lasso switch', async ({ page }) => {
  await page.getByRole('button', { name: 'Selection shape', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Selection shape', exact: true });
  const toggle = menu.getByRole('switch', { name: 'Lasso', exact: true });
  await expect(menu.getByRole('switch')).toHaveCount(1);
  await expect(menu.getByRole('radio')).toHaveCount(0);
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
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
  await expect(page.locator('.selection-popover')).toHaveText('引出提问');
  await page.getByRole('button', { name: '引出提问' }).click();
  const workspace = await readWorkspace(page);
  expect(workspace.canvases[0].nodes.at(-1)!.references[0].selection.kind).toBe('text');
  await expect(page.locator('[data-kind=dialog][data-status=draft] textarea')).toBeFocused();
});

test('Alt drag in the body selects a rectangle without selecting the window', async ({ page }) => {
  const source = page.locator('[data-kind=document]');
  const surface = (await source.locator('.node-content').boundingBox())!;
  const heading = (await source.locator('h1').boundingBox())!;
  const from = { x: surface.x + surface.width - 18, y: heading.y + 8 };
  await page.keyboard.down('Alt');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 110, from.y + 100, { steps: 8 });
  await expect(page.locator('.gesture-layer .marquee')).toBeVisible();
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(page.locator('.selection-popover')).toHaveText('引出提问');
  await expect(source).not.toHaveClass(/node-selected/);
});

test('the title bar and six-pixel border select nodes with Shift', async ({ page }) => {
  const source = page.locator('[data-node-id="reading-notes"]');
  const other = page.locator('[data-node-id="branch"]');
  await source.locator('.node-heading').click();
  const box = (await other.boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.click(box.x + 3, box.y + 110);
  await page.keyboard.up('Shift');
  await expect(source).toHaveClass(/node-selected/);
  await expect(other).toHaveClass(/node-selected/);
});

test('one marquee selects a complete window and ink for movement, deletion and undo', async ({ page }) => {
  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'selection.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Selection material\n\nA short paragraph.'),
  });
  const source = page.locator('[data-kind=document]');
  const box = (await source.boundingBox())!;
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  await drag(page, { x: box.x + 80, y: box.y + 105 }, { x: box.x + 180, y: box.y + 110 });
  const inkStart = { x: box.x + box.width + 45, y: box.y + 230 };
  await drag(page, inkStart, { x: inkStart.x + 90, y: inkStart.y + 30 });
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
  const from = { x: box.x - 20, y: box.y - 15 },
    to = { x: inkStart.x + 125, y: box.y + box.height + 20 };
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await drag(page, from, { x: box.x + 75, y: box.y + 160 });
  await expect(source).not.toHaveClass(/node-selected/);
  await page.keyboard.press('Escape');
  await drag(page, from, to);
  await expect(source).toHaveClass(/node-selected/);
  await expect(page.locator('.ink-selection-actions')).toHaveCount(1);
  await expect.poll(async () => (await readWorkspace(page)).canvases.at(-1)?.ink.length).toBe(2);
  const before = (await readWorkspace(page)).canvases.at(-1)!;
  expect(before.ink.find((stroke) => stroke.anchor)?.anchor?.sourceId).toBe(before.nodes[0].id);
  const header = (await source.locator('.node-header').boundingBox())!;
  await drag(page, { x: header.x + 90, y: header.y + 25 }, { x: header.x + 130, y: header.y + 55 });
  await expect
    .poll(async () => (await readWorkspace(page)).canvases.at(-1)!.nodes[0].x)
    .toBeCloseTo(before.nodes[0].x + 40, 0);
  const moved = (await readWorkspace(page)).canvases.at(-1)!;
  const anchored = before.ink.find((stroke) => stroke.anchor)!;
  const free = before.ink.find((stroke) => !stroke.anchor)!;
  expect(moved.ink.find((stroke) => stroke.id === anchored.id)?.anchor).toMatchObject({
    sourceId: before.nodes[0].id,
  });
  expect(moved.ink.find((stroke) => stroke.id === free.id)?.points[0].x).toBeCloseTo(
    free.points[0].x + 40,
    0,
  );
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect
    .poll(async () => (await readWorkspace(page)).canvases.at(-1)!.nodes[0].x)
    .toBe(before.nodes[0].x);
  expect((await readWorkspace(page)).canvases.at(-1)!.ink).toEqual(before.ink);
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(0);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '0');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(1);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
});
