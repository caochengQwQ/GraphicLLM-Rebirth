import { expect, it, vi } from 'vitest';
import { WorkspaceStore } from '../../src/core/store';
import { History } from '../../src/core/history';
import { createQuestion, deleteNodes } from '../../src/core/graph';
import { newTab } from '../../src/core/tabs';
import { emptyWorkspace, INTERRUPTED, makeNode, wholeSource } from '../../src/core/types';
import { copyNodes, pasteNodes } from '../../src/services/nodeClipboard';
import { validateRecords } from '../../src/services/workspaceRecords';
import { workspaceFixture } from '../fixtures/workspace';

it('applies field patches without reverting a concurrent run or later view state', () => {
  vi.useFakeTimers();
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const canvas = store.getCanvas(records.workspace.activeCanvasId)!;
  const [source, , target] = canvas.nodes;
  const run = store.beginRun(canvas.id, target.id, 'Second question', [])!;
  store.appendDelta(target.id, run.runId, 'First chunk');
  store.node(canvas.id, source.id, { x: 500 });
  store.view(canvas.id, (view) => ({ ...view, viewport: { x: 20, y: -27, zoom: 1.45 } }));
  store.executeHistoryCommand('undo');
  expect(store.get().document.nodesById[source.id].x).toBe(source.x);
  expect(store.get().runtime.runsByNodeId[target.id].streamingAnswer).toBe('First chunk');
  expect(store.get().document.nodesById[target.id].turns.at(-1)?.answer).toBe('');
  expect(store.getCanvas(canvas.id)?.view.viewport).toEqual({ x: 20, y: -27, zoom: 1.45 });
  vi.advanceTimersByTime(1000);
  expect(store.get().document.nodesById[target.id].turns.at(-1)?.answer).toBe('First chunk');
  store.appendDelta(target.id, run.runId, ' and the rest');
  store.finishRun(target.id, run.runId);
  store.executeHistoryCommand('redo');
  expect(store.get().document.nodesById[target.id].turns.at(-1)).toMatchObject({
    status: 'answered',
    answer: 'First chunk and the rest',
  });
  expect(store.get().document.nodesById[source.id].x).toBe(500);
  vi.useRealTimers();
});

it('prunes existence and reference edits from past and future when the first turn begins', () => {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const canvas = store.getCanvas(records.workspace.activeCanvasId)!;
  const source = canvas.nodes[0];
  const draft = createQuestion(canvas, [], { x: 200, y: 250 });
  store.canvas(canvas.id, (current) => ({ ...current, nodes: [...current.nodes, draft] }));
  store.node(canvas.id, draft.id, { x: 350 });
  store.node(canvas.id, draft.id, { references: [{ id: 'ref', ...wholeSource(source) }] });
  store.executeHistoryCommand('undo');
  expect(store.canRedo()).toBe(true);
  const run = store.beginRun(canvas.id, draft.id, 'First question', [])!;
  expect(store.canRedo()).toBe(false);
  store.finishRun(draft.id, run.runId);
  store.executeHistoryCommand('undo');
  expect(store.get().document.nodesById[draft.id].x).toBe(200);
  expect(store.get().document.nodesById[draft.id].turns).toHaveLength(1);
  expect(store.canUndo()).toBe(false);
});

it('protects already applied reference edits and preserves redo across no-ops, draft edits, and tabs', () => {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const canvas = store.getCanvas(records.workspace.activeCanvasId)!;
  const draft = createQuestion(canvas, [], { x: 200, y: 250 });
  store.canvas(canvas.id, (current) => ({ ...current, nodes: [...current.nodes, draft] }));
  store.node(canvas.id, draft.id, { references: [{ id: 'ref', ...wholeSource(canvas.nodes[0]) }] });
  const run = store.beginRun(canvas.id, draft.id, 'First question', [])!;
  store.finishRun(draft.id, run.runId);
  expect(store.canUndo()).toBe(false);
  store.node(canvas.id, draft.id, { x: 400 });
  store.executeHistoryCommand('undo');
  store.node(canvas.id, draft.id, { x: draft.x });
  store.draft(draft.id, 'native draft edit');
  expect(store.canRedo()).toBe(true);
  store.updateWorkspace(newTab);
  const next = store.get().document.workspace.activeCanvasId;
  store.canvas(next, (current) => ({ ...current, nodes: [makeNode('dialog', draft)] }));
  expect(store.canRedo()).toBe(false);
  store.executeHistoryCommand('undo');
  expect(store.getCanvas(next)?.nodes).toHaveLength(0);
  store.browseCanvas(canvas.id);
  expect(store.canRedo()).toBe(true);
  expect(store.get().draftsByNodeId[draft.id].text).toBe('native draft edit');
});

it('aborts a run before deleting its node and clears IDs that can no longer resolve', () => {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const canvas = store.getCanvas(records.workspace.activeCanvasId)!;
  const [source, via, target] = canvas.nodes;
  const run = store.beginRun(canvas.id, target.id, 'In progress', [])!;
  store.appendDelta(target.id, run.runId, 'Partial reply');
  store.interact({
    selectedNodeIds: [source.id, target.id],
    arrowState: { kind: 'placing', sources: [wholeSource(source)], viaIds: [via.id], to: source },
  });
  store.canvas(canvas.id, (value) => deleteNodes(value, [target.id, via.id]));
  expect(run.abortController.signal.aborted).toBe(true);
  expect(store.get().interaction.selectedNodeIds).toEqual([source.id]);
  expect(store.get().interaction.arrowState).toEqual({ kind: 'idle' });
  store.executeHistoryCommand('undo');
  expect(store.get().document.nodesById[target.id].turns.at(-1)).toMatchObject({
    status: 'error',
    error: INTERRUPTED,
    answer: 'Partial reply',
  });
});

it('caps the independent stack at 100 entries', () => {
  const history = new History();
  for (let index = 0; index < 110; index++) {
    history.record(
      'a',
      'move',
      [{ op: 'patch', table: 'nodes', id: 'node', fields: { x: index + 1 } }],
      [{ op: 'patch', table: 'nodes', id: 'node', fields: { x: index } }],
    );
  }
  expect(history.can('b', 'undo')).toBe(false);
  for (let i = 109; i >= 10; i--)
    expect(history.take('a', 'undo')).toEqual([
      { op: 'patch', table: 'nodes', id: 'node', fields: { x: i } },
    ]);
  expect(history.can('a', 'undo')).toBe(false);
});

it('removes a pending redo that deletes a dialog once it starts its first turn', () => {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const canvas = store.getCanvas(records.workspace.activeCanvasId)!;
  const draft = createQuestion(canvas, [], { x: 200, y: 250 });
  store.canvas(canvas.id, (current) => ({ ...current, nodes: [...current.nodes, draft] }));
  store.canvas(canvas.id, (current) => deleteNodes(current, [draft.id]));
  store.executeHistoryCommand('undo');
  expect(store.canRedo()).toBe(true);
  const run = store.beginRun(canvas.id, draft.id, 'Keep this dialog', [])!;
  store.finishRun(draft.id, run.runId);
  expect(store.canRedo()).toBe(false);
  expect(store.get().document.nodesById[draft.id].turns[0].question).toBe('Keep this dialog');
});

it('prunes stale redo delete entries on follow-up runs and retries so new turns cannot be lost', () => {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const canvas = store.getCanvas(records.workspace.activeCanvasId)!;
  const dialog = records.nodes[2];
  store.canvas(canvas.id, (current) => deleteNodes(current, [dialog.id]));
  store.executeHistoryCommand('undo');
  expect(store.canRedo()).toBe(true);
  const followUp = store.beginRun(canvas.id, dialog.id, 'Follow-up question', [])!;
  store.appendDelta(dialog.id, followUp.runId, 'Follow-up answer');
  store.finishRun(dialog.id, followUp.runId);
  expect(store.canRedo()).toBe(false);
  expect(store.get().document.nodesById[dialog.id].turns.at(-1)?.answer).toBe('Follow-up answer');

  const failing = store.beginRun(canvas.id, dialog.id, 'Retryable question', [])!;
  store.finishRun(dialog.id, failing.runId, 'network error');
  store.canvas(canvas.id, (current) => deleteNodes(current, [dialog.id]));
  store.executeHistoryCommand('undo');
  expect(store.canRedo()).toBe(true);
  const errorTurn = store.get().document.nodesById[dialog.id].turns.at(-1)!;
  const retry = store.beginRun(canvas.id, dialog.id, errorTurn.question, [], errorTurn)!;
  store.appendDelta(dialog.id, retry.runId, 'Recovered answer');
  store.finishRun(dialog.id, retry.runId);
  expect(store.canRedo()).toBe(false);
  expect(store.get().document.nodesById[dialog.id].turns.at(-1)?.answer).toBe('Recovered answer');
});

it('emits streamed deltas once per frame and flushes all text on completion', () => {
  const request = vi.fn<(_: FrameRequestCallback) => number>().mockReturnValue(17);
  const cancel = vi.fn();
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  try {
    const records = workspaceFixture();
    const store = new WorkspaceStore(records);
    const node = records.nodes[2];
    const run = store.beginRun(node.canvasId, node.id, 'Next question', [])!;
    const listener = vi.fn();
    store.subscribe(listener);
    store.appendDelta(node.id, run.runId, 'First');
    store.appendDelta(node.id, run.runId, ' second');
    expect(request).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
    request.mock.calls[0][0](0);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get().runtime.runsByNodeId[node.id].streamingAnswer).toBe('First second');
    store.appendDelta(node.id, run.runId, ' third');
    store.finishRun(node.id, run.runId);
    expect(cancel).toHaveBeenCalledWith(17);
    expect(store.get().document.nodesById[node.id].turns.at(-1)?.answer).toBe('First second third');
    expect(store.get().document.nodesById[node.id].turns[0]).toEqual(node.turns[0]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps the previous partial answer until a retry produces new text', () => {
  const records = workspaceFixture();
  const node = records.nodes[2];
  const store = new WorkspaceStore(records);
  const last = () => store.get().document.nodesById[node.id].turns.at(-1)!;
  const first = store.beginRun(node.canvasId, node.id, 'Question', [])!;
  store.appendDelta(node.id, first.runId, 'Partial answer');
  store.abortRun(node.id);
  expect(last()).toMatchObject({ status: 'error', answer: 'Partial answer' });

  const failed = store.beginRun(node.canvasId, node.id, 'Question', [], last())!;
  expect(last()).toMatchObject({ status: 'streaming', answer: 'Partial answer' });
  store.resetStreamingAnswer(node.id, failed.runId);
  store.finishRun(node.id, failed.runId, 'network error');
  expect(last()).toMatchObject({ status: 'error', answer: 'Partial answer' });

  const retried = store.beginRun(node.canvasId, node.id, 'Question', [], last())!;
  store.appendDelta(node.id, retried.runId, 'Full');
  store.finishRun(node.id, retried.runId);
  expect(last()).toMatchObject({ status: 'answered', answer: 'Full' });
});

it('never starts a retry over an answered turn', () => {
  const records = workspaceFixture();
  const node = records.nodes[2];
  const store = new WorkspaceStore(records);
  expect(store.beginRun(node.canvasId, node.id, 'Edited question', [], node.turns[0])).toBeUndefined();
  expect(store.get().document.nodesById[node.id].turns).toEqual(node.turns);
});

it('keeps gesture ink without reverting a later edit to a separate node', () => {
  const records = workspaceFixture();
  const store = new WorkspaceStore(records);
  const canvasId = records.workspace.activeCanvasId;
  const source = records.nodes[0];
  const ink = {
    id: 'shaft',
    canvasId,
    points: [{ x: 10, y: 100, pressure: 0.5 }],
    color: '#1C1F22',
    width: 3,
  };
  store.canvas(canvasId, (canvas) => ({ ...canvas, ink: [ink] }));
  const editId = store.canvas(canvasId, (canvas) => ({ ...canvas, ink: [] }))!;
  store.node(canvasId, source.id, { x: source.x + 40 });
  store.correctGesture(canvasId, editId);
  expect(store.getCanvas(canvasId)?.ink).toEqual([ink]);
  expect(store.get().document.nodesById[source.id].x).toBe(source.x + 40);
  expect(store.canCorrectGesture(canvasId, editId)).toBe(false);
  store.executeHistoryCommand('undo');
  expect(store.get().document.nodesById[source.id].x).toBe(source.x);
  store.executeHistoryCommand('undo');
  expect(store.getCanvas(canvasId)?.ink).toEqual([]);
});

it('回答引用的来源不会被撤销删除', () => {
  const store = new WorkspaceStore(emptyWorkspace());
  const canvasId = store.get().document.workspace.activeCanvasId;
  const source = makeNode('document', { x: 0, y: 0 });
  store.canvas(canvasId, (value) => ({ ...value, nodes: [source] }));
  store.node(canvasId, source.id, { x: 80 });
  const question = createQuestion(store.getCanvas(canvasId)!, [wholeSource(source)], { x: 500, y: 0 });
  store.canvas(canvasId, (value) => ({ ...value, nodes: [...value.nodes, question] }));
  const run = store.beginRun(canvasId, question.id, 'Why?', [])!;
  store.finishRun(question.id, run.runId);
  store.executeHistoryCommand('undo');
  expect(store.get().document.nodesById[source.id].x).toBe(0);
  store.executeHistoryCommand('undo');
  expect(store.get().document.nodesById[source.id]).toBeDefined();
  expect(store.canUndo()).toBe(false);
  expect(() => validateRecords(store.records())).not.toThrow();
});

it('来源移到其他画布后，重做不会恢复悬空的引用', () => {
  const store = new WorkspaceStore(emptyWorkspace());
  const first = store.get().document.workspace.activeCanvasId;
  const source = makeNode('document', { x: 0, y: 0 });
  store.canvas(first, (value) => ({ ...value, nodes: [source] }));
  const question = createQuestion(store.getCanvas(first)!, [wholeSource(source)], { x: 500, y: 0 });
  store.canvas(first, (value) => ({ ...value, nodes: [...value.nodes, question] }));
  store.executeHistoryCommand('undo');
  store.updateWorkspace(newTab);
  const second = store.get().document.workspace.activeCanvasId;
  const copied = copyNodes(store.getCanvas(first)!, [source.id]);
  const moved = pasteNodes(copied, store.getCanvas(second)!, { x: 0, y: 0 }, true, store.getCanvas(first)!);
  store.moveBetweenCanvases(moved.source!, moved.target);
  store.browseCanvas(first);
  store.executeHistoryCommand('redo');
  expect(store.getCanvas(first)?.nodes).toHaveLength(0);
  expect(store.canRedo()).toBe(false);
  expect(() => validateRecords(store.records())).not.toThrow();
});

it('跨画布移动后，撤销只还原这次移动；对象又被改过就不再整体撤销', () => {
  const setup = () => {
    const store = new WorkspaceStore(emptyWorkspace());
    const first = store.get().document.workspace.activeCanvasId;
    const stroke = (id: string, canvasId: string) => ({
      id,
      canvasId,
      points: [{ x: 0, y: 0, pressure: 0.5 }],
      color: '#000000',
      width: 3,
    });
    store.canvas(first, (value) => ({ ...value, ink: [stroke('moved', first)] }));
    store.updateWorkspace(newTab);
    const second = store.get().document.workspace.activeCanvasId;
    store.canvas(second, (value) => ({ ...value, ink: [stroke('existing', second)] }));
    const payload = copyNodes(store.getCanvas(first)!, [], ['moved']);
    const result = pasteNodes(
      payload,
      store.getCanvas(second)!,
      { x: 32, y: 32 },
      true,
      store.getCanvas(first)!,
    );
    store.moveBetweenCanvases(result.source!, result.target);
    const ink = () => [first, second].map((id) => store.getCanvas(id)?.ink.map((item) => item.id));
    return { store, first, second, ink };
  };
  const { store, first, second, ink } = setup();
  expect(ink()).toEqual([[], ['existing', 'moved']]);
  store.executeHistoryCommand('undo');
  expect(ink()).toEqual([['moved'], ['existing']]);
  expect(store.getCanvas(first)!.ink[0].points[0]).toMatchObject({ x: 0, y: 0 });
  store.executeHistoryCommand('redo');
  expect(ink()).toEqual([[], ['existing', 'moved']]);
  store.executeHistoryCommand('undo');
  // 回到原画布删除它之后，重做不能让它重新出现。
  store.browseCanvas(first);
  store.canvas(first, (value) => ({ ...value, ink: [] }));
  store.browseCanvas(second);
  store.executeHistoryCommand('redo');
  expect(ink()).toEqual([[], ['existing']]);

  const removed = setup();
  removed.store.deleteCanvas(removed.first);
  removed.store.executeHistoryCommand('undo');
  expect(removed.store.get().document.inkById.moved.canvasId).toBe(removed.second);
  expect(() => validateRecords(removed.store.records())).not.toThrow();
});
