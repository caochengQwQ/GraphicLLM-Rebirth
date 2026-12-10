import type { Page } from '@playwright/test';

export async function setLasso(page: Page, enabled: boolean) {
  const button = page.getByRole('button', { name: '选择方式', exact: true });
  await button.click();
  const toggle = page.getByRole('switch', { name: '自由套索', exact: true });
  if ((await toggle.getAttribute('aria-checked')) !== String(enabled)) await toggle.click();
  await button.click();
}
