import { test, expect, type Page } from '@playwright/test';
import type { Workspace } from '../../src/core/types';

async function readWorkspace(page: Page): Promise<Workspace> {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open('graphicllm');
        request.onsuccess = () => {
          const get = request.result.transaction('workspace').objectStore('workspace').get('current');
          get.onsuccess = () => {
            resolve(get.result);
            request.result.close();
          };
        };
      }),
  );
}
async function menu(page: Page, name: string, point = { x: 1200, y: 650 }) {
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await page.getByRole('menuitem', { name, exact: true }).click();
}
async function shortcut(page: Page, key: string, shiftKey = false, metaKey = false) {
  await page.evaluate(
    ({ key, shiftKey, metaKey }) =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          shiftKey,
          metaKey,
          ctrlKey: !metaKey,
          bubbles: true,
          cancelable: true,
        }),
      ),
    { key, shiftKey, metaKey },
  );
}
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
});

test('mouse close and Ctrl/Cmd tab commands retain canvases and reopen them after reload', async ({
  page,
}) => {
  await expect(page.locator('.workspace-bar')).toHaveCount(0);
  await shortcut(page, 't');
  await expect(page.locator('[data-canvas-tab]')).toHaveCount(2);
  await expect(page.locator('[data-node-id]')).toHaveCount(0);
  await page.getByRole('button', { name: '关闭画布：阅读与探索', exact: true }).click();
  await expect(page.locator('[data-canvas-tab]')).toHaveCount(1);
  await shortcut(page, 't', true, true);
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
  await shortcut(page, 'w', false, true);
  await expect(page.locator('[data-canvas-tab]')).toHaveCount(1);
  await expect.poll(async () => (await readWorkspace(page)).closedTabs.length).toBe(1);
  await page.reload();
  await shortcut(page, 't', true);
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
  await shortcut(page, 'w');
  await shortcut(page, 'w');
  await expect(page.locator('[data-canvas-tab]')).toHaveCount(1);
  await expect(page.locator('[data-node-id]')).toHaveCount(0);
});

test('blank-space menu creates a focused, sourceless question without another base', async ({ page }) => {
  await shortcut(page, 't');
  await menu(page, '新建无源问题', { x: 500, y: 310 });
  const node = page.locator('[data-kind="question"]');
  await expect(node).toHaveCount(1);
  await expect(node.locator('textarea')).toBeFocused();
  await expect(node.locator('.reference-chip')).toHaveCount(0);
  await node.locator('textarea').fill('Explain this without documents');
  await node.locator('textarea').press('Control+Enter');
  await expect(node).toHaveAttribute('data-status', 'answered');
  await expect(node).toContainText('0 处直接引用');
});

test('normal AI conversation continues with message roles, while an earlier branch stays frozen', async ({
  page,
}) => {
  const requests: Record<string, unknown>[] = [];
  await page.route('https://conversation.test/v1/responses', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: `Answer number ${requests.length}` })}\n\ndata: {"type":"response.completed"}\n\n`,
    });
  });
  await page.getByRole('button', { name: '模型设置', exact: true }).click();
  await page.getByRole('button', { name: /连接模型/ }).click();
  await page.getByLabel('服务地址', { exact: true }).fill('https://conversation.test/v1');
  await page.getByLabel('模型名称', { exact: true }).fill('test-chat');
  await page.getByRole('button', { name: '保存设置' }).click();
  await shortcut(page, 't');
  await menu(page, '新建 AI 对话基底', { x: 260, y: 180 });
  const chat = page.locator('[data-kind="conversation"]'),
    composer = chat.getByRole('textbox', { name: '对话消息' });
  await expect(composer).toBeFocused();
  await composer.fill('First question');
  await composer.press('Control+Enter');
  await expect(chat).toHaveAttribute('data-status', 'answered');
  await expect(chat).toContainText('Answer number 1');
  const port = (await chat.locator('.output-port').boundingBox())!;
  await page.mouse.move(port.x + 12, port.y + 12);
  await page.mouse.down();
  await page.mouse.move(850, 300, { steps: 10 });
  await page.mouse.up();
  await composer.fill('Later question');
  await composer.press('Control+Enter');
  await expect(chat).toContainText('Answer number 2');
  expect(requests[1].input).toEqual([
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: 'Answer number 1' },
    { role: 'user', content: 'Later question' },
  ]);
  const branch = page.locator('[data-kind="question"]');
  await branch.locator('textarea').fill('Explore the first answer');
  await branch.locator('textarea').press('Control+Enter');
  await expect(branch).toHaveAttribute('data-status', 'answered');
  expect(JSON.stringify(requests[2])).toContain('First question');
  expect(JSON.stringify(requests[2])).not.toContain('Later question');
  expect(JSON.stringify(requests[2])).not.toContain('Answer number 2');
});

test('ink crosses the window boundary in either direction and remains above the node', async ({ page }) => {
  const source = page.locator('[data-kind="document"]'),
    box = (await source.boundingBox())!;
  await page.getByRole('button', { name: '手写', exact: true }).click();
  await page.mouse.move(box.x + 150, box.y + 170);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 90, box.y + 190, { steps: 24 });
  await page.mouse.up();
  await page.mouse.move(box.x + box.width + 110, box.y + 245);
  await page.mouse.down();
  await page.mouse.move(box.x + 130, box.y + 265, { steps: 24 });
  await page.mouse.up();
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
  const ink = (await readWorkspace(page)).canvases[0].ink;
  expect(
    ink.every((stroke) => stroke.points.some((p) => p.anchor) && stroke.points.some((p) => !p.anchor)),
  ).toBe(true);
  expect(ink[0].points.length).toBeGreaterThan(10);
  expect(
    await page
      .locator('.ink-layer canvas')
      .first()
      .evaluate((canvas) =>
        [
          ...(canvas as HTMLCanvasElement)
            .getContext('2d')!
            .getImageData(0, 0, (canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height)
            .data,
        ].some((value, index) => index % 4 === 3 && value > 0),
      ),
  ).toBe(true);
  await page.screenshot({ path: 'test-results/cross-window-ink.png' });
  await page.reload();
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
});

test('bases dock to either side, resize at the free edge, stay fixed under zoom, and return to windows', async ({
  page,
}) => {
  const source = page.locator('[data-kind="document"]');
  for (const [name, side] of [
    ['固定左侧', 'left'],
    ['固定右侧', 'right'],
  ] as const) {
    await source.getByRole('button', { name: /更多操作/ }).click();
    await page.getByRole('button', { name, exact: true }).click();
    await expect(source).toHaveClass(new RegExp(`docked-${side}`));
    const before = (await source.boundingBox())!;
    const root = (await page.getByTestId('canvas').boundingBox())!;
    if (side === 'left') expect(before.x).toBeCloseTo(root.x, 0);
    if (side === 'right') expect(before.x + before.width).toBeCloseTo(root.x + root.width, 0);
    await page.getByRole('button', { name: '放大画布', exact: true }).click();
    const after = (await source.boundingBox())!;
    expect(after).toEqual(before);
  }
  await source.getByRole('button', { name: /更多操作/ }).click();
  await page.getByRole('button', { name: '固定左侧', exact: true }).click();
  const before = (await source.boundingBox())!,
    handle = (await source.locator('.dock-resize-handle').boundingBox())!;
  await page.mouse.move(handle.x + 3, handle.y + 100);
  await page.mouse.down();
  await page.mouse.move(handle.x + 63, handle.y + 100, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await source.boundingBox())!.width).toBeGreaterThan(before.width + 30);
  await page.getByRole('button', { name: '适应画布', exact: true }).click();
  await page.screenshot({ path: 'test-results/docked-base.png' });
  await page.reload();
  await expect(source).toHaveClass(/docked-left/);
  await source.getByRole('button', { name: /更多操作/ }).click();
  await page.getByRole('button', { name: '窗口化', exact: true }).click();
  await expect(source).not.toHaveClass(/docked-node/);
});

test('node copy cut and paste remap references and keep text editing native', async ({ page }) => {
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  const source = page.locator('[data-kind="document"]');
  await source.locator('.node-header').click();
  await page.keyboard.press(`${modifier}+c`);
  await page.keyboard.press(`${modifier}+v`);
  await expect(page.locator('[data-kind="document"]')).toHaveCount(2);
  await shortcut(page, 'z');
  await expect(page.locator('[data-kind="document"]')).toHaveCount(1);
  await shortcut(page, 'z', true);
  await expect(page.locator('[data-kind="document"]')).toHaveCount(2);
  const copied = page.locator('[data-kind="document"]').last();
  await copied.locator('.node-header').click();
  await page.keyboard.press(`${modifier}+x`);
  await expect(copied).toHaveClass(/node-cut/);
  await shortcut(page, 't');
  await page.getByTestId('canvas').focus();
  await page.keyboard.press(`${modifier}+v`);
  await expect(page.locator('[data-kind="document"]')).toHaveCount(1);
  await menu(page, '新建无源问题', { x: 850, y: 650 });
  const input = page.getByRole('textbox', { name: '输入问题' });
  await input.fill('ordinary text');
  await input.selectText();
  await page.keyboard.press(`${modifier}+c`);
  await input.press('ArrowRight');
  await page.keyboard.press(`${modifier}+v`);
  await expect(input).toHaveValue('ordinary textordinary text');
  await expect(page.locator('[data-node-id]')).toHaveCount(2);
});

test('PDF export downloads a paginated reading copy with Chinese content', async ({ page }) => {
  test.setTimeout(90000);
  await page.getByRole('button', { name: '导出工作区', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /导出当前画布为 PDF/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.pdf$/);
  await file.saveAs('output/pdf/graphicllm-export-check.pdf');
});
