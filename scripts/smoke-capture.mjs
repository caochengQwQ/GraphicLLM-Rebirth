import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const profile = await mkdtemp(path.join(os.tmpdir(), 'graphicllm-capture-test-'));
let application;
try {
  application = await electron.launch({
    args: [path.resolve('.'), `--user-data-dir=${profile}`],
    env: { ...process.env, GRAPHICLLM_DEV: '' },
  });
  const main = await application.firstWindow();
  await expect(main.locator('[data-node-id]')).toHaveCount(0);
  const helperEvent = application.waitForEvent('window');
  await main.getByRole('button', { name: '摘录窗口' }).click();
  const helper = await helperEvent;
  await expect(helper.locator('.capture-window')).toBeVisible();
  assert.equal(await helper.evaluate(() => typeof window.require), 'undefined');
  const image = await helper.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 500;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ea5c5c';
    ctx.fillRect(0, 0, 400, 500);
    ctx.fillStyle = '#3676ce';
    ctx.fillRect(400, 0, 400, 500);
    return canvas.toDataURL();
  });
  // Never record the developer's desktop: exercise the real overlay with a controlled screen source.
  await application.evaluate(({ desktopCapturer, screen, nativeImage, systemPreferences }, image) => {
    desktopCapturer.getSources = async () => [
      { display_id: String(screen.getPrimaryDisplay().id), thumbnail: nativeImage.createFromDataURL(image) },
    ];
    systemPreferences.getMediaAccessStatus = () => 'granted';
  }, image);
  const overlayEvent = application.waitForEvent('window');
  await helper.getByRole('button', { name: 'Capture screen', exact: true }).click();
  const overlay = await overlayEvent;
  const target = overlay.getByAltText('Capture preview');
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  await overlay.mouse.move(box.x + 20, box.y + 20);
  await overlay.mouse.down();
  await overlay.mouse.move(box.x + box.width * 0.42, box.y + box.height - 20, { steps: 8 });
  await overlay.mouse.up();
  await overlay.getByRole('button', { name: '保存', exact: true }).click();
  await expect(helper.getByAltText('Capture preview')).toBeVisible();
  await helper.getByRole('textbox', { name: '输入问题…' }).fill('Controlled capture');
  await expect(helper.getByRole('switch', { name: 'Sync to canvas' })).not.toBeChecked();
  await helper.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(helper.getByLabel('摘录窗口')).toContainText('Controlled capture');
  await expect(main.locator('[data-node-id]')).toHaveCount(0);
  await helper.getByRole('button', { name: 'Edit capture', exact: true }).click();
  await helper.getByRole('switch', { name: 'Sync to canvas' }).check();
  await helper.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(main.locator('[data-node-id]')).toHaveCount(1);
  const created = main.locator('[data-kind=dialog]').last();
  await expect(created.locator('img')).toBeVisible();
  await expect(created.locator('.reference-chip')).toHaveCount(0);
  assert.equal((await main.evaluate(() => window.graphicllmDesktop.pendingCaptures())).length, 0);
  await main.reload();
  await expect(main.locator('[data-node-id]')).toHaveCount(1);
  await main.evaluate(async () => {
    try {
      await window.graphicllmDesktop.captureScreen();
      throw new Error('Unexpected screen access');
    } catch (error) {
      if (!error.message.includes('Invalid window')) throw error;
    }
  });
  console.log(
    'Desktop capture smoke passed: isolated helper, controlled region capture, image handoff, persistence, and IPC sender checks.',
  );
} finally {
  if (application) await application.close();
  await rm(profile, { recursive: true, force: true });
}
