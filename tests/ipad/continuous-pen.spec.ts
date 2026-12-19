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
  test(mode + ' 画圈抬笔后再按圈线，补全四分之三圈并拖出带引用的提问', async ({ page }) => {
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
    await page.waitForTimeout(420);
    await expect(page.locator('.pen-loop')).toHaveCount(0);
    await send('up', 2, [points.at(-1)!]);
    await page.waitForTimeout(420);
    await expect(layer).toHaveAttribute('data-ink-count', '2');
    await expect(page.locator('.pen-loop')).toHaveCount(0);
    await send('down', 3, [[cx + 75, cy, 0.55]]);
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
    await expect(draft.locator('.reference-chip-image')).toBeVisible();
    await expect
      .poll(async () => (await readingState(page)).canvases.at(-1)?.nodes.some((n) => n.kind === 'dialog'))
      .toBe(true);
    const node = (await readingState(page)).canvases.at(-1)!.nodes.find((n) => n.kind === 'dialog')!;
    const citation = node.references[0];
    expect(citation?.selection?.kind).toBe('lasso');
    expect(citation?.selection?.imageAssetId).toBeTruthy();
    await expect(layer).toHaveAttribute('data-ink-count', '1');
    await page.screenshot({ path: 'tmp/连续落笔/' + mode + '提问.png' });
    if (mode === '画布') {
      expect(citation.inkLink).toBeDefined();
      const handle = (field: string) => page.locator(`.edge-anchor-handle[data-anchor="${field}"]`);
      const mid = page.locator('.reference-edge .route-handle');
      const line = page.locator('.reference-edge .edge-line');
      const read = async () =>
        (await readingState(page)).canvases.at(-1)!.nodes.find((n) => n.kind === 'dialog')!.references[0];
      const drag = async (el: ReturnType<typeof handle>, x: number, y: number) => {
        const rect = (await el.boundingBox())!;
        await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 8 });
        await page.mouse.up();
      };
      await expect(mid).toHaveCSS('opacity', '1');
      await drag(handle('fromAnchor'), cx, cy - 53);
      await expect.poll(async () => (await read()).fromAnchor?.side).toBe('top');
      const card = (await draft.boundingBox())!;
      await drag(handle('toAnchor'), card.x + card.width * 0.65, card.y - 2);
      await expect.poll(async () => (await read()).toAnchor?.side).toBe('top');
      const endpoints = await read();
      await drag(mid, cx + 172, cy - 85);
      await expect.poll(async () => (await read()).route).toBeDefined();
      const once = await read();
      await drag(mid, cx + 205, cy - 70);
      await expect.poll(async () => (await read()).route?.x).not.toBe(once.route!.x);
      const twice = await read();
      expect(twice.fromAnchor).toEqual(endpoints.fromAnchor);
      expect(twice.toAnchor).toEqual(endpoints.toAnchor);
      await page.screenshot({ path: 'tmp/连续落笔/手写箭头调整.png' });
      await page.getByRole('button', { name: '撤销', exact: true }).tap();
      await expect.poll(async () => (await read()).route).toEqual(once.route);
      await page.getByRole('button', { name: '重做', exact: true }).tap();
      await expect.poll(async () => (await read()).route).toEqual(twice.route);
      const d = await line.getAttribute('d');
      await page.reload();
      await expect(line).toHaveAttribute('d', d!);
      await expect(page.locator('.reference-chip-image')).toBeVisible();
    }
  });
}
test('画笔下拉菜单分别保存预设和圈选开关', async ({ page }) => {
  await open(page, '画布');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('画笔设置').tap();
  const hold = page.getByRole('switch', { name: '按住圈线引出' });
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
  await button('添加画笔').tap();
  await page.getByLabel('画笔名称').fill('紫色笔');
  await button('保存预设').tap();
  await expect(button('紫色笔')).toHaveAttribute('aria-pressed', 'true');
  const finger = page.getByRole('switch', { name: '触控手写' });
  await expect(finger).not.toBeChecked();
  await finger.tap();
  await page.screenshot({ path: 'tmp/连续落笔/画笔菜单.png' });
  await hold.tap();
  await page.reload();
  await button('画笔设置').tap();
  await expect(hold).not.toBeChecked();
  await expect(finger).toBeChecked();
  await expect(button('紫色笔')).toHaveAttribute('aria-pressed', 'true');
  await button('重命名画笔').tap();
  await page.getByLabel('画笔名称').fill('笔记紫');
  await button('保存预设').tap();
  await expect(button('笔记紫')).toBeVisible();
  await expect(slider).toHaveValue(width);
  await button('删除画笔').tap();
  await button('确认删除').tap();
  await expect(button('笔记紫')).toHaveCount(0);
  await button('书写').tap();
  await expect(slider).toHaveValue('3');
});

for (const mode of ['阅读', '分屏']) {
  test(mode + ' 文档滚动的每一帧笔迹与原页同位置', async ({ page }) => {
    const { x, y } = await open(page, mode);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 8, { steps: 8 });
    await page.mouse.up();
    const path = page.locator('.document-ink path').first();
    await expect(path).toBeVisible();
    const gaps = await path.evaluate(async (path) => {
      const pane = path.closest('.reading-scroll,.pdf-scroll')!;
      const paper = pane.querySelector('.pdf-page')!;
      const delta = () => path.getBoundingClientRect().y - paper.getBoundingClientRect().y;
      const start = delta(),
        initial = pane.scrollTop;
      const gaps: number[] = [];
      for (let i = 1; i <= 18; i++) {
        pane.scrollTop = initial + i * 6;
        await new Promise(requestAnimationFrame);
        gaps.push(Math.abs(delta() - start));
      }
      return { max: Math.max(...gaps), moved: pane.scrollTop - initial };
    });
    expect(gaps.moved).toBeGreaterThan(80);
    expect(gaps.max).toBeLessThan(1);
  });
}

test('阅读时触控手写切换立即生效，关闭后单指不留笔迹', async ({ page }) => {
  const { x, y } = await open(page, '阅读');
  const menu = page.getByRole('button', { name: '画笔设置', exact: true });
  const toggle = page.getByRole('switch', { name: '触控手写' });
  const sheet = page.locator('.reading-paper');
  const drag = () =>
    page.evaluate(
      ({ x, y }) => {
        const target = document.elementFromPoint(x, y)!;
        for (const [i, type] of ['pointerdown', 'pointermove', 'pointerup'].entries()) {
          target.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerType: 'touch',
              pointerId: 32,
              clientX: x + 20 * i,
              clientY: y,
              buttons: i === 2 ? 0 : 1,
            }),
          );
        }
      },
      { x, y },
    );
  await menu.tap();
  await toggle.tap();
  await menu.tap();
  await expect(sheet).toHaveCSS('touch-action', 'none');
  await drag();
  await expect(page.locator('.reading-ink')).toHaveAttribute('data-ink-count', '1');
  await menu.tap();
  await toggle.tap();
  await menu.tap();
  await expect(sheet).not.toHaveCSS('touch-action', 'none');
  await drag();
  await expect(page.locator('.reading-ink')).toHaveAttribute('data-ink-count', '1');
});
