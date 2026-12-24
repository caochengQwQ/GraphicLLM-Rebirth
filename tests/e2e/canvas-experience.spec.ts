import { expect, test, type Page } from '@playwright/test';
import { makeNode, type GraphNode, type Point } from '../../src/core/types';
import { answeredNode, workspaceFixture } from '../fixtures/workspace';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

const lines = Array.from({ length: 60 }, (_, index) => `line ${index}`).join('\n\n');
const doc = (id: string, x: number, y: number, extra: Partial<GraphNode> = {}): GraphNode => ({
  ...makeNode('document', { x, y }, id),
  id,
  content: lines,
  ...extra,
});
const dialog = (id: string, x: number, y: number, extra: Partial<GraphNode> = {}): GraphNode => ({
  ...makeNode('dialog', { x, y }, id),
  id,
  width: 360,
  height: 260,
  ...extra,
});

async function load(page: Page, nodes: GraphNode[], ink: Point[][] = [], zoom = 1) {
  const records = workspaceFixture();
  const canvasId = records.workspace.activeCanvasId;
  let seq = 1;
  records.nodes = nodes.map((node) => ({
    ...node,
    canvasId,
    seq: seq++,
    turns: node.turns.map((turn) => ({ ...turn, seq: seq++ })),
  }));
  records.workspace.nextSeq = seq;
  records.ink = ink.map((points, index) => ({
    id: `ink-${index}`,
    canvasId,
    color: '#B42318',
    width: 3,
    points: points.map((point) => ({ ...point, pressure: 0.5 })),
  }));
  records.viewStates[0].viewport = { x: 0, y: 0, zoom };
  await loadReadingWorkspace(page, records);
}

const card = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);
const canvas = (page: Page) => page.getByTestId('canvas');
const box = async (locator: ReturnType<Page['locator']>) => (await locator.boundingBox())!;
/** 画布滚动位置为零，且指定元素完整落在画布内。 */
async function expectInside(page: Page, target: ReturnType<Page['locator']>) {
  await expect
    .poll(async () => {
      const [stage, rect] = [await box(canvas(page)), await box(target)];
      return (
        rect.x >= stage.x - 1 &&
        rect.y >= stage.y - 1 &&
        rect.x + rect.width <= stage.x + stage.width + 1 &&
        rect.y + rect.height <= stage.y + stage.height + 1
      );
    })
    .toBe(true);
  expect(await canvas(page).evaluate((element) => [element.scrollLeft, element.scrollTop])).toEqual([0, 0]);
}
const pasteText = (page: Page, text: string) =>
  page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    document.activeElement!.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);

test('用 Tab 移到屏幕外的卡片时平移画布，工具栏和右键落点不会错位', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await load(page, [dialog('near', 60, 120), dialog('far', 60, 900)]);
  const toolbar = await box(page.locator('.canvas-toolbar'));
  await card(page, 'near').getByRole('textbox').click();
  const far = card(page, 'far').getByRole('textbox');
  for (let index = 0; index < 20; index++) {
    await page.keyboard.press('Tab');
    if (await far.evaluate((element) => element === document.activeElement)) break;
  }
  await expect(far).toBeFocused();
  await expectInside(page, far);
  expect(await box(page.locator('.canvas-toolbar'))).toEqual(toolbar);

  const stage = await box(canvas(page));
  const at = { x: stage.x + 200, y: stage.y + 90 };
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: '新建对话', exact: true }).click();
  await expect(page.locator('.question-node')).toHaveCount(3);
  const created = await box(page.locator('.question-node').last());
  expect(Math.abs(created.x - at.x)).toBeLessThan(2);
  expect(Math.abs(created.y - at.y)).toBeLessThan(2);
});

test('新建、放大和粘贴的卡片都完整可见，工具栏新建不盖住已有卡片', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await load(page, [dialog('first', 60, 120)]);
  const stage = await box(canvas(page));
  await page.mouse.click(stage.x + stage.width - 60, stage.y + stage.height - 60, { button: 'right' });
  await page.getByRole('menuitem', { name: '新建对话', exact: true }).click();
  await expect(page.locator('.question-node')).toHaveCount(2);
  await expectInside(page, page.locator('.question-node').last());

  await page.getByRole('button', { name: '画布菜单', exact: true }).click();
  await page.getByRole('menuitem', { name: '新建对话', exact: true }).click();
  await expect(page.locator('.question-node')).toHaveCount(3);
  await expectInside(page, page.locator('.question-node').last());
  const rects = (await readingState(page)).canvases[0].nodes;
  for (const [index, a] of rects.entries())
    for (const b of rects.slice(index + 1))
      expect(
        a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
      ).toBe(true);

  for (let index = 0; index < 3; index++) {
    await canvas(page).focus();
    await pasteText(page, `粘贴 ${index}`);
    await expect(page.locator('.source-node')).toHaveCount(index + 1);
    await expectInside(page, page.locator('.source-node').last());
  }
});

test('放大卡片后发送按钮可见，且不会被邻近卡片盖住', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 960 });
  await load(page, [dialog('target', 60, 420), dialog('neighbor', 440, 420)]);
  await card(page, 'target').getByRole('button', { name: 'L', exact: true }).click();
  await expectInside(page, card(page, 'target').locator('.send-button'));
  await card(page, 'target').getByRole('button', { name: 'S', exact: true }).click();
  await expect.poll(async () => (await box(card(page, 'target'))).height).toBeLessThan(400);
});

test('菜单粘贴以系统剪贴板为准，读取被拒绝时给出提示', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        readText: async () => {
          const text = (window as unknown as { clipboardText?: string }).clipboardText;
          if (text === undefined) throw new Error('denied');
          return text;
        },
      },
    });
  });
  await load(page, [dialog('only', 60, 120)]);
  const stage = await box(canvas(page));
  const choose = async () => {
    await page.mouse.click(stage.x + 700, stage.y + 150, { button: 'right' });
    await page.getByRole('menuitem', { name: '粘贴内容', exact: true }).click();
  };
  await choose();
  await expect(page.getByRole('status').filter({ hasText: '无法读取剪贴板' })).toBeVisible();
  await card(page, 'only').locator('.node-icon').click();
  const copied = await page.evaluate(() => {
    const data = new DataTransfer();
    document.activeElement!.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }),
    );
    return data.getData('text/plain');
  });
  await page.evaluate((text) => Object.assign(window, { clipboardText: text }), copied);
  await choose();
  await expect(page.locator('.question-node')).toHaveCount(2);
  await page.evaluate(() => Object.assign(window, { clipboardText: '后来复制的文字' }));
  await choose();
  await expect(page.locator('.source-node')).toContainText('后来复制的文字');
  await expect(page.locator('.question-node')).toHaveCount(2);
});

test('箭头落在空白对话边缘外几像素时，仍连到这张卡片', async ({ page }) => {
  await load(page, [doc('source', 60, 120, { width: 320, height: 300 }), dialog('target', 700, 200)]);
  const port = await box(card(page, 'source').locator('.output-port'));
  const target = await box(card(page, 'target'));
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x - 6, target.y + 100, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.reference-edge')).toHaveCount(1);
  await expect(page.locator('.question-node')).toHaveCount(1);
});

test('全选和适应画布都包含画布空白处的笔迹', async ({ page }) => {
  await load(
    page,
    [dialog('only', 60, 120)],
    [
      [
        { x: 2600, y: 1800 },
        { x: 2700, y: 1900 },
      ],
    ],
  );
  await canvas(page).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await readingState(page)).canvases[0].ink.length).toBe(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readingState(page)).canvases[0].ink.length).toBe(1);
  await page.getByRole('button', { name: '适应画布', exact: true }).click();
  await expect
    .poll(async () => {
      const { viewport } = (await readingState(page)).canvases[0].view;
      const stage = await box(canvas(page));
      return (
        2700 * viewport.zoom + viewport.x < stage.width && 1900 * viewport.zoom + viewport.y < stage.height
      );
    })
    .toBe(true);
});

test('连线经过输入框时，点击仍然进入输入框', async ({ page }) => {
  const source = { ...answeredNode('source', { x: 40, y: 300 }), width: 320, height: 300 };
  const target = {
    ...answeredNode('target', { x: 1000, y: 300 }),
    width: 320,
    height: 300,
    references: [
      {
        id: 'edge',
        sourceId: 'source',
        selection: { kind: 'whole' as const, quote: '', turnId: 'source-turn' },
      },
    ],
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await load(page, [source, target, dialog('middle', 500, 200)]);
  const line = await page.locator('.edge-hit-path').evaluate((element: SVGPathElement) => {
    // 避开连线中点的调整手柄。
    const point = element.getPointAtLength(element.getTotalLength() * 0.35);
    const { x, y } = point.matrixTransform(element.getScreenCTM()!);
    return { x, y };
  });
  const editor = card(page, 'middle').getByRole('textbox');
  const area = await box(editor);
  const grip = await box(card(page, 'middle').locator('.node-icon'));
  const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(
    from.x + line.x - area.x - area.width / 2,
    from.y + line.y - area.y - area.height / 2,
    { steps: 6 },
  );
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await page.mouse.click(line.x, line.y);
  await expect(editor).toBeFocused();
  await page.keyboard.type('hello');
  await expect(editor).toHaveValue('hello');
  // 离开输入框后，连线仍然可以点选。
  const end = await box(card(page, 'middle'));
  const free = await page.locator('.edge-hit-path').evaluate((element: SVGPathElement, right) => {
    for (let t = 0.5; t < 1; t += 0.02) {
      const point = element.getPointAtLength(element.getTotalLength() * t);
      const { x, y } = point.matrixTransform(element.getScreenCTM()!);
      if (x > right + 20) return { x, y };
    }
    return { x: 0, y: 0 };
  }, end.x + end.width);
  await page.mouse.move(free.x, free.y - 60);
  await page.mouse.move(free.x, free.y);
  await page.mouse.click(free.x, free.y);
  await expect(page.locator('.reference-edge.edge-selected')).toHaveCount(1);
});

test('长名称不会撑宽归档页和画布目录，重命名框保持可用宽度', async ({ page }) => {
  const title = '很长的名称'.repeat(40);
  await load(page, [dialog('only', 60, 120), doc('old', 600, 120, { title, archivedAt: '2026-12-23' })]);
  for (let index = 0; index < 8; index++)
    await page.getByRole('button', { name: '新建画布', exact: true }).click();
  await page.locator('.canvas-tab.active > button').first().dblclick();
  const rename = page.getByRole('textbox', { name: '重命名', exact: true });
  expect((await box(rename)).width).toBeGreaterThan(140);
  await page.keyboard.type(title);
  await expect(rename).toHaveValue(title);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '画布目录', exact: true }).click();
  const directory = page.locator('.canvas-directory');
  expect(await directory.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 900, height: 700 });
  await expect
    .poll(async () => {
      const [bar, tab] = [
        await box(page.locator('.canvas-tabs')),
        await box(page.locator('.canvas-tab.active')),
      ];
      return tab.x >= bar.x - 1 && tab.x + tab.width <= bar.x + bar.width + 1;
    })
    .toBe(true);

  await page.getByRole('button', { name: '归档', exact: true }).click();
  const restore = await box(page.getByRole('button', { name: '恢复', exact: true }));
  expect(restore.x + restore.width).toBeLessThanOrEqual(900);
});

test('打开画笔设置后，按一次 Tab 就进入面板', async ({ page }) => {
  await load(page, [dialog('only', 60, 120)]);
  await page.getByRole('button', { name: '画笔设置', exact: true }).click();
  await expect(page.locator('.floating-menu')).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('.floating-menu'))).toBe(true);
});

test('归档为空和搜索无结果时显示不同的提示', async ({ page }) => {
  await load(page, [dialog('only', 60, 120), doc('old', 600, 120, { archivedAt: '2026-12-23' })]);
  await page.getByRole('button', { name: '归档', exact: true }).click();
  const search = page.locator('.archive-page').getByRole('textbox', { name: '搜索', exact: true });
  await search.fill('不存在的内容');
  await expect(page.locator('.archive-empty')).toHaveText('没有匹配的归档');
  await search.fill('');
  await expect(page.locator('.archive-row')).toHaveCount(1);
  await page.getByRole('button', { name: '恢复', exact: true }).click();
  await expect(page.locator('.archive-empty')).toHaveText('暂无归档');
});
