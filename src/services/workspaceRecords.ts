import { READING_PIN_COLORS, READING_ZOOM_MAX, READING_ZOOM_MIN } from '../core/reading';
import {
  MAX_EDGE_WAYPOINTS,
  MAX_LABEL_OFFSET_RATIO,
  NODE_MIN_SIZE,
  type WorkspaceRecords,
} from '../core/types';
import type { LegacyWorkspace } from './migrations';

export function assert(condition: unknown, message = '工作区文件格式不正确。'): asserts condition {
  if (!condition) throw new Error(message);
}
const string = (value: unknown): value is string => typeof value === 'string';
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const integer = (value: unknown): value is number =>
  finite(value) && Number.isSafeInteger(value) && value >= 0;
const list = (value: unknown): value is unknown[] => Array.isArray(value);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value: object, fields: string) =>
  Object.keys(value).every((key) => fields.split(' ').includes(key));
const optional = (value: unknown, test: (input: unknown) => boolean) => value === undefined || test(value);
export const isHash = (value: unknown): value is string => string(value) && /^[0-9a-f]{64}$/.test(value);
const stableId = (value: unknown): value is string =>
  string(value) && value.length > 0 && !Object.hasOwn(Object.prototype, value);
const point = (value: unknown) => record(value) && finite(value.x) && finite(value.y);
const labelVector = (p: unknown, maximum: number) =>
  record(p) && only(p, 'x y') && finite(p.x) && finite(p.y) && Math.hypot(p.x, p.y) <= maximum + 1e-6;
const edgeLabel = (v: {
  label?: unknown;
  labelT?: unknown;
  labelOffset?: unknown;
  labelPosition?: unknown;
}) =>
  optional(v.label, (label) => string(label) && label.length <= 80) &&
  optional(v.labelT, (t) => finite(t) && t >= 0 && t <= 1) &&
  optional(v.labelOffset, (p) => labelVector(p, 96)) &&
  optional(
    v.labelPosition,
    (p) =>
      record(p) &&
      only(p, 'progress offset') &&
      finite(p.progress) &&
      p.progress >= 0 &&
      p.progress <= 1 &&
      labelVector(p.offset, MAX_LABEL_OFFSET_RATIO),
  );
const edgeWaypoint = (v: unknown) => record(v) && point(v) && edgeLabel(v);
const edgePort = (v: unknown) =>
  record(v) &&
  only(v, 'side offset') &&
  string(v.side) &&
  ['left', 'right', 'top', 'bottom'].includes(v.side) &&
  finite(v.offset) &&
  v.offset >= 0 &&
  v.offset <= 1;
const rect = (value: unknown) =>
  point(value) &&
  record(value) &&
  finite(value.width) &&
  value.width >= 0 &&
  finite(value.height) &&
  value.height >= 0;
const rotation = (value: unknown) => value === 0 || value === 90 || value === 180 || value === 270;
const viewport = (value: unknown) =>
  record(value) && point(value) && finite(value.zoom) && value.zoom >= 0.15 && value.zoom <= 3;
const orderedSize = (value: unknown, maximum: number) => finite(value) && value > 0 && value <= maximum;

function validateTabs(
  workspace: {
    activeCanvasId: string;
    openCanvasIds?: string[];
    closedTabs?: WorkspaceRecords['workspace']['closedTabs'];
  },
  canvasIds: Set<string>,
) {
  const { activeCanvasId, openCanvasIds = [...canvasIds], closedTabs = [] } = workspace;
  assert(
    Array.isArray(openCanvasIds) &&
      openCanvasIds.includes(activeCanvasId) &&
      new Set(openCanvasIds).size === openCanvasIds.length &&
      openCanvasIds.every((id) => canvasIds.has(id)),
  );
  assert(
    Array.isArray(closedTabs) &&
      closedTabs.every(
        (tab) =>
          tab && canvasIds.has(tab.canvasId) && !openCanvasIds.includes(tab.canvasId) && integer(tab.index),
      ),
  );
  assert(new Set(closedTabs.map((tab) => tab.canvasId)).size === closedTabs.length);
}
function validateProvider(value: unknown) {
  assert(
    record(value) &&
      ['chat', 'responses'].includes(String(value.protocol)) &&
      string(value.baseUrl) &&
      string(value.model),
  );
}
function validateSelection(selection: unknown) {
  assert(
    record(selection) &&
      ['whole', 'text', 'rect', 'lasso'].includes(String(selection.kind)) &&
      string(selection.quote),
  );
  assert(
    optional(selection.pageIndex, integer) &&
      optional(selection.startOffset, integer) &&
      optional(selection.endOffset, (end) => integer(end) && end >= Number(selection.startOffset ?? 0)),
  );
  assert(
    optional(selection.rects, (rects) => list(rects) && rects.every(rect)) &&
      optional(selection.polygon, (polygon) => list(polygon) && polygon.every(point)),
  );
}
function validateGraph(
  seen: Map<string, { canvasId: string; references: { sourceId: string; inkLink?: unknown }[] }>,
  allowInk = false,
) {
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    assert(!visiting.has(id), '引用关系存在循环。');
    const node = seen.get(id);
    assert(node, '找不到引用来源。');
    visiting.add(id);
    for (const ref of node.references) {
      if (allowInk && ref.inkLink) continue;
      assert(seen.get(ref.sourceId)?.canvasId === node.canvasId, '引用来源不在当前画布中。');
      visit(ref.sourceId);
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of seen.keys()) visit(id);
}

export function validateLegacyWorkspace(value: unknown): LegacyWorkspace {
  const workspace = value as LegacyWorkspace;
  assert(workspace?.version === 1, '不支持这个工作区版本。');
  assert(
    Array.isArray(workspace.canvases) && workspace.canvases.length > 0 && workspace.canvases.length <= 200,
  );
  const canvases = new Set<string>();
  for (const canvas of workspace.canvases) {
    const nodes = new Map<string, { canvasId: string; references: { sourceId: string }[] }>();
    assert(
      canvas &&
        stableId(canvas.id) &&
        !canvases.has(canvas.id) &&
        string(canvas.title) &&
        viewport(canvas.viewport),
    );
    canvases.add(canvas.id);
    assert(Array.isArray(canvas.nodes) && canvas.nodes.length <= 10000 && Array.isArray(canvas.ink));
    assert(optional(canvas.referenceOpacity, (v) => finite(v) && v >= 0 && v <= 1));
    for (const node of canvas.nodes) {
      assert(
        node &&
          stableId(node.id) &&
          !nodes.has(node.id) &&
          ['document', 'conversation', 'question'].includes(node.kind),
      );
      assert(rect(node) && orderedSize(node.width, 4000) && orderedSize(node.height, 8000));
      assert(
        [node.title, node.content, node.question, node.answer, node.createdAt].every(string) &&
          ['draft', 'generating', 'answered', 'error'].includes(node.status),
      );
      assert(
        typeof node.collapsed === 'boolean' &&
          optional(node.archivedAt, string) &&
          optional(node.assetId, stableId),
      );
      assert(
        optional(node.pageIndex, integer) &&
          optional(node.pdfZoom, (zoom) => finite(zoom) && zoom >= 0.5 && zoom <= 3) &&
          optional(node.rotation, rotation),
      );
      assert(
        optional(node.scrollLeft, (v) => finite(v) && v >= 0) &&
          optional(node.scrollTop, (v) => finite(v) && v >= 0),
      );
      assert(
        optional(node.dock, (side) => ['left', 'right', 'top', 'bottom'].includes(String(side))) &&
          optional(node.dockSize, (size) => orderedSize(size, 3000)),
      );
      assert(optional(node.documentFormat, (format) => format === 'markdown' || format === 'text'));
      assert(optional(node.image, validLegacyImage));
      assert(
        optional(
          node.messages,
          (messages) =>
            list(messages) &&
            messages.every(
              (message) =>
                record(message) &&
                (message.role === 'user' || message.role === 'assistant') &&
                string(message.content),
            ),
        ),
      );
      assert(Array.isArray(node.references) && (node.kind === 'question' || !node.references.length));
      const refs = new Set<string>();
      for (const ref of node.references) {
        assert(
          ref &&
            stableId(ref.id) &&
            !refs.has(ref.id) &&
            stableId(ref.sourceId) &&
            optional(ref.route, point),
        );
        refs.add(ref.id);
        validateSelection(ref.selection);
        assert(
          optional(ref.selection.image, validLegacyImage) &&
            optional(ref.selection.conversationSnapshot, string),
        );
      }
      nodes.set(node.id, { canvasId: canvas.id, references: node.references });
    }
    for (const stroke of canvas.ink) {
      assert(stroke && stableId(stroke.id) && string(stroke.color) && Array.isArray(stroke.points));
      assert(
        optional(stroke.sourceId, (id) => string(id) && nodes.get(id)?.canvasId === canvas.id) &&
          optional(stroke.pageIndex, integer) &&
          optional(stroke.width, (width) => orderedSize(width, 100)),
      );
      for (const p of stroke.points) {
        assert(point(p) && finite(p.pressure));
        if (p.anchor)
          assert(
            nodes.get(p.anchor.sourceId)?.canvasId === canvas.id &&
              point(p.anchor.point) &&
              optional(p.anchor.pageIndex, integer),
          );
      }
    }
    validateGraph(nodes);
  }
  validateTabs(workspace, canvases);
  validateProvider(workspace.provider);
  return workspace;
}

const validLegacyImage = (v: unknown) =>
  string(v) && v.length <= 24 * 1024 * 1024 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v);

function validateV2Selection(selection: unknown) {
  validateSelection(selection);
  assert(
    record(selection) &&
      only(selection, 'kind quote turnId pageIndex rects polygon startOffset endOffset imageAssetId') &&
      optional(selection.turnId, stableId) &&
      optional(selection.imageAssetId, isHash),
  );
}

export function validateRecords(value: unknown): WorkspaceRecords {
  const data = value as WorkspaceRecords;
  const ws = data?.workspace;
  assert(ws?.version === 2, '不支持这个工作区版本。');
  assert(only(ws, 'id version name activeCanvasId openCanvasIds closedTabs provider nextSeq updatedAt'));
  assert(
    stableId(ws.id) &&
      string(ws.name) &&
      string(ws.updatedAt) &&
      integer(ws.nextSeq) &&
      Array.isArray(ws.openCanvasIds) &&
      Array.isArray(ws.closedTabs),
  );
  validateProvider(ws.provider);
  assert(
    only(ws.provider, 'preset protocol baseUrl model contextWindow') &&
      optional(ws.provider.contextWindow, integer) &&
      optional(ws.provider.preset, (preset) =>
        ['openai', 'deepseek', 'anthropic', 'openrouter', 'ollama', 'custom'].includes(String(preset)),
      ),
  );
  assert(
    Array.isArray(data.canvases) &&
      data.canvases.length > 0 &&
      data.canvases.length <= 200 &&
      Array.isArray(data.nodes) &&
      Array.isArray(data.ink) &&
      Array.isArray(data.viewStates) &&
      Array.isArray(data.drafts),
  );
  const canvases = new Set<string>();
  for (const canvas of data.canvases) {
    assert(
      canvas &&
        only(canvas, 'id workspaceId title createdAt') &&
        stableId(canvas.id) &&
        !canvases.has(canvas.id) &&
        canvas.workspaceId === ws.id &&
        string(canvas.title) &&
        string(canvas.createdAt),
    );
    canvases.add(canvas.id);
  }
  validateTabs(ws, canvases);
  const nodes = new Map<string, WorkspaceRecords['nodes'][number]>();
  const turns = new Set<string>();
  const seq = new Set<number>();
  const acceptSeq = (number: number) => {
    assert(integer(number) && number < ws.nextSeq && !seq.has(number));
    seq.add(number);
  };
  const count = new Map<string, number>();
  for (const node of data.nodes) {
    assert(
      node &&
        only(
          node,
          'id canvasId seq kind title content documentFormat imageAssetId assetId pageCount turns references frozenInputs collapsed archivedAt createdAt captureId x y width height',
        ),
    );
    assert(stableId(node.id) && !nodes.has(node.id) && canvases.has(node.canvasId));
    count.set(node.canvasId, (count.get(node.canvasId) ?? 0) + 1);
    assert((count.get(node.canvasId) ?? 0) <= 10000);
    assert(
      (node.kind === 'document' || node.kind === 'dialog') &&
        rect(node) &&
        node.width >= NODE_MIN_SIZE.width &&
        node.height >= NODE_MIN_SIZE.height &&
        node.width <= 4000 &&
        node.height <= 8000,
    );
    acceptSeq(node.seq);
    assert(
      [node.title, node.content, node.createdAt].every(string) &&
        typeof node.collapsed === 'boolean' &&
        optional(node.archivedAt, string) &&
        optional(node.captureId, string),
    );
    assert(
      optional(node.assetId, isHash) &&
        optional(node.imageAssetId, isHash) &&
        optional(node.pageCount, integer),
    );
    assert(optional(node.documentFormat, (format) => format === 'text' || format === 'markdown'));
    assert(Array.isArray(node.references) && Array.isArray(node.turns));
    assert(
      node.kind === 'dialog'
        ? !node.content && !node.assetId && !node.imageAssetId && !node.documentFormat
        : !node.turns.length &&
            !node.references.length &&
            !node.frozenInputs &&
            (!node.assetId || !node.content),
    );
    let previousSeq = node.seq;
    for (const turn of node.turns) {
      assert(
        turn &&
          only(turn, 'id seq question answer status error imageAssetIds createdAt') &&
          stableId(turn.id) &&
          !turns.has(turn.id) &&
          ['streaming', 'answered', 'error'].includes(turn.status) &&
          [turn.question, turn.answer, turn.createdAt].every(string),
      );
      assert(
        optional(turn.error, string) &&
          optional(turn.imageAssetIds, (images) => list(images) && images.every(isHash)),
      );
      acceptSeq(turn.seq);
      assert(turn.seq > previousSeq);
      previousSeq = turn.seq;
      turns.add(turn.id);
    }
    const refs = new Set<string>();
    for (const ref of node.references) {
      assert(
        ref &&
          only(
            ref,
            'id sourceId selection inkLink route routes fromAnchor toAnchor color opacity label labelT labelOffset labelPosition',
          ) &&
          stableId(ref.id) &&
          !refs.has(ref.id) &&
          stableId(ref.sourceId) &&
          optional(ref.route, edgeWaypoint) &&
          optional(
            ref.routes,
            (pts) => list(pts) && pts.length <= MAX_EDGE_WAYPOINTS && pts.every(edgeWaypoint),
          ) &&
          optional(ref.fromAnchor, edgePort) &&
          optional(ref.toAnchor, edgePort) &&
          optional(ref.color, (c) => string(c) && c.length <= 40) &&
          optional(ref.opacity, (v) => finite(v) && v >= 0.1 && v <= 1) &&
          edgeLabel(ref),
      );
      refs.add(ref.id);
      validateV2Selection(ref.selection);
      if (ref.inkLink !== undefined) {
        const link = ref.inkLink;
        assert(
          record(link) &&
            only(link, 'strokeId at from') &&
            stableId(link.strokeId) &&
            point(link.at) &&
            point(link.from) &&
            isHash(ref.selection.imageAssetId) &&
            !!ref.selection.rects?.length &&
            ['lasso', 'rect'].includes(ref.selection.kind),
        );
      }
    }
    assert(optional(node.frozenInputs, list));
    const frozen = new Set<string>();
    for (const block of node.frozenInputs ?? []) {
      assert(
        block &&
          only(block, 'id seq parentIds sourceTitle kind text assetId imageAssetId selection inkLink') &&
          stableId(block.id) &&
          !frozen.has(block.id) &&
          integer(block.seq) &&
          ['document', 'turn', 'image'].includes(block.kind) &&
          string(block.sourceTitle) &&
          string(block.text),
      );
      assert(
        Array.isArray(block.parentIds) &&
          block.parentIds.every(stableId) &&
          optional(block.assetId, isHash) &&
          optional(block.imageAssetId, isHash),
      );
      if (block.inkLink !== undefined) {
        const link = block.inkLink;
        assert(
          record(link) &&
            only(link, 'strokeId at from') &&
            stableId(link.strokeId) &&
            point(link.at) &&
            point(link.from),
        );
      }
      frozen.add(block.id);
      if (block.selection) validateV2Selection(block.selection);
    }
    validateGraph(
      new Map(
        (node.frozenInputs ?? []).map((block) => [
          block.id,
          {
            canvasId: node.canvasId,
            references: block.parentIds.map((sourceId) => ({ sourceId })),
          },
        ]),
      ),
    );
    nodes.set(node.id, node);
  }
  validateGraph(nodes, true);
  assert([...turns].every((id) => !nodes.has(id)));
  for (const node of nodes.values())
    for (const ref of node.references) {
      const source = nodes.get(ref.sourceId);
      const turnId = ref.selection.turnId;
      if (turnId !== undefined)
        assert(source?.turns.some((turn) => turn.id === turnId && turn.status === 'answered'));
    }
  const inkIds = new Set<string>();
  for (const stroke of data.ink) {
    assert(
      stroke &&
        only(stroke, 'id canvasId points anchor color width') &&
        stableId(stroke.id) &&
        !inkIds.has(stroke.id) &&
        canvases.has(stroke.canvasId) &&
        Array.isArray(stroke.points) &&
        string(stroke.color) &&
        orderedSize(stroke.width, 100),
    );
    inkIds.add(stroke.id);
    assert(stroke.points.every((p) => p && only(p, 'x y pressure') && point(p) && finite(p.pressure)));
    const anchor = stroke.anchor;
    if (anchor) {
      assert(nodes.get(anchor.sourceId)?.canvasId === stroke.canvasId);
      if (anchor.kind === 'page') assert(integer(anchor.pageIndex) && point(anchor.point));
      else
        assert(
          anchor.kind === 'text' &&
            integer(anchor.blockIndex) &&
            integer(anchor.charStart) &&
            integer(anchor.charEnd) &&
            anchor.charStart < anchor.charEnd &&
            point(anchor.offsetPx),
        );
    }
  }
  const views = new Set<string>();
  for (const view of data.viewStates) {
    assert(
      view &&
        only(
          view,
          'canvasId viewport nodes dock dockSize dockFollowPaused dockOffsets dockBaselines referenceOpacity reading',
        ) &&
        canvases.has(view.canvasId) &&
        !views.has(view.canvasId) &&
        viewport(view.viewport) &&
        record(view.nodes),
    );
    views.add(view.canvasId);
    assert(
      record(view.dock) &&
        only(view.dock, 'left right') &&
        Object.values(view.dock).every((id) => optional(id, stableId)) &&
        record(view.dockSize) &&
        record(view.dockFollowPaused) &&
        record(view.dockOffsets) &&
        record(view.dockBaselines),
    );
    assert(
      [view.dockSize.left, view.dockSize.right].every((size) => orderedSize(size, 3000)) &&
        [view.dockOffsets.left, view.dockOffsets.right, ...Object.values(view.dockBaselines)].every(finite) &&
        [view.dockFollowPaused.left, view.dockFollowPaused.right].every(
          (paused) => typeof paused === 'boolean',
        ),
    );
    assert(finite(view.referenceOpacity) && view.referenceOpacity >= 0 && view.referenceOpacity <= 1);
    const { reading } = view;
    if (reading !== undefined) {
      assert(record(reading) && only(reading, 'nodeId popoverSide zoom fit scrollTop pins open free'));
      assert(optional(reading.popoverSide, (side) => side === 'left' || side === 'right'));
      const doc = nodes.get(reading.nodeId);
      assert(doc?.canvasId === view.canvasId && doc.kind === 'document');
      assert(
        finite(reading.zoom) &&
          reading.zoom >= READING_ZOOM_MIN &&
          reading.zoom <= READING_ZOOM_MAX &&
          typeof reading.fit === 'boolean' &&
          finite(reading.scrollTop) &&
          reading.scrollTop >= 0,
      );
      assert(
        record(reading.pins) &&
          Object.entries(reading.pins).every(
            ([id, index]) => stableId(id) && integer(index) && index < READING_PIN_COLORS,
          ),
      );
      assert(
        list(reading.open) &&
          reading.open.every(stableId) &&
          new Set(reading.open).size === reading.open.length,
      );
      assert(
        record(reading.free) &&
          Object.entries(reading.free).every(([id, position]) => stableId(id) && point(position)),
      );
    }
    for (const [id, node] of Object.entries(view.nodes)) {
      if (nodes.get(id)?.canvasId !== view.canvasId) continue;
      assert(
        node &&
          only(node, 'scrollTop scrollLeft pageIndex pdfZoom rotation') &&
          integer(node.pageIndex) &&
          finite(node.scrollTop) &&
          node.scrollTop >= 0 &&
          finite(node.scrollLeft) &&
          node.scrollLeft >= 0 &&
          finite(node.pdfZoom) &&
          node.pdfZoom >= 0.5 &&
          node.pdfZoom <= 3 &&
          rotation(node.rotation),
      );
    }
  }
  const drafts = new Set<string>();
  for (const draft of data.drafts) {
    assert(
      draft &&
        only(draft, 'nodeId text imageAssetIds updatedAt') &&
        !drafts.has(draft.nodeId) &&
        nodes.get(draft.nodeId)?.kind === 'dialog' &&
        string(draft.text) &&
        string(draft.updatedAt) &&
        Array.isArray(draft.imageAssetIds) &&
        draft.imageAssetIds.every(isHash),
    );
    drafts.add(draft.nodeId);
  }
  return data;
}
