import { createQuestion, vacantPositionNear } from '../../core/graph';
import { transferPdfFocus } from '../../services/readingPosition';
import { dockSide, dockLayout } from '../../core/docking';
import { dockRevealViewport, undockPosition, undockRevealViewport } from '../../core/placement';
import { allocatePinColor, defaultReadingView } from '../../core/reading';
import { store } from '../../core/store';
import {
  questionDefaultSize,
  type Canvas,
  type GraphNode,
  type InputSource,
  type Point,
  type ReadingViewState,
} from '../../core/types';

const remembered = new Map<
  string,
  Pick<ReadingViewState, 'pins' | 'free' | 'zoom' | 'fit' | 'scrollTop' | 'popoverSide'>
>();

export function enterReading(canvasId: string, nodeId: string) {
  store.interact({ activeSelection: undefined, arrowState: { kind: 'idle' }, contextMenu: undefined });
  const saved = remembered.get(`${canvasId}:${nodeId}`);
  const nodes = store.get().document.nodesById;
  if (nodes[nodeId]) transferPdfFocus(nodes[nodeId], true);
  const pins = saved
    ? Object.fromEntries(
        Object.entries(saved.pins).filter(([id]) => {
          const node = nodes[id];
          return node && !node.archivedAt && node.canvasId === canvasId;
        }),
      )
    : {};
  const free = saved
    ? Object.fromEntries(Object.entries(saved.free).filter(([id]) => Object.hasOwn(pins, id)))
    : {};
  const base = defaultReadingView(nodeId);
  const next: ReadingViewState = saved ? { ...base, ...saved, pins, free } : base;
  store.view(canvasId, (view) => ({ ...view, reading: next }));
}

export function updateReading(canvasId: string, patch: Partial<ReadingViewState>) {
  store.view(canvasId, (view) => (view.reading ? { ...view, reading: { ...view.reading, ...patch } } : view));
}

// 仅清理本次阅读中新建的节点，保留画布上原有的空对话。
const created = new WeakSet<GraphNode>();
function discardEmpty(canvasId: string, ids: string[]) {
  const { document, draftsByNodeId } = store.get();
  for (const id of ids) {
    const node = document.nodesById[id];
    const draft = draftsByNodeId[id];
    if (created.has(node) && !node.turns.length && !draft?.text.trim() && !draft?.imageAssetIds.length)
      store.discardNode(canvasId, id);
  }
}

export function leaveReading(
  canvasId: string,
  splitWidth?: number,
  height = globalThis.innerHeight ?? Infinity,
) {
  const reading = store.getCanvas(canvasId)?.view.reading;
  if (!reading) return;
  const doc = store.get().document.nodesById[reading.nodeId];
  if (doc) transferPdfFocus(doc, false);
  discardEmpty(canvasId, reading.open);
  const nodes = store.get().document.nodesById;
  const pins = Object.fromEntries(
    Object.entries(reading.pins).filter(([id]) => {
      const node = nodes[id];
      return node && !node.archivedAt && node.canvasId === canvasId;
    }),
  );
  const free = Object.fromEntries(Object.entries(reading.free).filter(([id]) => Object.hasOwn(pins, id)));
  remembered.set(`${canvasId}:${reading.nodeId}`, {
    pins,
    free,
    popoverSide: reading.popoverSide ?? 'right',
    zoom: reading.zoom,
    fit: reading.fit,
    scrollTop: reading.scrollTop,
  });
  const before = splitWidth === undefined ? undefined : store.getCanvas(canvasId);
  store.view(canvasId, (view) => ({
    ...view,
    reading: undefined,
    dockSize: splitWidth === undefined ? view.dockSize : { ...view.dockSize, left: splitWidth },
  }));
  if (splitWidth !== undefined && before) {
    store.dock(canvasId, reading.nodeId, 'left');
    const after = store.getCanvas(canvasId)!;
    const viewport = dockRevealViewport(before, after, reading.nodeId, 'left', {
      width: splitWidth * 2,
      height,
    });
    if (viewport) store.view(canvasId, (view) => ({ ...view, viewport }));
  }
}

// 显式选择画布时让当前文档回到浮动状态，搜索、导出等退出路径保留停靠。
export function returnToCanvas(canvasId: string, area: HTMLElement | null) {
  const current = store.getCanvas(canvasId);
  const id = current?.view.reading?.nodeId;
  if (!current || !id) return;
  const side = dockSide(current.view, id);
  leaveReading(canvasId);
  if (!side || store.get().interaction.readOnly) return;
  store.dock(canvasId, id);
  const after = store.getCanvas(canvasId)!;
  const at = undockPosition(after, id, side);
  if (at) store.node(canvasId, id, at, '浮动文档避让');
  if (!area) return;
  const { clientWidth: width, clientHeight: height } = area;
  const { insets } = dockLayout(after, width, height);
  const viewport = undockRevealViewport(store.getCanvas(canvasId)!, id, {
    x: insets.left,
    y: 88,
    width: width - insets.left - insets.right,
    height: Math.max(1, height - 88),
  });
  store.view(canvasId, (v) => ({ ...v, viewport }));
}

export function readingActions(canvas: Canvas, doc: GraphNode, reading: ReadingViewState) {
  const { pins, open, free } = reading;
  const setOpen = (next: string[]) => {
    updateReading(canvas.id, { open: next });
    discardEmpty(
      canvas.id,
      open.filter((id) => !next.includes(id)),
    );
  };
  const close = (ids: string[]) => setOpen(open.filter((id) => !ids.includes(id)));
  const toggle = (id: string) => {
    if (open.includes(id)) close([id]);
    else setOpen([...open.filter((key) => Object.hasOwn(pins, key)), id]);
  };
  const pin = (id: string, position?: Point) => {
    const nextPins = { ...pins };
    const nextFree = { ...free };
    if (position || !Object.hasOwn(pins, id)) {
      nextPins[id] = allocatePinColor(pins, id);
      if (position) nextFree[id] = position;
    } else {
      delete nextPins[id];
      delete nextFree[id];
    }
    updateReading(canvas.id, { pins: nextPins, free: nextFree });
    if (!Object.hasOwn(nextPins, id)) close(open.filter((key) => key !== id && !Object.hasOwn(pins, key)));
  };
  const ask = (source: InputSource, relativeY: number) => {
    const sources = [source];
    const size = questionDefaultSize(sources);
    const at = vacantPositionNear(
      canvas,
      { x: doc.x + doc.width + 80, y: doc.y + relativeY * doc.height },
      size,
    );
    const dialog = createQuestion(canvas, sources, at, size);
    store.canvas(canvas.id, (current) => ({ ...current, nodes: [...current.nodes, dialog] }), '引出提问');
    created.add(store.get().document.nodesById[dialog.id]);
    toggle(dialog.id);
    return dialog.id;
  };
  return { toggle, close, pin, ask };
}
