import { expect, test, type Locator, type Page } from '@playwright/test';
import type { EdgePort, Point, Rect } from '../../src/core/types';
import { readingWorkspace } from '../fixtures/reading';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

function workspace() {
  const records = readingWorkspace();
  const [source, , target] = records.nodes;
  Object.assign(source, { x: 140, y: 240, width: 400, height: 400 });
  Object.assign(target, { x: 800, y: 400, width: 400, height: 320 });
  target.references[0].selection = { kind: 'whole', quote: '' };
  records.nodes = [source, target];
  records.viewStates[0].dock = {};
  return records;
}

type Field = 'fromAnchor' | 'toAnchor';
const handle = (page: Page, field: Field) => page.locator(`.edge-anchor-handle[data-anchor="${field}"]`);
const card = (page: Page, field: Field) =>
  page.locator(field === 'fromAnchor' ? '.source-node' : '.question-node');
const path = (page: Page) => page.locator('.reference-edge > .edge-line');
const reference = async (page: Page) => (await readingState(page)).canvases[0].nodes.at(-1)!.references[0];

async function selectTarget(page: Page) {
  await card(page, 'toAnchor').locator('.node-icon').click();
  await expect(handle(page, 'toAnchor')).toBeVisible();
}

async function center(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function position(rect: Rect, { side, offset }: EdgePort): Point {
  const x = rect.x + rect.width * offset;
  const y = rect.y + rect.height * offset;
  switch (side) {
    case 'top':
      return { x, y: rect.y - 2 };
    case 'bottom':
      return { x, y: rect.y + rect.height + 2 };
    case 'left':
      return { x: rect.x - 2, y };
    case 'right':
      return { x: rect.x + rect.width + 2, y };
  }
}

async function checkPosition(page: Page, field: Field, port: EdgePort) {
  const expected = position((await card(page, field).boundingBox())!, port);
  await expect
    .poll(async () => {
      const visible = await center(handle(page, field));
      const endpoint = await path(page).evaluate((el, isStart) => {
        const line = el as SVGPathElement;
        const p = line
          .getPointAtLength(isStart ? 0 : line.getTotalLength())
          .matrixTransform(line.getScreenCTM()!);
        return { x: p.x, y: p.y };
      }, field === 'fromAnchor');
      return Math.max(
        Math.hypot(visible.x - expected.x, visible.y - expected.y),
        Math.hypot(endpoint.x - expected.x, endpoint.y - expected.y),
      );
    })
    .toBeLessThan(1);
}

async function drag(page: Page, field: Field, port: EdgePort, destination?: Point) {
  const before = (await reference(page))[field];
  const start = await center(handle(page, field));
  const end = destination ?? position((await card(page, field).boundingBox())!, port);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await checkPosition(page, field, port);
  expect((await reference(page))[field]).toEqual(before);
  await page.mouse.up();
  await expect.poll(async () => (await reference(page))[field]?.side).toBe(port.side);
  expect((await reference(page))[field]!.offset).toBeCloseTo(port.offset, 2);
}

test('两端可沿四边移动，缩放下调整节点大小和刷新保留比例', async ({ page }) => {
  const records = workspace();
  records.viewStates[0].viewport = { x: 50, y: 30, zoom: 0.8 };
  await loadReadingWorkspace(page, records);
  await selectTarget(page);
  for (const side of ['left', 'right', 'bottom', 'top'] as const) {
    await drag(page, 'fromAnchor', { side, offset: 0.25 });
    await drag(page, 'toAnchor', { side, offset: 0.75 });
  }
  const from = { side: 'top', offset: 0.25 } as const;
  const to = { side: 'bottom', offset: 0.75 } as const;
  await drag(page, 'toAnchor', to);
  for (const field of ['fromAnchor', 'toAnchor'] as const) {
    const node = card(page, field);
    const before = (await node.boundingBox())!;
    const start = await center(node.locator('.resize-handle'));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 80, start.y + 48, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await node.boundingBox())!.width).toBeCloseTo(before.width + 80, 0);
    await expect(page.locator('.reference-edge')).toHaveClass(/edge-selected/);
    await checkPosition(page, field, field === 'fromAnchor' ? from : to);
  }
  await expect
    .poll(async () => (await readingState(page)).canvases[0].nodes.map((n) => n.width))
    .toEqual([500, 500]);
  await page.reload();
  await selectTarget(page);
  await checkPosition(page, 'fromAnchor', from);
  await checkPosition(page, 'toAnchor', to);
});

test('悬停显示手柄，拖动和双击恢复自动锚点均可撤销重做', async ({ page }) => {
  await loadReadingWorkspace(page, workspace());
  await expect(handle(page, 'fromAnchor')).toHaveCount(0);
  const initial = await path(page).getAttribute('d');
  await page.locator('.route-handle').hover();
  await expect(handle(page, 'fromAnchor')).toBeVisible();
  await drag(page, 'fromAnchor', { side: 'bottom', offset: 0.25 });
  const history = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  await history('撤销');
  await expect(path(page)).toHaveAttribute('d', initial!);
  await history('重做');
  await expect.poll(async () => (await reference(page)).fromAnchor?.side).toBe('bottom');
  await selectTarget(page);
  await drag(page, 'toAnchor', { side: 'top', offset: 0.75 });
  const moved = await path(page).getAttribute('d');
  await handle(page, 'fromAnchor').dblclick();
  await expect.poll(async () => (await reference(page)).fromAnchor).toBeUndefined();
  expect((await reference(page)).toAnchor?.side).toBe('top');
  await history('撤销');
  await expect(path(page)).toHaveAttribute('d', moved!);
  await history('重做');
  await expect.poll(async () => (await reference(page)).fromAnchor).toBeUndefined();
  await selectTarget(page);
  await handle(page, 'toAnchor').dblclick();
  await expect(path(page)).toHaveAttribute('d', initial!);
  await expect.poll(async () => (await reference(page)).toAnchor).toBeUndefined();
});

test('停靠两侧的端点可在调整宽度手柄上抓取，且只吸附到内侧边', async ({ page }) => {
  const records = workspace();
  records.viewStates[0].dock = { left: 'left', right: 'left-branch' };
  await loadReadingWorkspace(page, records);
  await selectTarget(page);
  for (const field of ['fromAnchor', 'toAnchor'] as const) {
    const box = (await card(page, field).boundingBox())!;
    const source = field === 'fromAnchor';
    await drag(
      page,
      field,
      { side: source ? 'right' : 'left', offset: 0.75 },
      {
        x: box.x + (source ? 8 : box.width - 8),
        y: box.y + box.height * 0.75,
      },
    );
    await handle(page, field).dblclick();
    await expect.poll(async () => (await reference(page))[field]).toBeUndefined();
  }
});

test('跨越折叠节点时忽略原起点，保留终点手柄', async ({ page }) => {
  const records = readingWorkspace();
  const [source, , hidden, , target] = records.nodes;
  hidden.collapsed = true;
  target.references[0].fromAnchor = { side: 'top', offset: 0.4 };
  target.references[0].toAnchor = { side: 'bottom', offset: 0.5 };
  records.nodes = [source, hidden, target];
  records.viewStates[0].dock = { left: source.id };
  await loadReadingWorkspace(page, records);
  await selectTarget(page);
  await expect(handle(page, 'fromAnchor')).toHaveCount(0);
  const mark = (await page.locator('.reference-highlight').boundingBox())!;
  const start = await path(page).evaluate((el) => {
    const line = el as SVGPathElement;
    const point = line.getPointAtLength(0).matrixTransform(line.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  expect(start.x).toBeGreaterThanOrEqual(mark.x - 1);
  expect(start.x).toBeLessThanOrEqual(mark.x + mark.width + 1);
  expect(start.y).toBeGreaterThanOrEqual(mark.y - 1);
  expect(start.y).toBeLessThanOrEqual(mark.y + mark.height + 1);
  await checkPosition(page, 'toAnchor', { side: 'bottom', offset: 0.5 });
});

test('单击连线只选中，双击增删控制点，拖动中点不弹出设置', async ({ page }) => {
  await loadReadingWorkspace(page, workspace());
  const hit = page.locator('.edge-hit-path');
  const point = await hit.evaluate((el) => {
    const line = el as SVGPathElement;
    const p = line.getPointAtLength(line.getTotalLength() * 0.24).matrixTransform(line.getScreenCTM()!);
    return { x: p.x, y: p.y };
  });
  const panel = page.locator('.edge-inspector');
  const mid = page.locator('.route-handle');
  await page.mouse.click(point.x, point.y);
  await page.mouse.move(70, 640);
  await expect(page.locator('.reference-edge')).toHaveClass(/edge-selected/);
  await expect(mid).toHaveCSS('opacity', '1');
  await expect(panel).toHaveCount(0);
  await page.mouse.move(650, 740);
  await page.mouse.down();
  await page.mouse.move(686, 766, { steps: 4 });
  await page.mouse.up();
  expect((await reference(page)).routes).toBeUndefined();
  await drag(page, 'fromAnchor', { side: 'right', offset: 0.25 });
  await drag(page, 'toAnchor', { side: 'left', offset: 0.75 });
  const m = await center(mid);
  await page.mouse.move(m.x, m.y);
  await page.mouse.down();
  await page.mouse.move(m.x, m.y - 60, { steps: 5 });
  await page.waitForTimeout(550);
  await expect(panel).toHaveCount(0);
  await page.mouse.up();
  await expect.poll(async () => (await reference(page)).route).toBeDefined();
  const next = await hit.evaluate((el) => {
    const line = el as SVGPathElement;
    const p = line.getPointAtLength(line.getTotalLength() * 0.24).matrixTransform(line.getScreenCTM()!);
    return { x: p.x, y: p.y };
  });
  await page.mouse.dblclick(next.x, next.y);
  await expect(mid).toHaveCount(2);
  await mid.first().dblclick();
  await expect.poll(async () => (await reference(page)).routes).toHaveLength(1);
  await expect(panel).toHaveCount(0);
  const before = await reference(page);
  await mid.hover();
  await page.mouse.down();
  await expect(panel).toBeVisible();
  await page.mouse.up();
  await expect(panel).toBeVisible();
  expect(await reference(page)).toEqual(before);
  await mid.click();
  await expect(page.getByRole('group', { name: '连线设置' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: '控制点设置' })).toBeVisible();
  await page.getByRole('button', { name: '删除控制点' }).click();
  await expect.poll(async () => (await reference(page)).routes).toBeUndefined();
  await expect(panel).toHaveCount(0);
});
