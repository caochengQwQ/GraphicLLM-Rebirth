import { useSyncExternalStore } from 'react';
import { setDock, updateDockBindings, dockSides } from './docking';
import { graphError } from './graph';
import { resolveFocusScope } from './shortcuts';
import { deleteTab, openTab } from './tabs';
import { changedFields, entityPatches, History, type HistoryCommand } from './history';
import {
  defaultCanvasView,
  defaultNodeView,
  INTERRUPTED,
  uid,
  type Canvas,
  type CanvasMeta,
  type CanvasViewState,
  type Draft,
  type GenerationRun,
  type GenerationRuntime,
  type GraphDocument,
  type GraphNode,
  type InkStroke,
  type FocusScope,
  type InteractionState,
  type NodeViewState,
  type HistoryEntry,
  type PatchOp,
  type Turn,
  type WorkspaceMeta,
  type WorkspaceRecords,
} from './types';

type StoreTables = {
  workspaces: WorkspaceMeta;
  canvases: CanvasMeta;
  nodes: GraphNode;
  ink: InkStroke;
  drafts: Draft;
  view_state: CanvasViewState;
};
export type StoreWrite = {
  [Table in keyof StoreTables]: { table: Table; id: string; value?: StoreTables[Table] };
}[keyof StoreTables];
type Publish = (writes: StoreWrite[], immediate?: boolean) => void;
type State = {
  document: GraphDocument;
  runtime: GenerationRuntime;
  viewStateByCanvasId: Record<string, CanvasViewState>;
  interaction: InteractionState;
  draftsByNodeId: Record<string, Draft>;
};

const byKey = <T>(rows: T[], key: keyof T): Record<string, T> =>
  Object.fromEntries(rows.map((row) => [row[key], row]));
const byId = <T extends { id: string }>(rows: T[]) => byKey(rows, 'id');

const idleInteraction = (readOnly: boolean): InteractionState => ({
  selectedNodeIds: [],
  selectedInkIds: [],
  arrowState: { kind: 'idle' },
  focusScope: 'canvas',
  readOnly,
});

export function reconcileInteractionState(state: InteractionState, doc: GraphDocument): InteractionState {
  const canvasId = doc.workspace.activeCanvasId;
  const visible = (id: string) => {
    const node = doc.nodesById[id];
    return node?.canvasId === canvasId && !node.archivedAt && !node.collapsed;
  };
  const valid = (source: NonNullable<InteractionState['activeSelection']>) =>
    !!source.inkLink ||
    (visible(source.sourceId) &&
      (!source.selection.turnId ||
        doc.nodesById[source.sourceId].turns.some(
          (turn) => turn.id === source.selection.turnId && turn.status === 'answered',
        )));
  const arrow = state.arrowState;
  const invalidArrow =
    arrow.kind !== 'idle' &&
    (arrow.sources.some((source) => !valid(source)) ||
      (arrow.kind === 'placing' && arrow.viaIds.some((id) => !visible(id))));
  const cut = state.cutState;
  return {
    ...state,
    selectedNodeIds: state.selectedNodeIds.filter(visible),
    selectedInkIds: state.selectedInkIds.filter((id) => doc.inkById[id]?.canvasId === canvasId),
    activeSelection:
      state.activeSelection && valid(state.activeSelection) ? state.activeSelection : undefined,
    arrowState: invalidArrow ? { kind: 'idle' } : arrow,
    cutState: cut?.nodeIds.every((id) => doc.nodesById[id]?.canvasId === cut.canvasId) ? cut : undefined,
  };
}

function cleanReading(view: CanvasViewState, nodes: GraphDocument['nodesById']) {
  const { reading } = view;
  if (!reading) return view;
  const doc = nodes[reading.nodeId];
  if (doc?.canvasId !== view.canvasId || doc.kind !== 'document' || doc.archivedAt)
    return { ...view, reading: undefined };
  const valid = (id: string) => {
    const node = nodes[id];
    return node?.canvasId === view.canvasId && node.kind === 'dialog' && !node.archivedAt;
  };
  const { pins, open, free } = reading;
  if (open.every(valid) && Object.keys(pins).every(valid) && Object.keys(free).every(valid)) return view;
  return {
    ...view,
    reading: {
      ...reading,
      pins: Object.fromEntries(Object.entries(pins).filter(([id]) => valid(id))),
      open: open.filter(valid),
      free: Object.fromEntries(Object.entries(free).filter(([id]) => valid(id))),
    },
  };
}

export function cleanView(view: CanvasViewState, nodes: GraphDocument['nodesById']) {
  let next = cleanReading(view, nodes);
  const exists = (id: string) => nodes[id]?.canvasId === view.canvasId;
  for (const side of dockSides) {
    const id = next.dock[side];
    if (id && (!exists(id) || nodes[id].archivedAt || nodes[id].collapsed)) next = setDock(next, id);
  }
  return {
    ...next,
    nodes: Object.fromEntries(Object.entries(next.nodes).filter(([id]) => exists(id))),
    dockBaselines: Object.fromEntries(Object.entries(next.dockBaselines).filter(([id]) => exists(id))),
  };
}

export class WorkspaceStore {
  private state: State;
  private history = new History();
  private listeners = new Set<() => void>();
  private runCheckpoints = new Map<string, ReturnType<typeof setTimeout>>();
  private streamFrame: number | undefined;
  private canvasRows = new Map<
    string,
    {
      nodesById: GraphDocument['nodesById'];
      inkById: GraphDocument['inkById'];
      nodes: GraphNode[];
      ink: InkStroke[];
    }
  >();

  constructor(
    records: WorkspaceRecords,
    readOnly = false,
    private publish: Publish = () => {},
  ) {
    const document = {
      workspace: records.workspace,
      canvasesById: byId(records.canvases),
      nodesById: byId(records.nodes),
      inkById: byId(records.ink),
    };
    this.state = {
      document,
      runtime: { runsByNodeId: {} },
      viewStateByCanvasId: byKey(
        records.viewStates.map((view) => cleanView(view, document.nodesById)),
        'canvasId',
      ),
      interaction: idleInteraction(readOnly),
      draftsByNodeId: byKey(records.drafts, 'nodeId'),
    };
  }

  get = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private emit(writes: StoreWrite[] = [], immediate = false) {
    if (this.streamFrame !== undefined) {
      cancelAnimationFrame(this.streamFrame);
      this.streamFrame = undefined;
    }
    if (writes.length && !this.state.interaction.readOnly) this.publish(writes, immediate);
    this.listeners.forEach((listener) => listener());
  }

  private emitStream() {
    if (typeof requestAnimationFrame === 'undefined') {
      this.emit();
      return;
    }
    this.streamFrame ??= requestAnimationFrame(() => {
      this.streamFrame = undefined;
      this.emit();
    });
  }

  getCanvas(id: string): Canvas | undefined {
    const { document, viewStateByCanvasId } = this.state;
    const meta = document.canvasesById[id];
    if (!meta) return;
    const { nodesById, inkById } = document;
    const observed = this.canvasRows.get(id);
    const nodes =
      observed?.nodesById === nodesById
        ? observed.nodes
        : Object.values(nodesById)
            .filter((node) => node.canvasId === id)
            .sort((a, b) => a.seq - b.seq);
    const ink =
      observed?.inkById === inkById
        ? observed.ink
        : Object.values(inkById).filter((stroke) => stroke.canvasId === id);
    this.canvasRows.set(id, { nodesById, inkById, nodes, ink });
    return { ...meta, nodes, ink, view: viewStateByCanvasId[id] ?? defaultCanvasView(id) };
  }

  records(): WorkspaceRecords {
    const { document, viewStateByCanvasId, draftsByNodeId } = this.state;
    return {
      workspace: document.workspace,
      canvases: Object.values(document.canvasesById),
      nodes: Object.values(document.nodesById),
      ink: Object.values(document.inkById),
      viewStates: Object.values(viewStateByCanvasId).map((view) => cleanView(view, document.nodesById)),
      drafts: Object.values(draftsByNodeId).filter((draft) => document.nodesById[draft.nodeId]),
    };
  }

  interact(patch: Partial<Omit<InteractionState, 'readOnly'>>) {
    const interaction = { ...this.state.interaction, ...patch };
    if (!patch.focusScope && interaction.focusScope !== 'input')
      interaction.focusScope = interaction.activeSelection
        ? 'text'
        : interaction.selectedNodeIds.length || interaction.selectedInkIds.length
          ? 'objects'
          : 'canvas';
    this.state = { ...this.state, interaction };
    this.emit();
  }

  setReadOnly(readOnly: boolean) {
    if (this.state.interaction.readOnly === readOnly) return;
    this.state = { ...this.state, interaction: { ...this.state.interaction, readOnly } };
    this.emit();
  }

  updateWorkspace(update: (document: GraphDocument) => GraphDocument) {
    const { document, interaction } = this.state;
    if (interaction.readOnly) return;
    const next = update(document);
    if (next === document) return;
    this.saveWorkspace(next);
  }

  private saveWorkspace(next: GraphDocument, removed: StoreWrite[] = []) {
    const { document, interaction } = this.state;
    const workspace = { ...next.workspace, updatedAt: new Date().toISOString() };
    const writes: StoreWrite[] = [{ table: 'workspaces', id: workspace.id, value: workspace }];
    for (const [id, canvas] of Object.entries(next.canvasesById)) {
      if (canvas !== document.canvasesById[id]) writes.push({ table: 'canvases', id, value: canvas });
    }
    this.state = { ...this.state, document: { ...next, workspace } };
    if (workspace.activeCanvasId !== document.workspace.activeCanvasId)
      this.state.interaction = { ...idleInteraction(false), cutState: interaction.cutState };
    this.state.interaction = reconcileInteractionState(this.state.interaction, this.state.document);
    this.emit([...writes, ...removed], removed.length > 0);
  }

  deleteCanvas(id: string) {
    if (this.state.interaction.readOnly) return;
    const canvas = this.getCanvas(id);
    if (!canvas) return;
    const { document, draftsByNodeId, viewStateByCanvasId } = this.state;
    const next = deleteTab(document, id);
    const nodesById = { ...next.nodesById };
    const inkById = { ...next.inkById };
    const drafts = { ...draftsByNodeId };
    const views = { ...viewStateByCanvasId };
    const removed: StoreWrite[] = [
      { table: 'canvases', id },
      { table: 'view_state', id },
    ];
    for (const node of canvas.nodes) {
      this.abortRun(node.id, false);
      delete nodesById[node.id];
      delete drafts[node.id];
      removed.push({ table: 'nodes', id: node.id }, { table: 'drafts', id: node.id });
    }
    for (const stroke of canvas.ink) {
      delete inkById[stroke.id];
      removed.push({ table: 'ink', id: stroke.id });
    }
    delete views[id];
    this.history.clear(id);
    this.canvasRows.delete(id);
    this.state = { ...this.state, draftsByNodeId: drafts, viewStateByCanvasId: views };
    this.saveWorkspace({ ...next, nodesById, inkById }, removed);
  }

  browseCanvas(id: string) {
    const { document, interaction } = this.state;
    if (!document.canvasesById[id]) return;
    this.state = {
      ...this.state,
      document: openTab(document, id),
      interaction: idleInteraction(interaction.readOnly),
    };
    this.emit();
  }

  view(id: string, update: (view: CanvasViewState) => CanvasViewState, immediate = false) {
    const canvas = this.getCanvas(id);
    if (!canvas) return;
    const next = update(canvas.view);
    if (next === canvas.view) return;
    this.saveView(next);
    this.emit(
      [{ table: 'view_state', id, value: cleanView(next, this.state.document.nodesById) }],
      immediate,
    );
  }

  dock(canvasId: string, nodeId: string, side?: keyof CanvasViewState['dock']) {
    if (this.state.interaction.readOnly) return;
    const canvas = this.getCanvas(canvasId);
    const node = this.state.document.nodesById[nodeId];
    if (
      !canvas ||
      node?.canvasId !== canvasId ||
      (node.kind !== 'document' && side) ||
      node.archivedAt ||
      node.collapsed
    )
      return;
    this.view(canvasId, (view) =>
      updateDockBindings(canvas, { ...canvas, view: setDock(view, nodeId, side) }),
    );
  }

  nodeView(canvasId: string, nodeId: string, patch: Partial<NodeViewState>) {
    if (this.state.document.nodesById[nodeId]?.canvasId !== canvasId) return;
    this.view(
      canvasId,
      (view) => {
        const previous = view.nodes[nodeId] ?? defaultNodeView;
        const next = { ...previous, ...patch };
        return Object.keys(changedFields(previous, next)[0]).length
          ? { ...view, nodes: { ...view.nodes, [nodeId]: next } }
          : view;
      },
      patch.pageIndex !== undefined,
    );
  }

  private saveView(view: CanvasViewState) {
    this.state = {
      ...this.state,
      viewStateByCanvasId: { ...this.state.viewStateByCanvasId, [view.canvasId]: view },
    };
  }

  draft(nodeId: string, text: string, imageAssetIds?: string[]) {
    if (this.state.interaction.readOnly || this.state.document.nodesById[nodeId]?.kind !== 'dialog') return;
    const previous = this.state.draftsByNodeId[nodeId];
    const images = imageAssetIds ?? previous?.imageAssetIds ?? [];
    if (previous?.text === text && previous.imageAssetIds === images) return;
    const value = { nodeId, text, imageAssetIds: images, updatedAt: new Date().toISOString() };
    this.state = { ...this.state, draftsByNodeId: { ...this.state.draftsByNodeId, [nodeId]: value } };
    this.emit([{ table: 'drafts', id: nodeId, value }]);
  }

  canvas(id: string, update: (canvas: Canvas) => Canvas, label = 'Edit canvas', mergeWith?: string) {
    if (this.state.interaction.readOnly) return;
    const before = this.getCanvas(id);
    if (!before) return;
    const after = update(before);
    const remaining = byId(after.nodes);
    for (const node of before.nodes) {
      if (!remaining[node.id] || (!node.archivedAt && remaining[node.id].archivedAt))
        this.abortRun(node.id, false);
    }
    const current = { ...before, nodes: before.nodes.map((node) => this.state.document.nodesById[node.id]) };
    const operations = this.canvasPatches(current, after);
    const editId = this.history.record(id, label, operations.forward, operations.inverse, mergeWith);
    this.applyPatches(operations.forward, [current], operations.workspace);
    return editId;
  }

  /** 把对象从 source 移到 target，作为 target 上的一步编辑，撤销时两张画布一起恢复。 */
  moveBetweenCanvases(source: Canvas, target: Canvas) {
    if (this.state.interaction.readOnly) return;
    const before = [source, target].map(({ id }) => this.getCanvas(id));
    const [oldSource, oldTarget] = before;
    if (!oldSource || !oldTarget) return;
    const operations = [this.canvasPatches(oldSource, source), this.canvasPatches(oldTarget, target)];
    // 同一 ID 会先从一张画布删除，再写入另一张，所以删除必须排在前面。
    const deletesFirst = (ops: PatchOp[]) => [
      ...ops.filter((op) => op.op === 'delete'),
      ...ops.filter((op) => op.op !== 'delete'),
    ];
    const forward = deletesFirst(operations.flatMap((result) => result.forward));
    const inverse = deletesFirst(operations.flatMap((result) => result.inverse));
    const changed = new Set(forward.map((op) => op.id));
    for (const { id } of [source, target]) this.history.prune(id, (op) => changed.has(op.id));
    this.history.record(target.id, 'Move objects', forward, inverse, undefined, source.id);
    this.applyPatches(forward, [oldSource, oldTarget]);
  }

  /** 两张画布的历史各自独立。移动后任何一侧又被改过，就不能再整体撤销或重做。 */
  private canApplyMove(ops: PatchOp[], entry: HistoryEntry) {
    const other = entry.linkedCanvasId && this.getCanvas(entry.linkedCanvasId);
    if (!other) return false;
    const { nodesById, inkById } = this.state.document;
    const applied = ops === entry.inverse ? entry.forward : entry.inverse;
    const expected = new Map(applied.map((op) => [op.id, op]));
    const unchanged = [...expected.values()].every((op) => {
      const current = (op.table === 'nodes' ? nodesById : inkById)[op.id];
      if (op.op === 'delete') return !current;
      if (!current) return false;
      if (op.op === 'put') return !Object.keys(changedFields(op.value, current)[0]).length;
      return Object.entries(op.fields).every(([key, value]) =>
        Object.is((current as unknown as Record<string, unknown>)[key], value),
      );
    });
    if (!unchanged) return false;
    const nodes = new Map(Object.entries(nodesById));
    for (const op of ops) {
      if (op.table !== 'nodes') continue;
      const node = nodes.get(op.id);
      if (op.op === 'delete') nodes.delete(op.id);
      else if (op.op === 'put') nodes.set(op.id, op.value as GraphNode);
      else if (node) nodes.set(op.id, { ...node, ...op.fields });
    }
    return !graphError(nodes, true);
  }

  private canvasPatches(before: Canvas, after: Canvas) {
    let workspace = this.state.document.workspace;
    let nextSeq = workspace.nextSeq;
    const assign = (node: GraphNode) => {
      if (this.state.document.nodesById[node.id]?.id === node.id) return node;
      const seq = nextSeq++;
      const turns = node.turns.map((turn) => ({ ...turn, seq: nextSeq++ }));
      return { ...node, canvasId: before.id, seq, turns };
    };
    const nodes = entityPatches('nodes', before.nodes, after.nodes.map(assign), (a, b) => {
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof GraphNode)[];
      return changedFields(
        a,
        b,
        keys.filter((key) => key !== 'turns'),
      );
    });
    const ink = entityPatches('ink', before.ink, after.ink, changedFields);
    if (nextSeq !== workspace.nextSeq)
      workspace = { ...workspace, nextSeq, updatedAt: new Date().toISOString() };
    return {
      forward: [...nodes.forward, ...ink.forward],
      inverse: [...nodes.inverse, ...ink.inverse],
      workspace,
    };
  }

  node(canvasId: string, id: string, fields: Partial<GraphNode>, label = 'Edit node') {
    if (this.state.interaction.readOnly) return;
    const before = this.getCanvas(canvasId);
    const node = this.state.document.nodesById[id];
    if (!before || node?.canvasId !== canvasId) return;
    this.canvas(
      canvasId,
      (canvas) => ({
        ...canvas,
        nodes: canvas.nodes.map((item) => (item.id === id ? { ...item, ...fields } : item)),
      }),
      label,
    );
  }

  discardNode(canvasId: string, nodeId: string) {
    const { document, interaction } = this.state;
    if (interaction.readOnly || document.nodesById[nodeId]?.canvasId !== canvasId) return;
    const canvas = this.getCanvas(canvasId);
    if (!canvas) return;
    this.history.prune(canvasId, (op) => op.table === 'nodes' && op.id === nodeId);
    this.applyPatches([{ op: 'delete', table: 'nodes', id: nodeId }], [canvas]);
  }

  private applyPatches(ops: PatchOp[], canvases: Canvas[], workspace = this.state.document.workspace) {
    if (!ops.length) return;
    const writes: StoreWrite[] = [];
    const { document, draftsByNodeId } = this.state;
    const nodesById = ops.some((op) => op.table === 'nodes') ? { ...document.nodesById } : document.nodesById;
    const inkById = ops.some((op) => op.table === 'ink') ? { ...document.inkById } : document.inkById;
    workspace = { ...workspace, updatedAt: new Date().toISOString() };
    writes.push({ table: 'workspaces', id: workspace.id, value: workspace });
    for (const op of ops) {
      const { id } = op;
      if (op.table === 'nodes') {
        const existing = nodesById[id];
        if (existing && (op.op === 'delete' || (op.op === 'patch' && op.fields.archivedAt))) {
          this.abortRun(id, false);
          nodesById[id] = this.state.document.nodesById[id];
        }
        if (op.op === 'delete') {
          delete nodesById[id];
          if (draftsByNodeId[id]) writes.push({ table: 'drafts', id });
        } else if (op.op === 'put') {
          nodesById[id] = op.value as GraphNode;
          if (draftsByNodeId[id]) writes.push({ table: 'drafts', id, value: draftsByNodeId[id] });
        } else if (nodesById[id]) nodesById[id] = { ...nodesById[id], ...op.fields };
        writes.push({ table: 'nodes', id, value: nodesById[id] });
      } else {
        if (op.op === 'delete') delete inkById[id];
        else if (op.op === 'put') inkById[id] = op.value as InkStroke;
        else if (inkById[id]) inkById[id] = { ...inkById[id], ...op.fields };
        writes.push({ table: 'ink', id, value: inkById[id] });
      }
    }
    const next = { ...document, workspace, nodesById, inkById };
    this.canvasRows.clear();
    this.state = {
      ...this.state,
      document: next,
      interaction: reconcileInteractionState(this.state.interaction, next),
    };
    for (const before of canvases) {
      const after = this.getCanvas(before.id);
      if (!after) continue;
      let view = cleanReading(after.view, nodesById);
      for (const side of dockSides) {
        const id = view.dock[side];
        const node = id ? nodesById[id] : undefined;
        if (id && (node?.canvasId !== after.id || node.archivedAt || node.collapsed))
          view = setDock(view, id);
      }
      const changedBindings =
        before.nodes.length !== after.nodes.length ||
        after.nodes.some((node) => {
          const previous = document.nodesById[node.id];
          return previous?.references !== node.references || previous?.archivedAt !== node.archivedAt;
        });
      if (changedBindings || view !== after.view) view = updateDockBindings(before, { ...after, view });
      if (view !== after.view) {
        this.saveView(view);
        writes.push({ table: 'view_state', id: after.id, value: cleanView(view, nodesById) });
      }
    }
    // 落下连线或松开手柄时立即存盘，避免紧接着刷新丢失引用。
    this.emit(
      writes,
      ops.some(
        (op) =>
          op.table === 'nodes' &&
          (op.op === 'put'
            ? !!nodesById[op.id]?.references.length
            : op.op === 'patch' && 'references' in op.fields),
      ),
    );
  }

  private canEditHistory(command: HistoryCommand) {
    const id = this.state.document.workspace.activeCanvasId;
    return (
      !this.state.interaction.readOnly &&
      this.history.can(id, command, this.state.viewStateByCanvasId[id]?.reading?.nodeId)
    );
  }
  canUndo = () => this.canEditHistory('undo');
  canRedo = () => this.canEditHistory('redo');

  latestEdit = (canvasId: string) => this.history.latest(canvasId);

  canCorrectGesture = (canvasId: string, editId: string) => this.history.canCorrect(canvasId, editId);

  correctGesture(canvasId: string, editId: string) {
    const { document, interaction } = this.state;
    if (interaction.readOnly || document.workspace.activeCanvasId !== canvasId) return;
    const canvas = this.getCanvas(canvasId);
    if (canvas) {
      const patches = this.history.correct(canvasId, editId, (ops) => this.keepsReferences(canvas, ops));
      this.applyHistory([canvas], patches);
    }
  }

  executeHistoryCommand(command: HistoryCommand, scope: FocusScope = this.state.interaction.focusScope) {
    const { document, interaction } = this.state;
    if (interaction.readOnly || scope === 'input' || !this.canEditHistory(command)) return;
    const canvas = this.getCanvas(document.workspace.activeCanvasId);
    if (!canvas) return;
    while (this.canEditHistory(command)) {
      let linked: Canvas | undefined;
      const patches = this.history.take(canvas.id, command, (ops, entry) => {
        if (!entry.linkedCanvasId) return this.keepsReferences(canvas, ops);
        linked = this.getCanvas(entry.linkedCanvasId);
        return this.canApplyMove(ops, entry);
      });
      if (patches.length) {
        if (linked) {
          const changed = new Set(patches.map((op) => op.id));
          this.history.prune(linked.id, (op) => changed.has(op.id));
        }
        this.applyHistory(linked ? [canvas, linked] : [canvas], patches);
        return;
      }
    }
    this.emit();
  }

  /** 撤销和重做直接套用补丁，不经过 deleteNodes，因此要先确认不会留下悬空或循环的引用。 */
  private keepsReferences(canvas: Canvas, patches: PatchOp[]) {
    const { nodesById } = this.state.document;
    const nodes = new Map(canvas.nodes.map((node) => [node.id, node]));
    for (const op of patches) {
      if (op.table !== 'nodes') continue;
      const node = nodes.get(op.id);
      if (op.op === 'delete') nodes.delete(op.id);
      else if (op.op === 'patch') {
        if (node) nodes.set(op.id, { ...node, ...op.fields });
      } else {
        if (!node && nodesById[op.id]) return false;
        nodes.set(op.id, op.value as GraphNode);
      }
    }
    return !graphError(nodes, true);
  }

  private applyHistory(canvases: Canvas[], patches: PatchOp[]) {
    const { document, interaction } = this.state;
    this.state = {
      ...this.state,
      interaction: reconcileInteractionState(
        {
          ...interaction,
          arrowState: { kind: 'idle' },
          activeSelection: undefined,
          contextMenu: undefined,
          focusScope:
            interaction.selectedNodeIds.length || interaction.selectedInkIds.length ? 'objects' : 'canvas',
        },
        document,
      ),
    };
    if (patches.length) this.applyPatches(patches, canvases);
    else this.emit();
  }

  beginRun(
    canvasId: string,
    nodeId: string,
    question: string,
    images: string[],
    retry?: Turn,
  ): GenerationRun | undefined {
    const { document, runtime, interaction } = this.state;
    const node = document.nodesById[nodeId];
    if (
      interaction.readOnly ||
      runtime.runsByNodeId[nodeId] ||
      node?.canvasId !== canvasId ||
      node.kind !== 'dialog' ||
      node.archivedAt ||
      (retry
        ? !node.turns.some((turn) => turn.id === retry.id && turn.status === 'error')
        : node.turns.some((turn) => turn.status === 'error'))
    )
      return;
    const { workspace } = document;
    const turn: Turn = {
      id: retry?.id ?? uid(),
      seq: retry?.seq ?? workspace.nextSeq,
      createdAt: retry?.createdAt ?? new Date().toISOString(),
      question,
      // 新内容到来之前一直保留上次的部分回答，重试失败或中途退出都不会丢。
      answer: retry?.answer ?? '',
      status: 'streaming',
      imageAssetIds: images.length ? images : undefined,
    };
    const run: GenerationRun = {
      runId: uid(),
      turnId: turn.id,
      status: 'streaming',
      streamingAnswer: '',
      previousAnswer: retry?.answer,
      abortController: new AbortController(),
    };
    const nextWorkspace = {
      ...workspace,
      nextSeq: retry ? workspace.nextSeq : workspace.nextSeq + 1,
      updatedAt: new Date().toISOString(),
    };
    const value = {
      ...node,
      title: !node.turns.length && node.title === '新建对话' ? question.slice(0, 40) : node.title,
      turns: retry ? node.turns.map((item) => (item.id === retry.id ? turn : item)) : [...node.turns, turn],
    };
    const draftsByNodeId = { ...this.state.draftsByNodeId };
    const writes: StoreWrite[] = [{ table: 'nodes', id: nodeId, value }];
    if (!retry && draftsByNodeId[nodeId]) {
      delete draftsByNodeId[nodeId];
      writes.push({ table: 'drafts', id: nodeId });
    }
    writes.push({ table: 'workspaces', id: workspace.id, value: nextWorkspace });
    this.history.protectFirstTurn(canvasId, nodeId);
    this.canvasRows.clear();
    this.state = {
      ...this.state,
      draftsByNodeId,
      document: {
        ...document,
        workspace: nextWorkspace,
        nodesById: { ...document.nodesById, [nodeId]: value },
      },
      runtime: { runsByNodeId: { ...runtime.runsByNodeId, [nodeId]: run } },
    };
    this.emit(writes, true);
    return run;
  }

  appendDelta(nodeId: string, runId: string, delta: string) {
    const run = this.state.runtime.runsByNodeId[nodeId];
    if (run?.runId !== runId) return;
    this.state = {
      ...this.state,
      runtime: {
        runsByNodeId: {
          ...this.state.runtime.runsByNodeId,
          [nodeId]: { ...run, streamingAnswer: run.streamingAnswer + delta },
        },
      },
    };
    if (!this.runCheckpoints.has(nodeId)) {
      this.runCheckpoints.set(
        nodeId,
        setTimeout(() => {
          this.runCheckpoints.delete(nodeId);
          this.persistRun(nodeId, runId, 'streaming');
        }, 1000),
      );
    }
    this.emitStream();
  }

  resetStreamingAnswer(nodeId: string, runId: string) {
    const run = this.state.runtime.runsByNodeId[nodeId];
    if (run?.runId !== runId) return;
    clearTimeout(this.runCheckpoints.get(nodeId));
    this.runCheckpoints.delete(nodeId);
    const node = this.state.document.nodesById[nodeId];
    const hasCheckpointed = node?.turns.some((turn) => turn.id === run.turnId && turn.answer);
    if (!run.streamingAnswer && !hasCheckpointed) return;
    this.state = {
      ...this.state,
      runtime: {
        runsByNodeId: {
          ...this.state.runtime.runsByNodeId,
          [nodeId]: { ...run, streamingAnswer: '' },
        },
      },
    };
    if (hasCheckpointed) this.persistRun(nodeId, runId, 'streaming');
    else this.emitStream();
  }

  setToolStatus(nodeId: string, runId: string, toolStatus?: string) {
    const { runsByNodeId } = this.state.runtime;
    const run = runsByNodeId[nodeId];
    if (run?.runId !== runId || run.toolStatus === toolStatus) return;
    this.state = {
      ...this.state,
      runtime: { runsByNodeId: { ...runsByNodeId, [nodeId]: { ...run, toolStatus } } },
    };
    this.emitStream();
  }

  finishRun(nodeId: string, runId: string, error?: string) {
    this.persistRun(nodeId, runId, error ? 'error' : 'answered', error);
  }

  abortRun(nodeId: string, emit = true) {
    const run = this.state.runtime.runsByNodeId[nodeId];
    if (!run) return;
    run.abortController.abort();
    this.persistRun(nodeId, run.runId, 'error', INTERRUPTED, emit);
  }

  abortAll() {
    for (const id of Object.keys(this.state.runtime.runsByNodeId)) this.abortRun(id);
  }

  private persistRun(nodeId: string, runId: string, status: Turn['status'], error?: string, emit = true) {
    const { document, runtime } = this.state;
    const run = runtime.runsByNodeId[nodeId];
    const node = document.nodesById[nodeId];
    if (run?.runId !== runId || !node) return;
    const runsByNodeId = { ...runtime.runsByNodeId };
    if (status !== 'streaming') {
      clearTimeout(this.runCheckpoints.get(nodeId));
      this.runCheckpoints.delete(nodeId);
      delete runsByNodeId[nodeId];
    }
    const answer = run.streamingAnswer || (status === 'answered' ? '' : (run.previousAnswer ?? ''));
    const value = {
      ...node,
      turns: node.turns.map((turn) => (turn.id === run.turnId ? { ...turn, status, error, answer } : turn)),
    };
    this.canvasRows.clear();
    this.state = {
      ...this.state,
      runtime: { runsByNodeId },
      document: { ...document, nodesById: { ...document.nodesById, [nodeId]: value } },
    };
    if (emit) this.emit([{ table: 'nodes', id: nodeId, value }], true);
  }
}

export let store: WorkspaceStore;
export const initializeStore = (value: WorkspaceStore) => {
  store = value;
};
export function useWorkspaceSelector<T>(select: (state: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
export const useNode = (nodeId: string): GraphNode | undefined =>
  useWorkspaceSelector(({ document }) => document.nodesById[nodeId]);
export const useNodeView = (canvasId: string, nodeId: string) =>
  useWorkspaceSelector(
    ({ viewStateByCanvasId }) => viewStateByCanvasId[canvasId]?.nodes[nodeId] ?? defaultNodeView,
  );
export const useNodeDraft = (nodeId: string): Draft | undefined =>
  useWorkspaceSelector(({ draftsByNodeId }) => draftsByNodeId[nodeId]);
export const useNodeRun = (nodeId: string): GenerationRun | undefined =>
  useWorkspaceSelector(({ runtime }) => runtime.runsByNodeId[nodeId]);
export const executeHistoryCommand = (command: HistoryCommand) => {
  const { interaction } = store.get();
  const selection = window.getSelection();
  const scope = resolveFocusScope(
    document.activeElement,
    Boolean(interaction.activeSelection || selection?.toString()),
    Boolean(interaction.selectedNodeIds.length || interaction.selectedInkIds.length),
  );
  if (scope === 'text' && !interaction.readOnly) selection?.removeAllRanges();
  store.executeHistoryCommand(command, scope);
};
