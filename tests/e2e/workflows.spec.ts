import { expect, test, type Page, type Route } from '@playwright/test';
import { mockModel } from '../helpers/model';

const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const drawer = (page: Page) => page.getByRole('complementary', { name: '工作区' });
const openDrawer = (page: Page) => page.getByRole('button', { name: '工作区', exact: true }).click();
async function switchWorkspace(page: Page) {
  await openDrawer(page);
  await drawer(page).locator('.workspace-name:not([aria-current])').click();
  await expect(drawer(page)).toHaveCount(0);
}
async function configure(page: Page, host: string) {
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByLabel('服务地址', { exact: true }).fill(`https://${host}/v1`);
  await page.getByLabel('模型', { exact: true }).fill('test-model');
  await page.getByLabel('API Key', { exact: true }).fill(`key-${host}`);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}
const answer = (route: Route) =>
  route.fulfill({
    contentType: 'text/event-stream',
    body: 'data: {"type":"response.output_text.delta","delta":"Capture answer"}\n\ndata: {"type":"response.completed"}\n\n',
  });

test('撤销不会删除回答引用的文档，刷新后工作区仍能打开', async ({ page }) => {
  await page.goto('/');
  await mockModel(page, 'The answer.');
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Evidence text.') });
  await expect(page.locator('[data-node-id]')).toHaveCount(1);
  const port = (await page.getByRole('button', { name: '引用：notes', exact: true }).boundingBox())!;
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(800, 600, { steps: 12 });
  await page.mouse.up();
  const input = page.getByRole('textbox', { name: '输入问题…', exact: true }).last();
  await input.fill('Why?');
  await input.press('Control+Enter');
  await expect(page.locator('[data-kind=dialog]')).toContainText('The answer.');
  await page.getByTestId('canvas').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('[data-kind=document]')).toContainText('Evidence text.');
  await page.reload();
  await expect(page.locator('[data-kind=document]')).toContainText('Evidence text.');
  await expect(page.locator('[data-kind=dialog]')).toContainText('The answer.');
});

test('两个标签页打开不同工作区时，截图只由摘录窗口所属的工作区发送', async ({ page, context }) => {
  const requests: string[] = [];
  let release: Route | undefined;
  await context.route(/https:\/\/(first|second)\.test\//, async (route) => {
    const request = route.request();
    requests.push(`${new URL(request.url()).host} ${request.headers().authorization}`);
    if (!release) release = route;
    else await answer(route);
  });
  await page.goto('/');
  await openDrawer(page);
  await drawer(page).getByRole('button', { name: '新建工作区', exact: true }).click();
  await expect(drawer(page)).toHaveCount(0);
  await configure(page, 'first.test');
  const other = await context.newPage();
  await other.goto('/');
  await switchWorkspace(other);
  await configure(other, 'second.test');

  const submit = async (question: string) => {
    const opened = page.waitForEvent('popup');
    await page.getByRole('button', { name: '摘录窗口', exact: true }).click();
    const popup = await opened;
    await popup
      .locator('input[type=file]')
      .setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: pixel });
    await popup.getByRole('textbox', { name: '输入问题…' }).fill(question);
    await popup.getByRole('button', { name: '发送', exact: true }).click();
    await expect(popup.getByRole('textbox', { name: '输入问题…' })).toHaveValue('');
    return popup;
  };
  // 第一张等待回答期间，第二张留在队列里；此时切到另一个标签页不能取走它。
  await (await submit('First capture')).close();
  await expect.poll(() => requests.length).toBe(1);
  const popup = await submit('Second capture');
  await other.evaluate(() => window.dispatchEvent(new Event('graphicllm:captures')));
  await other.waitForTimeout(500);
  expect(requests).toHaveLength(1);
  await answer(release!);
  await expect(popup.getByLabel('摘录窗口')).toContainText('Capture answer');
  expect(requests).toEqual(['first.test Bearer key-first.test', 'first.test Bearer key-first.test']);
});

test('导入对话框不会因取消选文件或拖动输入框而关闭，坏 JSON 有中文说明', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导入文档' });
  await dialog.locator('input[type=file]').dispatchEvent('cancel', { bubbles: true });
  await expect(dialog).toBeVisible();
  await dialog.locator('input[type=file]').setInputFiles({
    name: '笔记.json',
    mimeType: 'application/json',
    buffer: Buffer.from('普通文字'),
  });
  await expect(
    page.getByRole('status').filter({ hasText: '“笔记.json”未导入：不是有效的 JSON 文件' }),
  ).toBeVisible();

  await dialog.getByRole('button', { name: '粘贴内容', exact: true }).click();
  const editor = dialog.getByLabel('内容', { exact: true });
  await editor.fill('还没保存的内容');
  const box = (await editor.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(8, 8, { steps: 4 });
  await page.mouse.up();
  await expect(editor).toHaveValue('还没保存的内容');
  await page.mouse.click(8, 8);
  await expect(dialog).toHaveCount(0);
});

test('关闭摘录窗口后，未同步到画布的摘录仍能找回', async ({ page }) => {
  await page.goto('/');
  const open = async () => {
    const opened = page.waitForEvent('popup');
    await page.getByRole('button', { name: '摘录窗口', exact: true }).click();
    return opened;
  };
  const popup = await open();
  await popup
    .locator('input[type=file]')
    .setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: pixel });
  await popup.getByRole('textbox', { name: '输入问题…' }).fill('留着以后看');
  await popup.getByRole('button', { name: '保存', exact: true }).click();
  await expect(popup.getByLabel('摘录窗口')).toContainText('留着以后看');
  await popup.close();
  const reopened = await open();
  const saved = reopened.locator('.capture-receipt');
  await expect(saved).toContainText('留着以后看');
  await saved.getByRole('button', { name: '重新编辑' }).click();
  await expect(reopened.getByAltText('摘录预览')).toBeVisible();
  await expect(reopened.getByRole('textbox', { name: '输入问题…' })).toHaveValue('留着以后看');
});

test('摘录窗口同步保存图片时，写好的文字一起留在画布上', async ({ page }) => {
  await page.goto('/');
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: '摘录窗口', exact: true }).click();
  const popup = await opened;
  await popup.getByRole('switch', { name: '同步到画布' }).check();
  await popup
    .locator('input[type=file]')
    .setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: pixel });
  await popup.getByRole('textbox', { name: '输入问题…' }).fill('第三组数据偏高');
  await popup.getByRole('button', { name: '保存', exact: true }).click();
  await expect(popup.getByLabel('摘录窗口')).toContainText('第三组数据偏高');
  const card = page.locator('[data-kind="document"]');
  await expect(card).toContainText('第三组数据偏高');
  await expect(card.locator('img')).toHaveCount(1);
});

test('重名的工作区自动加编号', async ({ page }) => {
  await page.goto('/');
  for (const name of ['工作区 2', '工作区 3']) {
    await openDrawer(page);
    await drawer(page).getByRole('button', { name: '新建工作区', exact: true }).click();
    await expect(drawer(page)).toHaveCount(0);
    await openDrawer(page);
    await expect(drawer(page).locator('[data-current=true] .workspace-name')).toHaveText(name);
    await drawer(page).getByRole('button', { name: '关闭', exact: true }).click();
  }
});
