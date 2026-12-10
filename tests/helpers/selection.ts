import type { Page } from '@playwright/test';

export async function setLasso(page: Page, enabled: boolean) {
  const button = page.getByRole('button', { name: 'Selection shape', exact: true });
  await button.click();
  const toggle = page.getByRole('switch', { name: 'Lasso', exact: true });
  if ((await toggle.getAttribute('aria-checked')) !== String(enabled)) await toggle.click();
  await button.click();
}
