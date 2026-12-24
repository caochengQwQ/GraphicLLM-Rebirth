import { uid, type GraphNode, type HistoryEntry, type InkStroke, type PatchOp } from './types';

type Stack = { past: HistoryEntry[]; future: HistoryEntry[] };
export type HistoryCommand = 'undo' | 'redo';

export class History {
  private stacks = new Map<string, Stack>();

  private stack(canvasId: string): Stack {
    const existing = this.stacks.get(canvasId);
    if (existing) return existing;
    const stack: Stack = { past: [], future: [] };
    this.stacks.set(canvasId, stack);
    return stack;
  }

  record(
    canvasId: string,
    label: string,
    forward: PatchOp[],
    inverse: PatchOp[],
    mergeWith?: string,
    linkedCanvasId?: string,
  ) {
    if (!forward.length) return;
    const stack = this.stack(canvasId);
    const previous = stack.past.at(-1);
    if (previous && previous.id === mergeWith) {
      previous.forward.push(...forward);
      previous.inverse.unshift(...inverse);
    } else {
      stack.past = [
        ...stack.past.slice(-99),
        { id: uid(), canvasId, label, forward, inverse, linkedCanvasId },
      ];
    }
    stack.future = [];
    return stack.past.at(-1)?.id;
  }

  latest(canvasId: string) {
    return this.stacks.get(canvasId)?.past.at(-1)?.id;
  }

  private correctionIndex(canvasId: string, editId: string) {
    const past = this.stacks.get(canvasId)?.past;
    const index = past?.findIndex(({ id }) => id === editId) ?? -1;
    if (!past || index < 0) return -1;
    const affected = new Set(past[index].forward.map(({ table, id }) => JSON.stringify([table, id])));
    const changed = past
      .slice(index + 1)
      .some((entry) => entry.forward.some(({ table, id }) => affected.has(JSON.stringify([table, id]))));
    return changed ? -1 : index;
  }

  canCorrect(canvasId: string, editId: string) {
    return this.correctionIndex(canvasId, editId) >= 0;
  }

  correct(canvasId: string, editId: string, applicable: (ops: PatchOp[]) => boolean): PatchOp[] {
    const index = this.correctionIndex(canvasId, editId);
    const stack = this.stack(canvasId);
    if (index < 0 || !applicable(stack.past[index].inverse)) return [];
    const [entry] = stack.past.splice(index, 1);
    stack.future = [];
    return entry.inverse;
  }

  can(canvasId: string, command: HistoryCommand, readingId?: string) {
    const entry = this.stacks.get(canvasId)?.[command === 'undo' ? 'past' : 'future'].at(-1);
    if (!entry || !readingId) return Boolean(entry);
    if (entry.linkedCanvasId) return false;
    // 阅读工具栏只处理本页文档的增删笔迹，不跨过其他编辑或改变历史次序。
    return [...entry.forward, ...entry.inverse].every(
      (op) =>
        op.table === 'ink' &&
        (op.op === 'delete' ||
          (op.op === 'put' && 'anchor' in op.value && op.value.anchor?.sourceId === readingId)),
    );
  }

  /** 取出一步编辑；已不能安全应用的编辑会被丢弃，并返回空数组。 */
  take(
    canvasId: string,
    command: HistoryCommand,
    applicable: (ops: PatchOp[], entry: HistoryEntry) => boolean = () => true,
  ): PatchOp[] {
    const stack = this.stack(canvasId);
    const entry = (command === 'undo' ? stack.past : stack.future).pop();
    if (!entry) return [];
    const ops = command === 'undo' ? entry.inverse : entry.forward;
    if (!applicable(ops, entry)) {
      // 后续重做都建立在这一步之上，不能单独保留。
      if (command === 'redo') stack.future = [];
      return [];
    }
    (command === 'undo' ? stack.future : stack.past).push(entry);
    return ops;
  }

  protectFirstTurn(canvasId: string, nodeId: string) {
    this.prune(
      canvasId,
      (op) => op.table === 'nodes' && op.id === nodeId && (op.op !== 'patch' || 'references' in op.fields),
    );
  }

  clear(canvasId: string) {
    this.stacks.delete(canvasId);
  }

  prune(canvasId: string, affected: (op: PatchOp) => boolean) {
    const stack = this.stacks.get(canvasId);
    if (!stack) return;
    const keep = (entry: HistoryEntry) => ![...entry.forward, ...entry.inverse].some(affected);
    stack.past = stack.past.filter(keep);
    stack.future = stack.future.filter(keep);
  }
}

export function entityPatches<T extends GraphNode | InkStroke>(
  table: 'nodes' | 'ink',
  before: T[],
  after: T[],
  fields: (a: T, b: T) => [Record<string, unknown>, Record<string, unknown>],
) {
  const previous = new Map(before.map((item) => [item.id, item]));
  const next = new Set(after.map((item) => item.id));
  const forward: PatchOp[] = [];
  const inverse: PatchOp[] = [];
  const put = (value: T): PatchOp => ({ op: 'put', table, id: value.id, value });
  for (const item of before) {
    if (next.has(item.id)) continue;
    forward.push({ op: 'delete', table, id: item.id });
    inverse.push(put(item));
  }
  for (const item of after) {
    const old = previous.get(item.id);
    if (!old) {
      forward.push(put(item));
      inverse.push({ op: 'delete', table, id: item.id });
    } else if (old !== item) {
      const [changed, original] = fields(old, item);
      if (!Object.keys(changed).length) continue;
      forward.push({ op: 'patch', table, id: item.id, fields: changed });
      inverse.push({ op: 'patch', table, id: item.id, fields: original });
    }
  }
  return { forward, inverse };
}

export function changedFields<T extends object>(
  before: T,
  after: T,
  keys = [...new Set([...Object.keys(before), ...Object.keys(after)])] as (keyof T)[],
): [Record<string, unknown>, Record<string, unknown>] {
  const fields: Record<string, unknown> = {};
  const original: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.is(before[key], after[key])) continue;
    fields[String(key)] = after[key];
    original[String(key)] = before[key];
  }
  return [fields, original];
}
