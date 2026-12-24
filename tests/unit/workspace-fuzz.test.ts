import { afterEach, expect, it, vi } from 'vitest';
import { enterReading, leaveReading } from '../../src/components/reading/readingActions';
import {
  canCollapse,
  createQuestion,
  deleteNodes,
  editTurnContext,
  resolveArrow,
} from '../../src/core/graph';
import { initializeStore, store, WorkspaceStore } from '../../src/core/store';
import { closeTab, newTab, openTab, reopenTab } from '../../src/core/tabs';
import { emptyWorkspace, lastAnswered, makeNode, uid, wholeSource, type Turn } from '../../src/core/types';
import { copyNodes, pasteNodes, pasteOffset, type NodeClipboard } from '../../src/services/nodeClipboard';
import { validateRecords } from '../../src/services/workspaceRecords';

/** 操作名和两个随机数；随机数决定操作的对象和位置，因此同一序列总能重现。 */
type Step = [name: string, a: number, b: number];

const weights: Record<string, number> = {
  import: 2,
  ask: 3,
  empty: 1,
  send: 3,
  fail: 1,
  retry: 1,
  editTurn: 1,
  connect: 2,
  disconnect: 2,
  delete: 2,
  archive: 1,
  unarchive: 1,
  collapse: 1,
  copy: 1,
  cut: 2,
  paste: 2,
  undo: 4,
  redo: 3,
  newTab: 1,
  switchTab: 2,
  closeTab: 1,
  reopenTab: 1,
  deleteCanvas: 1,
  dock: 1,
  read: 1,
  leave: 1,
  ink: 2,
  move: 1,
};
const names = Object.entries(weights).flatMap(([name, weight]) => Array<string>(weight).fill(name));

function perform([name, a, b]: Step, clipboard: { value?: NodeClipboard }) {
  const canvasId = store.get().document.workspace.activeCanvasId;
  const canvas = store.getCanvas(canvasId)!;
  const at = { x: a % 3000, y: b % 3000 };
  const pick = <T>(items: T[], seed = a): T | undefined => items[seed % Math.max(1, items.length)];
  const live = canvas.nodes.filter((node) => !node.archivedAt && !node.collapsed);
  const dialogs = live.filter((node) => node.kind === 'dialog');
  const node = pick(live);
  const dialog = pick(dialogs);
  const source = pick(live.filter((item) => item.kind === 'document' || lastAnswered(item)));
  const add = (item: ReturnType<typeof makeNode>) =>
    store.canvas(canvasId, (value) => ({ ...value, nodes: [...value.nodes, item] }));
  const answer = (id: string, retry?: Turn, error?: string) => {
    const run = store.beginRun(canvasId, id, 'Question', [], retry);
    if (!run) return;
    store.appendDelta(id, run.runId, 'Answer');
    store.finishRun(id, run.runId, error);
  };
  switch (name) {
    case 'import':
      return add({ ...makeNode('document', at, 'Material'), content: 'Text', documentFormat: 'text' });
    case 'ask':
      return source && add(createQuestion(canvas, [wholeSource(source)], at));
    case 'empty':
      return add(createQuestion(canvas, [], at));
    case 'send':
      return dialog && answer(dialog.id);
    case 'fail':
      return dialog && answer(dialog.id, undefined, 'Failed');
    case 'retry': {
      const turn = dialog?.turns.find((item) => item.status === 'error');
      return dialog && turn && answer(dialog.id, turn);
    }
    case 'editTurn': {
      const turn = dialog?.turns.find((item) => item.status === 'answered');
      const context = dialog && turn && editTurnContext(dialog, turn.id);
      if (context)
        add({ ...createQuestion(canvas, context.sources, at), frozenInputs: context.frozenInputs });
      return;
    }
    case 'connect': {
      const target = pick(dialogs, b);
      if (!source || !target || source === target) return;
      const result = resolveArrow(canvas, [wholeSource(source)], at, target.id);
      if (result.kind === 'added') store.node(canvasId, target.id, { references: result.node.references });
      return;
    }
    case 'disconnect': {
      const linked = pick(dialogs.filter((item) => item.references.length));
      if (linked) store.node(canvasId, linked.id, { references: linked.references.slice(1) });
      return;
    }
    case 'delete':
      return node && store.canvas(canvasId, (value) => deleteNodes(value, [node.id]));
    case 'archive':
      return node && store.node(canvasId, node.id, { archivedAt: '2026-01-01T00:00:00.000Z' });
    case 'unarchive': {
      const archived = pick(canvas.nodes.filter((item) => item.archivedAt));
      return archived && store.node(canvasId, archived.id, { archivedAt: undefined });
    }
    case 'collapse':
      if (node && canCollapse(canvas, node.id)) store.node(canvasId, node.id, { collapsed: true });
      return;
    case 'copy':
    case 'cut': {
      if (!node) return;
      const nodeIds = [...new Set([node.id, ...(b % 2 ? [pick(live, b)!.id] : [])])];
      clipboard.value = copyNodes(canvas, nodeIds);
      const cutState = { clipboardId: clipboard.value.id, canvasId, nodeIds };
      return store.interact({ cutState: name === 'cut' ? cutState : undefined });
    }
    case 'paste': {
      const copied = clipboard.value;
      if (!copied) return;
      const moving = store.get().interaction.cutState?.clipboardId === copied.id;
      const origin = store.getCanvas(copied.sourceCanvasId);
      const result = pasteNodes(copied, canvas, pasteOffset(copied), moving, origin);
      if (result.source) store.moveBetweenCanvases(result.source, result.target);
      else store.canvas(canvasId, () => result.target);
      return store.interact({ cutState: undefined });
    }
    case 'undo':
    case 'redo':
      return store.executeHistoryCommand(name, 'canvas');
    case 'newTab':
      return store.updateWorkspace(newTab);
    case 'switchTab':
      return store.updateWorkspace((value) => openTab(value, pick(value.workspace.openCanvasIds)!));
    case 'closeTab':
      return store.updateWorkspace((value) => closeTab(value, canvasId));
    case 'reopenTab':
      return store.updateWorkspace(reopenTab);
    case 'deleteCanvas':
      return a % 4 ? undefined : store.deleteCanvas(canvasId);
    case 'dock':
      return node && store.dock(canvasId, node.id, b % 3 ? 'left' : undefined);
    case 'read':
      if (node?.kind === 'document') enterReading(canvasId, node.id);
      return;
    case 'leave':
      return leaveReading(canvasId);
    case 'ink': {
      const selection = { sourceId: node?.id ?? '', blockIndex: 0, charStart: 0, charEnd: 1 };
      const anchor =
        node && b % 3 ? { kind: 'text' as const, ...selection, offsetPx: { x: 0, y: 0 } } : undefined;
      const points = [{ x: 0, y: 0, pressure: 0.5 }];
      const stroke = { id: uid(), canvasId, points, color: '#000000', width: 3, ...(anchor && { anchor }) };
      return store.canvas(canvasId, (value) => ({ ...value, ink: [...value.ink, stroke] }));
    }
    case 'move':
      return node && store.node(canvasId, node.id, at);
    default:
      throw new Error(`Unknown step: ${name}`);
  }
}

/** 每一步之后都用打开工作区时的同一套校验，返回第一处失败。 */
function firstFailure(steps: Step[]) {
  initializeStore(new WorkspaceStore(emptyWorkspace()));
  const clipboard: { value?: NodeClipboard } = {};
  for (const [index, step] of steps.entries()) {
    try {
      perform(step, clipboard);
      validateRecords(structuredClone(store.records()));
    } catch (error) {
      return { index, message: (error as Error).message };
    }
  }
}

/** 逐个去掉不影响失败的步骤，让报告只剩最短的重现路径。 */
function shrink(steps: Step[], message: string) {
  let current = steps;
  for (let index = current.length - 1; index >= 0; index--) {
    const shorter = current.filter((_, item) => item !== index);
    if (firstFailure(shorter)?.message === message) current = shorter;
  }
  return current.map(([name]) => name).join(' → ');
}

afterEach(() => vi.useRealTimers());

it('随机组合操作后，工作区始终能重新打开', () => {
  vi.useFakeTimers();
  // 固定种子保证每次结果一致；深入排查时用 FUZZ_RUNS 增加轮数。
  let seed = 20261223;
  const random = () => (seed = (seed * 48271) % 2147483647);
  const runs = Number(process.env.FUZZ_RUNS ?? 2000);
  const covered = new Set<string>();
  for (let run = 0; run < runs; run++) {
    const steps = Array.from({ length: 30 }, (): Step => [
      names[random() % names.length],
      random(),
      random(),
    ]);
    steps.forEach(([name]) => covered.add(name));
    const failure = firstFailure(steps);
    if (failure)
      expect.fail(`${failure.message}\n${shrink(steps.slice(0, failure.index + 1), failure.message)}`);
  }
  expect(covered.size).toBe(Object.keys(weights).length);
}, 120_000);
