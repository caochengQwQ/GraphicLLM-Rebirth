import { test, expect, type Page } from '@playwright/test';
import { multipagePdf } from '../fixtures/pdf';
import { readingState } from '../helpers/reading';

async function open(page: Page, mode: string) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await button('新建画布').tap();
  if (mode !== '画布') {
    await button('导入文档').tap();
    await page.locator('dialog input[type=file]').setInputFiles({
      name: '试卷.pdf',
      mimeType: 'application/pdf',
      buffer: multipagePdf(3),
    });
    await page.locator('.source-node .node-menu-toggle').tap();
    await page.locator('.node-menu').getByText('阅读').tap();
    if (mode === '分屏') await button('分屏').tap();
    await expect(page.locator('.pdf-text-layer').first()).toContainText('Continuous page 1');
  }
  await button('画笔').tap();
  const target = mode === '画布' ? page.locator('.canvas') : page.locator('.pdf-page').first();
  const rect = (await target.boundingBox())!;
  return { x: Math.round(rect.x + 90), y: Math.round(rect.y + 220) };
}
for (const mode of ['画布', '阅读', '分屏']) {
  test(mode + ' 抬笔丢失后下一笔仍能立即出墨，迟到事件不能中断新笔画', async ({ page }) => {
    const point = await open(page, mode);
    const layer = page.locator(mode === '阅读' ? '.reading-ink' : '.ink-layer');
    const count = await page.evaluate(({ x, y }) => {
      const surface = document.elementFromPoint(x, y)!;
      // 合成事件没有浏览器原生指针捕获。
      Element.prototype.setPointerCapture = () => {};
      Element.prototype.hasPointerCapture = () => false;
      const send = (type: string, id: number, dx: number, dy: number, pointerType = 'pen') =>
        surface.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: id,
            pointerType,
            clientX: x + dx,
            clientY: y + dy,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            pressure: 0.6,
          }),
        );
      send('pointerdown', 81, 0, 0);
      send('pointermove', 81, 40, 2);
      send('pointerdown', 82, 0, 12);
      send('pointerup', 81, 44, 4);
      send('pointerdown', 99, 0, 12, 'touch');
      send('pointercancel', 99, 13, 18, 'touch');
      send('pointermove', 82, 42, 14);
      send('pointerup', 82, 46, 15);
      for (let i = 0; i < 18; i++) {
        const id = 83 + i;
        send('pointerdown', id, 0, 24 + i * 5);
        send('pointermove', id, 38, 27 + i * 5);
        send('pointerup', id, 40, 29 + i * 5);
      }
      return 20;
    }, point);
    await expect(layer).toHaveAttribute('data-ink-count', String(count), { timeout: 2500 });
    await expect.poll(async () => (await readingState(page)).canvases.at(-1)?.ink.length).toBe(count);
  });
}

for (const mode of ['画布', '阅读', '分屏']) {
  test(mode + ' 笔尖轻颤时补全四分之三圈，不抬笔可直接拖出提问', async ({ page }) => {
    const { x, y } = await open(page, mode);
    const pane = page.locator(
      mode === '阅读' ? '.reading-scroll' : mode === '分屏' ? '.pdf-scroll' : '.canvas',
    );
    const scroll = await pane.evaluate((el) => el.scrollTop);
    await page.evaluate(async () => {
      const bridge = await import('/src/services/pencilInput.ts' as string);
      Reflect.set(window, 'receivePencil', bridge.installPencilInput());
    });
    const cx = x + 59,
      cy = y + 66;
    const points = Array.from({ length: 53 }, (_, i) => {
      const theta = (i / 52 - 1) * Math.PI * 1.5;
      return [cx + 75 * Math.cos(theta), cy + 53 * Math.sin(theta), 0.55];
    });
    const send = async (phase: string, id: number, samples: number[][]) =>
      page.evaluate(
        ({ phase, id, samples }) => {
          Reflect.get(window, 'receivePencil')({ phase, id, width: window.innerWidth, samples });
        },
        { phase, id, samples },
      );
    const layer = page.locator(mode === '阅读' ? '.reading-ink' : '.ink-layer');
    await send('down', 1, [[cx - 20, cy - 18, 0.4]]);
    await send('move', 1, [[cx, cy + 24, 0.7]]);
    await send('up', 1, [[cx + 20, cy - 13, 0.5]]);
    await expect(layer).toHaveAttribute('data-ink-count', '1');
    await send('down', 2, [points[0]]);
    await send('move', 2, points.slice(1));
    await send('up', 2, [points.at(-1)!]);
    await page.waitForTimeout(420);
    await expect(layer).toHaveAttribute('data-ink-count', '2');
    await expect(page.locator('.pen-loop')).toHaveCount(0);
    await page.getByRole('button', { name: '撤销', exact: true }).tap();
    await expect(layer).toHaveAttribute('data-ink-count', '1');
    await send('down', 3, [points[0]]);
    await send('move', 3, points.slice(1));
    for (let i = 0; i < 11; i++) {
      await send('move', 3, [[cx + 75 + (i % 3) - 1, cy + (i % 2), 0.6]]);
      await page.waitForTimeout(34);
    }
    await expect(page.locator('.pen-loop[data-ready=true]')).toHaveCount(1, { timeout: 1600 });
    const to = [Math.min(page.viewportSize()!.width - 160, cx + 485), cy + 100, 0.5];
    await send('move', 3, [to]);
    await expect(page.locator('.pen-leader')).toHaveAttribute('opacity', '1');
    await expect(
      page.locator('.selection-popover:visible, .selection-actions:visible, .ink-correction:visible'),
    ).toHaveCount(0);
    const from = await page
      .locator('.pen-leader')
      .evaluate((el) => (el as unknown as SVGGElement).transform.baseVal.getItem(0).matrix.e);
    expect(Math.abs(from - (cx + 75))).toBeLessThan(4);
    expect(await pane.evaluate((el) => el.scrollTop)).toBe(scroll);
    await page.screenshot({ path: 'tmp/连续落笔/' + mode + '拖出.png' });
    await send('up', 3, [to]);
    await expect(page.locator('.pen-loop')).toHaveCount(0);
    const draft = page.locator(mode === '阅读' ? '.reading-popover' : '.question-node');
    await expect(draft).toBeVisible();
    await expect(draft.locator('textarea')).toBeVisible();
    if (mode === '画布') await expect(draft.locator('.node-attached-image')).toBeVisible();
    await expect(layer).toHaveAttribute('data-ink-count', '1');
    await page.screenshot({ path: 'tmp/连续落笔/' + mode + '提问.png' });
  });
}
test('画笔下拉菜单分别保存预设和圈选开关', async ({ page }) => {
  await open(page, '画布');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('画笔设置').tap();
  const hold = page.getByRole('switch', { name: '停笔圈选并引出' });
  await expect(hold).toBeChecked();
  await button('批注').tap();
  await button('墨水颜色 #7C3AED').tap();
  const slider = page.getByRole('slider', { name: '笔迹粗细' });
  const rect = (await slider.boundingBox())!;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(rect.x + rect.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.36, y, { steps: 12 });
  await page.mouse.up();
  const width = await slider.inputValue();
  expect(Number(width)).toBeGreaterThan(4);
  expect(Number(width)).toBeLessThan(5);
  await expect(page.locator('.pen-width line')).toHaveAttribute('stroke-width', width);
  await expect(page.locator('.pen-width output')).toHaveText(Number(width).toFixed(2) + ' px');
  await page.screenshot({ path: 'tmp/连续落笔/画笔菜单.png' });
  await hold.tap();
  await page.reload();
  await button('画笔设置').tap();
  await expect(hold).not.toBeChecked();
  await expect(button('批注')).toHaveAttribute('aria-pressed', 'true');
  await expect(slider).toHaveValue(width);
  await button('书写').tap();
  await expect(slider).toHaveValue('3');
});
