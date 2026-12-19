import { expect, test } from '@playwright/test';
import { readingWorkspace } from '../fixtures/reading';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

function edgeWorkspace() {
  const records = readingWorkspace();
  const [source, , target] = records.nodes;
  records.nodes = [source, target];
  records.viewStates[0].dock = {};
  Object.assign(source, { x: -140, y: 260, width: 350, height: 300 });
  Object.assign(target, { x: 555, y: 250, width: 320, height: 300 });
  target.references[0].selection = { kind: 'whole', quote: '' };
  return { records, target };
}

test('连线设置在缩放和分屏时不溢出，不挡住注释和曲线中点', async ({ page }) => {
  const { records, target } = edgeWorkspace();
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
  await expect(page.locator('.edge-selected .route-handle')).toHaveCSS('opacity', '1');
  await expect(page.locator('.edge-anchor-handle')).toHaveCount(2);
  await expect(panel).toHaveCount(0);
  const rect = (await label.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await expect(panel).toBeVisible();
  await page.mouse.up();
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

test('触屏单击显示手柄，双击曲线增删控制点，取消长按后不弹框', async ({ page }) => {
  const { records } = edgeWorkspace();
  await loadReadingWorkspace(page, records);
  const hit = page.locator('.edge-hit-path');
  const panel = page.locator('.edge-inspector');
  const p = await hit.evaluate((el) => {
    const line = el as SVGPathElement;
    const p = line.getPointAtLength(line.getTotalLength() * 0.25).matrixTransform(line.getScreenCTM()!);
    return { x: Math.round(p.x), y: Math.round(p.y) };
  });
  const tap = () => page.touchscreen.tap(p.x, p.y);
  const ref = async () => (await readingState(page)).canvases[0].nodes.at(-1)!.references[0];
  await tap();
  await expect(page.locator('.edge-selected .route-handle')).toHaveCSS('opacity', '1');
  await expect(page.locator('.edge-anchor-handle')).toHaveCount(2);
  await expect(panel).toHaveCount(0);
  await page.waitForTimeout(400);
  await tap();
  await tap();
  await expect.poll(async () => (await ref()).routes).toHaveLength(1);
  await tap();
  await tap();
  await expect.poll(async () => (await ref()).routes).toBeUndefined();
  const pointer = {
    pointerId: 28,
    pointerType: 'pen',
    isPrimary: true,
    button: 0,
    clientX: p.x,
    clientY: p.y,
  };
  await hit.dispatchEvent('pointerdown', pointer);
  await hit.dispatchEvent('pointercancel', pointer);
  await page.waitForTimeout(550);
  await expect(panel).toHaveCount(0);
  await hit.dispatchEvent('pointerdown', pointer);
  await expect(panel).toBeVisible();
  await hit.dispatchEvent('pointerup', pointer);
  await expect(panel).toBeVisible();
  await page.touchscreen.tap(365, 640);
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.edge-selected')).toHaveCount(0);
});

test('单击空白处加点，控制点标签随拖动、增删和刷新保留', async ({ page }) => {
  const { records, target } = edgeWorkspace();
  target.references[0].label = '整条线';
  await loadReadingWorkspace(page, records);
  const ref = async () => (await readingState(page)).canvases[0].nodes.at(-1)!.references[0];
  const points = page.locator('[data-waypoint] .route-handle');
  const panel = page.getByRole('group', { name: '控制点设置' });
  const tag = page.locator('[data-waypoint-label]');
  await page.locator('.edge-label-pill').tap();
  await page.touchscreen.tap(332, 620);
  await expect(points).toHaveCount(1);
  await expect(panel).toHaveCount(0);
  await page.touchscreen.tap(332, 620);
  await expect(panel).toBeVisible();
  await panel.getByRole('textbox', { name: '控制点标签' }).fill('引理一');
  await page.screenshot({ path: 'tmp/连续落笔/控制点设置.png' });
  await panel.getByRole('button', { name: '完成' }).tap();
  await expect(tag).toHaveAttribute('aria-label', '引理一');
  await page.mouse.move(332, 620);
  await page.mouse.down();
  await page.mouse.move(285, 560, { steps: 6 });
  await page.mouse.up();
  await expect(panel).toHaveCount(0);
  await expect.poll(async () => (await ref()).routes?.[0]?.label).toBe('引理一');
  const center = async () => {
    const box = (await tag.boundingBox())!;
    return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
  };
  const length = await page.locator('.edge-line').evaluate((el) => (el as SVGPathElement).getTotalLength());
  await expect
    .poll(async () => {
      const [x, y] = await center();
      return [x, Math.abs(y - 560)];
    })
    .toEqual([285, Math.round(length * 0.085)]);
  await page.touchscreen.tap(482, 599);
  await expect(points).toHaveCount(2);
  await expect(tag).toHaveCount(1);
  await page.touchscreen.tap(482, 599);
  await page.touchscreen.tap(482, 599);
  await expect(points).toHaveCount(1);
  await expect(panel).toHaveCount(0);
  await expect(tag).toHaveAttribute('aria-label', '引理一');
  await page.getByRole('button', { name: '完成连线编辑' }).tap();
  await page.touchscreen.tap(435, 680);
  await expect(points).toHaveCount(1);
  await page.reload();
  await expect(tag).toHaveAttribute('aria-label', '引理一');
  expect((await ref()).label).toBe('整条线');
  await tag.tap();
  await expect(panel.getByRole('textbox')).toHaveValue('引理一');
  await panel.getByRole('button', { name: '删除控制点' }).tap();
  await expect(tag).toHaveCount(0);
  await expect(points).toHaveCount(0);
  await page.getByRole('button', { name: '撤销', exact: true }).tap();
  await expect(tag).toHaveAttribute('aria-label', '引理一');
});

test('控制点标签和整线注释可分别拖到首尾，取消不保存，一次拖动只撤销一次', async ({ page }) => {
  const { records, target } = edgeWorkspace();
  target.references[0].label = '整线';
  target.references[0].routes = [{ x: 350, y: 520, label: '条件' }];
  await loadReadingWorkspace(page, records);
  const tag = page.locator('[data-waypoint-label]');
  const label = page.locator('.edge-label-pill:not([data-waypoint-label])');
  const line = page.locator('.edge-line');
  const d = await line.getAttribute('d');
  const center = async (el: typeof tag) => {
    const r = (await el.boundingBox())!;
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  };
  const original = await center(tag);
  const [start, end] = await line.evaluate((el) => {
    const path = el as SVGPathElement;
    return [0, path.getTotalLength()].map((len) => {
      const p = path.getPointAtLength(len).matrixTransform(path.getScreenCTM()!);
      return { x: Math.round(p.x), y: Math.round(p.y) };
    });
  });
  const left = { x: start.x + 10, y: start.y - 58 };
  const right = { x: end.x - 10, y: end.y + 48 };
  const pen = async (phase: string, point: typeof left) =>
    tag.dispatchEvent('pointer' + phase, {
      pointerType: 'pen',
      pointerId: 42,
      isPrimary: true,
      button: 0,
      clientX: point.x + 9,
      clientY: point.y,
    });
  await pen('down', original);
  await pen('move', left);
  await expect.poll(() => center(tag)).toEqual(left);
  await pen('cancel', left);
  await expect.poll(() => center(tag)).toEqual(original);
  await pen('down', original);
  await pen('move', left);
  await pen('up', left);
  await expect.poll(() => center(tag)).toEqual(left);
  const before = await center(label);
  await page.mouse.move(before.x, before.y);
  await page.mouse.down();
  await page.mouse.move(right.x, right.y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => center(label)).toEqual(right);
  await expect(page.locator('.edge-inspector')).toHaveCount(0);
  await expect(line).toHaveAttribute('d', d!);
  await page.screenshot({ path: 'tmp/连续落笔/箭头两侧标签.png' });
  await page.getByRole('button', { name: '撤销', exact: true }).tap();
  await expect.poll(() => center(label)).toEqual(before);
  await expect.poll(() => center(tag)).toEqual(left);
  await page.getByRole('button', { name: '重做', exact: true }).tap();
  await expect.poll(() => center(label)).toEqual(right);
  await page.reload();
  await expect.poll(() => center(tag)).toEqual(left);
  await expect.poll(() => center(label)).toEqual(right);
  await expect(line).toHaveAttribute('d', d!);
  await tag.tap();
  await expect(page.getByRole('textbox', { name: '控制点标签' })).toHaveValue('条件');
});

test('整线和控制点标签按曲线弧长限制拖动，只限制标签自身的显示尺寸', async ({ page }) => {
  const { records, target } = edgeWorkspace();
  const source = records.nodes[0];
  source.y = target.y;
  Object.assign(target.references[0], {
    fromAnchor: { side: 'right', offset: 0.5 },
    toAnchor: { side: 'left', offset: 0.5 },
    label: '整线',
    routes: [{ x: 382.5, y: 400, label: '条件' }],
  });
  await loadReadingWorkspace(page, records);
  const line = page.locator('.edge-line');
  const label = page.locator('.edge-label-pill:not([data-waypoint-label])');
  const tag = page.locator('[data-waypoint-label]');
  const center = async (el: typeof tag) => {
    const b = (await el.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const mid = await center(page.locator('.route-handle'));
  const drag = async (el: typeof tag, dy: number) => {
    const p = await center(el);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(mid.x, mid.y + dy, { steps: 6 });
    await page.mouse.up();
  };
  await drag(label, -200);
  await drag(tag, 200);
  const ref = async () => (await readingState(page)).canvases[0].nodes.at(-1)!.references[0];
  await expect.poll(async () => (await ref()).labelPosition?.offset.y).toBeCloseTo(-0.2, 3);
  await expect.poll(async () => (await ref()).routes?.[0].labelPosition?.offset.y).toBeCloseTo(0.2, 3);
  const check = async (zoom: number) => {
    await expect
      .poll(() => line.evaluate((el) => (el as SVGPathElement).getScreenCTM()!.a))
      .toBeCloseTo(zoom, 3);
    await expect
      .poll(async () => {
        const length = (await line.evaluate((el) => (el as SVGPathElement).getTotalLength())) * zoom;
        const m = await center(page.locator('.route-handle'));
        const top = await center(label),
          bottom = await center(tag);
        return Math.max(Math.abs(top.y - m.y + length * 0.2), Math.abs(bottom.y - m.y - length * 0.2));
      })
      .toBeLessThan(0.6);
    const height = await tag.locator('rect').evaluate((el) => el.getBoundingClientRect().height);
    expect(height).toBeCloseTo(24 * Math.max(0.72, Math.min(1.15, zoom)), 1);
  };
  let zoom = 1;
  await check(zoom);
  for (const next of [0.5, 0.15, 2, 3, 1]) {
    await page.locator('.canvas').dispatchEvent('wheel', {
      ctrlKey: true,
      deltaY: -Math.log(next / zoom) / 0.006,
      clientX: mid.x,
      clientY: mid.y,
      bubbles: true,
      cancelable: true,
    });
    await check(next);
    zoom = next;
  }
  await page.reload();
  await check(1);
});
