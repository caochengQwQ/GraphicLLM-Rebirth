import { graphError } from '../core/graph';
import { cleanView } from '../core/store';
import {
  emptyWorkspace,
  makeCanvas,
  makeNode,
  NODE_MIN_SIZE,
  NODE_SIZES,
  type CanvasMeta,
  type GraphNode,
  type Reference,
  type Turn,
  type WorkspaceMeta,
  type WorkspaceRecords,
} from '../core/types';
import { validateRecords } from './workspaceRecords';

/** 修复会移除或重置的内容数量。 */
export interface RepairReport {
  nodes: number;
  turns: number;
  references: number;
  ink: number;
  drafts: number;
  /** 重置为默认值的属性，例如尺寸、标题或标签页顺序。 */
  fields: number;
}
const reportLabels: [keyof RepairReport, string][] = [
  ['nodes', '个节点'],
  ['turns', '轮问答'],
  ['references', '条引用'],
  ['ink', '条笔迹'],
  ['drafts', '份草稿'],
];
export function describeRepair(report: RepairReport) {
  const removed = reportLabels.flatMap(([key, unit]) => (report[key] ? [`${report[key]} ${unit}`] : []));
  return removed.length
    ? `可以修复：移除损坏的 ${removed.join('、')}，保留其余内容。`
    : '可以修复：重置损坏的属性，保留全部内容。';
}

const rows = <T>(value: T[] | undefined): T[] =>
  Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback);
const number = (value: unknown, fallback: number, min = -Infinity, max = Infinity) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const sequence = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/** 把一小部分记录放进空工作区，用打开时的同一套规则检查，避免另写一份规则。 */
function accepts(canvasId: string, records: Partial<WorkspaceRecords>) {
  const { workspace, canvases } = emptyWorkspace();
  const nextSeq = Number.MAX_SAFE_INTEGER;
  try {
    validateRecords({
      workspace: { ...workspace, activeCanvasId: canvasId, openCanvasIds: [canvasId], nextSeq },
      canvases: [{ ...canvases[0], id: canvasId }],
      nodes: [],
      ink: [],
      viewStates: [],
      drafts: [],
      ...records,
    });
    return true;
  } catch {
    return false;
  }
}

const unique = <T>(items: T[], key: (item: T) => unknown) => {
  const seen = new Set<unknown>();
  return items.filter((item) => !seen.has(key(item)) && seen.add(key(item)));
};

function repairNode(value: GraphNode, turnIds: Set<string>, report: RepairReport): GraphNode | undefined {
  const { canvasId } = value;
  const shell = { ...makeNode('dialog', { x: 0, y: 0 }), canvasId, seq: 0 };
  const turns = rows<Turn>(value.turns).filter((turn) => {
    if (turnIds.has(turn.id) || !accepts(canvasId, { nodes: [{ ...shell, turns: [{ ...turn, seq: 1 }] }] }))
      return false;
    turnIds.add(turn.id);
    return true;
  });
  report.turns += rows(value.turns).length - turns.length;
  const node: GraphNode = {
    ...value,
    title: text(value.title),
    content: text(value.content),
    createdAt: text(value.createdAt, new Date().toISOString()),
    collapsed: value.collapsed === true,
    x: number(value.x, 0),
    y: number(value.y, 0),
    width: number(value.width, NODE_SIZES.M.width, NODE_MIN_SIZE.width, 4000),
    height: number(value.height, NODE_SIZES.M.height, NODE_MIN_SIZE.height, 8000),
    turns,
    references: rows(value.references),
  };
  const valid = (candidate: GraphNode) =>
    accepts(canvasId, {
      nodes: [
        {
          ...candidate,
          seq: 0,
          references: [],
          turns: turns.map((turn, index) => ({ ...turn, seq: index + 1 })),
        },
      ],
    });
  const changed = (['title', 'content', 'createdAt', 'collapsed', 'x', 'y', 'width', 'height'] as const).some(
    (key) => node[key] !== value[key],
  );
  if (changed) report.fields++;
  if (valid(node)) return node;
  // 只有一个可选属性损坏时，去掉它就能保住整个节点。
  for (const key of Object.keys(node)) {
    const candidate = { ...node };
    delete candidate[key as keyof GraphNode];
    if (!valid(candidate)) continue;
    report.fields++;
    return candidate;
  }
}

function repairReferences(nodes: Map<string, GraphNode>, report: RepairReport) {
  const alone = (node: GraphNode, references: Reference[], seq: number): GraphNode => ({
    ...node,
    seq,
    references,
    turns: node.turns.map((turn, index) => ({ ...turn, seq: seq + index + 1 })),
  });
  for (const node of [...nodes.values()]) {
    const references = unique(node.references, ({ id }) => id).filter((reference) => {
      const source = reference.inkLink ? undefined : nodes.get(reference.sourceId);
      if (!reference.inkLink && !source) return false;
      const sources = source ? [alone(source, [], 0)] : [];
      const target = alone(node, [reference], source ? source.turns.length + 1 : 0);
      return accepts(node.canvasId, { nodes: [...sources, target] });
    });
    report.references += node.references.length - references.length;
    nodes.set(node.id, { ...node, references });
  }
  if (!graphError(nodes, true)) return;
  // 仍有循环时逐条接回，去掉形成循环的那条。
  const linked = new Map(nodes);
  for (const [id, node] of nodes) linked.set(id, { ...node, references: [] });
  for (const [id, { references }] of nodes)
    for (const reference of references) {
      const node = linked.get(id)!;
      linked.set(id, { ...node, references: [...node.references, reference] });
      if (!graphError(linked, true)) continue;
      linked.set(id, node);
      report.references++;
    }
  for (const [id, node] of linked) nodes.set(id, node);
}

/** 序号决定上下文顺序；有缺失、重复或倒序时，按原顺序重新编号。 */
function repairSequence(nodes: Map<string, GraphNode>, report: RepairReport) {
  const used = new Set<number>();
  const valid = [...nodes.values()].every((node) => {
    let previous = -1;
    return [node.seq, ...node.turns.map((turn) => turn.seq)].every((seq) => {
      const accepted = sequence(seq) && seq > previous && !used.has(seq);
      used.add(seq);
      previous = seq;
      return accepted;
    });
  });
  if (!valid) {
    report.fields++;
    const entries = [...nodes.values()].flatMap((node) => {
      let previous = sequence(node.seq) ? node.seq : Number.MAX_SAFE_INTEGER;
      const own = { id: node.id, seq: previous };
      return [
        own,
        ...node.turns.map(({ id, seq }) => {
          previous = sequence(seq) ? Math.max(previous, seq) : previous;
          return { id, seq: previous };
        }),
      ];
    });
    const order = new Map(entries.sort((a, b) => a.seq - b.seq).map(({ id }, index) => [id, index + 1]));
    for (const node of [...nodes.values()]) {
      const turns = node.turns.map((turn) => ({ ...turn, seq: order.get(turn.id)! }));
      nodes.set(node.id, { ...node, seq: order.get(node.id)!, turns });
    }
  }
  return Math.max(0, ...[...nodes.values()].flatMap(({ seq, turns }) => [seq, ...turns.map((t) => t.seq)]));
}

function repairViews(value: WorkspaceRecords['viewStates'], canvases: CanvasMeta[], nodes: GraphNode[]) {
  const ids = new Set(canvases.map(({ id }) => id));
  const nodesById = Object.fromEntries(nodes.map((node) => [node.id, node]));
  // 视图只有位置和缩放，损坏时直接回到默认视图。
  return unique(rows(value), ({ canvasId }) => canvasId).flatMap((view) => {
    if (!ids.has(view.canvasId)) return [];
    const own = nodes
      .filter((node) => node.canvasId === view.canvasId)
      .map((node) => ({ ...node, references: [] }));
    for (const candidate of [view, { ...view, reading: undefined }]) {
      try {
        const cleaned = cleanView(candidate, nodesById);
        if (accepts(view.canvasId, { nodes: own, viewStates: [cleaned] })) return [cleaned];
      } catch {
        // 结构缺失的视图无法清理，继续尝试下一种。
      }
    }
    return [];
  });
}

function repairWorkspaceMeta(
  meta: WorkspaceMeta,
  canvases: CanvasMeta[],
  lastSeq: number,
  report: RepairReport,
) {
  const blank = emptyWorkspace();
  const ids = new Set(canvases.map(({ id }) => id));
  const known = [...new Set(Array.isArray(meta.openCanvasIds) ? meta.openCanvasIds : [])].filter((id) =>
    ids.has(id),
  );
  const activeCanvasId = ids.has(meta.activeCanvasId) ? meta.activeCanvasId : (known[0] ?? canvases[0].id);
  const openCanvasIds = known.includes(activeCanvasId) ? known : [...known, activeCanvasId];
  const closedTabs = unique(
    rows(meta.closedTabs).filter(
      ({ canvasId, index }) => ids.has(canvasId) && !openCanvasIds.includes(canvasId) && sequence(index),
    ),
    ({ canvasId }) => canvasId,
  );
  const candidate = { ...blank.workspace, provider: meta.provider };
  const provider = accepts(blank.workspace.activeCanvasId, { workspace: candidate, canvases: blank.canvases })
    ? meta.provider
    : blank.workspace.provider;
  const workspace: WorkspaceMeta = {
    id: meta.id,
    version: 2,
    name: text(meta.name, blank.workspace.name),
    activeCanvasId,
    openCanvasIds,
    closedTabs,
    provider,
    nextSeq: Math.max(sequence(meta.nextSeq) ? meta.nextSeq : 1, lastSeq + 1),
    updatedAt: text(meta.updatedAt, blank.workspace.updatedAt),
  };
  if ((Object.keys(workspace) as (keyof WorkspaceMeta)[]).some((key) => !same(workspace[key], meta[key])))
    report.fields++;
  return workspace;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 只有视图损坏时返回可用的记录；其他内容也损坏时返回 undefined。 */
export function resetInvalidViews(raw: WorkspaceRecords): WorkspaceRecords | undefined {
  try {
    const records = validateRecords({ ...raw, viewStates: [] });
    return validateRecords({
      ...records,
      viewStates: repairViews(raw.viewStates, records.canvases, records.nodes),
    });
  } catch {
    return undefined;
  }
}

/** 逐项保留有效内容。结果一定能通过打开校验；连工作区信息都缺失时返回 undefined。 */
export function repairRecords(
  raw: WorkspaceRecords,
): { records: WorkspaceRecords; report: RepairReport } | undefined {
  const meta = raw?.workspace;
  if (meta?.version !== 2 || typeof meta.id !== 'string') return;
  const report: RepairReport = { nodes: 0, turns: 0, references: 0, ink: 0, drafts: 0, fields: 0 };
  const canvases = rows(raw.canvases).map((canvas) => ({
    id: canvas.id,
    workspaceId: meta.id,
    title: text(canvas.title, '新画布'),
    createdAt: text(canvas.createdAt, new Date().toISOString()),
  }));
  if (!same(canvases, raw.canvases)) report.fields++;
  if (!canvases.length) canvases.push(makeCanvas(meta.id));
  const canvasIds = new Set(canvases.map(({ id }) => id));

  const nodes = new Map<string, GraphNode>();
  const turnIds = new Set<string>();
  for (const value of rows(raw.nodes)) {
    const node = canvasIds.has(value.canvasId) ? repairNode(value, turnIds, report) : undefined;
    if (node) nodes.set(node.id, node);
    else report.nodes++;
  }
  repairReferences(nodes, report);
  const lastSeq = repairSequence(nodes, report);

  const bare = (id?: string) => {
    const node = id === undefined ? undefined : nodes.get(id);
    return node ? [{ ...node, references: [] }] : [];
  };
  const ink = unique(rows(raw.ink), ({ id }) => id).filter(
    (stroke) =>
      canvasIds.has(stroke.canvasId) &&
      accepts(stroke.canvasId, { nodes: bare(stroke.anchor?.sourceId), ink: [stroke] }),
  );
  report.ink = rows(raw.ink).length - ink.length;
  const drafts = rows(raw.drafts).filter((draft) => {
    const node = nodes.get(draft.nodeId);
    return node && accepts(node.canvasId, { nodes: bare(node.id), drafts: [draft] });
  });
  report.drafts = rows(raw.drafts).length - drafts.length;

  const values = [...nodes.values()];
  const viewStates = repairViews(raw.viewStates, canvases, values);
  const workspace = repairWorkspaceMeta(meta, canvases, lastSeq, report);
  try {
    return {
      records: validateRecords({ workspace, canvases, nodes: values, ink, viewStates, drafts }),
      report,
    };
  } catch {
    return undefined;
  }
}
