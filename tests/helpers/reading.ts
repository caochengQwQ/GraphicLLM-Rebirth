import { expect, type Page } from '@playwright/test';
import type { Workspace } from '../../src/core/types';

export async function loadReadingWorkspace(page: Page, workspace: Workspace) {
  await page.goto('/');
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
  await page.locator('input[type=file][accept=".gllm,.json"]').setInputFiles({
    name: 'reading.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'graphicllm', workspace, assets: [] })),
  });
  await expect(page.locator('[data-node-id]')).toHaveCount(workspace.canvases[0].nodes.length);
}

export async function readingState(page: Page): Promise<Workspace> {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open('graphicllm');
        request.onsuccess = () => {
          const read = request.result.transaction('workspace').objectStore('workspace').get('current');
          read.onsuccess = () => {
            resolve(read.result);
            request.result.close();
          };
        };
      }),
  );
}
