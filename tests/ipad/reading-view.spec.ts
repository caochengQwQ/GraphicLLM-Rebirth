import { test, expect } from '@playwright/test';
import { readingWorkspace } from '../fixtures/reading';
import { loadReadingWorkspace } from '../helpers/reading';

test('平板阅读适应宽度，点按标签打开对话', async ({ page }) => {
  const records = readingWorkspace();
  records.viewStates[0].dockSize.left = 380;
  await loadReadingWorkspace(page, records);
  await page.locator('.source-node .node-menu-toggle').first().tap();
  await page.locator('.node-menu').getByText('阅读').tap();
  const pane = page.locator('.reading-scroll');
  await expect(pane).toHaveCSS('overflow-x', 'hidden');
  expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.getByRole('button', { name: 'left-branch', exact: true }).tap();
  await expect(page.locator('.reading-popover')).toContainText('A branch with its own context.');
  await expect(page.getByPlaceholder('继续追问…')).toHaveCSS('font-size', '16px');
});
