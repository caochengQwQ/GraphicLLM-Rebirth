import type { Page } from '@playwright/test';

export async function configureSelection(
  page: Page,
  shape: '文本' | '矩形' | '自由',
  targets = { nodes: true, ink: false },
  palette = false,
) {
  const name = palette ? '画笔选项' : '选择方式';
  await page.getByRole('button', { name, exact: true }).click();
  const menu = page.getByRole('menu', { name: palette ? '画笔选项' : '选择方式菜单', exact: true });
  await menu.getByRole('radio', { name: shape, exact: true }).check();
  await menu.getByRole('switch', { name: '框选节点', exact: true }).setChecked(targets.nodes);
  await menu.getByRole('switch', { name: '框选笔迹', exact: true }).setChecked(targets.ink);
  await page.getByRole('button', { name, exact: true }).click();
}
