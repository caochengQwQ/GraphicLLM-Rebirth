import { _electron as electron, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';

const profile = await mkdtemp(path.join(os.tmpdir(), 'graphicllm-desktop-test-'));
let received;
const server = createServer(async (request, response) => {
  if (request.url !== '/v1/responses') {
    response.writeHead(404).end();
    return;
  }
  let data = '';
  for await (const chunk of request) data += chunk;
  received = JSON.parse(data);
  assert.equal(request.headers.authorization, 'Bearer desktop-test-key');
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.write('data: {"type":"response.output_text.delta","delta":"Desktop bridge verified."}\n\n');
  if (data.includes('Drop the connection')) {
    setTimeout(() => response.destroy(), 200);
    return;
  }
  response.end('data: {"type":"response.completed"}\n\n');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let application;
try {
  const packagedExecutable = process.env.GRAPHICLLM_TEST_EXECUTABLE;
  application = await electron.launch({
    executablePath: packagedExecutable,
    args: [
      ...(packagedExecutable ? [] : [path.resolve('scripts/background-electron.cjs')]),
      `--user-data-dir=${profile}`,
    ],
    env: { ...process.env, GRAPHICLLM_DEV: '' },
  });
  const page = await application.firstWindow();
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1120));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack || error.message));
  await expect(page.getByTestId('canvas')).toBeVisible();
  assert.equal(await page.evaluate(() => location.origin), 'graphicllm://app');
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.graphicllmDesktop?.request), 'function');

  await page.getByRole('button', { name: '导入文档', exact: true }).click();
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'desktop-notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Local desktop evidence.'),
  });
  await expect(page.locator('[data-node-id]')).toHaveCount(1);

  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.locator('[data-kind="document"] .node-header').click();
  await page.keyboard.press(`${modifier}+c`);
  await page.keyboard.press(`${modifier}+v`);
  await expect(page.locator('[data-kind="document"]')).toHaveCount(2);
  await page.keyboard.press(`${modifier}+z`);
  await expect(page.locator('[data-kind="document"]')).toHaveCount(1);
  await page.keyboard.press(`${modifier}+Shift+z`);
  await expect(page.locator('[data-kind="document"]')).toHaveCount(2);
  await page.locator('[data-kind="document"]').last().locator('.node-header').click();
  await page.keyboard.press(`${modifier}+x`);
  await expect(page.locator('.node-cut')).toHaveCount(1);
  await page.keyboard.press(`${modifier}+t`);
  await expect(page.locator('[data-node-id]')).toHaveCount(0);
  await page.getByTestId('canvas').focus();
  await page.keyboard.press(`${modifier}+v`);
  await expect(page.locator('[data-kind="document"]')).toHaveCount(1);
  await page.keyboard.press(`${modifier}+w`);
  await expect(page.locator('[data-node-id]')).toHaveCount(1);
  assert.equal(application.windows().length, 1);
  await page.keyboard.press(`${modifier}+Shift+t`);
  await expect(page.locator('[data-node-id]')).toHaveCount(1);
  await page
    .getByRole('button', { name: /^关闭画布：新画布/ })
    .last()
    .click();
  await expect(page.locator('[data-node-id]')).toHaveCount(1);
  await page.mouse.click(700, 320, { button: 'right' });
  await page.getByRole('menuitem', { name: '新建对话', exact: true }).click();
  const chatInput = page.getByRole('textbox', { name: '输入问题…', exact: true });
  await chatInput.fill('draft');
  await chatInput.press('End');
  await page.keyboard.type(' plus');
  await page.keyboard.press(`${modifier}+z`);
  await expect(chatInput).not.toHaveValue('draft plus');
  await expect(page.locator('[data-node-id]')).toHaveCount(2);
  await page.keyboard.press(`${modifier}+Shift+z`);
  await expect(chatInput).toHaveValue('draft plus');
  await chatInput.fill('');

  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByLabel('服务地址', { exact: true }).fill('http://127.0.0.1:9/v1');
  await page.getByLabel('模型', { exact: true }).fill('desktop-test-model');
  await page.getByLabel('API Key', { exact: true }).fill('desktop-test-key');
  await page.getByRole('button', { name: '测试连接', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('无法连接模型服务，请检查网络和服务地址。');
  await page.getByLabel('服务地址', { exact: true }).fill(`http://127.0.0.1:${server.address().port}/v1`);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  const port = await page.getByRole('button', { name: '引用：desktop-notes', exact: true }).boundingBox();
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(685, 705, { steps: 12 });
  await page.mouse.up();
  await page
    .getByRole('textbox', { name: '输入问题…', exact: true })
    .last()
    .fill('Verify the selected source');
  await page.getByRole('textbox', { name: '输入问题…', exact: true }).last().press('Control+Enter');
  await expect(page.locator('[data-kind="dialog"]').last()).toContainText('Desktop bridge verified.');
  assert.equal(received.model, 'desktop-test-model');
  assert.ok(JSON.stringify(received).includes('Local desktop evidence.'));
  await page.getByRole('button', { name: '继续追问', exact: true }).last().click();
  const followUp = page.getByRole('textbox', { name: '继续追问…', exact: true }).last();
  await followUp.fill('Drop the connection');
  await followUp.press('Control+Enter');
  await expect(page.locator('[data-kind="dialog"]').last()).toContainText(
    '连接已断开，回答不完整，可以重试。',
  );

  const stream = 'BT /F1 20 Tf 40 730 Td (Desktop PDFium works) Tj ET\n0.1 0.7 0.4 rg 40 450 180 120 re f';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await page.getByRole('button', { name: '画布菜单', exact: true }).click();
  await page.getByRole('menuitem', { name: '导入文档', exact: true }).click();
  await page
    .locator('dialog input[type="file"]')
    .setInputFiles({ name: 'desktop-fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
  await expect(page.locator('.pdf-text-layer')).toContainText('Desktop PDFium works', { timeout: 30000 });
  const hasGreen = await page.locator('.pdf-page canvas').evaluate((canvas) => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < pixels.length; i += 4)
      if (pixels[i + 1] > pixels[i] + 80 && pixels[i + 1] > pixels[i + 2] + 30) return true;
    return false;
  });
  assert.equal(hasGreen, true);
  const prepareDownload = async (filename) => {
    const destination = path.join(profile, filename);
    await application.evaluate(({ BrowserWindow }, destination) => {
      globalThis.graphicllmDownloadState = 'waiting';
      BrowserWindow.getAllWindows()[0].webContents.session.once('will-download', (_event, item) => {
        item.setSavePath(destination);
        item.once('done', (_event, state) => {
          globalThis.graphicllmDownloadState = state;
        });
      });
    }, destination);
    return destination;
  };
  const pdfPath = path.join(profile, 'desktop-export.pdf');
  await application.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, pdfPath);
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const exportDialog = page.getByRole('dialog', { name: '导出', exact: true });
  await exportDialog.getByRole('button', { name: '打印 / 导出 PDF', exact: true }).click();
  await exportDialog.getByRole('button', { name: '导出', exact: true }).click();
  await expect
    .poll(async () => (await readFile(pdfPath).catch(() => Buffer.alloc(0))).subarray(0, 5).toString(), {
      timeout: 30000,
    })
    .toBe('%PDF-');
  const workspacePath = await prepareDownload('desktop-workspace.gllm');
  await page.getByTestId('canvas').focus();
  await page.keyboard.press(`${modifier}+s`);
  await expect.poll(() => application.evaluate(() => globalThis.graphicllmDownloadState)).toBe('completed');
  const archive = unzipSync(new Uint8Array(await readFile(workspacePath)));
  assert.ok(Object.keys(archive).some((name) => name.startsWith('assets/')));
  assert.equal(
    strFromU8(archive['manifest.json'] ?? archive['workspace.json']).includes('desktop-test-key'),
    false,
  );
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/desktop.png' });
  assert.deepEqual(errors, []);
  console.log(
    'Desktop smoke passed: native shortcuts, clipboard, text undo, PDF/workspace export, isolated renderer, local model stream, and PDFium rasterization.',
  );
} finally {
  if (application) await application.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
