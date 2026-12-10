import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import type { Workspace } from '../../src/core/types';

async function savedWorkspace(page: Page): Promise<Workspace> {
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

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
});

test('clicking selected text creates a focused question and sends full node context', async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  await page.route('https://focus.test/v1/responses', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"response.output_text.delta","delta":"Full context received"}\n\ndata: {"type":"response.completed"}\n\n',
    });
  });
  await page.getByRole('button', { name: '模型设置', exact: true }).click();
  await page.getByRole('button', { name: /连接模型/ }).click();
  await page.getByLabel('服务地址', { exact: true }).fill('https://focus.test/v1');
  await page.getByLabel('模型名称', { exact: true }).fill('focus-test');
  await page.getByRole('button', { name: '保存设置' }).click();
  const source = page.locator('[data-kind=document]');
  const original = (await savedWorkspace(page)).canvases[0].nodes[0];
  const focus = (await source.locator('.node-content p').first().textContent())!;
  await source.locator('.node-content p').first().selectText();
  await page.getByRole('button', { name: '从选区引出引用' }).click();
  const draft = page.locator('[data-kind=question][data-status=draft]');
  await expect(draft.locator('textarea')).toBeFocused();
  await expect(draft.locator('.reference-chip')).toContainText(focus);
  await draft.locator('textarea').fill('Explain the selected focus');
  await draft.getByRole('button', { name: '提问', exact: true }).click();
  await expect(page.locator('[data-kind=question]').last()).toContainText('Full context received');
  const input = requests[0].input as { content: { text: string }[] }[];
  expect(input[0].content[0].text).toContain(JSON.stringify(original.content));
  const after = await savedWorkspace(page);
  const question = after.canvases[0].nodes.at(-1)!;
  expect(question.references[0].selection.kind).toBe('text');
  const rect = { x: question.x, y: question.y, width: question.width, height: question.height };
  expect(
    rect.x + rect.width <= original.x ||
      rect.x >= original.x + original.width ||
      rect.y >= original.y + original.height ||
      rect.y + rect.height <= original.y,
  ).toBe(true);
});

test('deletes nodes with shortcut and menu, undo restores them, and exports contain no deleted history', async ({
  page,
}) => {
  const node = page.locator('[data-kind=document]');
  const id = (await node.getAttribute('data-node-id'))!;
  await node.locator('.node-header').click();
  await page.keyboard.press('Meta+Backspace');
  await expect(page.locator('[data-node-id]')).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(node).toHaveCount(1);
  await node.getByRole('button', { name: /更多操作/ }).click();
  await page.getByRole('button', { name: '删除此节点', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(2);
  await expect(page.locator('.reference-chip')).toHaveCount(0);
  await page.getByRole('button', { name: '导出工作区', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /保存工作区 .gllm/ }).click();
  const path = (await (await download).path())!;
  const manifest = strFromU8(unzipSync(await readFile(path))['workspace.json']);
  expect(manifest).not.toContain(id);
  await page.locator('input[accept=".gllm,.json"]').setInputFiles(path);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-node-id]')).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled();
  await page.locator('[data-kind=conversation] .node-header').click();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-node-id]')).toHaveCount(1);
});

test('reuses new-canvas numbers and shows sidebar tooltips promptly', async ({ page }) => {
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await expect(page.getByRole('button', { name: '新画布 1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await expect(page.getByRole('button', { name: '新画布 2', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭画布：新画布 1', exact: true }).click();
  await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await expect(page.getByRole('button', { name: '新画布 1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '模型设置', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('模型设置', { timeout: 600 });
});
