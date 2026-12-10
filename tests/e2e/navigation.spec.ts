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
