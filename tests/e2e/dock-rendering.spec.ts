import { expect, test, type Page } from '@playwright/test';
import { multipagePdf } from '../fixtures/pdf';
import { readingWorkspace } from '../fixtures/reading';
import { loadReadingWorkspace } from '../helpers/reading';

test('停靠选区连线跨过第三张卡片时仅重合段淡化', async ({ page }) => {
  const records = readingWorkspace();
  const [source, , target, obstacle] = records.nodes;
  records.nodes = [source, target, obstacle];
  const view = records.viewStates[0];
  view.dock = { left: source.id };
  view.viewport = { zoom: 1.14, x: -50, y: 18 };
  Object.assign(target, { x: 850, y: 430 });
  Object.assign(obstacle, { x: 385, y: 130, width: 340, height: 380, references: [], turns: [] });
  target.references[0].opacity = 1;
  await loadReadingWorkspace(page, records);
  const path = page.locator('.reference-edge > .edge-line');
  await expect(path).toHaveAttribute('mask', /^url/);
  const mid = await path.evaluate((el) => {
    const line = el as SVGPathElement;
    const p = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM()!);
    return { x: Math.round(p.x), y: Math.round(p.y) };
  });
  const box = (await page.locator('[data-node-id="right-branch"]').boundingBox())!;
  expect(mid.x).toBeGreaterThan(box.x);
  expect(mid.x).toBeLessThan(box.x + box.width);
  expect(mid.y).toBeGreaterThan(box.y);
  expect(mid.y).toBeLessThan(box.y + box.height);
  // 在白色卡片上测量绿色线条的最大色差，避免抗锯齿带来的单像素误差。
  const sample = await page.screenshot({ clip: { x: mid.x - 5, y: mid.y - 5, width: 10, height: 10 } });
  const contrast = await page.evaluate(
    async (data) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const pixels = ctx.getImageData(0, 0, 10, 10).data;
      let max = 0;
      for (let i = 0; i < pixels.length; i += 4) max = Math.max(max, pixels[i + 1] - pixels[i]);
      return max;
    },
    [...sample],
  );
  expect(contrast / (148 - 13)).toBeGreaterThan(0.1);
  expect(contrast / (148 - 13)).toBeLessThan(0.19);
  const hit = page.locator('.edge-hit-path');
  await expect(hit).toHaveCSS('stroke', 'rgba(0, 0, 0, 0)');
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await expect(page.locator('.edge-inspector')).toBeVisible();
  await page.mouse.up();
  await page.getByRole('checkbox', { name: /箭头置顶/ }).uncheck();
  await expect(path).not.toHaveAttribute('mask', /./);
  await expect(page.locator('.edges-layer')).toHaveCSS('z-index', '0');
  await expect(page.locator('.edge-handles-layer')).toHaveCSS('z-index', '0');
});

async function dockPdf(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'dock.pdf',
    mimeType: 'application/pdf',
    buffer: multipagePdf(6),
  });
  const pdf = page.locator('[data-kind=document]');
  await expect(pdf).toBeVisible();
  const original = (await pdf.boundingBox())!;
  await pdf.getByRole('button', { name: /^节点菜单：/ }).click();
  await page.getByRole('button', { name: '贴左', exact: true }).click();
  await expect(pdf.locator('.pdf-text-layer').first()).toContainText('Continuous page 1', { timeout: 25000 });
  return { pdf, original };
}

async function selectPdfRegion(page: Page) {
  const surface = (await page.locator('.pdf-page').first().boundingBox())!;
  await page.mouse.move(surface.x + 40, surface.y + 130);
  await page.mouse.down();
  await page.mouse.move(surface.x + 260, surface.y + 210, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.selection-popover')).toBeVisible();
}

test('左侧 PDF 引出对话后从菜单浮动，避开对话并保留可操作的标题栏', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 1080 });
  const { pdf, original } = await dockPdf(page);
  await selectPdfRegion(page);
  await page.locator('.selection-popover button').click();
  const card = page.locator('.question-node');
  await expect(card).toBeVisible();
  const initial = (await card.boundingBox())!;
  expect(initial.x).toBeLessThan(original.x + original.width);
  expect(initial.x + initial.width).toBeGreaterThan(original.x);
  expect(initial.y).toBeLessThan(original.y + original.height);
  expect(initial.y + initial.height).toBeGreaterThan(original.y);

  const menu = pdf.locator('.node-header').getByRole('button', { name: /^节点菜单：/ });
  await menu.click();
  await page.getByRole('button', { name: '浮动', exact: true }).click();
  await expect(pdf).not.toHaveClass(/docked-node/);
  await expect(pdf).toBeInViewport({ ratio: 1 });
  await expect(card).toBeInViewport({ ratio: 1 });
  const restored = (await pdf.boundingBox())!;
  const dialog = (await card.boundingBox())!;
  expect(restored.x + restored.width).toBeLessThanOrEqual(dialog.x);
  await menu.click();
  await expect(page.getByRole('button', { name: '浮动', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('114% 窄分屏下 PDF 框选贴边出线，滚出正文上边界才变虚线', async ({ page }) => {
  await page.setViewportSize({ width: 1020, height: 940 });
  const { pdf } = await dockPdf(page);
  await page
    .getByTestId('canvas')
    .dispatchEvent('wheel', { ctrlKey: true, deltaY: -Math.log(1.14) / 0.006, clientX: 800, clientY: 400 });
  await expect(page.locator('.zoom-controls')).toContainText('114%');
  await selectPdfRegion(page);
  const layers = await page.evaluate(() =>
    [
      '.canvas-world',
      '.dock-layer',
      '.edges-layer',
      '.edge-handles-layer',
      '.zoom-controls',
      '.canvas-toolbar',
      '.selection-popover',
    ].map((s) => Number(getComputedStyle(document.querySelector(s)!).zIndex)),
  );
  expect(Math.max(...layers.slice(0, 2))).toBeLessThan(Math.min(...layers.slice(2, 4)));
  expect(Math.max(...layers.slice(2, 4))).toBeLessThan(Math.min(...layers.slice(4)));
  await page.locator('.selection-popover button').click();
  const card = (await page.locator('.question-node').boundingBox())!;
  const source = (await pdf.boundingBox())!;
  const mark = (await pdf.locator('.reference-highlight rect').boundingBox())!;
  const path = page.locator('.reference-edge > .edge-line');
  const start = () =>
    path.evaluate((el) => {
      const line = el as SVGPathElement;
      const p = line.getPointAtLength(0).matrixTransform(line.getScreenCTM()!);
      return { x: p.x, y: p.y };
    });
  const point = await start();
  expect.soft(card.x - source.x - source.width).toBeGreaterThanOrEqual(60);
  expect.soft(point.x).toBeCloseTo(mark.x + mark.width, 0);
  expect.soft(point.y).toBeCloseTo(mark.y + mark.height / 2, 0);
  await expect(path).not.toHaveAttribute('stroke-dasharray', '5 5');
  const scroll = pdf.locator('.pdf-scroll');
  await scroll.evaluate((el) => {
    el.scrollTop = 300;
  });
  await expect(path).toHaveAttribute('stroke-dasharray', '5 5');
  expect((await start()).y).toBeCloseTo((await scroll.boundingBox())!.y, 0);
});
