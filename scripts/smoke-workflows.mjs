// 真实使用流程：每段操作都跨越撤销、重启、切换工作区或恢复备份，专门检查数据是否还在、有没有发错地方。
import { _electron as electron, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';

const profile = await mkdtemp(path.join(os.tmpdir(), 'graphicllm-workflows-test-'));
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
let application;
let page;
const errors = [];

const received = [];
const held = [];
const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const provider = request.url.split('/')[1];
  received.push({ provider, key: request.headers.authorization, body });
  const reply = () => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: {"type":"response.output_text.delta","delta":"Workflow answer."}\n\n');
    response.end('data: {"type":"response.completed"}\n\n');
  };
  if (body.includes('HOLD')) held.push(reply);
  else reply();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

async function start() {
  application = await electron.launch({
    args: [path.resolve('scripts/background-electron.cjs'), `--user-data-dir=${profile}`],
    env: { ...process.env, GRAPHICLLM_DEV: '' },
  });
  page = await application.firstWindow();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => errors.push(error.stack || error.message));
  await expect(page.getByTestId('canvas')).toBeVisible();
}
async function restart() {
  await application.close();
  await start();
}
const nodes = () => page.locator('[data-node-id]');
const drawer = () => page.getByRole('complementary', { name: '工作区' });
const openDrawer = () => page.getByRole('button', { name: '工作区', exact: true }).click();
async function importText(name, text) {
  await page.getByRole('button', { name: '导入文档', exact: true }).first().click();
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.locator('[data-kind=document]')).toContainText(text);
}
async function configure(provider) {
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page
    .getByLabel('服务地址', { exact: true })
    .fill(`http://127.0.0.1:${server.address().port}/${provider}`);
  await page.getByLabel('模型', { exact: true }).fill('workflow-model');
  await page.getByLabel('API Key', { exact: true }).fill(`key-${provider}`);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}
async function newWorkspace() {
  await openDrawer();
  await drawer().getByRole('button', { name: '新建工作区', exact: true }).click();
  await expect(drawer()).toHaveCount(0);
  await expect(nodes()).toHaveCount(0);
}
async function switchWorkspace() {
  await openDrawer();
  await drawer().locator('.workspace-name:not([aria-current])').click();
  await expect(drawer()).toHaveCount(0);
}
let captureWindow;
async function submitCapture(text) {
  // 等待回答期间不能在同一窗口再次提问，重新打开摘录窗口才能排队。
  await captureWindow?.close();
  const opened = application.waitForEvent('window');
  await page.getByRole('button', { name: '摘录窗口', exact: true }).click();
  captureWindow = await opened;
  await captureWindow
    .locator('input[type=file]')
    .setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: pixel });
  await captureWindow.getByRole('textbox', { name: '输入问题…' }).fill(text);
  await captureWindow.getByRole('button', { name: '发送', exact: true }).click();
  return captureWindow;
}
async function save(expected) {
  await page.getByTestId('canvas').focus();
  await page.keyboard.press(`${modifier}+s`);
  await expect(page.getByText('已保存', { exact: true })).toBeVisible();
  await expect.poll(expected).toBe(true);
}

try {
  await start();

  // 一、得到回答后撤销，再重启：文档和回答都要还在，工作区要能打开。
  await importText('first.txt', 'First material');
  await configure('first');
  const port = await page.getByRole('button', { name: '引用：first', exact: true }).boundingBox();
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(800, 600, { steps: 12 });
  await page.mouse.up();
  const input = page.getByRole('textbox', { name: '输入问题…', exact: true }).last();
  await input.fill('Why?');
  await input.press('Control+Enter');
  await expect(page.locator('[data-kind=dialog]')).toContainText('Workflow answer.');
  await page.getByTestId('canvas').focus();
  for (let index = 0; index < 3; index++) await page.keyboard.press(`${modifier}+z`);
  await expect(nodes()).toHaveCount(2);
  await restart();
  await expect(page.locator('[data-kind=document]')).toContainText('First material');
  await expect(page.locator('[data-kind=dialog]')).toContainText('Workflow answer.');

  // 二、截图提问还在排队时切换工作区：剩余截图只能由原工作区用自己的密钥发送。
  await newWorkspace();
  await configure('second');
  await switchWorkspace();
  await expect(nodes()).toHaveCount(2);
  received.length = 0;
  await submitCapture('HOLD capture');
  await expect.poll(() => held.length).toBe(1);
  const helper = await submitCapture('Queued capture');
  await expect
    .poll(() => page.evaluate(async () => (await window.graphicllmDesktop.pendingCaptures()).length))
    .toBe(2);
  await switchWorkspace();
  await expect(nodes()).toHaveCount(0);
  // 第一张被中断并确认后，只剩排队的那张；再触发一次接收，确认新工作区不会取走它。
  const pending = () =>
    page.evaluate(async () =>
      (await window.graphicllmDesktop.pendingCaptures()).map(({ item }) => item.question),
    );
  await expect.poll(pending).toEqual(['Queued capture']);
  await page.evaluate(() => window.dispatchEvent(new Event('graphicllm:captures')));
  await page.waitForTimeout(500);
  assert.deepEqual(await pending(), ['Queued capture']);
  assert.equal(received.length, 1);
  await switchWorkspace();
  await expect(helper.getByLabel('摘录窗口')).toContainText('Workflow answer.');
  assert.deepEqual(
    received.map(({ provider, key }) => [provider, key]),
    [
      ['first', 'Bearer key-first'],
      ['first', 'Bearer key-first'],
    ],
  );
  await helper.close();

  // 三、替换导入后恢复备份再保存：不能覆盖刚才打开的文件。
  const opened = path.join(profile, 'opened.gllm');
  const fallback = path.join(profile, 'fallback.gllm');
  await application.evaluate(
    ({ dialog, session }, { opened, fallback }) => {
      const targets = [opened, fallback];
      session.defaultSession.on('will-download', (_event, item) => item.setSavePath(targets.shift()));
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [opened] });
    },
    { opened, fallback },
  );
  const contains = async (file, text) => {
    const data = await readFile(file).catch(() => undefined);
    return !!data && strFromU8(unzipSync(new Uint8Array(data))['workspace.json']).includes(text);
  };
  await save(() => contains(opened, 'First material'));
  await newWorkspace();
  await importText('second.txt', 'Second material');
  await openDrawer();
  await drawer().getByRole('button', { name: '打开 .gllm', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '打开 .gllm' });
  await confirm.getByText('替换当前工作区', { exact: true }).click();
  await confirm.getByRole('button', { name: '打开', exact: true }).click();
  await expect(page.locator('[data-kind=document]')).toContainText('First material');
  if (!(await drawer().count())) await openDrawer();
  const backups = drawer().getByRole('region', { name: '恢复备份' });
  await backups.getByRole('button', { name: '恢复', exact: true }).first().click();
  await expect(page.locator('[data-kind=document]')).toContainText('Second material');
  await save(() => contains(fallback, 'Second material'));
  assert.equal(await contains(opened, 'First material'), true);
  assert.equal(await contains(opened, 'Second material'), false);
  await restart();
  await expect(page.locator('[data-kind=document]')).toContainText('Second material');

  // 四、编辑菜单的“全选”与快捷键一致：在画布上选卡片，在输入框里选文字；菜单粘贴要送到画布。
  const selectAll = () =>
    application.evaluate(({ Menu }) => {
      const items = Menu.getApplicationMenu().items.flatMap((item) => item.submenu?.items ?? []);
      items.find((item) => item.label === 'Select All').click();
    });
  await page.getByTestId('canvas').focus();
  await selectAll();
  await expect(page.locator('.node-window.node-selected')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const search = page.locator('dialog[open] input').first();
  await search.fill('hello');
  await search.evaluate((input) => input.setSelectionRange(0, 0));
  await selectAll();
  await expect.poll(() => search.evaluate((input) => input.selectionEnd - input.selectionStart)).toBe(5);
  await expect(page.locator('.node-window.node-selected')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // 收到系统粘贴事件后换成固定文字，不读取也不改动用户的剪贴板。
  await page.evaluate(() => {
    const replace = (event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', `Menu paste ${event.isTrusted}`);
      const options = { clipboardData, bubbles: true, cancelable: true };
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', options));
    };
    window.addEventListener('paste', replace, { capture: true, once: true });
  });
  const stage = await page.getByTestId('canvas').boundingBox();
  const point = { x: stage.x + stage.width / 2, y: stage.y + 120 };
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await page.getByRole('menuitem', { name: '粘贴内容', exact: true }).click();
  const pasted = page.locator('[data-kind=document]').filter({ hasText: 'Menu paste true' });
  await expect(pasted).toHaveCount(1);
  const placed = await pasted.boundingBox();
  assert.ok(Math.abs(placed.x - point.x) < 2, `Pasted at ${placed.x}, expected ${point.x}`);

  assert.deepEqual(errors, []);
  console.log(
    'Desktop workflow smoke passed: undo after answer and restart, capture ownership across workspaces, restore without overwriting the opened file, and menu select-all and paste.',
  );
} catch (error) {
  await page?.screenshot({ path: 'test-results/desktop-workflows.png' }).catch(() => {});
  throw error;
} finally {
  held.forEach((reply) => reply());
  if (application) await application.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
