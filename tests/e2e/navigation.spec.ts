import { test, expect, type Page } from '@playwright/test';
import { readingWorkspace } from '../fixtures/reading';
import { loadReadingWorkspace, readingState } from '../helpers/reading';
import { answeredNode } from '../fixtures/workspace';
import { recordSequence } from '../fixtures/reading';

for (const side of ['left', 'right'] as const) {
  for (const kind of ['whole', 'text'] as const) {
    test(`${side} dock creates a visible ${kind} reference question after scrolling`, async ({ page }) => {
      const workspace = readingWorkspace();
      const upper = { ...answeredNode('upper', { x: 300, y: 100 }), width: 300, height: 210 };
      const lower = { ...answeredNode('lower', { x: 300, y: 500 }), width: 300, height: 210 };
      recordSequence(workspace, [...workspace.nodes.slice(0, 2), upper, lower]);
      await loadReadingWorkspace(page, workspace);
      const source = page.locator(`[data-node-id=${side}]`);
      await source.locator('.node-scroll').evaluate((element) => {
        element.scrollTop = 1600;
      });
      await expect
        .poll(async () => (await readingState(page)).canvases[0].view.nodes[side]?.scrollTop)
        .toBe(1600);
      if (kind === 'text') {
        await source.locator('.node-scroll').evaluate((element) => {
          const box = element.getBoundingClientRect();
          const caret = document.caretRangeFromPoint(box.x + 40, box.y + 85)!;
          const range = document.createRange();
          range.setStart(caret.startContainer, caret.startOffset);
          range.setEnd(
            caret.startContainer,
            Math.min(caret.startOffset + 24, caret.startContainer.textContent!.length),
          );
          const selection = getSelection()!;
          selection.removeAllRanges();
          selection.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
        });
        await page.getByRole('button', { name: '引出提问', exact: true }).click();
      } else {
        await source.locator('.output-port').click();
      }
      const draft = page.locator('[data-kind=dialog][data-status=draft]');
      await expect(draft).toHaveCount(1);
      await expect(draft.getByRole('textbox')).toBeFocused();
      const box = (await draft.boundingBox())!;
      const left = (await page.locator('.docked-left').boundingBox())!;
      const right = (await page.locator('.docked-right').boundingBox())!;
      const root = (await page.getByTestId('canvas').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(left.x + left.width + 10);
      expect(box.x + box.width).toBeLessThanOrEqual(right.x - 10);
      expect(box.y).toBeGreaterThanOrEqual(root.y + 120);
      expect(box.y + box.height).toBeLessThanOrEqual(root.y + root.height - 60);
      await expect.poll(async () => (await readingState(page)).canvases[0].nodes.length).toBe(5);
      const after = (await readingState(page)).canvases[0];
      expect(after.view.viewport.zoom).toEqual(workspace.viewStates[0].viewport.zoom);
      expect(after.nodes.find((node) => node.id === 'upper')).toMatchObject({ x: upper.x, y: upper.y });
      expect(after.nodes.find((node) => node.id === 'lower')).toMatchObject({ x: lower.x, y: lower.y });
      const created = after.nodes.find((node) => !node.turns.length && node.kind === 'dialog')!;
      expect(created.references[0]).toMatchObject({ sourceId: side, selection: { kind } });
    });
  }
}

test('a canvas wheel gesture continues when a source moves under the cursor and releases after idle', async ({
  page,
}) => {
  const workspace = readingWorkspace();
  const source = workspace.nodes[0];
  workspace.viewStates[0].dock = {};
  Object.assign(source, { x: 380, y: 140, width: 360, height: 500 });
  workspace.nodes = [source];
  await loadReadingWorkspace(page, workspace);
  const root = (await page.getByTestId('canvas').boundingBox())!;
  const point = { x: root.x + 250, y: root.y + 260 };
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(160, 0);
  await expect
    .poll(() =>
      page.evaluate(
        ({ x, y }) =>
          document.elementFromPoint(x, y)?.closest('[data-node-id]')?.getAttribute('data-node-id'),
        point,
      ),
    )
    .toBe('left');
  await page.mouse.wheel(0, 80);
  await page.mouse.wheel(0, 80);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.viewport.x).toBe(-160);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.viewport.y).toBe(-160);
  expect(
    await page.locator('[data-node-id=left] .node-scroll').evaluate((element) => element.scrollTop),
  ).toBe(0);
  // An idle gap ends the wheel stream; the next scroll belongs to the source under the cursor.
  await page.waitForTimeout(260);
  await page.mouse.wheel(0, 80);
  await expect
    .poll(() => page.locator('[data-node-id=left] .node-scroll').evaluate((element) => element.scrollTop))
    .toBe(80);
  expect((await readingState(page)).canvases[0].view.viewport.y).toBe(-160);
});

// 视角停止变化 800ms 后才写入 IndexedDB，「没有移动」要看屏幕位置才测得出来。
const nodePosition = (page: Page) =>
  page.locator('[data-node-id=left]').evaluate((element) => {
    const { x, y } = element.getBoundingClientRect();
    return { x, y };
  });

// 每帧位移随机器负载变化，按住到确实移够为止，不按固定时长判断。
const waitForPan = async (page: Page, from: { x: number; y: number }) => {
  await expect.poll(async () => (await nodePosition(page)).x).toBeLessThan(from.x - 50);
  await expect.poll(async () => (await nodePosition(page)).y).toBeLessThan(from.y - 50);
};

test('right-click drags blank canvas without opening menu while click opens menu and nodes stay native', async ({
  page,
}) => {
  const workspace = readingWorkspace();
  const source = workspace.nodes[0];
  workspace.viewStates[0].dock = {};
  Object.assign(source, { x: 180, y: 140, width: 320, height: 300 });
  workspace.nodes = [source];
  await loadReadingWorkspace(page, workspace);

  const root = (await page.getByTestId('canvas').boundingBox())!;
  const blank = { x: root.x + root.width - 140, y: root.y + 220 };
  const initial = (await readingState(page)).canvases[0].view.viewport;

  // 右键拖动超过 6px：平移画布且不弹出右键菜单。
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(blank.x - 90, blank.y + 50, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await expect.poll(async () => (await readingState(page)).canvases[0].view.viewport.x).toBe(initial.x - 90);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.viewport.y).toBe(initial.y + 50);
  await expect(page.locator('.canvas-context-menu')).toHaveCount(0);

  // 右键拖出阈值后再回到原点：仍判为拖动，不弹菜单。
  const afterDrag = await nodePosition(page);
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(blank.x + 30, blank.y, { steps: 3 });
  await page.mouse.move(blank.x, blank.y, { steps: 3 });
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.canvas-context-menu')).toHaveCount(0);
  expect(await nodePosition(page)).toEqual(afterDrag);

  // 节点内部右键拖动：不平移画布，也不弹画布菜单。
  const nodeBox = (await page.locator('[data-node-id=left]').boundingBox())!;
  await page.mouse.move(nodeBox.x + 80, nodeBox.y + 120);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(nodeBox.x + 150, nodeBox.y + 170, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.canvas-context-menu')).toHaveCount(0);
  expect(await nodePosition(page)).toEqual(afterDrag);

  // 空白处右键轻点（<= 6px 抖动）：不平移，正常弹出一次画布菜单。
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(blank.x + 3, blank.y - 2);
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.canvas-context-menu')).toHaveCount(1);
  expect(await nodePosition(page)).toEqual(afterDrag);
});

test('arrow keys smoothly pan focused canvas diagonally and respect menu, selection, and input guards', async ({
  page,
}) => {
  const workspace = readingWorkspace();
  const source = workspace.nodes[0];
  workspace.viewStates[0].dock = {};
  // 离顶栏和侧栏足够远：慢机器上按键松开较晚，平移更多，节点仍要能点到。
  Object.assign(source, { x: 760, y: 640, width: 320, height: 300 });
  workspace.nodes = [source];
  await loadReadingWorkspace(page, workspace);

  const root = (await page.getByTestId('canvas').boundingBox())!;
  const blank = { x: root.x + root.width - 140, y: root.y + 220 };

  // 点击空白处聚焦画布。
  await page.mouse.click(blank.x, blank.y);
  await expect(page.getByTestId('canvas')).toBeFocused();
  const start = (await readingState(page)).canvases[0].view.viewport;
  const startPosition = await nodePosition(page);

  // 同时按住右 + 下方向键，应斜向平滑移动视角（视口 x、y 均减小），松开后停止。
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowDown');
  await waitForPan(page, startPosition);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('ArrowDown');

  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.viewport.x)
    .toBeLessThan(start.x - 40);
  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.viewport.y)
    .toBeLessThan(start.y - 40);
  const moved = await nodePosition(page);
  expect((await readingState(page)).canvases[0].nodes[0]).toMatchObject({ x: 760, y: 640 });
  await page.waitForTimeout(120);
  expect(await nodePosition(page)).toEqual(moved);

  // 打开右键菜单时（即使画布仍聚焦），方向键不应平移。
  await page.mouse.click(blank.x, blank.y, { button: 'right' });
  await expect(page.locator('.canvas-context-menu')).toHaveCount(1);
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(100);
  await page.keyboard.up('ArrowLeft');
  await page.waitForTimeout(120);
  expect(await nodePosition(page)).toEqual(moved);

  // 选中节点后按方向键，不应平移画布。
  await page.locator('[data-node-id=left] .node-header').click();
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(100);
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(120);
  expect(await nodePosition(page)).toEqual(moved);
});

test('WASD canvas panning is disabled by default and works smoothly once enabled in settings', async ({
  page,
}) => {
  const workspace = readingWorkspace();
  const source = workspace.nodes[0];
  workspace.viewStates[0].dock = {};
  Object.assign(source, { x: 180, y: 140, width: 320, height: 300 });
  workspace.nodes = [source];
  await loadReadingWorkspace(page, workspace);

  const root = (await page.getByTestId('canvas').boundingBox())!;
  const blank = { x: root.x + root.width - 140, y: root.y + 220 };
  await page.mouse.click(blank.x, blank.y);
  await expect(page.getByTestId('canvas')).toBeFocused();
  const initial = (await readingState(page)).canvases[0].view.viewport;
  const initialPosition = await nodePosition(page);

  // 默认关闭：按 W/D 不移动画布。
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(120);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyS');
  await page.waitForTimeout(120);
  expect(await nodePosition(page)).toEqual(initialPosition);

  // 打开设置开启 WASD 平移开关。
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const checkbox = page.getByLabel('使用 WASD 平移画布');
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await page.getByRole('button', { name: '关闭', exact: true }).click();

  // 开启后点击画布聚焦，按住 D + S 斜向平滑平移。
  await page.mouse.click(blank.x, blank.y);
  await expect(page.getByTestId('canvas')).toBeFocused();
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyS');
  await waitForPan(page, initialPosition);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyS');

  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.viewport.x)
    .toBeLessThan(initial.x - 40);
  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.viewport.y)
    .toBeLessThan(initial.y - 40);

  // 刷新后开关保持开启，且取消勾选后立即失效。
  await page.reload();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const persisted = page.getByLabel('使用 WASD 平移画布');
  await expect(persisted).toBeChecked();
  await persisted.uncheck();
  await page.getByRole('button', { name: '关闭', exact: true }).click();

  await page.mouse.click(blank.x, blank.y);
  const afterDisable = await nodePosition(page);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(120);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(120);
  expect(await nodePosition(page)).toEqual(afterDisable);
});

test('pressing Command stops keyboard panning even when the pan key never reports keyup', async ({
  page,
}) => {
  const workspace = readingWorkspace();
  const source = workspace.nodes[0];
  workspace.viewStates[0].dock = {};
  Object.assign(source, { x: 180, y: 140, width: 320, height: 300 });
  workspace.nodes = [source];
  await loadReadingWorkspace(page, workspace);

  const root = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.click(root.x + root.width - 140, root.y + 220);
  await expect(page.getByTestId('canvas')).toBeFocused();
  const start = await nodePosition(page);

  // macOS 按住 ⌘ 期间松开方向键不会触发 keyup。
  await page.keyboard.down('ArrowRight');
  await expect.poll(async () => (await nodePosition(page)).x).toBeLessThan(start.x - 20);
  await page.keyboard.down('Meta');
  await page.keyboard.up('Meta');
  const stopped = await nodePosition(page);
  await page.waitForTimeout(200);
  expect(await nodePosition(page)).toEqual(stopped);

  // 停止后重新按键仍可平移。
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('ArrowRight');
  await expect.poll(async () => (await nodePosition(page)).x).toBeLessThan(stopped.x - 20);
  await page.keyboard.up('ArrowRight');
});
