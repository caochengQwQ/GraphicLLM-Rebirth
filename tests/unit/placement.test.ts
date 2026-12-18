import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { useDockingView, type DockingView } from '../../src/components/canvas/useDockingView';
import { usePlacement, type Placement } from '../../src/components/canvas/usePlacement';
import {
  dockRevealViewport,
  referenceQuestionPlacement,
  revealInViewport,
  undockPosition,
  undockRevealViewport,
} from '../../src/core/placement';
import { enterReading, leaveReading } from '../../src/components/reading/readingActions';
import { intersects } from '../../src/core/geometry';
import { initializeStore, WorkspaceStore } from '../../src/core/store';
import { createQuestion, floatingRects } from '../../src/core/graph';
import { NODE_SIZES, wholeSource, type DockSide } from '../../src/core/types';
import { readingWorkspace } from '../fixtures/reading';

it('avoids visible floating windows and keeps the camera when there is room', () => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const [source, right] = canvas.nodes;
  const obstacle = { ...createQuestion(canvas, [], { x: 300, y: 100 }), width: 300, height: 220 };
  canvas.nodes = [source, right, obstacle];
  const area = { x: 265, y: 90, width: 970, height: 800 };
  const before = structuredClone(canvas);
  const { at, width, height, viewport } = referenceQuestionPlacement(canvas, [wholeSource(source)], area, [
    { x: 230, y: 170 },
  ]);
  expect(viewport).toEqual(before.view.viewport);
  expect({ width, height }).toEqual(NODE_SIZES.S);
  expect(intersects({ ...at, width, height }, obstacle)).toBe(false);
  expect(at.x).toBeGreaterThanOrEqual(area.x);
  expect(at.x + width).toBeLessThanOrEqual(area.x + area.width);
  expect(canvas).toEqual(before);
});

it('pans to a vacancy at the existing zoom when the center is too narrow', () => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const area = { x: 250, y: 130, width: 240, height: 650 };
  const { at, viewport } = referenceQuestionPlacement(canvas, [wholeSource(canvas.nodes[0])], area, [
    { x: 240, y: 400 },
  ]);
  expect(viewport.zoom).toBe(1);
  expect(viewport.x + (at.x + NODE_SIZES.S.width / 2) * viewport.zoom).toBe(370);
});

it('locates a gap to the right of a floating source without changing zoom', () => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const [source] = canvas.nodes;
  canvas.nodes = [source];
  canvas.view.dock = {};
  canvas.view.viewport = { x: -30, y: 5, zoom: 1.6 };
  const area = { x: 24, y: 100, width: 1100, height: 800 };
  const result = referenceQuestionPlacement(canvas, [wholeSource(source)], area, [
    { x: source.x + source.width + 2 / 1.6, y: source.y + 180 },
  ]);
  expect(result.at.x).toBeCloseTo(source.x + source.width + 24 / 1.6);
  expect(result.viewport.zoom).toBe(1.6);
});

it.each(['left', 'right'] as const)('114%% 缩放下 %s 停靠选区在窄分屏和扩区平移后都留出 64px', (side) => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const source = canvas.nodes[0];
  canvas.view.dock = { [side]: source.id };
  canvas.view.viewport = { x: -91, y: 23, zoom: 1.14 };
  const area = { x: 390, y: 130, width: 450, height: 680 };
  const obstacle = { ...createQuestion(canvas, [], { x: 400, y: 50 }), width: 600, height: 700 };
  for (const blocked of [false, true]) {
    canvas.nodes = blocked ? [source, obstacle] : [source];
    const { at, width, height, viewport } = referenceQuestionPlacement(
      canvas,
      [{ sourceId: source.id, selection: { kind: 'rect', quote: '', pageIndex: 0 } }],
      area,
      [{ x: 300, y: 300 }],
    );
    const left = at.x * viewport.zoom + viewport.x;
    const right = left + width * viewport.zoom;
    expect({ width, height }).toEqual({ width: 338, height: 260 });
    expect(viewport.zoom).toBe(1.14);
    expect(side === 'left' ? left - area.x : area.x + area.width - right).toBeCloseTo(64);
    expect(left).toBeGreaterThanOrEqual(area.x - 0.01);
    expect(right).toBeLessThanOrEqual(area.x + area.width + 0.01);
    if (blocked) {
      expect(viewport).not.toEqual(canvas.view.viewport);
      expect(intersects({ ...at, width, height }, obstacle)).toBe(false);
    } else expect(viewport).toEqual(canvas.view.viewport);
  }
});

function dockFixture(side?: DockSide) {
  const records = readingWorkspace();
  const [doc, , card] = records.nodes;
  records.nodes = [doc, card];
  const view = records.viewStates[0];
  view.dock = side ? { [side]: doc.id } : {};
  view.viewport = { x: -20, y: 10, zoom: 1.25 };
  return { records, doc, card, view, id: doc.canvasId };
}

it('分屏连续引出两张单来源 S 卡片时，视口不动且两张都完整可见', () => {
  const { records, doc, view, id } = dockFixture('left');
  records.nodes = [doc];
  const canvas = new WorkspaceStore(records).getCanvas(id)!;
  const area = { x: 256, y: 130, width: 550, height: 680 };
  const sources = [wholeSource(doc)];
  for (let i = 0; i < 2; i++) {
    const { at, viewport, ...size } = referenceQuestionPlacement(canvas, sources, area, [{ x: 200, y: 150 }]);
    expect(viewport).toEqual(view.viewport);
    expect(size).toEqual({ width: 360, height: 260 });
    canvas.nodes.push(createQuestion(canvas, sources, at, size));
  }
  const cards = floatingRects(canvas);
  expect(cards).toHaveLength(2);
  expect(intersects(cards[0], cards[1])).toBe(false);
  const { x, y, zoom } = canvas.view.viewport;
  for (const card of cards) {
    expect(card.x * zoom + x).toBeGreaterThanOrEqual(area.x);
    expect(card.y * zoom + y).toBeGreaterThanOrEqual(area.y);
    expect((card.x + card.width) * zoom + x).toBeLessThanOrEqual(area.x + area.width);
    expect((card.y + card.height) * zoom + y).toBeLessThanOrEqual(area.y + area.height);
  }
});

it('下方新卡片部分可见时只平移溢出的距离，保留上方对话', () => {
  const { records, doc, card, view, id } = dockFixture('left');
  const area = { x: 256, y: 130, width: 714, height: 590 };
  Object.assign(card, { x: 272, y: 96, width: 520, height: 240 });
  const canvas = new WorkspaceStore(records).getCanvas(id)!;
  const { at, viewport } = referenceQuestionPlacement(canvas, [wholeSource(doc)], area, [{ x: 200, y: 444 }]);
  expect(at.y).toBeGreaterThan(card.y + card.height);
  expect(viewport.x).toBe(view.viewport.x);
  expect(viewport.zoom).toBe(view.viewport.zoom);
  expect((at.y + NODE_SIZES.S.height) * viewport.zoom + viewport.y).toBeCloseTo(area.y + area.height);
  expect((card.y + card.height) * viewport.zoom + viewport.y).toBeGreaterThan(area.y);
});

it.each([
  [40, 114],
  [52, 138],
])('矮窗口主栏高 %ipx、快捷条底边为 %ipx 时，114% 缩放仍露出新卡片标题', async (toolbarHeight, barBottom) => {
  const { records, doc, view, id } = dockFixture('left');
  records.nodes = [doc];
  view.viewport.zoom = 1.14;
  const store = new WorkspaceStore(records);
  initializeStore(store);
  let placement!: Placement;
  const focus = vi.fn();
  function Harness() {
    const docking = useDockingView(store.getCanvas(id)!, { current: null }, { current: null });
    placement = usePlacement(
      { ...docking, toolbarHeight, size: { width: 720, height: 270 } },
      focus,
      vi.fn(),
    );
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  vi.stubGlobal('window', { getSelection: () => null });
  try {
    placement.referenceQuestion([{ sourceId: doc.id, selection: { kind: 'rect', quote: '', pageIndex: 0 } }]);
    await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce());
    const canvas = store.getCanvas(id)!;
    const { zoom, y } = canvas.view.viewport;
    expect(zoom).toBe(1.14);
    expect(canvas.nodes[1]).toMatchObject({ width: 336, height: 260 });
    expect(canvas.nodes[1].y * zoom + y).toBeGreaterThan(barBottom);
  } finally {
    vi.unstubAllGlobals();
  }
});

function dockMenu(store: WorkspaceStore, id: string) {
  initializeStore(store);
  let changeDock!: DockingView['changeDock'];
  function Harness() {
    changeDock = useDockingView(store.getCanvas(id)!, { current: null }, { current: null }).changeDock;
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return changeDock;
}

it.each(['left', 'right'] as const)('从 %s 取消停靠时把文档放在冲突对话外侧，保留 64px', (side) => {
  const { records, doc, card, view, id } = dockFixture(side);
  const store = new WorkspaceStore(records);
  store.dock(id, doc.id);
  const after = store.getCanvas(id)!;
  expect(intersects(doc, card)).toBe(true);
  const at = undockPosition(after, doc.id, side)!;
  const gap = side === 'left' ? card.x - at.x - doc.width : at.x - card.x - card.width;
  expect(gap * view.viewport.zoom).toBeCloseTo(64);
  expect(at.y).toBe(doc.y);
  expect(intersects({ ...doc, ...at }, card)).toBe(false);
});

it('原位仅贴边时直接恢复，折叠和归档卡片不触发避让或新增历史', () => {
  const { records, doc, card, id } = dockFixture('left');
  card.x = doc.x + doc.width;
  records.nodes.push(
    { ...doc, id: 'collapsed', collapsed: true },
    { ...doc, id: 'archived', archivedAt: '2026-12-01' },
  );
  const store = new WorkspaceStore(records);
  dockMenu(store, id)(doc.id);
  const after = store.getCanvas(id)!;
  expect(after.view.dock.left).toBeUndefined();
  expect(undockPosition(after, doc.id, 'left')).toBeUndefined();
  expect(after.nodes[0]).toEqual(doc);
  expect(store.canUndo()).toBe(false);
});

it.each([130, 700])('按解除滚动绑定后的对话位置判定碰撞，原始纵坐标为 %i', (y) => {
  const { records, doc, card, id, view } = dockFixture('left');
  card.y = y;
  view.dockOffsets.left = -560;
  view.dockFollowPaused.left = true;
  view.dockBaselines[card.id] = 0;
  const store = new WorkspaceStore(records);
  const changeDock = dockMenu(store, id);
  changeDock(doc.id, 'left');
  expect(store.getCanvas(id)!.view.dockFollowPaused.left).toBe(true);
  const [displayed] = floatingRects(store.getCanvas(id)!);
  expect(displayed.y).toBe(y - 560);
  expect(intersects(doc, displayed)).toBe(!intersects(doc, card));
  changeDock(doc.id);
  const after = store.getCanvas(id)!;
  expect(after.view.dockOffsets.left).toBe(0);
  expect(intersects(after.nodes[0], card)).toBe(false);
  expect(after.nodes[1]).toEqual(card);
  expect(store.canUndo()).toBe(intersects(doc, card));
  if (store.canUndo()) {
    store.executeHistoryCommand('undo');
    expect(store.getCanvas(id)!.nodes[0]).toEqual(doc);
    expect(store.canUndo()).toBe(false);
  }
});

it('左右均有障碍时继续搜索，避开全部浮动节点', () => {
  const { records, doc, card, id } = dockFixture('left');
  records.nodes.push(
    { ...doc, id: 'west', x: card.x - doc.width - 50 },
    { ...doc, id: 'east', x: card.x + card.width + 50 },
  );
  const store = new WorkspaceStore(records);
  store.dock(id, doc.id);
  const after = store.getCanvas(id)!;
  const at = undockPosition(after, doc.id, 'left');
  expect(at).toBeDefined();
  for (const other of floatingRects(after, doc.id)) expect(intersects({ ...doc, ...at }, other)).toBe(false);
});

it('在剩余屏幕区域内只做必要平移，过大的目标优先露出左上角', () => {
  const viewport = { x: 10, y: -40, zoom: 2 };
  const area = { x: 200, y: 60, width: 800, height: 500 };
  const target = { x: 100, y: 60, width: 200, height: 200 };
  expect(revealInViewport(viewport, area, target)).toBe(viewport);
  expect(revealInViewport(viewport, area, { ...target, x: 50, y: 150 })).toEqual({
    x: 100,
    y: -140,
    zoom: 2,
  });
  expect(revealInViewport(viewport, area, { ...target, width: 600, height: 600 })).toEqual({
    x: 0,
    y: -60,
    zoom: 2,
  });
});

it('浮动时可容纳文档和直接引用就一并显示，空间不足时优先文档', () => {
  const { records, doc, card, id, view } = dockFixture();
  card.x = 560;
  const canvas = new WorkspaceStore(records).getCanvas(id)!;
  const area = { x: 0, y: 0, width: 1050, height: 800 };
  const both = undockRevealViewport(canvas, doc.id, area);
  expect(both.x + (card.x + card.width) * both.zoom).toBe(area.width);
  expect(both.x + doc.x * both.zoom).toBeGreaterThanOrEqual(0);
  expect(undockRevealViewport(canvas, doc.id, { ...area, width: 620 })).toEqual(view.viewport);
});

it.each(['left', 'right'] as const)('进入 %s 分屏只水平推开新遮挡的直接引用', (side) => {
  const { records, doc, card, id } = dockFixture();
  card.x = side === 'left' ? 120 : 600;
  const store = new WorkspaceStore(records);
  const before = store.getCanvas(id)!;
  dockMenu(store, id)(doc.id, side);
  const after = store.getCanvas(id)!;
  const size = { width: 1200, height: 800 };
  const viewport = after.view.viewport;
  const edge = side === 'left' ? card.x : card.x + card.width;
  expect(viewport.x + edge * viewport.zoom).toBe(side === 'left' ? 256 : 944);
  expect(viewport).toMatchObject({ y: before.view.viewport.y, zoom: before.view.viewport.zoom });
  expect(after.nodes).toEqual(before.nodes);
  expect(store.canUndo()).toBe(false);
  expect(dockRevealViewport(after, after, doc.id, side, size)).toBeUndefined();
});

it('未被盖住的引用、屏外引用和无关卡片均不触发轻推', () => {
  const { records, doc, card, id } = dockFixture();
  records.nodes.push({ ...doc, id: 'other' }, { ...card, id: 'offscreen', x: 80, y: 900 });
  const store = new WorkspaceStore(records);
  const before = store.getCanvas(id)!;
  store.dock(id, doc.id, 'left');
  expect(
    dockRevealViewport(before, store.getCanvas(id)!, doc.id, 'left', { width: 1200, height: 800 }),
  ).toBeUndefined();
});

it('阅读返回画布保留视口，切到分屏则移出被盖住的对话', () => {
  const { records, doc, card, id, view } = dockFixture();
  const store = new WorkspaceStore(records);
  initializeStore(store);
  enterReading(id, doc.id);
  leaveReading(id);
  expect(store.getCanvas(id)!.view.viewport).toEqual(view.viewport);
  enterReading(id, doc.id);
  leaveReading(id, 600, 800);
  const after = store.getCanvas(id)!;
  expect(after.view.viewport).toEqual({ ...view.viewport, x: 616 - card.x * view.viewport.zoom });
  expect(after.nodes).toEqual(records.nodes);
  expect(store.canUndo()).toBe(false);
});
