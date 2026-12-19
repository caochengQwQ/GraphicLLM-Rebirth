import { expect, it } from 'vitest';
import {
  enterReading,
  leaveReading,
  readingActions,
  updateReading,
} from '../../src/components/reading/readingActions';
import { intersects } from '../../src/core/geometry';
import { initializeStore, WorkspaceStore, type StoreWrite } from '../../src/core/store';
import type { InputSource } from '../../src/core/types';
import { validateRecords } from '../../src/services/workspaceRecords';
import { readingWorkspace } from '../fixtures/reading';

function session(readOnly = false) {
  const records = readingWorkspace();
  const [doc] = records.nodes;
  const writes: StoreWrite[] = [];
  const store = new WorkspaceStore(records, readOnly, (batch) => writes.push(...batch));
  initializeStore(store);
  const id = doc.canvasId;
  enterReading(id, doc.id);
  const canvas = () => store.getCanvas(id)!;
  const view = () => canvas().view.reading!;
  const actions = () => readingActions(canvas(), doc, view());
  const source: InputSource = {
    sourceId: doc.id,
    selection: { kind: 'text', quote: doc.content.slice(0, 10), startOffset: 0, endOffset: 10 },
  };
  return { store, writes, id, doc, canvas, view, actions, source };
}

it('重新进入阅读时恢复浮窗方向，其他文档仍默认靠右', () => {
  const { id, doc, view, store } = session();
  updateReading(id, { popoverSide: 'left' });
  validateRecords(store.records());
  leaveReading(id);
  enterReading(id, 'right');
  expect(view().popoverSide).toBe('right');
  leaveReading(id);
  enterReading(id, doc.id);
  expect(view().popoverSide).toBe('left');
});

it('阅读中的固定、拖动和切换对话只改变视图，取消固定清除位置', () => {
  const { store, actions, view } = session();
  actions().toggle('whole');
  actions().pin('whole', { x: 30, y: 60 });
  actions().toggle('left-branch');
  expect(view().open).toEqual(['whole', 'left-branch']);
  actions().pin('left-branch');
  expect(view().pins).toEqual({ whole: 0, 'left-branch': 1 });
  actions().toggle('whole');
  actions().toggle('whole');
  expect(view().free.whole).toEqual({ x: 30, y: 60 });
  actions().pin('whole');
  expect(view().free).toEqual({});
  actions().pin('left-branch');
  expect(view().open).toEqual(['left-branch']);
  expect(store.canUndo()).toBe(false);
  validateRecords(store.records());
});

it('选区写入文档右侧，关闭空对话保留其他历史，分屏清除阅读状态', () => {
  const { id, store, canvas, doc, actions, source, view } = session();
  store.node(id, doc.id, { title: '新标题' });
  const first = actions().ask(source, 0.5);
  const createdFirst = store.get().document.nodesById[first];
  expect(createdFirst).toMatchObject({ width: 360, height: 260 });
  expect(createdFirst.x).toBeGreaterThanOrEqual(doc.x + doc.width + 80);
  expect(createdFirst.references).toMatchObject([source]);
  for (const other of canvas().nodes) {
    if (other.id !== first && !other.archivedAt && !other.collapsed)
      expect(intersects(createdFirst, other)).toBe(false);
  }
  expect(view().open).toEqual([first]);
  actions().toggle('whole');
  expect(store.get().document.nodesById[first]).toBeUndefined();
  const second = actions().ask(source, 0.2);
  actions().pin(second);
  leaveReading(id, 560);
  expect(canvas().view.reading).toBeUndefined();
  expect(canvas().view.dock.left).toBe(doc.id);
  expect(canvas().view.dockSize.left).toBe(560);
  expect(store.get().document.nodesById[second]).toBeUndefined();
  store.executeHistoryCommand('undo');
  expect(store.get().document.nodesById[doc.id].title).toBe(doc.title);
  expect(store.canUndo()).toBe(false);
  validateRecords(store.records());
});

it('只读会话可阅读和打开对话，视图变化不落盘', () => {
  const { id, writes, view, actions } = session(true);
  updateReading(id, { fit: false, zoom: 1.1, scrollTop: 140 });
  actions().toggle('whole');
  expect(view()).toMatchObject({ open: ['whole'], scrollTop: 140, zoom: 1.1 });
  leaveReading(id);
  expect(view()).toBeUndefined();
  expect(writes).toEqual([]);
});

it('有草稿或已发送的阅读对话收起后保留，连续提问不重叠且切回阅读保留固定图钉', () => {
  const { id, store, actions, source, view } = session();
  const first = actions().ask(source, 0.2);
  store.draft(first, '保留草稿');
  const second = actions().ask(source, 0.22);
  store.draft(second, '首轮问题');
  const firstNode = store.get().document.nodesById[first];
  const secondNode = store.get().document.nodesById[second];
  expect(intersects(firstNode, secondNode)).toBe(false);
  actions().pin(first, { x: 40, y: 80 });
  const run = store.beginRun(id, second, '首轮问题', [])!;
  store.finishRun(second, run.runId);
  leaveReading(id);
  expect(store.get().draftsByNodeId[first].text).toBe('保留草稿');
  expect(store.get().document.nodesById[second].turns[0].question).toBe('首轮问题');
  enterReading(id, store.getCanvas(id)!.nodes[0].id);
  expect(view().pins).toEqual({ [first]: 0 });
  expect(view().free).toEqual({ [first]: { x: 40, y: 80 } });
  validateRecords(store.records());
});
