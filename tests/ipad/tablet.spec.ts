import { test, expect, type Page } from '@playwright/test';
import { markdownDocument } from '../fixtures/markdown';
import { configureSelection } from '../helpers/selection';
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
  await page.goto('/');
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
});

test('tablet taps create and close canvases, and a standalone question answers offline', async ({ page }) => {
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await page.getByRole('button', { name: '画布菜单', exact: true }).tap();
  await page.getByRole('menuitem', { name: '新建无源问题', exact: true }).tap();
  const input = page.getByRole('textbox', { name: '输入问题' });
  await input.fill('iPad offline question');
  await page.getByRole('button', { name: '提问', exact: true }).tap();
  await expect(page.locator('[data-kind=question]')).toHaveAttribute('data-status', 'answered');
  await page.getByRole('button', { name: '关闭画布：新画布 1', exact: true }).tap();
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
});

test('Pencil crosses a source boundary while palm events cannot interrupt or extend it', async ({ page }) => {
  await syntheticCapture(page);
  await page.getByRole('button', { name: '手写', exact: true }).tap();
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
  await page.getByRole('button', { name: '手写', exact: true }).tap();
  const before = await page.locator('.canvas-world').getAttribute('style');
  await pointer(page, 'pointerdown', 700, 750);
  await pointer(page, 'pointermove', 620, 680);
  await pointer(page, 'pointerup', 620, 680);
  await expect(page.locator('.canvas-world')).not.toHaveAttribute('style', before!);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '0');
  await page.getByRole('button', { name: '选择', exact: true }).tap();
  await pointer(page, 'pointerdown', 650, 750);
  await expect(page.getByRole('menuitem', { name: '新建无源问题', exact: true })).toBeVisible();
  await pointer(page, 'pointerup', 650, 750);
  await page.getByRole('menuitem', { name: '新建无源问题', exact: true }).tap();
  await expect(page.locator('[data-kind=question]')).toHaveCount(1);
});

test('Markdown renders on iPad and finger drags scroll wide tables inside a document', async ({ page }) => {
  await syntheticCapture(page);
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await page.getByRole('button', { name: '画布菜单', exact: true }).tap();
  await page.getByRole('menuitem', { name: '添加来源', exact: true }).tap();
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
  await page.getByRole('button', { name: '手写', exact: true }).tap();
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
  await page.getByRole('button', { name: '手写', exact: true }).tap();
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
  await page.getByRole('menuitem', { name: '新建无源问题', exact: true }).tap();
  const input = page.getByRole('textbox', { name: '输入问题' });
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

test('touch navigates independently of selection shape and object filters', async ({ page }) => {
  await syntheticCapture(page);
  for (const [shape, nodes, ink] of [
    ['文本', true, true],
    ['矩形', false, true],
    ['自由', true, false],
    ['矩形', true, true],
    ['自由', false, false],
  ] as const) {
    await configureSelection(page, shape, { nodes, ink });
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
  await page.getByRole('button', { name: '手写', exact: true }).tap();
  await pointer(page, 'pointerdown', 650, 800, 'pen', 4);
  await pointer(page, 'pointermove', 750, 825, 'pen', 4);
  await pointer(page, 'pointerup', 750, 825, 'pen', 4);
  await configureSelection(page, '自由', { nodes: false, ink: true }, true);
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
  await expect(page.getByRole('button', { name: '删除笔迹', exact: true })).toBeVisible();
  const readInk = () =>
    page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const request = indexedDB.open('graphicllm');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const read = request.result.transaction('workspace').objectStore('workspace').get('current');
            read.onsuccess = () => {
              resolve(JSON.stringify(read.result.canvases[0].ink));
              request.result.close();
            };
            read.onerror = () => reject(read.error);
          };
        }),
    );
  const original = await readInk(),
    before = await page.locator('.canvas-world').getAttribute('style');
  await pointer(page, 'pointerdown', 700, 815);
  await pointer(page, 'pointermove', 730, 845);
  await pointer(page, 'pointerup', 730, 845);
  expect(await readInk()).toBe(original);
  await expect(page.locator('.canvas-world')).not.toHaveAttribute('style', before!);
});

test('squeeze palette shares free selection filters while tap selection and header dragging still accept touch', async ({
  page,
}) => {
  await syntheticCapture(page);
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('graphicllm:pencil', { detail: 'palette' })),
  );
  const menu = page.getByRole('menu', { name: '画笔选项' });
  await menu.getByRole('radio', { name: '自由', exact: true }).check();
  await menu.getByRole('switch', { name: '框选节点', exact: true }).check();
  await menu.getByRole('switch', { name: '框选笔迹', exact: true }).uncheck();
  await page.getByRole('button', { name: '画笔选项', exact: true }).tap();
  await expect(page.getByTestId('canvas')).toHaveAttribute('data-selection-shape', 'lasso');
  await expect(page.getByTestId('canvas')).toHaveAttribute('data-select-nodes', 'true');
  const source = page.locator('[data-kind=document]');
  let box = (await source.boundingBox())!;
  await pointer(page, 'pointerdown', box.x + 130, box.y + 160);
  await pointer(page, 'pointerup', box.x + 130, box.y + 160);
  await expect(source).toHaveClass(/node-selected/);
  await pointer(page, 'pointerdown', box.x + 130, box.y + 25);
  await pointer(page, 'pointermove', box.x + 170, box.y + 55);
  await pointer(page, 'pointerup', box.x + 170, box.y + 55);
  await expect.poll(async () => (await source.boundingBox())!.x).toBeGreaterThan(box.x + 30);
  await page.getByRole('button', { name: '取消选择', exact: true }).tap();
  box = (await source.boundingBox())!;
  const points = [
    [box.x + 60, box.y + 130],
    [box.x + 370, box.y + 130],
    [box.x + 370, box.y + 330],
    [box.x + 60, box.y + 330],
    [box.x + 60, box.y + 130],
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
  // Reload from the test fixture so both sides have deterministic, different document lengths.
  await loadReadingWorkspace(page, readingWorkspace());
  await syntheticCapture(page);
  await configureSelection(page, '自由', { nodes: true, ink: true });
  const left = page.locator('[data-node-id=left] .node-scroll');
  const box = (await left.boundingBox())!;
  const initial = (await readingState(page)).canvases[0];
  const x = box.x + box.width / 2,
    y = box.y + 250;
  await pointer(page, 'pointerdown', x, y);
  await pointer(page, 'pointermove', x, y - 100);
  await pointer(page, 'pointerup', x, y - 100);
  await expect.poll(async () => (await readingState(page)).canvases[0].nodes[0].scrollTop).toBe(100);
  const after = (await readingState(page)).canvases[0];
  for (const id of ['left-branch', 'left-child'])
    expect(after.nodes.find((node) => node.id === id)!.y).toBe(
      initial.nodes.find((node) => node.id === id)!.y - 100,
    );
  for (const id of ['right-branch', 'joint', 'joint-child', 'whole'])
    expect(after.nodes.find((node) => node.id === id)!.y).toBe(
      initial.nodes.find((node) => node.id === id)!.y,
    );
  expect(after.nodes[1].scrollTop).toBe(0);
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
  await expect.poll(async () => (await readingState(page)).canvases[0].nodes[1].scrollTop).toBe(80);
  const centerScrolled = (await readingState(page)).canvases[0];
  expect(centerScrolled.nodes[0].scrollTop).toBe(180);
  expect(centerScrolled.viewport.y).toBe(-80);
  expect(centerScrolled.nodes.find((node) => node.id === 'joint')!.y).toBe(
    after.nodes.find((node) => node.id === 'joint')!.y,
  );
});

test('continuous PDF pages restore their reading position in iPad WebKit', async ({ page }) => {
  await page.getByRole('button', { name: '新建画布', exact: true }).tap();
  await page.getByRole('button', { name: '添加来源', exact: true }).tap();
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
  await expect(pdf.getByRole('button', { name: '下一页', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(pdf.locator('.pdf-text-layer').last()).toContainText('Continuous page 6', { timeout: 25000 });
  await expect(pdf.locator('.pdf-page-indicator')).toHaveText('6 / 6');
});

test('a scrolled dock places its reference question inside a narrow visible center', async ({ page }) => {
  const workspace = readingWorkspace();
  workspace.canvases[0].nodes = workspace.canvases[0].nodes.slice(0, 2);
  await loadReadingWorkspace(page, workspace);
  const left = page.locator('[data-node-id=left]');
  await left.locator('.node-scroll').evaluate((element) => {
    element.scrollTop = 1200;
  });
  await expect.poll(async () => (await readingState(page)).canvases[0].nodes[0].scrollTop).toBe(1200);
  await left.locator('.output-port').tap();
  const draft = page.locator('[data-kind=question][data-status=draft]');
  await expect(draft).toHaveCount(1);
  await expect(draft.locator('textarea')).toBeFocused();
  const box = (await draft.boundingBox())!;
  const leftBox = (await left.boundingBox())!;
  const rightBox = (await page.locator('[data-node-id=right]').boundingBox())!;
  const frame = (await page.getByTestId('canvas').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(leftBox.x + leftBox.width + 8);
  expect(box.x + box.width).toBeLessThanOrEqual(rightBox.x - 8);
  expect(box.y).toBeGreaterThanOrEqual(frame.y + 120);
  expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height - 60);
  expect((await readingState(page)).canvases[0].viewport.zoom).toBeLessThan(1);
  await page.setViewportSize({ width: 834, height: 650 });
  await page.evaluate(() => window.dispatchEvent(new Event('graphicllm:viewport')));
  await expect
    .poll(async () => {
      const question = (await draft.boundingBox())!;
      const frame = (await page.getByTestId('canvas').boundingBox())!;
      return question.y >= frame.y + 120 && question.y + question.height <= frame.y + frame.height - 60;
    })
    .toBe(true);
});

test('a finger pan starting in the center keeps ownership while crossing a fixed document', async ({
  page,
}) => {
  const workspace = readingWorkspace();
  workspace.canvases[0].nodes = workspace.canvases[0].nodes.slice(0, 2);
  await loadReadingWorkspace(page, workspace);
  await syntheticCapture(page);
  const root = (await page.getByTestId('canvas').boundingBox())!;
  const start = { x: root.x + root.width / 2, y: root.y + 320 };
  const end = { x: root.x + 110, y: start.y - 20 };
  await pointer(page, 'pointerdown', start.x, start.y);
  await pointer(page, 'pointermove', start.x - 50, start.y - 10);
  await pointer(page, 'pointermove', end.x, end.y);
  await pointer(page, 'pointerup', end.x, end.y);
  await expect.poll(async () => (await readingState(page)).canvases[0].viewport.x).toBe(end.x - start.x);
  const after = (await readingState(page)).canvases[0];
  expect(after.viewport.y).toBe(-20);
  expect(after.nodes[0].scrollTop).toBe(20);
  expect(after.nodes[1].scrollTop).toBe(20);
  await expect(page.locator('.node-selected,.selection-popover,.marquee')).toHaveCount(0);
});
