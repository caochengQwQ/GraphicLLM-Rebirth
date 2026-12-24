import { test, expect, type Page } from '@playwright/test';
import { readingWorkspace } from '../fixtures/reading';
import { multipagePdf } from '../fixtures/pdf';
import { loadReadingWorkspace, readingState } from '../helpers/reading';
import { mockModel } from '../helpers/model';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const popover = (page: Page) => page.locator('.reading-popover');
const scroll = (page: Page) => page.locator('.reading-scroll');
const state = async (page: Page) => (await readingState(page)).canvases[0];
const exit = (page: Page) => page.locator('.reading-toolbar').getByText('画布').click();
async function enter(page: Page) {
  await page.locator('.source-node .node-menu-toggle').first().click();
  await page.locator('.node-menu').getByText('阅读').click();
  await expect(scroll(page)).toBeVisible();
}

async function setup(page: Page) {
  const records = readingWorkspace();
  records.viewStates[0].dockSize.left = 400;
  await loadReadingWorkspace(page, records);
  await enter(page);
}

async function select(page: Page) {
  await page.locator('.reading-paper .plain-text-content').evaluate((element) => {
    const range = document.createRange();
    range.setStart(element.firstChild!, 0);
    range.setEnd(element.firstChild!, 21);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  });
  await button(page, '引出提问').click();
}

test('文档标签显示已有轮次，追问通过同一对话返回画布', async ({ page }) => {
  await setup(page);
  await mockModel(page, '第二轮回答');
  await button(page, 'left-branch').click();
  await expect(popover(page)).toContainText('A branch with its own context.');
  const input = page.getByPlaceholder('继续追问…');
  await input.fill('继续解释');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(input).toHaveValue('继续解释');
  await input.press('Enter');
  await expect(popover(page)).toContainText('第二轮回答');
  await exit(page);
  const turns = page.locator('[data-node-id="left-branch"] .dialog-turn');
  await expect(turns).toHaveCount(2);
  await expect(turns.last()).toContainText('第二轮回答');
});

test('回答生成中可以在阅读视图里停止', async ({ page }) => {
  await setup(page);
  await mockModel(page, '不会送达');
  await page.unroute('https://model.test/v1/responses');
  await page.route('https://model.test/v1/responses', () => undefined);
  await button(page, 'left-branch').click();
  await page.getByPlaceholder('继续追问…').fill('继续解释');
  await popover(page).getByRole('button', { name: '发送', exact: true }).click();
  const stop = popover(page).getByRole('button', { name: '停止', exact: true });
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(popover(page).getByRole('button', { name: '重试', exact: true })).toBeVisible();
});

test('固定颜色、边缘停靠、跳回与收起重开', async ({ page }) => {
  await setup(page);
  await button(page, 'whole').click();
  await button(page, '固定').click();
  await button(page, '关闭').click();
  await button(page, 'left-branch').click();
  await button(page, '固定').click();
  const color = (name: string) => button(page, name).evaluate((el) => getComputedStyle(el).color);
  expect(await color('whole')).not.toBe(await color('left-branch'));
  await scroll(page).evaluate((el) => (el.scrollTop = 1400));
  await expect(page.locator('[data-edge="above"] [data-reading-tag]')).toHaveCount(2);
  await expect(button(page, '原文在上方 · 点此跳回')).toBeVisible();
  await button(page, '关闭').click();
  await button(page, 'whole').click();
  await expect(button(page, '取消固定')).toBeVisible();
  await button(page, '跳回上方最近的固定原文').click();
  await expect.poll(() => scroll(page).evaluate((el) => el.scrollTop)).toBe(0);
  await expect(page.locator('[data-edge]')).toHaveCount(0);
});

test('切换标签、轻点纸面与滚走收起未固定窗，拖动自动固定并持久化', async ({ page }) => {
  await setup(page);
  await button(page, 'whole').click();
  await button(page, 'left-branch').click();
  await expect(popover(page)).toHaveCount(1);
  await page.locator('.reading-paper').click({ position: { x: 90, y: 180 } });
  await expect(popover(page)).toHaveCount(0);
  await button(page, 'whole').click();
  await scroll(page).evaluate((el) => (el.scrollTop = 900));
  await expect(popover(page)).toHaveCount(0);
  await scroll(page).evaluate((el) => (el.scrollTop = 0));
  await button(page, 'left-branch').click();
  const header = (await popover(page).locator('header').boundingBox())!;
  await page.mouse.move(header.x + 60, header.y + 20);
  await page.mouse.down();
  await page.mouse.move(header.x - 80, header.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect(button(page, '取消固定')).toBeVisible();
  const point = await popover(page).boundingBox();
  await scroll(page).evaluate((el) => (el.scrollTop = 900));
  await expect.poll(async () => (await state(page)).view.reading?.scrollTop).toBe(720);
  await page.reload();
  await expect(button(page, '取消固定')).toBeVisible();
  expect((await popover(page).boundingBox())?.x).toBe(point?.x);
  expect(await scroll(page).evaluate((el) => el.scrollTop)).toBe(900);
  await button(page, '取消固定').click();
  await expect(popover(page)).toHaveCount(0);
});

test('选区新建节点获得焦点，收起空节点清理历史，有草稿的节点保留', async ({ page }) => {
  await setup(page);
  await select(page);
  const input = page.getByPlaceholder('输入问题…');
  await expect(input).toBeFocused();
  await expect
    .poll(async () => (await state(page)).nodes.at(-1)?.references[0]?.selection.quote)
    .toBe('Left selected passage');
  await button(page, '关闭').click();
  await expect(button(page, '撤销')).toBeDisabled();
  await expect.poll(async () => (await state(page)).nodes.length).toBe(8);
  await select(page);
  await input.fill('草稿');
  await button(page, '关闭').click();
  await exit(page);
  await expect(page.locator('[data-kind=dialog]')).toHaveCount(7);
  await expect.poll(async () => (await state(page)).nodes.at(-1)?.references[0]?.sourceId).toBe('left');
});

test('适应宽度锁定横向，手动缩放保持中线，分屏与侧栏返回画布', async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 760, height: 800 });
  await expect.poll(() => scroll(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await scroll(page).evaluate((el) => {
    el.scrollTop = 950;
    el.dispatchEvent(new Event('scroll'));
  });
  const middle = () =>
    page.locator('.reading-paper').evaluate((el) => {
      const base = el.getBoundingClientRect();
      const pane = el.closest('.reading-scroll')!.getBoundingClientRect();
      return ((pane.top + pane.height / 2 - base.top) * 680) / base.width;
    });
  const y = await middle();
  await button(page, '放大').click();
  await expect(button(page, '适应宽度')).toHaveAttribute('aria-pressed', 'false');
  expect(Math.abs((await middle()) - y)).toBeLessThan(2);
  await button(page, '适应宽度').click();
  await expect(scroll(page)).toHaveCSS('overflow-x', 'hidden');
  await button(page, '分屏').click();
  await expect(page.locator('.docked-left')).toHaveCSS('width', '352px');
  await enter(page);
  await page.locator('.sidebar').getByText('画布').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
});

test('阅读笔迹绑定文本，撤销后重画并回到画布查看', async ({ page }) => {
  await setup(page);
  await button(page, '画笔').click();
  const rect = (await page.locator('.reading-paper .plain-text-content').boundingBox())!;
  const draw = async () => {
    await page.mouse.move(rect.x + 20, rect.y + 20);
    await page.mouse.down();
    await page.mouse.move(rect.x + 90, rect.y + 30, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator('.reading-ink')).toHaveAttribute('data-ink-count', '1');
  };
  await draw();
  await button(page, '撤销').click();
  await expect(page.locator('.reading-ink')).toHaveAttribute('data-ink-count', '0');
  await draw();
  await exit(page);
  await expect
    .poll(async () => (await state(page)).ink[0]?.anchor)
    .toMatchObject({ kind: 'text', sourceId: 'left' });
  await expect(page.locator('.node-scroll .document-ink path')).toBeInViewport();
  await enter(page);
  await expect(page.locator('.reading-ink')).toHaveAttribute('data-ink-count', '1');
});

test('PDF 分页和手写坐标在两种视图中共享', async ({ page }) => {
  await page.goto('/');
  await button(page, '新建画布').click();
  await button(page, '导入文档').click();
  await page
    .locator('dialog input[type=file]')
    .setInputFiles({ name: '文档.pdf', mimeType: 'application/pdf', buffer: multipagePdf() });
  await enter(page);
  await expect(page.locator('.pdf-page-frame')).toHaveCount(12);
  await expect(page.locator('.pdf-text-layer').first()).toContainText('Continuous page 1');
  await button(page, '画笔').click();
  const rect = (await page.locator('.pdf-page').first().boundingBox())!;
  await page.mouse.move(rect.x + 60, rect.y + 90);
  await page.mouse.down();
  await page.mouse.move(rect.x + 115, rect.y + 120, { steps: 10 });
  await page.mouse.up();
  await exit(page);
  await expect
    .poll(async () => (await readingState(page)).canvases.at(-1)?.ink[0]?.anchor)
    .toMatchObject({ kind: 'page', pageIndex: 0 });
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '1');
});

test('只读窗口可进入阅读和浏览轮次，不能写字、提问或固定', async ({ page, context }) => {
  const records = readingWorkspace();
  records.viewStates[0].dockSize.left = 400;
  await loadReadingWorkspace(page, records);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByText('已在其他窗口打开', { exact: true })).toBeVisible();
  await enter(other);
  await expect(button(other, '画笔')).toBeDisabled();
  await button(other, 'left-branch').click();
  await expect(button(other, '固定')).toBeDisabled();
  await expect(button(other, '发送')).toBeDisabled();
  await expect(other.getByPlaceholder('继续追问…')).toHaveJSProperty('readOnly', true);
  await other
    .locator('.reading-paper .plain-text-content')
    .evaluate((el) => window.getSelection()?.selectAllChildren(el));
  await expect(button(other, '引出提问')).toHaveCount(0);
  await exit(other);
  await other.close();
  expect((await state(page)).view.reading).toBeUndefined();
});

test('同一行的标签合并，滚轮缩放不改变图标尺寸，错误轮可重试', async ({ page }) => {
  const records = readingWorkspace();
  const branch = records.nodes.find((n) => n.id === 'left-branch')!;
  const other = records.nodes.find((n) => n.id === 'whole')!;
  other.references[0].selection = branch.references[0].selection;
  other.turns[0].status = 'error';
  other.turns[0].error = '上次生成已中断，可以重试。';
  records.viewStates[0].dockSize.left = 400;
  await loadReadingWorkspace(page, records);
  await enter(page);
  await mockModel(page, '重试成功');
  const tag = button(page, 'whole');
  await expect(page.locator('.reading-capsule')).toHaveCount(1);
  const size = await tag.boundingBox();
  await scroll(page).dispatchEvent('wheel', { ctrlKey: true, deltaY: 80, cancelable: true });
  await expect(button(page, '适应宽度')).toHaveAttribute('aria-pressed', 'false');
  expect((await tag.boundingBox())?.width).toBe(size?.width);
  await tag.click();
  await expect(popover(page).getByRole('alert')).toContainText('上次生成已中断，可以重试。');
  await button(page, '重试').click();
  await expect(popover(page)).toContainText('重试成功');
  await expect(popover(page).locator('.dialog-turn')).toHaveCount(1);
});
