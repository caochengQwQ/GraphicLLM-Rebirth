import { expect, test } from '@playwright/test';
import { readingWorkspace } from '../fixtures/reading';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

test('连线设置在缩放和分屏时不溢出，不挡住注释和曲线中点', async ({ page }) => {
  const records = readingWorkspace();
  const [source, , target] = records.nodes;
  records.nodes = [source, target];
  records.viewStates[0].dock = {};
  Object.assign(source, { x: -140, y: 260, width: 350, height: 300 });
  Object.assign(target, { x: 555, y: 250, width: 320, height: 300 });
  target.references[0].selection = { kind: 'whole', quote: '' };
  target.references[0].label = '从假设推出结论，验证这段很长很长的连线注释不会超出边框';
  await loadReadingWorkspace(page, records);
  const panel = page.locator('.edge-inspector');
  const label = page.locator('.edge-label-pill');
  const curve = page.locator('.reference-edge .edge-line');
  const stage = page.locator('.canvas');
  const center = async () => {
    const r = (await page.locator('.route-handle').boundingBox())!;
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  await label.tap();
  await expect(panel).toBeVisible();
  const check = async () => {
    await expect
      .poll(() =>
        panel.evaluate((p) => {
          const b = p.getBoundingClientRect(),
            stage = p.closest('.canvas')!.getBoundingClientRect();
          const over = [...p.querySelectorAll('button,input,label')].filter((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.width > 0 &&
              (r.x < b.x - 1 || r.right > b.right + 1 || r.y < b.y - 1 || r.bottom > b.bottom + 1)
            );
          });
          return {
            overflow: over.length,
            inside:
              b.left >= stage.left &&
              b.right <= stage.right &&
              b.top >= stage.top &&
              b.bottom <= stage.bottom,
          };
        }),
      )
      .toEqual({ overflow: 0, inside: true });
    const m = await center();
    const b = (await panel.boundingBox())!;
    expect(m.x < b.x || m.x > b.x + b.width || m.y < b.y || m.y > b.y + b.height).toBe(true);
    const text = (await label.locator('text').boundingBox())!;
    const r = (await label.locator('rect').boundingBox())!;
    const bar = (await page.locator('.zoom-controls').boundingBox())!;
    expect(
      bar.x + bar.width <= b.x ||
        bar.x >= b.x + b.width ||
        bar.y + bar.height <= b.y ||
        bar.y >= b.y + b.height,
    ).toBe(true);
    expect(text.width).toBeLessThan(r.width);
    expect(
      r.x + r.width <= b.x || r.x >= b.x + b.width || r.y + r.height <= b.y || r.y >= b.y + b.height,
    ).toBe(true);
    expect(r.height).toBeGreaterThanOrEqual(15);
    expect(r.height).toBeLessThanOrEqual(30);
    return b.width;
  };
  await page.screenshot({ path: 'tmp/连续落笔/连线设置.png' });
  const base = await check();
  await panel.getByRole('button', { name: '连线颜色 #7C3AED' }).tap();
  await expect(curve).toHaveCSS('stroke', 'rgb(124, 58, 237)');
  const zoom = async (deltaY: number) => {
    const p = await center();
    await stage.dispatchEvent('wheel', {
      ctrlKey: true,
      deltaY,
      clientX: p.x,
      clientY: p.y,
      bubbles: true,
      cancelable: true,
    });
  };
  await zoom(480);
  await expect.poll(() => panel.evaluate((p) => p.getBoundingClientRect().width)).toBeLessThan(base);
  const min = await check();
  expect(min / base).toBeGreaterThanOrEqual(0.69);
  await page.screenshot({ path: 'tmp/连续落笔/连线缩小.png' });
  await zoom(-620);
  await expect.poll(() => panel.evaluate((p) => p.getBoundingClientRect().width)).toBeGreaterThan(base);
  const max = await check();
  expect(max / base).toBeLessThanOrEqual(1.2);
  await page.setViewportSize({ width: 512, height: 560 });
  await expect.poll(() => panel.evaluate((p) => p.getBoundingClientRect().width)).toBeLessThan(base);
  await check();
  await page.screenshot({ path: 'tmp/连续落笔/连线窄屏.png' });
  await panel.locator('input[type=text]').fill('推导依据');
  await panel.getByRole('button', { name: '关闭连线设置' }).tap();
  await expect(panel).toHaveCount(0);
  await expect
    .poll(async () => (await readingState(page)).canvases[0].nodes.at(-1)?.references[0]?.label)
    .toBe('推导依据');
});
