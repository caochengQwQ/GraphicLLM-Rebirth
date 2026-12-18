import { expect, test, type Page } from '@playwright/test';
import { multipagePdf } from '../fixtures/pdf';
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
    .locator(`.reference-edge[data-reference-id="${id}"] > .edge-line`)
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

test('画布滚轮和抓手只平移画布，文档在顶底继续滚动时所有节点停住', async ({ page }) => {
  const workspace = readingWorkspace();
  const free = workspace.nodes.find((item) => item.id === 'joint-child')!;
  free.references = [];
  await loadReadingWorkspace(page, workspace);
  const ids = workspace.nodes.slice(2).map((item) => item.id);
  const tops = () => Promise.all(ids.map((id) => top(page, id)));
  const initial = await tops();
  const body = node(page, 'left').locator('.node-scroll');
  const end = await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  const bottom = initial.map((y, i) => (['left-branch', 'left-child'].includes(ids[i]) ? y - end : y));
  await expect.poll(tops).toEqual(bottom);
  await wheel(page, 'left', 160);
  await wheel(page, 'right', -160);
  const stage = (await page.getByTestId('canvas').boundingBox())!;
  const x = stage.x + stage.width / 2,
    y = stage.y + 85;
  await page.mouse.move(x, y);
  expect(await tops()).toEqual(bottom);
  await page.mouse.wheel(30, 160);
  await expect.poll(tops).toEqual(bottom.map((value) => value - 160));
  expect(await scrollTop(page, 'left')).toBe(end);
  expect(await scrollTop(page, 'right')).toBe(0);
  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.viewport)
    .toEqual({ x: -30, y: -160, zoom: 1 });
  await page.mouse.move(stage.x + 630, stage.y + 500);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(stage.x + 660, stage.y + 660);
  await page.mouse.up({ button: 'middle' });
  await expect.poll(tops).toEqual(bottom);
  expect(await scrollTop(page, 'left')).toBe(end);
  expect(await scrollTop(page, 'right')).toBe(0);
  await body.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect.poll(tops).toEqual(initial);
  await wheel(page, 'left', -120);
  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.dockOffsets)
    .toEqual({ left: 0, right: 0 });
  expect(await tops()).toEqual(initial);
});

test('floating references follow visible text and clamp to the body when clipped', async ({ page }) => {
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
  await expect(highlight).toHaveAttribute('fill', 'color-mix(in srgb, var(--ref-1) 20%, transparent)');
  await expect(page.locator('.reference-edge[data-reference-id="left-text"] > .edge-line')).toHaveCSS(
    'stroke',
    'rgb(13, 148, 136)',
  );
  await expect(
    node(page, 'right').locator('.reference-highlights [data-reference-id="right-region"] rect'),
  ).toHaveCount(1);
  await expect(page.locator('.selection-popover')).toHaveCount(0);
  await page.screenshot({ path: 'output/reading-0.4.4.png' });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('slider', { name: '引用高亮透明度', exact: true }).press('Home');
  await expect(highlight).toHaveAttribute('fill', 'color-mix(in srgb, var(--ref-1) 0%, transparent)');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await readingState(page)).canvases[0].view.referenceOpacity).toBe(0);
  await page.reload();
  await expect(highlight).toHaveAttribute('fill', 'color-mix(in srgb, var(--ref-1) 0%, transparent)');
});

test('a side contains one source and replacing it returns the previous source to a floating window', async ({
  page,
}) => {
  await loadReadingWorkspace(page, readingWorkspace());
  await node(page, 'right')
    .getByRole('button', { name: /^节点菜单：/ })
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

async function dragSource(page: Page, docked: boolean) {
  const workspace = readingWorkspace();
  workspace.nodes = workspace.nodes.slice(0, 2);
  if (!docked) delete workspace.viewStates[0].dock.left;
  await loadReadingWorkspace(page, workspace);
  const stage = (await page.getByTestId('canvas').boundingBox())!;
  const source = node(page, 'left');
  const header = (await source.locator('.node-header').boundingBox())!;
  const start = { x: header.x + 64, y: header.y + 20 };
  const press = async () => {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
  };
  await press();
  return { stage, source, header, start, press, preview: page.locator('.dock-snap-preview') };
}

test('按指针位置贴边，Esc 取消一次预览，离开后可重新贴靠并保留浮动坐标', async ({ page }) => {
  const { stage, source, preview } = await dragSource(page, false);
  const y = stage.y + 250;
  await page.mouse.move(stage.x + 29, y);
  await expect(preview).toHaveCount(0);
  await page.mouse.move(stage.x + 28, y);
  await expect(preview).toBeVisible();
  expect(await preview.boundingBox()).toEqual({ ...stage, width: 240 });
  await page.keyboard.down('Escape');
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  await page.mouse.move(stage.x + 10, y);
  await expect(preview).toHaveCount(0);
  await page.mouse.move(stage.x + 40, y);
  await page.mouse.move(stage.x + 10, y);
  await expect(preview).toBeVisible();
  await page.mouse.up();
  await expect(source).toHaveClass(/docked-left/);
  await expect(preview).toHaveCount(0);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.dock.left).toBe('left');
  expect((await readingState(page)).canvases[0].nodes[0]).toMatchObject({ x: 40, y: 80 });
});

test('Esc 抑制贴边后可在边缘松手提交普通移动', async ({ page }) => {
  const { stage, source, start, preview } = await dragSource(page, false);
  await page.mouse.move(stage.x + 20, start.y);
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.move(stage.x + 12, start.y + 120);
  await page.mouse.up();
  await expect(source).not.toHaveClass(/docked-node/);
  expect((await source.boundingBox())!.x).toBe(stage.x + 40 + stage.x + 12 - start.x);
  expect((await source.boundingBox())!.y).toBe(stage.y + 200);
});

test('标题栏拖出超过 12 像素后预览，取消保留原窗，松手按预览落位', async ({ page }) => {
  const { stage, source, header, start, press } = await dragSource(page, true);
  const ghost = page.locator('.undock-preview');
  const original = await source.locator('.node-scroll').elementHandle();
  await page.mouse.move(start.x + 12, start.y);
  await expect(ghost).toHaveCount(0);
  await page.mouse.up();
  await expect(source).toHaveClass(/docked-left/);
  await press();
  await page.mouse.move(start.x + 13, start.y);
  await expect(ghost).toBeVisible();
  await expect(source).toHaveCSS('opacity', '0.5');
  expect(await original!.evaluate((el) => el.isConnected)).toBe(true);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(ghost).toHaveCount(0);
  await expect(source).toHaveClass(/docked-left/);
  await expect(source).toHaveCSS('opacity', '1');
  await press();
  const x = stage.x + 630,
    y = stage.y + 300;
  await page.mouse.move(x, y);
  await expect(ghost).toBeVisible();
  const box = (await ghost.boundingBox())!;
  expect(box.x).toBeCloseTo(x - (440 * 64) / header.width, 1);
  expect(box.y).toBe(y - 20);
  expect(box.width).toBe(440);
  expect(box.height).toBe(430);
  await page.mouse.up();
  await expect(ghost).toHaveCount(0);
  await expect(source).not.toHaveClass(/docked-node/);
  expect(await source.boundingBox()).toEqual(box);
});

test('拖出后两次 Esc 取消整个手势，再次拖动可替换另一侧文档', async ({ page }) => {
  const { stage, source, press, preview } = await dragSource(page, true);
  const x = stage.x + stage.width - 15,
    y = stage.y + 250;
  await page.mouse.move(x, y);
  await expect(preview).toBeVisible();
  expect(await preview.boundingBox()).toEqual(await node(page, 'right').boundingBox());
  await page.keyboard.press('Escape');
  await expect(page.locator('.undock-preview')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(source).toHaveClass(/docked-left/);
  await press();
  await page.mouse.move(x, y);
  await page.mouse.up();
  await expect(source).toHaveClass(/docked-right/);
  await expect(node(page, 'right')).not.toHaveClass(/docked-node/);
});

test('多选文档和对话节点拖动均不触发贴边', async ({ page }) => {
  const workspace = readingWorkspace();
  workspace.viewStates[0].dock = {};
  workspace.nodes = workspace.nodes.slice(0, 3);
  await loadReadingWorkspace(page, workspace);
  const stage = (await page.getByTestId('canvas').boundingBox())!;
  const header = node(page, 'left-branch').locator('.node-header');
  const point = (await header.boundingBox())!;
  await page.mouse.move(point.x + 60, point.y + 20);
  await page.mouse.down();
  await page.mouse.move(stage.x + 15, stage.y + 250);
  await expect(page.locator('.dock-snap-preview')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await node(page, 'right').locator('.node-heading').click();
  const left = (await node(page, 'left').locator('.node-header').boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.move(left.x + 50, left.y + 15);
  await page.mouse.down();
  await page.keyboard.up('Shift');
  await expect(page.locator('.node-selected')).toHaveCount(2);
  await page.mouse.move(stage.x + 15, stage.y + 250);
  await expect(page.locator('.dock-snap-preview')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('.docked-node')).toHaveCount(0);
});

test('停靠 PDF 拖出再贴回原侧，预览保留页面和阅读位置', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'dock.pdf',
    mimeType: 'application/pdf',
    buffer: multipagePdf(6),
  });
  const pdf = page.locator('[data-kind=document]');
  await pdf.getByRole('button', { name: /^节点菜单：/ }).click();
  await page.getByRole('button', { name: '贴左', exact: true }).click();
  await expect(pdf).toHaveClass(/docked-left/);
  await expect(pdf.locator('.pdf-text-layer').first()).toContainText('Continuous page 1', { timeout: 25000 });
  const scroll = pdf.locator('.pdf-scroll');
  await scroll.evaluate((el) => {
    el.scrollTop = 240;
  });
  await expect(scroll).toHaveJSProperty('scrollTop', 240);
  const original = await scroll.elementHandle();
  const header = (await pdf.locator('.node-header').boundingBox())!;
  await page.mouse.move(header.x + 60, header.y + 20);
  await page.mouse.down();
  await page.mouse.move(header.x + 500, header.y + 200);
  await expect(page.locator('.undock-preview')).toBeVisible();
  expect(await original!.evaluate((el) => el.isConnected)).toBe(true);
  await page.mouse.move(header.x + 10, header.y + 200);
  await expect(page.locator('.dock-snap-preview')).toBeVisible();
  await page.mouse.up();
  await expect(pdf).toHaveClass(/docked-left/);
  expect(await original!.evaluate((el) => el.isConnected)).toBe(true);
  await expect(scroll).toHaveJSProperty('scrollTop', 240);
});
