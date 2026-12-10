import { expect, test, type Page } from '@playwright/test';
import { readingWorkspace } from '../fixtures/reading';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

const node = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
const top = (page: Page, id: string) =>
  node(page, id).evaluate((element) => element.getBoundingClientRect().y);
const scrollTop = (page: Page, id: string) =>
  node(page, id)
    .locator('.node-scroll')
    .evaluate((element) => element.scrollTop);
const root = (page: Page, id: string) =>
  page
    .locator(`.reference-edge[data-reference-id="${id}"] > path`)
    .getAttribute('d')
    .then((path) => {
      const [, x, y] = path!.split(' ');
      return { x: Number(x), y: Number(y) };
    });

async function wheel(page: Page, id: string, dy: number) {
  const box = (await node(page, id).locator('.node-scroll').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, dy);
}

test('side scrolling moves only region branches and their roots while joint and whole-source nodes stay put', async ({
  page,
}) => {
  await loadReadingWorkspace(page, readingWorkspace());
  const before = Object.fromEntries(
    await Promise.all(
      ['left-branch', 'left-child', 'right-branch', 'joint', 'joint-child', 'whole'].map(async (id) => [
        id,
        await top(page, id),
      ]),
    ),
  );
  const from = await root(page, 'left-text');
  await wheel(page, 'left', 120);
  await expect.poll(() => scrollTop(page, 'left')).toBeGreaterThan(100);
  const delta = await scrollTop(page, 'left');
  await expect.poll(() => top(page, 'left-branch')).toBeCloseTo(before['left-branch'] - delta, 0);
  expect(await top(page, 'left-child')).toBeCloseTo(before['left-child'] - delta, 0);
  for (const id of ['right-branch', 'joint', 'joint-child', 'whole'])
    expect(await top(page, id)).toBeCloseTo(before[id], 0);
  const shiftedRoot = await root(page, 'left-text');
  const body = (await node(page, 'left').locator('.node-scroll').boundingBox())!;
  const stage = (await page.getByTestId('canvas').boundingBox())!;
  expect(shiftedRoot.y).toBeCloseTo(body.y - stage.y, 0);
  expect(shiftedRoot.y).toBeLessThan(from.y);
  expect(await scrollTop(page, 'right')).toBe(0);
  await expect(node(page, 'joint').locator('.joint-node-badge')).toBeVisible();
  const afterLeft = await top(page, 'left-branch');
  await wheel(page, 'right', 90);
  await expect.poll(() => scrollTop(page, 'right')).toBeGreaterThan(80);
  expect(await top(page, 'left-branch')).toBeCloseTo(afterLeft, 0);
  await expect.poll(() => top(page, 'right-branch')).toBeCloseTo(before['right-branch'] - 90, 0);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.nodes.right?.scrollTop).toBe(90);
  await page.reload();
  await expect.poll(() => scrollTop(page, 'left')).toBe(delta);
  expect(await top(page, 'left-branch')).toBeCloseTo(afterLeft, 0);
});

test('center scrolling independently clamps both sides at their document edges', async ({ page }) => {
  await loadReadingWorkspace(page, readingWorkspace());
  await node(page, 'left')
    .locator('.node-scroll')
    .evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
  await expect.poll(() => top(page, 'left-branch')).toBeLessThan(-1000);
  const beforeLeft = await top(page, 'left-branch'),
    beforeRight = await top(page, 'right-branch'),
    beforeJoint = await top(page, 'joint');
  const leftEnd = await scrollTop(page, 'left');
  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + 85);
  await page.mouse.wheel(0, 160);
  await expect.poll(() => scrollTop(page, 'right')).toBe(160);
  expect(await scrollTop(page, 'left')).toBe(leftEnd);
  await expect.poll(() => top(page, 'left-branch')).toBeCloseTo(beforeLeft, 0);
  expect(await top(page, 'right-branch')).toBeCloseTo(beforeRight - 160, 0);
  expect(await top(page, 'joint')).toBeCloseTo(beforeJoint - 160, 0);
  await node(page, 'left')
    .locator('.node-scroll')
    .evaluate((element) => {
      element.scrollTop = 0;
    });
  await expect.poll(() => scrollTop(page, 'left')).toBe(0);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.nodes.left?.scrollTop).toBe(0);
  const leftAtTop = await top(page, 'left-branch'),
    rightAt160 = await top(page, 'right-branch'),
    jointNow = await top(page, 'joint');
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + 85);
  await page.mouse.wheel(0, -220);
  await expect.poll(() => scrollTop(page, 'right')).toBe(0);
  expect(await scrollTop(page, 'left')).toBe(0);
  await expect.poll(() => top(page, 'left-branch')).toBeCloseTo(leftAtTop, 0);
  expect(await top(page, 'right-branch')).toBeCloseTo(rightAt160 + 160, 0);
  expect(await top(page, 'joint')).toBeCloseTo(jointNow + 220, 0);
});

test('floating references follow visible text and clamp to the body when clipped', async ({
  page,
}) => {
  const workspace = readingWorkspace();
  const source = workspace.nodes[0];
  delete workspace.viewStates[0].dock.left;
  source.width = 500;
  source.height = 350;
  source.x = 10;
  source.y = 100;
  workspace.nodes.find((node) => node.id === 'left-branch')!.x = 600;
  await loadReadingWorkspace(page, workspace);
  const before = await root(page, 'left-text');
  await node(page, 'left')
    .locator('.node-scroll')
    .evaluate((element) => {
      element.scrollTop = 5;
    });
  await expect.poll(async () => (await root(page, 'left-text')).y).toBeCloseTo(before.y - 5, 0);
  await node(page, 'left')
    .locator('.node-scroll')
    .evaluate((element) => {
      element.scrollTop = 200;
    });
  await expect.poll(async () => (await readingState(page)).canvases[0].view.nodes.left?.scrollTop).toBe(200);
  const body = (await node(page, 'left').locator('.node-scroll').boundingBox())!;
  const stage = (await page.getByTestId('canvas').boundingBox())!;
  await expect.poll(async () => (await root(page, 'left-text')).y).toBeCloseTo(body.y - stage.y, 0);
  expect((await root(page, 'left-text')).x).toBeCloseTo(source.x + source.width + 2, 0);
  expect(await top(page, 'left-branch')).toBeCloseTo(
    130 + (await page.getByTestId('canvas').boundingBox())!.y,
    0,
  );
});

test('reference overlays match their arrows, persist without active selection, and have saved transparency', async ({
  page,
}) => {
  await loadReadingWorkspace(page, readingWorkspace());
  const source = node(page, 'left');
  const highlight = source.locator('.reference-highlights [data-reference-id="left-text"]');
  await expect(highlight.locator('rect')).toHaveCount(1);
  const color = await highlight.getAttribute('fill');
  const edgeColor = await page
    .locator('.reference-edge[data-reference-id="left-text"] > path')
    .evaluate((element) => getComputedStyle(element).stroke);
  const highlightColor = await highlight.evaluate((element) => getComputedStyle(element).fill);
  expect(highlightColor).toBe(edgeColor);
  expect(color).toBeTruthy();
  await expect(
    node(page, 'right').locator('.reference-highlights [data-reference-id="right-region"] rect'),
  ).toHaveCount(1);
  await expect(page.locator('.selection-popover')).toHaveCount(0);
  await page.screenshot({ path: 'output/reading-0.4.4.png' });
  await page.getByRole('button', { name: '画布菜单', exact: true }).click();
  await page.getByRole('slider', { name: '引用高亮透明度' }).focus();
  await page.keyboard.press('End');
  await expect(highlight).toHaveAttribute('fill-opacity', '0');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await readingState(page)).canvases[0].view.referenceOpacity).toBe(0);
  await page.reload();
  await expect(highlight).toHaveAttribute('fill-opacity', '0');
});

test('a side contains one source and replacing it returns the previous source to a floating window', async ({
  page,
}) => {
  await loadReadingWorkspace(page, readingWorkspace());
  await node(page, 'right')
    .getByRole('button', { name: /更多操作/ })
    .click();
  await expect(page.getByRole('button', { name: '固定顶部', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '固定底部', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '贴左', exact: true }).click();
  await expect(node(page, 'right')).toHaveClass(/docked-left/);
  await expect(node(page, 'left')).not.toHaveClass(/docked-node/);
  await expect(page.locator('.docked-left')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect(node(page, 'left')).not.toHaveClass(/docked-node/);
  await expect(node(page, 'right')).toHaveClass(/docked-left/);
});
