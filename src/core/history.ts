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

  record(canvasId: string, label: string, forward: PatchOp[], inverse: PatchOp[]) {
    if (!forward.length) return;
    const stack = this.stack(canvasId);
    stack.past = [...stack.past.slice(-99), { id: uid(), canvasId, label, forward, inverse }];
    stack.future = [];
  }

  can(canvasId: string, command: HistoryCommand) {
    const stack = this.stacks.get(canvasId);
    return Boolean(stack?.[command === 'undo' ? 'past' : 'future'].length);
  }

  take(canvasId: string, command: HistoryCommand): PatchOp[] {
    const { past, future } = this.stack(canvasId);
    const entry = (command === 'undo' ? past : future).pop();
    if (!entry) return [];
    (command === 'undo' ? future : past).push(entry);
    return command === 'undo' ? entry.inverse : entry.forward;
  }

  protectFirstTurn(canvasId: string, nodeId: string) {
    this.prune(
      canvasId,
      (op) => op.table === 'nodes' && op.id === nodeId && (op.op !== 'patch' || 'references' in op.fields),
    );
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
