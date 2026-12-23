import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { workspaceFixture } from '../fixtures/workspace';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

const drawer = (page: Page) => page.getByRole('complementary', { name: '工作区' });
const openDrawer = (page: Page) => page.getByRole('button', { name: '工作区', exact: true }).click();

/** 直接改写数据库中的一个节点，模拟损坏的数据。 */
async function damageNode(page: Page, id: string, change: Record<string, unknown>) {
  await page.evaluate(
    async ({ id, change }) => {
      const database = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open('graphicllm-v2');
        request.onsuccess = () => resolve(request.result);
      });
      await new Promise<void>((resolve) => {
        const tx = database.transaction('nodes', 'readwrite');
        tx.oncomplete = () => resolve();
        const read = tx.objectStore('nodes').get(id);
        read.onsuccess = () => tx.objectStore('nodes').put({ ...read.result, ...change });
      });
      database.close();
    },
    { id, change },
  );
}

test('启动时可以修复损坏的工作区，并导出修复前的数据', async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
  const original = (await readingState(page)).id;
  await damageNode(page, 'reading-notes', { kind: 'broken' });
  await page.reload();
  await expect(page.getByRole('heading', { name: '无法读取本地工作区' })).toBeVisible();
  await expect(page.locator('.startup-error')).toContainText('移除损坏的 1 个节点、1 条引用');
  await page.getByRole('button', { name: '修复并打开', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(2);
  expect((await readingState(page)).id).toBe(original);
  await page.reload();
  await expect(page.locator('[data-node-id]')).toHaveCount(2);

  await openDrawer(page);
  const backup = drawer(page).locator('.backup-row');
  await expect(backup).toContainText('修复前');
  await expect(backup.getByRole('button', { name: '恢复', exact: true })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await backup.getByRole('button', { name: '导出', exact: true }).click();
  const raw = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(raw.nodes.find(({ id }: { id: string }) => id === 'reading-notes')).toMatchObject({
    kind: 'broken',
    content: workspaceFixture().nodes[0].content,
  });
});

test('启动时可以恢复损坏工作区的备份', async ({ page }) => {
  const records = workspaceFixture();
  await loadReadingWorkspace(page, records);
  await page.evaluate(async ({ drafts: _drafts, ...records }) => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('graphicllm-v2');
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve) => {
      const tx = database.transaction('backups', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.objectStore('backups').put({ id: 'good', createdAt: '2026-01-01T00:00:00.000Z', records });
    });
    database.close();
  }, records);
  await damageNode(page, 'reading-notes', { kind: 'broken' });
  await page.reload();
  await page
    .getByRole('region', { name: '恢复备份' })
    .getByRole('button', { name: '恢复', exact: true })
    .click();
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
  await page.reload();
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
});

test('切换到损坏的工作区时先询问，取消后留在当前工作区', async ({ page }) => {
  const records = workspaceFixture();
  records.workspace.name = '损坏的工作区';
  await loadReadingWorkspace(page, records);
  const damaged = (await readingState(page)).id;
  await openDrawer(page);
  await drawer(page).getByRole('button', { name: '新建工作区' }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(0);
  await damageNode(page, 'branch', { width: 'invalid' });
  const open = async () => {
    if (!(await drawer(page).count())) await openDrawer(page);
    await drawer(page).getByRole('button', { name: '损坏的工作区', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '无法读取这个工作区' })).toContainText('保留全部内容');
  };
  await open();
  await page.locator('dialog[open]').getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(0);
  await open();
  await page.getByRole('button', { name: '修复并打开', exact: true }).click();
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('graphicllm-active-workspace')))
    .toBe(damaged);
});
