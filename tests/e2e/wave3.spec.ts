import { expect, test, type Locator, type Page } from '@playwright/test';
import { NODE_SIZES, makeNode, wholeSource, type Point } from '../../src/core/types';
import { readingWorkspace, recordSequence } from '../fixtures/reading';
import { answeredNode, workspaceFixture } from '../fixtures/workspace';
import { configureModel, mockModel, sseAnswer } from '../helpers/model';
import { loadReadingWorkspace, readingState } from '../helpers/reading';

async function glyphAt(paragraph: Locator, index: number) {
  return paragraph.evaluate((element, offset) => {
    const text = element.firstChild;
    if (!(text instanceof Text)) throw new Error('Expected a text node in the paragraph');
    const range = document.createRange();
    range.setStart(text, offset);
    range.setEnd(text, offset + 1);
    return range.getBoundingClientRect().toJSON() as DOMRectJSON;
  }, index);
}

type DOMRectJSON = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>;

async function draw(page: Page, points: Point[], steps = 5) {
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(point.x, point.y, { steps });
  await page.mouse.up();
}

test('单来源默认使用 S，流式输出和回答完成后尺寸不变，追问保留在同一对话', async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
  let release = () => {};
  const reply = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('https://wave3.test/v1/responses', async (route) => {
    await reply;
    await route.fulfill({ contentType: 'text/event-stream', body: sseAnswer('A long answer. '.repeat(350)) });
  });
  await configureModel(page, 'https://wave3.test/v1');

  await page.locator('[data-node-id="reading-notes"] .output-port').click();
  const dialog = page.locator('[data-kind=dialog][data-status=draft]');
  await expect(dialog).toHaveCount(1);
  const id = await dialog.getAttribute('data-node-id');
  const card = page.locator(`[data-node-id="${id}"]`);
  await expect(card).toHaveCSS('width', '360px');
  await expect(card).toHaveCSS('height', '260px');
  await card.getByRole('textbox').fill('First question');
  await card.getByRole('button', { name: '发送', exact: true }).click();
  try {
    await expect(card).toHaveAttribute('data-status', 'streaming');
    await expect(card).toHaveCSS('height', '260px');
    await expect(page.locator('[data-kind=dialog]')).toHaveCount(3);
  } finally {
    release();
  }
  await expect(card).toHaveAttribute('data-status', 'answered');
  await expect(card).toHaveCSS('width', '360px');
  await expect(card).toHaveCSS('height', '260px');
  await expect(card.locator('.chat-composer')).toHaveCount(0);
  const reopen = card.getByRole('button', { name: '继续追问', exact: true });
  await expect(reopen).toBeVisible();
  await reopen.click();
  const compactInput = card.getByRole('textbox', { name: '继续追问…' });
  await expect(compactInput).toBeFocused();
  await compactInput.press('Escape');
  await expect(card.locator('.chat-composer')).toHaveCount(0);
  await expect(reopen).toBeFocused();
  await expect
    .poll(
      async () =>
        (await readingState(page)).canvases[0].nodes.find((node) => node.id === id)?.turns[0].status,
    )
    .toBe('answered');
  const turn = (await readingState(page)).canvases[0].nodes.find((node) => node.id === id)?.turns[0];
  await card.getByRole('button', { name: 'L', exact: true }).click();
  await expect(card).toHaveCSS('width', '680px');
  await expect(card).toHaveCSS('height', '760px');
  const followUp = card.getByRole('textbox', { name: '继续追问…' });
  await followUp.fill('Second question');
  await followUp.press('Control+Enter');
  await expect(card.locator('.dialog-turn')).toHaveCount(2);
  await expect(card).toHaveAttribute('data-status', 'answered');
  await expect(page.locator('[data-kind=dialog]')).toHaveCount(3);
  await expect
    .poll(
      async () =>
        (await readingState(page)).canvases[0].nodes.find((node) => node.id === id)?.turns[1]?.status,
    )
    .toBe('answered');
  const saved = (await readingState(page)).canvases[0].nodes.find((node) => node.id === id);
  expect(turn?.status).toBe('answered');
  expect(saved?.turns[0]).toEqual(turn);
  expect(saved?.turns[1].question).toBe('Second question');
});

test('分屏连续引出两张 S 卡片，第一张保持原位且两张都完整可见', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1180 });
  const fixture = readingWorkspace();
  const [source] = fixture.nodes;
  recordSequence(fixture, [source]);
  fixture.viewStates[0].dock = { left: source.id };
  fixture.viewStates[0].dockSize.left = 720;
  await loadReadingWorkspace(page, fixture);
  const port = page.locator('.docked-left .output-port');
  const cards = page.locator('[data-kind=dialog][data-status=draft]');
  await port.click();
  await expect(cards).toHaveCount(1);
  const first = page.locator(`[data-node-id="${await cards.getAttribute('data-node-id')}"]`);
  const initial = await first.boundingBox();
  await page.locator('.docked-left .node-header').click();
  await page.getByRole('button', { name: '引出提问', exact: true }).click();
  await expect(cards).toHaveCount(2);
  expect(await first.boundingBox()).toEqual(initial);
  for (const card of await cards.all()) {
    await expect(card).toHaveCSS('width', '360px');
    await expect(card).toHaveCSS('height', '260px');
    await expect(card).toBeInViewport({ ratio: 1 });
  }
});

test('the turn menu branches from the chosen turn and editing preserves the original turns', async ({
  page,
}) => {
  const fixture = workspaceFixture();
  const node = fixture.nodes[2];
  Object.assign(node, NODE_SIZES.L);
  node.turns.push(
    {
      ...node.turns[0],
      id: 'second-turn',
      question: 'Question to edit',
      answer: 'Keep this original answer.',
    },
    {
      ...node.turns[0],
      id: 'unexpected-turn',
      question: 'A later question',
      answer: 'Leave this answer alone.',
    },
  );
  recordSequence(fixture, fixture.nodes);
  await loadReadingWorkspace(page, fixture);
  const dialog = page.locator('[data-node-id="branch"]');
  const turn = dialog.locator('section[data-turn-id="second-turn"]');
  await turn.hover();
  await expect(turn.getByRole('button', { name: '复制', exact: true })).toBeVisible();
  await turn.getByRole('button', { name: '从此轮引出分支', exact: true }).click();
  await expect
    .poll(async () => (await readingState(page)).canvases[0].nodes.at(-1)?.references[0]?.selection.turnId)
    .toBe('second-turn');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.locator('[data-kind=dialog][data-status=draft]')).toHaveCount(0);
  await page.getByRole('button', { name: '适应画布', exact: true }).click();

  await turn.hover();
  await turn.getByRole('button', { name: '修改并另起分支', exact: true }).click();
  const draft = page.locator('[data-kind=dialog][data-status=draft]');
  await expect(draft.getByRole('textbox')).toHaveValue('Question to edit');
  await draft.getByRole('textbox').fill('Edited question in the new branch');
  await expect
    .poll(async () => (await readingState(page)).canvases[0].nodes.at(-1)?.references[0]?.selection.turnId)
    .toBe(node.turns[0].id);
  expect((await readingState(page)).canvases[0].nodes.find(({ id }) => id === node.id)?.turns).toEqual(
    fixture.nodes.find(({ id }) => id === node.id)?.turns,
  );
  await expect(dialog.locator('section[data-turn-id="second-turn"]')).toContainText(
    'Keep this original answer.',
  );
});

test('an answered ancestor joins the ghost preview and another answer can join a draft with it', async ({
  page,
}) => {
  const fixture = workspaceFixture();
  const root = { ...answeredNode('root', { x: 40, y: 120 }), width: 320, height: 340 };
  const child = { ...answeredNode('child', { x: 430, y: 120 }), width: 320, height: 340 };
  child.references = [{ id: 'ancestor', ...wholeSource(root) }];
  const other = { ...answeredNode('other', { x: 820, y: 120 }), width: 320, height: 340 };
  const draft = { ...makeNode('dialog', { x: 400, y: 490 }), id: 'draft-target' };
  recordSequence(fixture, [root, child, other, draft]);
  fixture.drafts = [
    { nodeId: draft.id, text: 'Keep this draft.', imageAssetIds: [], updatedAt: draft.createdAt },
  ];
  await loadReadingWorkspace(page, fixture);

  const port = (await page.locator('[data-node-id="child"] .output-port').boundingBox())!;
  const ancestor = (await page.locator('[data-node-id="root"] .node-heading').boundingBox())!;
  const points = [
    { x: port.x + port.width / 2, y: port.y + port.height / 2 },
    { x: ancestor.x + 20, y: ancestor.y + 6 },
  ];
  await draw(page, points, 9);
  await expect(page.locator('.placement-banner')).toHaveCount(1);
  await expect(page.locator('.placement-banner')).toContainText('点击画布放置联合提问');
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(page.locator('.placement-ghost')).toHaveAttribute('width', '520');
  await expect(page.locator('.placement-ghost')).toHaveAttribute('height', '480');
  await expect(page.locator('.arrow-preview')).toHaveCount(2);
  await page.locator('[data-node-id="other"] .node-heading').click();
  await expect(page.locator('.arrow-preview')).toHaveCount(3);
  await page.locator('[data-node-id="draft-target"] .node-heading').click();
  await expect(page.locator('.placement-banner,.placement-ghost')).toHaveCount(0);
  await expect(page.locator('[data-kind=dialog]')).toHaveCount(4);
  const target = page.locator('[data-node-id="draft-target"]');
  await expect(target.getByRole('textbox')).toHaveValue('Keep this draft.');
  await expect(target.locator('.reference-chip')).toHaveCount(3);

  await draw(page, points, 9);
  await expect(page.locator('.placement-banner')).toBeVisible();
  await page.getByTestId('canvas').click({ button: 'right', position: { x: 1200, y: 400 } });
  await expect(page.locator('.placement-banner,.canvas-context-menu,.toast')).toHaveCount(0);
});

test('an archived upstream source links to the archive entry', async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
  await page.getByRole('button', { name: '节点菜单：Reading notes', exact: true }).click();
  await page.locator('.node-menu').getByRole('button', { name: '归档', exact: true }).click();
  const pill = page.getByRole('button', { name: '已归档来源', exact: true });
  await expect(pill).toBeVisible();
  expect(await pill.evaluate((element) => getComputedStyle(element, '::after').borderTopStyle)).toBe(
    'dashed',
  );
  await pill.click();
  const row = page.locator('.archive-row[data-archive-id="reading-notes"]');
  await expect(row).toBeFocused();
  await expect(row.getByText('Reading notes', { exact: true })).toBeVisible();
});

async function inkCenter(layer: Locator) {
  return layer.evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const context = canvas.getContext('2d')!;
    const { width, height } = canvas;
    const { data } = context.getImageData(0, 0, width, height);
    const rect = canvas.getBoundingClientRect();
    let x = 0;
    let y = 0;
    let count = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 120) continue;
      const pixel = (i - 3) / 4;
      x += pixel % width;
      y += Math.floor(pixel / width);
      count++;
    }
    if (count)
      return {
        x: rect.x + ((x / count) * rect.width) / width,
        y: rect.y + ((y / count) * rect.height) / height,
      };
  });
}

test('text ink stays within four CSS pixels of its character after reflow and another turn', async ({
  page,
}) => {
  const fixture = workspaceFixture();
  const node = fixture.nodes[2];
  const answer =
    'Reading notes link a highlighted passage with the branch that discusses the context of the passage. '.repeat(
      3,
    );
  Object.assign(node, NODE_SIZES.M, { x: 330, y: 125, references: [] });
  node.turns[0].answer = answer;
  recordSequence(fixture, [node]);
  await loadReadingWorkspace(page, fixture);
  await mockModel(page, 'The next answer leaves the existing text anchored.');
  const card = page.locator('[data-node-id="branch"]');
  const paragraph = card.locator('.dialog-turn').first().locator('.node-content p');
  const layer = page.locator('.ink-layer canvas').first();
  const glyph = await glyphAt(paragraph, answer.indexOf('with', 100) + 2);
  const point = { x: glyph.x + glyph.width * 0.35, y: glyph.y + glyph.height / 2 };
  await page.getByRole('button', { name: '画笔', exact: true }).click();
  await draw(page, [point, { x: point.x + 13, y: point.y + 2 }]);
  await expect.poll(async () => (await readingState(page)).canvases[0].ink[0]?.anchor?.kind).toBe('text');
  const anchor = (await readingState(page)).canvases[0].ink[0].anchor;
  if (anchor?.kind !== 'text') throw new Error('Expected text ink');
  expect(anchor.turnId).toBe(node.turns[0].id);
  expect(anchor.charEnd).toBeGreaterThan(anchor.charStart);
  const start = await glyphAt(paragraph, anchor.charStart);
  await expect.poll(async () => Boolean(await inkCenter(layer))).toBe(true);
  const firstInk = (await inkCenter(layer))!;
  const offset = { x: firstInk.x - start.x, y: firstInk.y - start.y };

  await card.getByRole('button', { name: 'L', exact: true }).click();
  const reflowed = await glyphAt(paragraph, anchor.charStart);
  expect(Math.hypot(reflowed.x - start.x, reflowed.y - start.y)).toBeGreaterThan(8);
  const expectAttached = async () => {
    const current = await glyphAt(paragraph, anchor.charStart);
    await expect
      .poll(async () => {
        const pixels = await inkCenter(layer);
        return pixels
          ? Math.hypot(pixels.x - current.x - offset.x, pixels.y - current.y - offset.y)
          : Infinity;
      })
      .toBeLessThanOrEqual(4);
  };
  await expectAttached();
  await page.getByRole('button', { name: '选择', exact: true }).click();
  const followUp = card.getByRole('textbox', { name: '继续追问…' });
  await followUp.fill('Keep the ink on this passage');
  await followUp.press('Control+Enter');
  await expect(card.locator('.dialog-turn')).toHaveCount(2);
  await expect(card).toHaveAttribute('data-status', 'answered');
  await expectAttached();
});

for (const flip of [false, true]) {
  test(`selection toolbar stays eight pixels ${flip ? 'below' : 'above'} the selected glyphs`, async ({
    page,
  }) => {
    const fixture = workspaceFixture();
    const node = fixture.nodes[0];
    node.y = flip ? -48 : 135;
    node.content = 'Keep this selected passage clear of the toolbar.';
    recordSequence(fixture, [node]);
    await loadReadingWorkspace(page, fixture);
    const paragraph = page.locator('.node-content p');
    const range = await paragraph.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return range.getBoundingClientRect().toJSON() as DOMRectJSON;
    });
    const bar = page.locator('.selection-popover');
    await expect(bar).toBeVisible();
    const box = (await bar.boundingBox())!;
    const gap = flip ? box.y - (range.y + range.height) : range.y - (box.y + box.height);
    expect(gap).toBeCloseTo(8, 0);
  });
}

test('docked edge endpoints track actual highlights and clamp below the title bar', async ({ page }) => {
  const fixture = readingWorkspace();
  fixture.viewStates[0].dockSize.left = 315;
  fixture.viewStates[0].dockSize.right = 205;
  await loadReadingWorkspace(page, fixture);
  const dock = page.locator('.docked-left');
  const scroll = dock.locator('.node-scroll');
  const highlight = dock.locator('.reference-highlight[data-reference-id="left-text"]');
  const edge = page.locator('.reference-edge[data-reference-id="left-text"] .edge-line');
  const from = () =>
    edge.evaluate((element) => {
      const path = element as SVGPathElement;
      const point = path.getPointAtLength(0);
      const transformed = point.matrixTransform(path.getScreenCTM()!);
      return { x: transformed.x, y: transformed.y };
    });
  const sourceBox = (await dock.boundingBox())!;
  const rhs = (await page.locator('.docked-right').boundingBox())!;
  const toolbar = (await page.locator('.canvas-toolbar').boundingBox())!;
  expect(toolbar.x + toolbar.width / 2).toBeCloseTo((sourceBox.x + sourceBox.width + rhs.x) / 2, 0);
  const mark = (await highlight.boundingBox())!;
  await expect.poll(async () => (await from()).x).toBeCloseTo(mark.x + mark.width, 0);
  await expect.poll(async () => (await from()).y).toBeCloseTo(mark.y + mark.height / 2, 0);
  await scroll.evaluate((element) => {
    element.scrollTop = 350;
  });
  const top = (await scroll.boundingBox())!.y;
  await expect.poll(async () => (await from()).y).toBeCloseTo(top, 0);
  await expect(edge).toHaveAttribute('stroke-dasharray', '5 5');
});

test('a two-stroke arrow first undoes to its original ink then removes both strokes', async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
  await page.getByRole('button', { name: '画笔', exact: true }).click();
  await page.getByRole('button', { name: '画笔设置', exact: true }).click();
  await page.getByRole('switch', { name: '识别手绘箭头', exact: true }).click();
  await page.getByRole('button', { name: '画笔设置', exact: true }).click();
  const source = (await page.locator('[data-node-id="reading-notes"]').boundingBox())!;
  const start = { x: source.x + source.width - 90, y: source.y + source.height - 80 };
  const tip = { x: source.x + source.width + 85, y: start.y };
  await draw(page, [start, tip], 6);
  await draw(page, [{ x: tip.x - 24, y: tip.y - 17 }, tip, { x: tip.x - 24, y: tip.y + 17 }], 3);
  await expect(page.getByRole('button', { name: '保留为笔迹', exact: true })).toBeVisible();
  await expect(page.locator('[data-kind="dialog"][data-status="draft"]')).toHaveCount(1);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '0');
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-kind="dialog"][data-status="draft"]')).toHaveCount(0);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '2');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '0');
});

test('a paused closed stroke becomes a selection and the correction keeps the ink', async ({ page }) => {
  await loadReadingWorkspace(page, workspaceFixture());
  await page.getByRole('button', { name: '画笔', exact: true }).click();
  await page.getByRole('button', { name: '画笔设置', exact: true }).click();
  await expect(page.getByRole('switch', { name: '停笔圈选并引出' })).toBeChecked();
  await page.getByRole('button', { name: '画笔设置', exact: true }).click();
  const surface = (await page.locator('[data-node-id="reading-notes"] .node-content').boundingBox())!;
  const points = Array.from({ length: 27 }, (_, i) => ({
    x: surface.x + 150 + 80 * Math.cos((i / 26) * Math.PI * 2),
    y: surface.y + 70 + 36 * Math.sin((i / 26) * Math.PI * 2),
  }));
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(point.x, point.y);
  const keep = page.getByRole('button', { name: '保留为笔迹', exact: true });
  await expect(keep).toBeVisible();
  await expect(page.locator('.selection-popover')).toBeVisible();
  await page.mouse.up();
  await keep.click();
  await expect(keep).toHaveCount(0);
  await expect(page.locator('.selection-popover')).toHaveCount(0);
  await expect(page.locator('.ink-layer')).toHaveAttribute('data-ink-count', '1');
});
