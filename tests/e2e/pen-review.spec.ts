import { expect, test, type Page } from '@playwright/test';
import { multipagePdf } from '../fixtures/pdf';
import { mockModel } from '../helpers/model';
import { setLasso } from '../helpers/selection';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openPdf(page: Page) {
  await page.goto('/');
  await button(page, '新建画布').click();
  await button(page, '导入文档').click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: '练习.pdf',
    mimeType: 'application/pdf',
    buffer: multipagePdf(6),
  });
  await expect(page.locator('.pdf-text-layer').first()).toContainText('Continuous page 1');
}
async function read(page: Page) {
  await page.locator('.source-node .node-menu-toggle').click();
  await page.locator('.node-menu').getByText('阅读').click();
  await expect(page.locator('.reading-paper .pdf-page-frame')).toHaveCount(6);
}

async function pen(page: Page, points: number[][]) {
  const session = await page.context().newCDPSession(page);
  try {
    for (const [i, [x, y]] of [...points, points.at(-1)!].entries()) {
      const type = i === 0 ? 'mousePressed' : i === points.length ? 'mouseReleased' : 'mouseMoved';
      await session.send('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        pointerType: 'pen',
        button: type === 'mouseMoved' ? 'none' : 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        force: type === 'mouseReleased' ? 0 : 0.7,
        clickCount: type === 'mouseMoved' ? 0 : 1,
      });
    }
  } finally {
    await session.detach();
  }
}

test('PDF 套索提问的实际图片带有页内笔迹，排除套索外的另一笔', async ({ page }) => {
  await openPdf(page);
  await mockModel(page, '已收到图片');
  const { x, y } = (await page.locator('.pdf-page').first().boundingBox())!;
  await button(page, '画笔').click();
  await pen(page, [
    [x + 100, y + 260],
    [x + 150, y + 180],
    [x + 200, y + 260],
  ]);
  await pen(page, [
    [x + 268, y + 255],
    [x + 278, y + 258],
  ]);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
  await button(page, '选择').click();
  await setLasso(page, true);
  await pen(page, [
    [x + 65, y + 150],
    [x + 300, y + 150],
    [x + 218, y + 284],
    [x + 65, y + 284],
    [x + 65, y + 150],
  ]);
  await page.locator('.selection-popover button').click();
  await page.locator('[data-kind=dialog] textarea').fill('我写了什么？');
  const request = page.waitForRequest('https://model.test/v1/responses');
  await button(page, '发送').click();
  const images = (await request).postData()?.match(/data:image\/png;base64,[a-zA-Z0-9+/=]+/g);
  expect(images).toHaveLength(1);
  const counts = await page.evaluate(async (data) => {
    const img = new Image();
    img.src = data;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const { data: pixels } = ctx.getImageData(0, 0, c.width, c.height);
    const counts = [0, 0];
    for (let i = 0; i < pixels.length; i += 4)
      if (pixels[i] < 150) counts[Number((i / 4) % c.width > c.width * 0.8)]++;
    return counts;
  }, images![0]);
  expect(counts[0]).toBeGreaterThan(60);
  expect(counts[1]).toBe(0);
});

test('阅读只撤销文档笔迹，支持调色、橡皮、重做和手写笔切换', async ({ page }) => {
  await openPdf(page);
  await read(page);
  await expect(button(page, '撤销')).toBeDisabled();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.reading-view')).toBeVisible();
  await button(page, '画笔设置').click();
  await button(page, '墨水颜色 #DC2626').click();
  await page.getByRole('slider', { name: '笔迹粗细' }).fill('6.23');
  await button(page, '画笔设置').click();
  const { x, y } = (await page.locator('.pdf-page').first().boundingBox())!;
  const layer = page.locator('.reading-ink');
  await pen(page, [
    [x + 70, y + 190],
    [x + 125, y + 200],
    [x + 170, y + 210],
  ]);
  await expect(layer).toHaveAttribute('data-ink-count', '1');
  await page.keyboard.press('e');
  await expect(button(page, '橡皮擦')).toHaveAttribute('aria-pressed', 'true');
  await pen(page, [
    [x + 120, y + 160],
    [x + 120, y + 250],
  ]);
  await expect(layer).toHaveAttribute('data-ink-count', '0');
  await button(page, '撤销').click();
  await expect(layer).toHaveAttribute('data-ink-count', '1');
  await button(page, '重做').click();
  await expect(layer).toHaveAttribute('data-ink-count', '0');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('graphicllm:pencil', { detail: 'eraser' })));
  await expect(button(page, '画笔')).toHaveAttribute('aria-pressed', 'true');
});

test('PDF 切换视图保留当前页，阅读放大后重新渲染，画布按钮解除停靠', async ({ page }) => {
  await openPdf(page);
  await read(page);
  await button(page, '分屏').click();
  await expect(page.locator('.pdf-page-indicator')).toHaveText('1 / 6');
  await page.locator('.pdf-scroll').evaluate((el) => {
    el.scrollTop = el.querySelector<HTMLElement>('[data-page-frame="3"]')!.offsetTop;
  });
  await expect(page.locator('.pdf-page-indicator')).toHaveText('4 / 6');
  await button(page, '阅读').click();
  const frame = page.locator('[data-page-frame="3"]');
  await expect(frame).toBeInViewport();
  for (let i = 0; i < 5; i++) await button(page, '放大').click();
  await expect
    .poll(() => frame.locator('canvas').evaluate((c) => (c as HTMLCanvasElement).width))
    .toBeGreaterThan(1500);
  await expect(frame).toBeInViewport();
  await page.locator('.reading-toolbar').getByText('画布').click();
  await expect(page.locator('.docked-left')).toHaveCount(0);
  await expect(page.locator('.pdf-page-indicator')).toHaveText('4 / 6');
});

test('浏览器把多次可见性变化合并通知时，PDF 仍按最新位置渲染', async ({ page }) => {
  // 主线程繁忙时，浏览器会一次送达多条记录；这里固定攒 300 ms 再送达，以稳定重现。
  await page.addInitScript(() => {
    const Native = window.IntersectionObserver;
    window.IntersectionObserver = class extends Native {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        let pending: IntersectionObserverEntry[] = [];
        super((entries, observer) => {
          if (!pending.length)
            setTimeout(() => {
              const batch = pending;
              pending = [];
              callback(batch, observer);
            }, 300);
          pending.push(...entries);
        }, options);
      }
    };
  });
  await openPdf(page);
  await read(page);
  const pane = page.locator('.reading-scroll');
  const last = page.locator('[data-page-frame="5"]');
  await expect(page.locator('[data-page-frame="0"] .pdf-page')).toHaveAttribute('data-page-loaded', 'true');
  await pane.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(last.locator('.pdf-page')).toHaveAttribute('data-page-loaded', 'true');
  // 最后一页离开又立刻回来，两次变化落在同一批通知里。
  await pane.evaluate(async (el) => {
    const frames = async () => {
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    };
    el.scrollTop = 0;
    await frames();
    el.scrollTop = el.scrollHeight;
    await frames();
  });
  await page.waitForTimeout(500);
  await expect(last).toBeInViewport();
  await expect(last.locator('.pdf-page')).toHaveAttribute('data-page-loaded', 'true');
  await expect(last.locator('.pdf-text-layer')).toContainText('Continuous page 6');
});

test('空画布切画笔后第一笔可落在启动卡片原处，背景纵横重复', async ({ page }) => {
  await page.goto('/');
  await button(page, '新建画布').click();
  const box = (await button(page, '导入文档').boundingBox())!;
  await button(page, '画笔').click();
  await expect(page.locator('.empty-canvas')).toHaveCount(0);
  await pen(page, [
    [box.x + 30, box.y + 30],
    [box.x + 70, box.y + 50],
  ]);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '1');
  expect(
    await page.locator('.canvas').evaluate((el) => getComputedStyle(el, '::before').backgroundSize),
  ).toBe('24px 24px');
});

test.describe('触控分屏', () => {
  test.use({ viewport: { width: 1280, height: 900 }, hasTouch: true });

  test('手写提问避开原笔迹和缩放条，两张卡片缩小后控件都留在卡内', async ({ page }) => {
    await openPdf(page);
    await mockModel(page, '收到了');
    await read(page);
    await button(page, '分屏').click();
    await expect(page.locator('.pdf-text-layer').first()).toContainText('Continuous page 1');
    await pen(page, [
      [181, 536],
      [304, 632],
    ]);
    await page.locator('.selection-popover button').click();
    const cards = page.locator('.question-node');
    await expect(cards).toHaveCount(1);
    await button(page, '画笔').click();
    await pen(page, [
      [831, 361],
      [855, 310],
      [885, 362],
    ]);
    await button(page, '选择').click();
    await pen(page, [
      [810, 303],
      [890, 370],
    ]);
    await button(page, '引出提问').click();
    await expect(cards).toHaveCount(2);
    const card = cards.last();
    await card.locator('textarea').fill('我写了什么？');
    await expect(cards.first()).toBeInViewport({ ratio: 1 });
    const r = (await card.boundingBox())!;
    expect(r.x > 885 || r.y > 362 || r.x + r.width < 831 || r.y + r.height < 310).toBe(true);
    await card.getByRole('button', { name: '发送', exact: true }).click();
    await expect(card).toContainText('收到了');
    for (let i = 0; i < 4; i++) await page.locator('.zoom-controls [aria-label="缩小"]').click();
    for (const node of await cards.all()) {
      expect(
        await node.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return [...el.querySelectorAll('.node-header button,.node-footer button')].every((btn) => {
            const r = btn.getBoundingClientRect();
            return (
              r.x >= box.x - 1 && r.right <= box.right + 1 && r.bottom <= box.bottom + 1 && r.y >= box.y - 1
            );
          });
        }),
      ).toBe(true);
    }
  });
});

test('阅读中不撤销问题卡，分屏重做时草稿完整且露出在文档右侧', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 1078 });
  await page.goto('/');
  await button(page, '新建画布').click();
  await button(page, '导入文档').click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: '高数复习.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('先判断函数的单调性。'),
  });
  const menu = page.locator('.source-node .node-menu-toggle');
  const card = page.locator('.question-node');
  await page.locator('.source-node .output-port').click();
  const draft = card.locator('textarea');
  await draft.fill('为什么要先判断单调性？');
  await menu.click();
  await page.locator('.node-menu').getByText('阅读').click();
  await expect(button(page, '撤销')).toBeDisabled();
  await page.keyboard.press('Control+z');
  await page.locator('.reading-toolbar').getByText('画布').click();
  await expect(draft).toHaveValue('为什么要先判断单调性？');
  await button(page, '撤销').click();
  await expect(card).toHaveCount(0);
  await menu.click();
  await page.locator('.node-menu').getByText('阅读').click();
  await expect(button(page, '重做')).toBeDisabled();
  await button(page, '分屏').click();
  await button(page, '重做').click();
  await expect(draft).toHaveValue('为什么要先判断单调性？');
  const dock = (await page.locator('.docked-left').boundingBox())!;
  await expect.poll(async () => (await card.boundingBox())!.x).toBeGreaterThanOrEqual(dock.x + dock.width);
});

test('画布手写圈选作为引用持久保存并且图片只发送一次', async ({ page }) => {
  await page.goto('/');
  await button(page, '新建画布').click();
  await mockModel(page, '收到手写选区');
  await button(page, '画笔').click();
  await pen(page, [
    [287, 295],
    [312, 330],
    [344, 287],
  ]);
  const circle = Array.from({ length: 49 }, (_, i) => [
    315 + 75 * Math.cos((i * Math.PI) / 24),
    310 + 56 * Math.sin((i * Math.PI) / 24),
  ]);
  await pen(page, circle);
  await page.mouse.move(390, 310);
  await page.mouse.down();
  await expect(page.locator('.pen-loop[data-ready=true]')).toBeVisible();
  await page.mouse.move(720, 370);
  await page.mouse.up();
  const ref = page.locator('.reference-chip');
  await expect(ref).toContainText('手写选区');
  await expect(page.locator('[data-ink-reference]')).toHaveCount(1);
  await ref.getByRole('button').click();
  await expect(page.locator('.selection-preview-image')).toBeVisible();
  await page.locator('.selection-preview').getByLabel('关闭').click();
  await page.locator('.question-node textarea').fill('这个符号是什么意思？');
  await page.reload();
  await expect(ref.locator('img')).toBeVisible();
  await mockModel(page, '收到手写选区');
  await page.locator('.question-node textarea').fill('这个符号是什么意思？');
  const request = page.waitForRequest('https://model.test/v1/responses');
  await button(page, '发送').click();
  const payload = (await request).postData()!;
  expect(payload).toContain('手写选区');
  expect(payload).toContain('[FOCUS]');
  expect(payload.match(/data:image\/png;base64,/g)).toHaveLength(1);
  await expect(page.locator('.question-node')).toContainText('收到手写选区');
  await expect(ref.locator('img')).toBeVisible();
});

test('圈选文档中的文字和手写，引用预览与模型请求同时包含两者', async ({ page }) => {
  await page.goto('/');
  await button(page, '新建画布').click();
  await mockModel(page, '收到原文和笔迹');
  await button(page, '导入文档').click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: '课堂笔记.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('第一行\n第二行\n第三行\n选中这里\n第五行\n第六行\n第七行\n第八行'),
  });
  const surface = page.locator('.node-content .plain-text-content').first();
  const center = await surface.evaluate((el) => {
    const text = el.firstChild!;
    const offset = text.textContent!.indexOf('选中这里');
    const range = document.createRange();
    range.setStart(text, offset);
    range.setEnd(text, offset + 4);
    const r = range.getBoundingClientRect();
    return { x: r.left + 35, y: r.top + r.height / 2 };
  });
  await button(page, '画笔').click();
  const { x, y } = center;
  await pen(page, [
    [x + 2, y + 8],
    [x + 12, y + 15],
    [x + 21, y + 4],
  ]);
  await expect(page.locator('.document-ink path')).toHaveCount(1);
  const circle = Array.from({ length: 49 }, (_, i) => [
    x + 49 * Math.cos((i * Math.PI) / 24),
    y + 22 * Math.sin((i * Math.PI) / 24),
  ]);
  await pen(page, circle);
  await page.mouse.move(x + 49, y);
  await page.mouse.down();
  await expect(page.locator('.pen-loop[data-ready=true]')).toBeVisible();
  await page.mouse.move(x + 515, y + 85);
  await page.mouse.up();
  const reference = page.locator('.question-node .reference-chip');
  await expect(reference).toContainText('选中这里');
  await expect(reference.locator('img')).toBeVisible();
  await page.locator('.question-node textarea').fill('请看这个标记。');
  const request = page.waitForRequest('https://model.test/v1/responses');
  await button(page, '发送').click();
  const payload = (await request).postData()!;
  expect(payload.slice(payload.indexOf('[FOCUS]'))).toContain('选中这里');
  expect(payload.match(/data:image\/png;base64,/g)).toHaveLength(1);
});
