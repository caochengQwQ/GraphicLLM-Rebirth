import { test, expect } from '@playwright/test';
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
  const afterDrag = (await readingState(page)).canvases[0].view.viewport;
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(blank.x + 30, blank.y, { steps: 3 });
  await page.mouse.move(blank.x, blank.y, { steps: 3 });
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.canvas-context-menu')).toHaveCount(0);
  await expect.poll(async () => (await readingState(page)).canvases[0].view.viewport).toEqual(afterDrag);

  // 节点内部右键拖动：不平移画布，也不弹画布菜单。
  const nodeBox = (await page.locator('[data-node-id=left]').boundingBox())!;
  await page.mouse.move(nodeBox.x + 80, nodeBox.y + 120);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(nodeBox.x + 150, nodeBox.y + 170, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.canvas-context-menu')).toHaveCount(0);
  expect((await readingState(page)).canvases[0].view.viewport).toEqual(afterDrag);

  // 空白处右键轻点（<= 6px 抖动）：不平移，正常弹出一次画布菜单。
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(blank.x + 3, blank.y - 2);
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.canvas-context-menu')).toHaveCount(1);
  expect((await readingState(page)).canvases[0].view.viewport).toEqual(afterDrag);
});

test('arrow keys smoothly pan focused canvas diagonally and respect menu, selection, and input guards', async ({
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

  // 点击空白处聚焦画布。
  await page.mouse.click(blank.x, blank.y);
  await expect(page.getByTestId('canvas')).toBeFocused();
  const start = (await readingState(page)).canvases[0].view.viewport;

  // 同时按住右 + 下方向键，应斜向平滑移动视角（视口 x、y 均减小），松开后停止。
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowDown');
  await page.waitForTimeout(160);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('ArrowDown');

  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.viewport.x)
    .toBeLessThan(start.x - 40);
  await expect
    .poll(async () => (await readingState(page)).canvases[0].view.viewport.y)
    .toBeLessThan(start.y - 40);
  const moved = (await readingState(page)).canvases[0].view.viewport;
  expect((await readingState(page)).canvases[0].nodes[0]).toMatchObject({ x: 180, y: 140 });
  await page.waitForTimeout(120);
  expect((await readingState(page)).canvases[0].view.viewport).toEqual(moved);

  // 打开右键菜单时（即使画布仍聚焦），方向键不应平移。
  await page.mouse.click(blank.x, blank.y, { button: 'right' });
  await expect(page.locator('.canvas-context-menu')).toHaveCount(1);
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(100);
  await page.keyboard.up('ArrowLeft');
  await page.waitForTimeout(120);
  expect((await readingState(page)).canvases[0].view.viewport).toEqual(moved);

  // 选中节点后按方向键，不应平移画布。
  await page.locator('[data-node-id=left] .node-header').click();
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(100);
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(120);
  expect((await readingState(page)).canvases[0].view.viewport).toEqual(moved);
});
