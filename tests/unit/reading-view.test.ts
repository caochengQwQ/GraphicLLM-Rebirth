import { expect, it } from 'vitest';
import { dockLayout } from '../../src/core/docking';
import { createQuestion } from '../../src/core/graph';
import {
  allocatePinColor,
  clampReadingZoom,
  computeFitZoom,
  defaultReadingView,
  groupReadingTags,
  isHorizontalLocked,
  nearestPinnedAnchor,
  partitionEdgeCapsules,
  pinColorToken,
  placeReadingPopover,
  readingDialogsForDocument,
  READING_POPOVER_WIDTH,
} from '../../src/core/reading';
import { cleanView, WorkspaceStore, type StoreWrite } from '../../src/core/store';
import { makeCanvas, wholeSource } from '../../src/core/types';
import { validateRecords } from '../../src/services/workspaceRecords';
import { readingWorkspace } from '../fixtures/reading';

it('阅读视图默认适应宽度，各文档的悬浮窗状态相互独立', () => {
  const reading = defaultReadingView('left');
  expect(reading).toEqual({
    nodeId: 'left',
    popoverSide: 'right',
    zoom: 1,
    fit: true,
    scrollTop: 0,
    pins: {},
    open: [],
    free: {},
  });
  reading.open.push('whole');
  expect(defaultReadingView('right').open).toEqual([]);
});

it('适应宽度扣除纸面留白，手动缩放允许更大的放大倍数', () => {
  expect(computeFitZoom(320)).toBe(0.5);
  expect(computeFitZoom(752)).toBe(1);
  expect(computeFitZoom(1400)).toBe(1.25);
  expect(clampReadingZoom(0.2)).toBe(0.5);
  expect(clampReadingZoom(1.8)).toBe(1.8);
  expect(clampReadingZoom(3)).toBe(2.4);
  expect(isHorizontalLocked(320, 0.5, true)).toBe(true);
  expect(isHorizontalLocked(752, 1, false)).toBe(true);
  expect(isHorizontalLocked(751, 1, false)).toBe(false);
});

it('固定时复用原色，优先回收最小空位，六色用完后从首色复用', () => {
  const pins = { a: 2, b: 0, c: 1, d: 5, e: 4, f: 3 };
  expect(allocatePinColor({}, 'a')).toBe(0);
  expect(allocatePinColor(pins, 'd')).toBe(5);
  expect(allocatePinColor(pins, 'g')).toBe(0);
  expect(allocatePinColor({ a: 2, b: 0, d: 5 }, 'g')).toBe(1);
  expect(pinColorToken(0)).toEqual({ stroke: 'var(--ref-1)', bg: 'var(--ref-1-bg)' });
  expect(pinColorToken(5)).toEqual({ stroke: 'var(--ref-6)', bg: 'var(--ref-6-bg)' });
});

const anchor = (anchorY: number, colorIndex = 0) => ({ dialogId: String(anchorY), anchorY, colorIndex });

it('按组首锚点合并标签，间距等于阈值时另起一组，保留输入顺序', () => {
  const items = [anchor(40), anchor(10), anchor(39)];
  expect(groupReadingTags(items)).toEqual([
    { y: 10, items: [anchor(10), anchor(39)] },
    { y: 40, items: [anchor(40)] },
  ]);
  expect(items[0].anchorY).toBe(40);
  expect(groupReadingTags(items, 31)).toHaveLength(1);
  expect(groupReadingTags([])).toEqual([]);
});

it('视口两端的锚点仍可见，边缘胶囊保留颜色并能跳回对应方向最近的原文', () => {
  const pinned = [anchor(30, 3), anchor(21, 1), anchor(10), anchor(9, 5), anchor(20), anchor(2)];
  expect(partitionEdgeCapsules(pinned, 10, 20)).toEqual({
    above: [anchor(9, 5), anchor(2)],
    visible: [anchor(10), anchor(20)],
    below: [anchor(30, 3), anchor(21, 1)],
  });
  expect(nearestPinnedAnchor(pinned, 'above', 10, 20)).toEqual(anchor(9, 5));
  expect(nearestPinnedAnchor(pinned, 'below', 10, 20)).toEqual(anchor(21, 1));
  expect(nearestPinnedAnchor(pinned, 'above', 2, 30)).toBeUndefined();
  expect(nearestPinnedAnchor(pinned, 'below', 2, 30)).toBeUndefined();
});

const popoverInput = {
  tagRect: { left: 510, right: 538, top: 160 },
  viewport: { width: 900, height: 600, topInset: 50 },
  popoverSize: { width: READING_POPOVER_WIDTH, height: 240 },
};

it.each([
  [1800, 475, 1350, 110],
  [1440, 295, 1088, 12],
  [1280, 215, 928, 12],
  [760, 36, 408, 12],
  [364, 23, 12, 12],
])('视口宽 %i 时浮窗默认靠右，左右空间不足时贴同侧边界', (width, gutter, rightX, leftX) => {
  const input = { ...popoverInput, viewport: { ...popoverInput.viewport, width } };
  const tagAt = (x: number) => ({ left: x - 15, right: x + 15, top: 160 });
  const right = { ...input, tagRect: tagAt(width - gutter) };
  expect(placeReadingPopover(right)).toEqual({ x: rightX, y: 150 });
  expect(placeReadingPopover({ ...right, side: 'right' }).x).toBe(rightX);
  expect(placeReadingPopover({ ...input, tagRect: tagAt(gutter), side: 'left' }).x).toBe(leftX);
});

it('右侧只差一像素时仍靠右，顶部避开工具栏', () => {
  expect(placeReadingPopover(popoverInput).x).toBe(548);
  expect(placeReadingPopover({ ...popoverInput, tagRect: { left: 511, right: 539, top: 20 } })).toEqual({
    x: 548,
    y: 58,
  });
});

it('普通胶囊从视口顶部逐像素移到底部时，贴边浮窗不回跳也不突然下移', () => {
  const yAt = (top: number) =>
    placeReadingPopover({ ...popoverInput, tagRect: { left: 730, right: 760, top, height: 30 } }).y;
  let previous = yAt(0);
  for (let top = 1; top <= popoverInput.viewport.height; top++) {
    const y = yAt(top);
    expect(y, `胶囊顶部为 ${top}px`).toBeGreaterThanOrEqual(previous);
    expect(y - previous).toBeLessThanOrEqual(1);
    previous = y;
  }
  expect(yAt(160)).toBe(198);
  expect(previous).toBe(314);
});

it.each(['left', 'right'] as const)('正文与上下边缘书签交接时，%s 侧浮窗上沿保持连续', (side) => {
  const left = side === 'left' ? 20 : 730;
  const at = (top: number, edge?: 'above' | 'below') =>
    placeReadingPopover({
      ...popoverInput,
      tagRect: { left, right: left + 30, top, height: 30 },
      popoverSize: { width: READING_POPOVER_WIDTH, height: edge ? 272 : 240 },
      jumpButtonHeight: 32,
      side,
      edge,
    }).y;
  expect(at(35)).toBe(at(58, 'above'));
  expect(at(585)).toBe(at(562, 'below'));
  expect(at(160)).toBe(198);
});

it('贴边浮窗在顶部胶囊下方、底部胶囊上方，宽屏和手动位置不受影响', () => {
  const input = {
    ...popoverInput,
    tagRect: { left: 730, right: 760, top: 58, height: 30 },
  };
  expect(placeReadingPopover({ ...input, edge: 'above' })).toEqual({ x: 548, y: 96 });
  expect(placeReadingPopover({ ...input, free: { x: 548, y: 65 } })).toEqual({ x: 548, y: 65 });
  const bottom = { left: 100, right: 186, top: 562, height: 30 };
  expect(placeReadingPopover({ ...input, tagRect: bottom, side: 'left', edge: 'below' })).toEqual({
    x: 12,
    y: 314,
  });
  const wide = { ...input, viewport: { ...input.viewport, width: 1200 } };
  expect(placeReadingPopover({ ...wide, edge: 'above' })).toEqual({ x: 770, y: 58 });
});

it('同组浮窗从选定侧向内错开，底部浮窗向上错开', () => {
  const right = { ...popoverInput, tagRect: { left: 730, right: 760, top: 580 }, edge: 'below' } as const;
  expect(placeReadingPopover(right)).toEqual({ x: 548, y: 360 });
  expect(placeReadingPopover({ ...right, offsetIndex: 1 })).toEqual({ x: 524, y: 328 });
  const left = { ...popoverInput, tagRect: { left: 140, right: 170, top: 160 }, side: 'left' } as const;
  expect(placeReadingPopover(left)).toEqual({ x: 12, y: 150 });
  expect(placeReadingPopover({ ...left, offsetIndex: 2 })).toEqual({ x: 60, y: 214 });
});

it.each(['left', 'right'] as const)('浮窗选择 %s 时仍保留手动位置，仅限制在视口内', (side) => {
  const input = { ...popoverInput, side, offsetIndex: 2 };
  expect(placeReadingPopover({ ...input, free: { x: 75, y: 230 } })).toEqual({ x: 75, y: 230 });
  expect(placeReadingPopover({ ...input, free: { x: -10, y: 0 } })).toEqual({ x: 12, y: 58 });
  expect(placeReadingPopover({ ...input, free: { x: 800, y: 550 } })).toEqual({ x: 548, y: 360 });
});

it('只取同画布未归档对话中第一条匹配文档的引用', () => {
  const { nodes } = readingWorkspace();
  const [, , branch, other, , , , whole] = nodes;
  const reference = branch.references[0];
  branch.references = [other.references[0], reference, whole.references[0]];
  nodes.push({ ...branch, id: 'foreign', canvasId: 'elsewhere' });
  whole.archivedAt = whole.createdAt;
  expect(readingDialogsForDocument(nodes, 'left')).toEqual([{ dialog: branch, reference }]);
  expect(readingDialogsForDocument(nodes, 'missing')).toEqual([]);
});

function readingRecords() {
  const records = readingWorkspace();
  records.viewStates[0].reading = {
    ...defaultReadingView('left'),
    pins: { whole: 0, 'left-branch': 5 },
    open: ['whole', 'left-branch'],
    free: { whole: { x: 12, y: 95 } },
  };
  return records;
}

it('旧视图和包含阅读状态的视图均通过记录校验', () => {
  const records = readingWorkspace();
  expect(validateRecords(records)).toBe(records);
  const current = readingRecords();
  expect(validateRecords(current)).toBe(current);
  current.viewStates[0].reading!.popoverSide = 'left';
  expect(validateRecords(current)).toBe(current);
  delete current.viewStates[0].reading!.popoverSide;
  expect(validateRecords(current)).toBe(current);
  for (const zoom of [0.5, 2.4]) {
    current.viewStates[0].reading = { ...defaultReadingView('left'), zoom, fit: false, scrollTop: 32.5 };
    expect(validateRecords(current)).toBe(current);
  }
});

it.each([
  ['多余字段', { extra: true }],
  ['无效浮窗方向', { popoverSide: 'auto' }],
  ['不存在的文档', { nodeId: 'missing' }],
  ['对话充当文档', { nodeId: 'whole' }],
  ['缩放过小', { zoom: 0.49 }],
  ['缩放过大', { zoom: 2.41 }],
  ['无效缩放', { zoom: NaN }],
  ['非布尔开关', { fit: 1 }],
  ['负滚动位置', { scrollTop: -1 }],
  ['无限滚动位置', { scrollTop: Infinity }],
  ['缺少固定记录', { pins: undefined }],
  ['固定记录为数组', { pins: [] }],
  ['固定记录键非法', { pins: { constructor: 0 } }],
  ['负颜色序号', { pins: { whole: -1 } }],
  ['颜色序号越界', { pins: { whole: 6 } }],
  ['颜色序号为小数', { pins: { whole: 0.5 } }],
  ['打开列表不是数组', { open: 'whole' }],
  ['打开列表包含非法键', { open: [''] }],
  ['重复打开', { open: ['whole', 'whole'] }],
  ['位置记录为数组', { free: [] }],
  ['位置记录键非法', { free: { toString: { x: 1, y: 2 } } }],
  ['坐标不完整', { free: { whole: { x: 1 } } }],
  ['坐标非有限数', { free: { whole: { x: 1, y: Infinity } } }],
] as const)('拒绝非法阅读记录（%s）', (_, fields) => {
  const records = readingRecords();
  Object.assign(records.viewStates[0].reading!, fields);
  expect(() => validateRecords(records)).toThrow();
});

it('拒绝跨画布阅读，即使文档在原画布中存在', () => {
  const records = readingRecords();
  const other = makeCanvas(records.workspace.id);
  records.canvases.push(other);
  records.viewStates[0].canvasId = other.id;
  expect(() => validateRecords(records)).toThrow();
});

it('文档删除、跨画布、类型错误或已归档时退出阅读', () => {
  const records = readingRecords();
  const view = records.viewStates[0];
  const [doc] = records.nodes;
  expect(cleanView(view, {}).reading).toBeUndefined();
  for (const patch of [{ canvasId: 'other' }, { kind: 'dialog' }, { archivedAt: doc.createdAt }] as const) {
    expect(cleanView(view, { left: { ...doc, ...patch } }).reading).toBeUndefined();
  }
});

it('清理无效对话时保留有效对话的固定颜色、打开状态与拖动位置', () => {
  const records = readingRecords();
  const [doc, , branch] = records.nodes;
  const view = records.viewStates[0];
  const valid = {
    ...defaultReadingView('left'),
    pins: { whole: 0 },
    open: ['whole'],
    free: view.reading!.free,
  };
  const nodes = Object.fromEntries(records.nodes.map((node) => [node.id, node]));
  delete nodes[branch.id];
  expect(cleanView(view, nodes).reading).toEqual(valid);
  nodes[branch.id] = { ...branch, canvasId: 'other' };
  expect(cleanView(view, nodes).reading).toEqual(valid);
  nodes[branch.id] = doc;
  expect(cleanView(view, nodes).reading).toEqual(valid);
  const store = new WorkspaceStore(records);
  store.node(doc.canvasId, branch.id, { archivedAt: doc.createdAt });
  expect(store.getCanvas(doc.canvasId)?.view.reading).toEqual(valid);
  store.node(doc.canvasId, doc.id, { archivedAt: doc.createdAt });
  expect(store.getCanvas(doc.canvasId)?.view.reading).toBeUndefined();
});

it('丢弃空对话同时清理阅读状态、持久化记录和该节点的撤销与重做历史', () => {
  const records = readingWorkspace();
  const writes: StoreWrite[] = [];
  const store = new WorkspaceStore(records, false, (batch) => writes.push(...batch));
  const canvas = store.getCanvas(records.workspace.activeCanvasId)!;
  const draft = createQuestion(canvas, [wholeSource(canvas.nodes[0])], { x: 700, y: 80 });
  const id = draft.id;
  store.canvas(canvas.id, (current) => ({ ...current, nodes: [...current.nodes, draft] }));
  store.node(canvas.id, id, { x: 800 });
  store.executeHistoryCommand('undo');
  expect(store.canUndo()).toBe(true);
  expect(store.canRedo()).toBe(true);
  store.view(canvas.id, (view) => ({
    ...view,
    reading: {
      ...defaultReadingView('left'),
      open: [id],
      pins: { [id]: 2 },
      free: { [id]: { x: 12, y: 80 } },
    },
  }));
  writes.length = 0;
  store.discardNode(canvas.id, id);
  expect(store.get().document.nodesById[id]).toBeUndefined();
  expect(store.getCanvas(canvas.id)?.view.reading).toEqual(defaultReadingView('left'));
  expect(writes).toContainEqual({ table: 'nodes', id, value: undefined });
  expect(writes).toContainEqual({
    table: 'view_state',
    id: canvas.id,
    value: store.getCanvas(canvas.id)?.view,
  });
  expect(store.canUndo()).toBe(false);
  expect(store.canRedo()).toBe(false);
});

it('只读、画布不匹配或节点不存在时忽略丢弃请求', () => {
  const records = readingWorkspace();
  const store = new WorkspaceStore(records, true);
  const id = records.workspace.activeCanvasId;
  store.discardNode(id, 'whole');
  store.setReadOnly(false);
  store.discardNode('other', 'whole');
  store.discardNode(id, 'missing');
  expect(store.getCanvas(id)?.nodes).toEqual(records.nodes);
});

it('停靠允许占用半屏，最大宽度为画布的七成', () => {
  const records = readingWorkspace();
  const view = records.viewStates[0];
  view.dock = { left: 'left' };
  const canvas = new WorkspaceStore(records).getCanvas(view.canvasId)!;
  canvas.view.dockSize.left = 500;
  expect(dockLayout(canvas, 1000, 800).insets.left).toBe(500);
  canvas.view.dockSize.left = 850;
  expect(dockLayout(canvas, 1000, 800).rects.get('left')?.width).toBe(700);
});
