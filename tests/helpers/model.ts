import type { Page } from '@playwright/test';

export function sseAnswer(answer: string) {
  return `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: answer })}\n\ndata: {"type":"response.completed"}\n\n`;
}

export async function configureModel(page: Page, baseUrl: string, key = 'test-secret') {
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByLabel('Base URL', { exact: true }).fill(baseUrl);
  await page.getByLabel('Model ID', { exact: true }).fill('test-model');
  await page.getByLabel('API Key', { exact: true }).fill(key);
  await page.getByRole('button', { name: '保存', exact: true }).click();
}

export async function mockModel(page: Page, text: string) {
  const baseUrl = 'https://model.test/v1';
  await page.route(`${baseUrl}/responses`, (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: sseAnswer(text),
    }),
  );
  await configureModel(page, baseUrl);
}
