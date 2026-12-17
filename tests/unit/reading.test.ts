import { expect, it } from 'vitest';
import {
  applyReadingScroll,
  canonicalY,
  displayOffset,
  displayRect,
  dockLayout,
  panViewport,
  scrollBindings,
  SnapGesture,
  snapSideAt,
} from '../../src/core/docking';
import { WorkspaceStore } from '../../src/core/store';
import { readingWorkspace } from '../fixtures/reading';

const at = (top: number) => ({ top, left: 0 });
function fixture() {
  const records = readingWorkspace();
  const store = new WorkspaceStore(records);
  return { store, canvas: store.getCanvas(records.workspace.activeCanvasId)! };
}

it('increments F in world space, following only uniquely bound regions and retaining canonical coordinates', () => {
  const { canvas } = fixture();
  const bindings = scrollBindings(canvas);
  expect([...bindings.get('left-child')!]).toEqual(['left']);
  expect([...bindings.get('whole')!]).toEqual([]);
  expect([...bindings.get('joint-child')!].sort()).toEqual(['left', 'right']);
  const [, , branch] = canvas.nodes;
  branch.references[0].route = { x: 30, y: 200 };
  const initial = { ...canvas.view, viewport: { x: 0, y: 0, zoom: 2 } };
  const moved = applyReadingScroll(initial, new Map([['left', at(90)]]));
  expect(moved.dockOffsets.left).toBe(-45);
  expect(displayRect(branch, moved, bindings).y).toBe(branch.y - 45);
  expect(branch.y).toBe(130);
  expect(branch.references[0].route?.y).toBe(200);
  expect(displayOffset(moved, bindings, 'joint')).toBe(0);
  expect(displayOffset(moved, bindings, 'whole')).toBe(0);
});

it('文档滚动与相机平移独立，边界重复上报不累积偏移', () => {
  const { canvas } = fixture();
  const bindings = scrollBindings(canvas);
  const viewport = { x: 10, y: -100, zoom: 2 };
  const positions = new Map([
    ['left', at(0)],
    ['right', at(60)],
  ]);
  const next = applyReadingScroll({ ...canvas.view, viewport }, positions);
  expect(next.viewport).toBe(viewport);
  expect(next.dockOffsets).toEqual({ left: 0, right: -30 });
  expect(applyReadingScroll(next, positions)).toEqual(next);
  const panned = panViewport(next, { x: -40, y: 220 });
  expect(panned.viewport).toEqual({ x: -30, y: 120, zoom: 2 });
  expect(panned.nodes).toBe(next.nodes);
  expect(panned.dockOffsets).toBe(next.dockOffsets);
  for (const node of canvas.nodes.slice(2)) {
    const screenY = (view: typeof next) =>
      displayRect(node, view, bindings).y * view.viewport.zoom + view.viewport.y;
    expect(screenY(panned) - screenY(next)).toBe(220);
  }
  const back = applyReadingScroll(panned, new Map([['right', at(0)]]));
  expect(back.dockOffsets).toEqual({ left: 0, right: 0 });
  expect(back.viewport).toBe(panned.viewport);
});

it('缩放和暂停跟随保留已有偏移，恢复后只计算新增滚动量', () => {
  const { canvas } = fixture();
  const bindings = scrollBindings(canvas);
  const view = { ...canvas.view, viewport: { x: 0, y: 0, zoom: 2 } };
  const moved = applyReadingScroll(view, new Map([['left', at(100)]]));
  const paused = applyReadingScroll(
    { ...moved, viewport: { ...view.viewport, zoom: 0.5 }, dockFollowPaused: { left: true, right: false } },
    new Map([['left', at(120)]]),
  );
  expect(paused.nodes.left.scrollTop).toBe(120);
  expect(paused.dockOffsets.left).toBe(-50);
  const next = applyReadingScroll(
    { ...paused, dockFollowPaused: { left: false, right: false } },
    new Map([['left', at(125)]]),
  );
  expect(next.dockOffsets.left).toBe(-60);
  const y = canonicalY(120, next, displayOffset(next, bindings, 'left-branch'));
  expect(next.viewport.y + next.viewport.zoom * (y - 60)).toBe(120);
});

it('贴边按画布的客户端边界计算，包含上下边界和左右 28 像素', () => {
  const stage = { left: 56, right: 1100, top: 48, bottom: 800 };
  const side = (x: number, y: number) => snapSideAt({ x, y }, stage);
  expect(side(84, 48)).toBe('left');
  expect(side(1072, 800)).toBe('right');
  expect(side(85, 48)).toBeUndefined();
  expect(side(1071, 800)).toBeUndefined();
  expect(side(50, 400)).toBe('left');
  expect(side(1110, 400)).toBe('right');
  expect(side(56, 47)).toBeUndefined();
  expect(side(1100, 801)).toBeUndefined();
});

it('单拖超过 3 像素才贴边，取消仅抑制当前边缘，离开后恢复', () => {
  const stage = { left: 56, right: 1100, top: 48, bottom: 800 };
  const drag = new SnapGesture(fixture().canvas.nodes[0], { x: 80, y: 100 });
  const move = (x: number, y = 100) => drag.update({ x, y }, stage, 1);
  move(77);
  expect(drag.snapSide).toBeUndefined();
  move(76);
  expect(drag.snapSide).toBe('left');
  expect(drag.cancel()).toBe(true);
  expect(drag.cancel()).toBe(false);
  move(80);
  move(60);
  expect(drag.snapSide).toBeUndefined();
  move(90);
  move(60);
  expect(drag.snapSide).toBe('left');
  drag.cancel();
  move(1090);
  expect(drag.snapSide).toBe('right');
  move(1090, 801);
  expect(drag.snapSide).toBeUndefined();
});

it('拖出阈值按屏幕像素计算，幽灵框按缩放恢复浮窗大小并保留标题栏抓取位置', () => {
  const stage = { left: 56, right: 1100, top: 48, bottom: 800 };
  const node = fixture().canvas.nodes[0];
  const header = { left: 56, top: 48, width: 240 };
  const drag = new SnapGesture(node, { x: 116, y: 68 }, 'left', header);
  expect(drag.update({ x: 128, y: 68 }, stage, 2)).toBeUndefined();
  const ghost = drag.update({ x: 576, y: 268 }, stage, 2);
  expect(ghost?.rect).toEqual({ x: 300, y: 200, width: 880, height: 860 });
  expect(drag.snapSide).toBeUndefined();
  drag.update({ x: 1080, y: 100 }, stage, 2);
  expect(drag.snapSide).toBe('right');
  drag.update({ x: 80, y: 100 }, stage, 2);
  expect(drag.snapSide).toBe('left');
  expect(drag.cancel()).toBe(true);
  expect(drag.update({ x: 75, y: 100 }, stage, 2)).toBeDefined();
  expect(drag.snapSide).toBeUndefined();
});

it('标题栏两端抓取比例限制在 10% 至 90%', () => {
  const stage = { left: 0, right: 1000, top: 0, bottom: 800 };
  const header = { left: 0, top: 0, width: 240 };
  const ghostX = (x: number) =>
    new SnapGesture(fixture().canvas.nodes[0], { x, y: 15 }, 'left', header).update(
      { x: 500, y: 200 },
      stage,
      0.5,
    )?.rect.x;
  expect(ghostX(1)).toBe(478);
  expect(ghostX(239)).toBe(302);
});

it('records the current baseline when a node binds and clears offsets when a dock is released', () => {
  const { store, canvas } = fixture();
  const branch = canvas.nodes[2];
  store.view(canvas.id, (view) => applyReadingScroll(view, new Map([['left', at(80)]])));
  expect(store.getCanvas(canvas.id)?.view.dockOffsets.left).toBe(-80);
  store.canvas(canvas.id, (current) => ({
    ...current,
    nodes: [...current.nodes, { ...branch, id: 'new-bound', turns: [], references: branch.references }],
  }));
  let next = store.getCanvas(canvas.id)!;
  expect(next.view.dockBaselines['new-bound']).toBe(-80);
  expect(displayOffset(next.view, scrollBindings(next), 'new-bound')).toBe(0);
  store.dock(canvas.id, 'left');
  next = store.getCanvas(canvas.id)!;
  expect(displayOffset(next.view, scrollBindings(next), branch.id)).toBe(0);
  expect(next.view.dockOffsets.left).toBe(0);
});

it('replaces an occupied dock, retains its floating rectangle, and does not create undo history', () => {
  const { store, canvas } = fixture();
  expect(dockLayout(canvas, 1200, 900).insets).toEqual({ left: 240, right: 240, top: 0, bottom: 0 });
  store.dock(canvas.id, 'right', 'left');
  const next = store.getCanvas(canvas.id)!;
  expect(next.view.dock).toEqual({ left: 'right' });
  expect(next.nodes).toEqual(canvas.nodes);
  expect(store.canUndo()).toBe(false);
});
