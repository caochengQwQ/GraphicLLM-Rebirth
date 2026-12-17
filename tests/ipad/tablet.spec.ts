import { workspaceFixture } from '../fixtures/workspace';
import { mockModel } from '../helpers/model';
import { test, expect, type Page } from '@playwright/test';
import { markdownDocument } from '../fixtures/markdown';
import { setLasso } from '../helpers/selection';
import { readingWorkspace } from '../fixtures/reading';
import { loadReadingWorkspace, readingState } from '../helpers/reading';
import { multipagePdf } from '../fixtures/pdf';

async function pointer(page: Page, type: string, x: number, y: number, pointerType = 'touch', pointerId = 1) {
  await page.evaluate(
    ({ type, x, y, pointerType, pointerId }) => {
      const target = document.elementFromPoint(x, y) ?? document.querySelector('.canvas')!;
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerType,
          pointerId,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          pressure: 0.6,
        }),
      );
    },
    { type, x, y, pointerType, pointerId },
  );
}
async function syntheticCapture(page: Page) {
  // Synthetic Pencil/palm events do not create a browser-owned pointer to capture.
  await page.evaluate(() => {
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
  });
}
test.beforeEach(async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
});

test('tablet taps create and close canvases, and a standalone dialog receives a streamed answer', async ({
  page,
}) => {
  await mockModel(page, 'Tablet stream');
  const toolbar = page.locator('.canvas-toolbar');
  await expect(toolbar).toHaveCSS('height', '52px');
  const hitTargets = await toolbar.locator('button:visible').evaluateAll((buttons) =>
    buttons.map((button) => {
      const { x, width, height } = button.getBoundingClientRect();
      return { center: x + width / 2, width, height };
    }),
  );
  for (const [index, target] of hitTargets.entries()) {
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.height).toBeGreaterThanOrEqual(44);
    if (index > 0) expect(target.center - hitTargets[index - 1].center).toBeGreaterThanOrEqual(48);
  }
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await page.getByRole('button', { name: '画布菜单', exact: true }).tap();
  await page.getByRole('menuitem', { name: '新建对话', exact: true }).tap();
  const input = page.getByRole('textbox', { name: '输入问题…' });
  await expect(input).toHaveCSS('font-size', '16px');
  await input.fill('iPad question');
  await page.getByRole('button', { name: '发送', exact: true }).tap();
  await expect(page.locator('[data-kind=dialog]')).toHaveAttribute('data-status', 'answered');
  await page.getByRole('button', { name: '关闭画布：新画布 1', exact: true }).tap();
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
});

test('Pencil crosses a source boundary while palm events cannot interrupt or extend it', async ({ page }) => {
  await syntheticCapture(page);
  await page.getByRole('button', { name: '画笔', exact: true }).tap();
  const box = (await page.locator('[data-kind=document]').boundingBox())!;
  const x = box.x + 130,
    y = box.y + 150;
  await pointer(page, 'pointerdown', x, y, 'pen', 9);
  await pointer(page, 'pointermove', x + 50, y + 10, 'pen', 9);
  await pointer(page, 'pointerdown', x + 100, y + 90, 'touch', 10);
  await pointer(page, 'pointermove', x + 180, y + 100, 'touch', 10);
  await pointer(page, 'pointercancel', x + 180, y + 100, 'touch', 10);
  await pointer(page, 'pointermove', box.x + box.width + 30, y + 20, 'pen', 9);
  await pointer(page, 'pointerup', box.x + box.width + 30, y + 20, 'pen', 9);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '1');
  await expect(page.locator('.ink-layer canvas')).toHaveCount(2);
});

test('finger pans instead of drawing, and long press opens the canvas menu', async ({ page }) => {
  await syntheticCapture(page);
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await page.getByRole('button', { name: '画笔', exact: true }).tap();
  const before = await page.locator('.canvas-world').getAttribute('style');
  await pointer(page, 'pointerdown', 700, 750);
  await pointer(page, 'pointermove', 620, 680);
  await pointer(page, 'pointerup', 620, 680);
  await expect(page.locator('.canvas-world')).not.toHaveAttribute('style', before!);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '0');
  await page.getByRole('button', { name: '选择', exact: true }).tap();
  await pointer(page, 'pointerdown', 650, 750);
  await expect(page.getByRole('menuitem', { name: '新建对话', exact: true })).toBeVisible();
  await pointer(page, 'pointerup', 650, 750);
  await page.getByRole('menuitem', { name: '新建对话', exact: true }).tap();
  await expect(page.locator('[data-kind=dialog]')).toHaveCount(1);
});

test('Markdown renders on iPad and finger drags scroll wide tables inside a document', async ({ page }) => {
  await syntheticCapture(page);
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await page.getByRole('button', { name: '画布菜单', exact: true }).tap();
  await page.getByRole('menuitem', { name: '导入文档', exact: true }).tap();
  const wideTable =
    '| First | Second | Third | Fourth | Fifth | Sixth | Seventh | Eighth |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| One | Two | Three | Four | Five | Six | Seven | Eight |\n\n';
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'tablet.markdown',
    mimeType: 'text/markdown',
    buffer: Buffer.from(wideTable + markdownDocument),
  });
  const node = page.locator('[data-kind=document]');
  await expect(node.locator('.katex-display')).toHaveCount(1);
  await expect(node.locator('.markdown-image')).toHaveJSProperty('naturalWidth', 1);
  await page.getByRole('button', { name: '画笔', exact: true }).tap();
  const table = node.locator('.markdown-table-scroll').first();
  const box = (await table.boundingBox())!;
  const before = await page.locator('.canvas-world').getAttribute('style');
  await pointer(page, 'pointerdown', box.x + 260, box.y + 40);
  await pointer(page, 'pointermove', box.x + 80, box.y + 40);
  await pointer(page, 'pointerup', box.x + 80, box.y + 40);
  await expect.poll(() => table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(100);
  await expect(page.locator('.canvas-world')).toHaveAttribute('style', before!);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '0');
  await pointer(page, 'pointerdown', box.x + 120, box.y + 40);
  await pointer(page, 'pointermove', box.x + 120, box.y - 60);
  await pointer(page, 'pointerup', box.x + 120, box.y - 60);
  await expect
    .poll(() => node.locator('.node-scroll').evaluate((element) => element.scrollTop))
    .toBeGreaterThan(50);
  await page.screenshot({ path: 'test-results/ipad-markdown.png' });
});

test('finger scrolling inside a source does not move the canvas in pen mode', async ({ page }) => {
  await syntheticCapture(page);
  await page.getByRole('button', { name: '画笔', exact: true }).tap();
  const source = page.locator('[data-kind=document] .node-scroll');
  const box = (await source.boundingBox())!;
  const before = await page.locator('.canvas-world').getAttribute('style');
  await pointer(page, 'pointerdown', box.x + 130, box.y + 180);
  await pointer(page, 'pointermove', box.x + 130, box.y + 60);
  await pointer(page, 'pointerup', box.x + 130, box.y + 60);
  await expect.poll(() => source.evaluate((element) => element.scrollTop)).toBeGreaterThan(20);
  await expect(page.locator('.canvas-world')).toHaveAttribute('style', before!);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '0');
});

test('two-finger pinch cancels the previous pan and scales the canvas', async ({ page }) => {
  await syntheticCapture(page);
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await pointer(page, 'pointerdown', 550, 750, 'touch', 1);
  await pointer(page, 'pointerdown', 650, 750, 'touch', 2);
  await pointer(page, 'pointermove', 750, 750, 'touch', 2);
  await pointer(page, 'pointerup', 750, 750, 'touch', 2);
  await pointer(page, 'pointerup', 550, 750, 'touch', 1);
  await expect(page.locator('.canvas-world')).toHaveAttribute('style', /scale\(2\)/);
  await expect(page.locator('.canvas-context-menu')).toHaveCount(0);
});

test('split view and keyboard resizing keep the focused editor inside the canvas', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await page.getByRole('button', { name: '画布菜单', exact: true }).tap();
  await page.getByRole('menuitem', { name: '新建对话', exact: true }).tap();
  const input = page.getByRole('textbox', { name: '输入问题…' });
  await input.tap();
  await page.setViewportSize({ width: 600, height: 480 });
  await page.evaluate(() => window.dispatchEvent(new Event('graphicllm:viewport')));
  await expect
    .poll(async () => {
      const editor = (await input.boundingBox())!,
        canvas = (await page.getByTestId('canvas').boundingBox())!;
      return editor.y + editor.height <= canvas.y + canvas.height - 60;
    })
    .toBe(true);
  await page.screenshot({ path: 'test-results/ipad-split-keyboard.png' });
});

test('touch navigation persists when free lasso is toggled', async ({ page }) => {
  await syntheticCapture(page);
  for (const enabled of [false, true]) {
    await setLasso(page, enabled);
    const before = await page.locator('.canvas-world').getAttribute('style');
    await pointer(page, 'pointerdown', 700, 1000);
    await pointer(page, 'pointermove', 670, 975);
    await expect(page.locator('.gesture-layer .marquee,.gesture-layer .lasso-preview')).toHaveCount(0);
    await pointer(page, 'pointerup', 670, 975);
    await expect(page.locator('.canvas-world')).not.toHaveAttribute('style', before!);
    await expect(page.locator('.ink-selection-actions')).toHaveCount(0);
  }
  await pointer(page, 'pointerdown', 600, 900, 'touch', 1);
  await pointer(page, 'pointerdown', 700, 900, 'touch', 2);
  await pointer(page, 'pointermove', 750, 900, 'touch', 2);
  await pointer(page, 'pointerup', 750, 900, 'touch', 2);
  await pointer(page, 'pointerup', 600, 900, 'touch', 1);
  await expect(page.locator('.canvas-world')).toHaveAttribute('style', /scale\(1.5\)/);
});

test('Pencil selects ink while touching the same selected ink only pans', async ({ page }) => {
  await syntheticCapture(page);
  await page.getByRole('button', { name: '画笔', exact: true }).tap();
  await pointer(page, 'pointerdown', 650, 800, 'pen', 4);
  await pointer(page, 'pointermove', 750, 825, 'pen', 4);
  await pointer(page, 'pointerup', 750, 825, 'pen', 4);
  await setLasso(page, true);
  const polygon = [
    [620, 770],
    [780, 770],
    [780, 870],
    [620, 870],
    [620, 770],
  ];
  await pointer(page, 'pointerdown', ...(polygon[0] as [number, number]), 'pen', 4);
  for (const [x, y] of polygon.slice(1)) await pointer(page, 'pointermove', x, y, 'pen', 4);
  await pointer(page, 'pointerup', 620, 770, 'pen', 4);
  await expect(page.getByRole('button', { name: '删除', exact: true })).toBeVisible();
  const readInk = async () => JSON.stringify((await readingState(page)).canvases[0].ink);
  const original = await readInk(),
    before = await page.locator('.canvas-world').getAttribute('style');
  await pointer(page, 'pointerdown', 700, 815);
  await pointer(page, 'pointermove', 730, 845);
  await pointer(page, 'pointerup', 730, 845);
  expect(await readInk()).toBe(original);
  await expect(page.locator('.canvas-world')).not.toHaveAttribute('style', before!);
});

test('touch can select and move a title bar while Pencil lassos a complete node', async ({ page }) => {
  await syntheticCapture(page);
  await setLasso(page, true);
  const source = page.locator('[data-kind=document]');
  let box = (await source.boundingBox())!;
  await pointer(page, 'pointerdown', box.x + 50, box.y + 25);
  await pointer(page, 'pointerup', box.x + 50, box.y + 25);
  await expect(source).toHaveClass(/node-selected/);
  await pointer(page, 'pointerdown', box.x + 50, box.y + 25);
  await pointer(page, 'pointermove', box.x + 90, box.y + 55);
  await pointer(page, 'pointerup', box.x + 90, box.y + 55);
  await expect.poll(async () => (await source.boundingBox())!.x).toBeGreaterThan(box.x + 30);
  await page.getByRole('button', { name: '取消', exact: true }).tap();
  box = (await source.boundingBox())!;
  const points = [
    [box.x - 12, box.y - 12],
    [box.x + box.width + 12, box.y - 12],
    [box.x + box.width + 12, box.y + box.height + 12],
    [box.x - 12, box.y + box.height + 12],
    [box.x - 12, box.y - 12],
  ];
  await pointer(page, 'pointerdown', points[0][0], points[0][1], 'pen', 9);
  for (const [x, y] of points.slice(1)) await pointer(page, 'pointermove', x, y, 'pen', 9);
  await pointer(page, 'pointerup', points[0][0], points[0][1], 'pen', 9);
  await expect(source).toHaveClass(/node-selected/);
  await expect(page.locator('.selection-popover')).toHaveCount(0);
  const scroll = source.locator('.node-scroll'),
    rect = (await scroll.boundingBox())!,
    viewport = await page.locator('.canvas-world').getAttribute('style');
  await pointer(page, 'pointerdown', rect.x + 130, rect.y + 180);
  await pointer(page, 'pointermove', rect.x + 130, rect.y + 50);
  await pointer(page, 'pointerup', rect.x + 130, rect.y + 50);
  await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(30);
  await expect(page.locator('.canvas-world')).toHaveAttribute('style', viewport!);
});

test('finger scrolls a fixed source and its region branches without moving the opposite or joint branches', async ({
  page,
}) => {
  await loadReadingWorkspace(page, readingWorkspace());
  await syntheticCapture(page);
  await setLasso(page, true);
  const left = page.locator('[data-node-id=left] .node-scroll');
  const box = (await left.boundingBox())!;
  const initial = (await readingState(page)).canvases[0];
  const ids = initial.nodes.slice(2).map((node) => node.id);
  const tops = () =>
    Promise.all(ids.map(async (id) => (await page.locator(`[data-node-id="${id}"]`).boundingBox())!.y));
  const before = await tops();
  const x = box.x + box.width / 2,
    y = box.y + 250;
  await pointer(page, 'pointerdown', x, y);
  await pointer(page, 'pointermove', x, y - 100);
  await pointer(page, 'pointerup', x, y - 100);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.nodes.left?.scrollTop).toBe(100);
  const after = (await readingState(page)).canvases[0];
  const shifted = before.map((y, i) => (['left-branch', 'left-child'].includes(ids[i]) ? y - 100 : y));
  expect(await tops()).toEqual(shifted);
  expect(after.nodes).toEqual(initial.nodes);
  expect(after.view.viewport).toEqual(initial.view.viewport);
  expect(after.view.nodes.right?.scrollTop).toBeUndefined();
  await expect(page.locator('.lasso-preview,.marquee')).toHaveCount(0);
  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  const center = { x: canvas.x + canvas.width / 2, y: canvas.y + 85 };
  for (const [type, delta] of [
    ['pointerdown', 0],
    ['pointermove', -80],
    ['pointerup', -80],
  ] as const) {
    await page.getByTestId('canvas').dispatchEvent(type, {
      pointerType: 'touch',
      pointerId: 3,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX: center.x,
      clientY: center.y + delta,
    });
  }
  await expect.poll(async () => (await readingState(page)).canvases[0].view.viewport.y).toBe(-80);
  const panned = (await readingState(page)).canvases[0];
  expect(panned.view.nodes).toEqual(after.view.nodes);
  expect(panned.view.dockOffsets).toEqual(after.view.dockOffsets);
  expect(await tops()).toEqual(shifted.map((y) => y - 80));
  await pointer(page, 'pointerdown', x, y);
  await pointer(page, 'pointermove', x, y + 180);
  await pointer(page, 'pointerup', x, y + 180);
  await expect.poll(() => left.evaluate((el) => el.scrollTop)).toBe(0);
  await expect.poll(tops).toEqual(before.map((value) => value - 80));
  await pointer(page, 'pointerdown', x, y);
  await pointer(page, 'pointermove', x, y + 120);
  await pointer(page, 'pointerup', x, y + 120);
  expect(await tops()).toEqual(before.map((value) => value - 80));
});

test('continuous PDF pages restore their reading position in iPad WebKit', async ({ page }) => {
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await page.getByRole('button', { name: '导入文档', exact: true }).tap();
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name: 'continuous-tablet.pdf', mimeType: 'application/pdf', buffer: multipagePdf(6) });
  const pdf = page.locator('[data-kind=document]');
  await expect(pdf.locator('.pdf-page-frame')).toHaveCount(6);
  await expect(pdf.locator('.pdf-text-layer').first()).toContainText('Continuous page 1', { timeout: 25000 });
  await expect(pdf.locator('canvas').last()).toHaveAttribute('width', '0');
  await pdf.locator('.pdf-scroll').evaluate((element) => {
    element.scrollTop = (element.querySelector('[data-page-frame="5"]') as HTMLElement).offsetTop;
  });
  await expect(pdf.locator('.pdf-text-layer').last()).toContainText('Continuous page 6');
  await expect(pdf.locator('.pdf-page-indicator')).toHaveText('6 / 6');
  await expect(pdf.getByRole('button', { name: 'Next page', exact: true })).toHaveCount(0);
  const pdfId = (await pdf.getAttribute('data-node-id'))!;
  await expect
    .poll(async () => (await readingState(page)).canvases.at(-1)?.view.nodes[pdfId]?.pageIndex)
    .toBe(5);
  await page.reload();
  await expect(pdf.locator('.pdf-text-layer').last()).toContainText('Continuous page 6', { timeout: 25000 });
  await expect(pdf.locator('.pdf-page-indicator')).toHaveText('6 / 6');
});

test('a scrolled dock places its reference question inside a narrow visible center', async ({ page }) => {
  const workspace = readingWorkspace();
  workspace.nodes = workspace.nodes.slice(0, 2);
  await loadReadingWorkspace(page, workspace);
  const left = page.locator('[data-node-id=left]');
  await left.locator('.node-scroll').evaluate((element) => {
    element.scrollTop = 1200;
  });
  await expect.poll(async () => (await readingState(page)).canvases[0].view.nodes.left?.scrollTop).toBe(1200);
  const port = left.locator('.output-port');
  await expect(port).toHaveCSS('opacity', '0');
  await left.locator('.node-heading').tap();
  await expect(port).toHaveCSS('opacity', '1');
  await port.tap();
  const draft = page.locator('[data-kind=dialog][data-status=draft]');
  await expect(draft).toHaveCount(1);
  await expect(draft.locator('textarea')).toBeFocused();
  const box = (await draft.boundingBox())!;
  const leftBox = (await left.boundingBox())!;
  const rightBox = (await page.locator('[data-node-id=right]').boundingBox())!;
  const frame = (await page.getByTestId('canvas').boundingBox())!;
  expect(box.x + box.width / 2).toBeGreaterThan(leftBox.x + leftBox.width);
  expect(box.x + box.width / 2).toBeLessThan(rightBox.x);
  expect(box.y).toBeGreaterThanOrEqual(frame.y + 120);
  expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height - 60);
  expect((await readingState(page)).canvases[0].view.viewport.zoom).toBe(1);
  await page.setViewportSize({ width: 834, height: 650 });
  await page.evaluate(() => window.dispatchEvent(new Event('graphicllm:viewport')));
  await expect
    .poll(async () => {
      const question = (await draft.boundingBox())!;
      const frame = (await page.getByTestId('canvas').boundingBox())!;
      return (
        question.y + question.height / 2 > frame.y &&
        question.y + question.height / 2 < frame.y + frame.height
      );
    })
    .toBe(true);
});

test('a finger pan starting in the center keeps ownership while crossing a fixed document', async ({
  page,
}) => {
  const workspace = readingWorkspace();
  workspace.nodes = workspace.nodes.slice(0, 2);
  await loadReadingWorkspace(page, workspace);
  await syntheticCapture(page);
  const root = (await page.getByTestId('canvas').boundingBox())!;
  const start = { x: root.x + root.width / 2, y: root.y + 320 };
  const end = { x: root.x + 110, y: start.y - 20 };
  await pointer(page, 'pointerdown', start.x, start.y);
  await pointer(page, 'pointermove', start.x - 50, start.y - 10);
  await pointer(page, 'pointermove', end.x, end.y);
  await pointer(page, 'pointerup', end.x, end.y);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.viewport.x).toBe(end.x - start.x);
  const after = (await readingState(page)).canvases[0];
  expect(after.view.viewport.y).toBe(-20);
  expect(after.view.nodes.left?.scrollTop ?? 0).toBe(0);
  expect(after.view.nodes.right?.scrollTop ?? 0).toBe(0);
  expect(after.view.dockOffsets).toEqual({ left: 0, right: 0 });
  await expect(page.locator('.node-selected,.selection-popover,.marquee')).toHaveCount(0);
});

test('第二指取消贴边不触发缩放，第一指仍能拖动并重新贴靠', async ({ page }) => {
  const workspace = readingWorkspace();
  workspace.nodes = workspace.nodes.slice(0, 1);
  workspace.viewStates[0].dock = {};
  await loadReadingWorkspace(page, workspace);
  await syntheticCapture(page);
  const source = page.locator('[data-node-id=left]');
  const header = (await source.locator('.node-header').boundingBox())!;
  const stage = (await page.getByTestId('canvas').boundingBox())!;
  const world = page.locator('.canvas-world');
  const before = await world.getAttribute('style');
  const edge = stage.x + 16,
    y = stage.y + 260;
  await pointer(page, 'pointerdown', header.x + 60, header.y + 20);
  await pointer(page, 'pointermove', edge, y);
  const preview = page.locator('.dock-snap-preview');
  const cancel = preview.getByRole('button', { name: '取消', exact: true });
  await expect(cancel).toBeVisible();
  await expect(cancel).toHaveCSS('touch-action', 'none');
  const box = (await cancel.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  const x2 = box.x + box.width / 2,
    y2 = box.y + box.height / 2;
  await pointer(page, 'pointerdown', x2, y2, 'touch', 2);
  await expect(preview).toHaveCount(0);
  await pointer(page, 'pointermove', edge, y + 50);
  await pointer(page, 'pointerup', x2, y2, 'touch', 2);
  await expect(preview).toHaveCount(0);
  await expect(world).toHaveAttribute('style', before!);
  await pointer(page, 'pointermove', edge + 100, y);
  await pointer(page, 'pointermove', edge, y);
  await expect(preview).toBeVisible();
  await pointer(page, 'pointerup', edge, y);
  await expect(source).toHaveClass(/docked-left/);
  await expect(world).toHaveAttribute('style', before!);
  await pointer(page, 'pointerdown', stage.x + 60, stage.y + 20);
  await pointer(page, 'pointermove', stage.x + 320, y);
  await expect(page.locator('.undock-preview')).toBeVisible();
  await pointer(page, 'pointerup', stage.x + 320, y);
  await expect(source).not.toHaveClass(/docked-node/);
});
