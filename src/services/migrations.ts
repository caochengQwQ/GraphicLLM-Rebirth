import {
  uid,
  defaultCanvasView,
  defaultNodeView,
  INTERRUPTED,
  NODE_MIN_SIZE,
  type Asset,
  type CanvasViewState,
  type Draft,
  type GraphNode,
  type InkPoint,
  type InkStroke,
  type NodeViewState,
  type Point,
  type ProviderSettings,
  type Reference,
  type Rect,
  type Turn,
  type Viewport,
  type WorkspaceData,
  type WorkspaceMeta,
} from '../core/types';
import { makeAsset, parseDataUrl } from './assets';

type LegacySelection = Omit<Reference['selection'], 'turnId' | 'imageAssetId'> & {
  image?: string;
  conversationSnapshot?: string;
};
interface LegacyMessage {
  role: 'user' | 'assistant';
  content: string;
}
interface LegacyNode extends Rect {
  id: string;
  kind: 'document' | 'question' | 'conversation';
  title: string;
  content: string;
  documentFormat?: GraphNode['documentFormat'];
  question: string;
  answer: string;
  status: 'draft' | 'generating' | 'answered' | 'error';
  error?: string;
  answerMode?: 'demo' | 'remote';
  references: (Omit<Reference, 'selection'> & { selection: LegacySelection })[];
  collapsed: boolean;
  archivedAt?: string;
  createdAt: string;
  captureId?: string;
  image?: string;
  assetId?: string;
  pageCount?: number;
  pageIndex: number;
  pdfZoom: number;
  rotation: NodeViewState['rotation'];
  scrollTop?: number;
  scrollLeft?: number;
  dock?: 'left' | 'right' | 'top' | 'bottom';
  dockSize?: number;
  messages?: LegacyMessage[];
}
interface LegacyStroke {
  id: string;
  points: (InkPoint & { anchor?: { sourceId: string; pageIndex?: number; point: Point } })[];
  sourceId?: string;
  pageIndex?: number;
  width?: number;
  color: string;
}
export interface LegacyWorkspace {
  version: 1;
  activeCanvasId: string;
  openCanvasIds?: string[];
  closedTabs?: WorkspaceMeta['closedTabs'];
  canvases: {
    id: string;
    title: string;
    nodes: LegacyNode[];
    ink: LegacyStroke[];
    viewport: Viewport;
    referenceOpacity?: number;
  }[];
  provider: ProviderSettings & { mode?: 'demo' | 'remote' };
}
export interface LegacyAsset {
  id: string;
  name: string;
  data: Blob | ArrayBuffer;
}

export function pairedTurns(messages: LegacyMessage[]) {
  const pairs: { question: string; answer: string }[] = [];
  for (let i = 0; i + 1 < messages.length; i++) {
    if (messages[i].role === 'user' && messages[i + 1].role === 'assistant') {
      pairs.push({ question: messages[i].content, answer: messages[i + 1].content });
      i++;
    }
  }
  return pairs;
}

export function splitConversation(content: string) {
  const headings = [...content.matchAll(/^\*\*(我|AI)：\*\*[ \t]*/gm)];
  if (!headings.length || content.slice(0, headings[0].index).trim()) return [];
  return pairedTurns(
    headings.map((heading, index) => ({
      role: heading[1] === '我' ? 'user' : 'assistant',
      content: content.slice(heading.index + heading[0].length, headings[index + 1]?.index).trim(),
    })),
  );
}

function convertStroke(canvasId: string, stroke: LegacyStroke, nodes: Map<string, LegacyNode>): InkStroke[] {
  const strokes: InkStroke[] = [];
  let last: InkStroke | undefined;
  let unrotatedOrigin: Point | undefined;
  let worldOrigin: Point | undefined;
  for (const { x, y, pressure, anchor: oldAnchor } of stroke.points) {
    const sourceId = oldAnchor?.sourceId ?? stroke.sourceId;
    const pageIndex = oldAnchor?.pageIndex ?? stroke.pageIndex;
    const source = sourceId ? nodes.get(sourceId) : undefined;
    const point = oldAnchor?.point ?? { x, y };
    const anchor =
      sourceId && pageIndex !== undefined ? { kind: 'page' as const, sourceId, pageIndex, point } : undefined;
    if (
      !last ||
      last.anchor?.sourceId !== anchor?.sourceId ||
      (last.anchor?.kind === 'page' && last.anchor.pageIndex !== anchor?.pageIndex)
    ) {
      last = {
        id: strokes.length ? `${stroke.id}:part:${strokes.length}` : stroke.id,
        canvasId,
        color: stroke.color,
        width: stroke.width ?? 3,
        points: [],
        anchor,
      };
      strokes.push(last);
      worldOrigin = { x, y };
      unrotatedOrigin = point;
    }
    const baselineWidth = Math.max(1, (source?.width ?? 440) - 44);
    const baselineHeight = source ? Math.max(1, source.height - 106) : baselineWidth;
    const origin = unrotatedOrigin ?? point;
    const coord = anchor
      ? oldAnchor && worldOrigin && source?.rotation === 0 && (source.pdfZoom ?? 1) === 1
        ? { x: x - worldOrigin.x, y: y - worldOrigin.y }
        : { x: (point.x - origin.x) * baselineWidth, y: (point.y - origin.y) * baselineHeight }
      : !oldAnchor && stroke.sourceId && source
        ? {
            x: source.x + point.x * source.width - (source.scrollLeft ?? 0),
            y: source.y + point.y * source.height - (source.scrollTop ?? 0),
          }
        : { x, y };
    last.points.push({ ...coord, pressure });
  }
  return strokes;
}

export async function migrateV1ToV2(
  legacy: LegacyWorkspace,
  legacyAssets: LegacyAsset[] = [],
): Promise<WorkspaceData> {
  const workspaceId = legacy.canvases[0].id;
  const assets = new Map<string, Asset>();
  const pdfIds = new Map<string, string>();
  for (const { id, name, data } of legacyAssets) {
    const asset = await makeAsset(new Blob([data], { type: 'application/pdf' }), name);
    pdfIds.set(id, asset.hash);
    assets.set(asset.hash, asset);
  }
  const imageIds = new Map<string, string>();
  const storeImage = async (image?: string) => {
    if (!image) return undefined;
    const existing = imageIds.get(image);
    if (existing) return existing;
    const asset = await makeAsset(parseDataUrl(image), '');
    if (!assets.has(asset.hash)) assets.set(asset.hash, asset);
    imageIds.set(image, asset.hash);
    return asset.hash;
  };

  const epoch = '1970-01-01T00:00:00.000Z';
  const nodes: GraphNode[] = [];
  const drafts: Draft[] = [];
  const ink: InkStroke[] = [];
  const viewStates: CanvasViewState[] = [];
  const ids = new Set(legacy.canvases.flatMap((canvas) => canvas.nodes.map((node) => node.id)));
  const usedNodeIds = new Set<string>();
  const inkIds = new Set<string>();
  let seq = 1;
  const turnId = (nodeId: string, index: number) => {
    let id = `${nodeId}:turn:${index}`;
    while (ids.has(id)) id += ':';
    ids.add(id);
    return id;
  };
  for (const canvas of legacy.canvases) {
    const view = {
      ...defaultCanvasView(canvas.id),
      viewport: { ...canvas.viewport },
      referenceOpacity: canvas.referenceOpacity ?? defaultCanvasView(canvas.id).referenceOpacity,
    };
    viewStates.push(view);
    const converted = new Map<string, GraphNode>();
    for (const old of canvas.nodes) {
      let id = old.id;
      if (usedNodeIds.has(id)) {
        id = `${canvas.id}:${old.id}`;
        while (ids.has(id)) id += ':';
        ids.add(id);
      }
      usedNodeIds.add(id);
      const node: GraphNode = {
        id,
        canvasId: canvas.id,
        seq: seq++,
        kind: old.kind === 'document' ? 'document' : 'dialog',
        title: old.title,
        content: '',
        turns: [],
        references: [],
        createdAt: old.createdAt,
        x: old.x,
        y: old.y,
        width: Math.max(old.width, NODE_MIN_SIZE.width),
        height: Math.max(old.height, NODE_MIN_SIZE.height),
        collapsed: old.collapsed,
        archivedAt: old.archivedAt,
        captureId: old.captureId,
      };
      const imageAssetId = await storeImage(old.image);
      if (old.kind === 'document') {
        node.documentFormat = old.documentFormat ?? 'markdown';
        node.assetId = old.assetId === undefined ? undefined : pdfIds.get(old.assetId);
        if (old.assetId && !node.assetId) throw new Error('工作区缺少 PDF 原文件。');
        node.pageCount = old.pageCount;
        if (node.assetId || imageAssetId) delete node.documentFormat;
        node.imageAssetId = imageAssetId;
        node.content = node.assetId ? '' : old.content;
      } else if (old.kind === 'question') {
        if (old.answerMode === 'demo' || old.status === 'draft' || (old.status === 'error' && !old.answer)) {
          drafts.push({
            nodeId: node.id,
            text: old.question,
            imageAssetIds: imageAssetId ? [imageAssetId] : [],
            updatedAt: old.createdAt,
          });
        } else {
          node.turns.push({
            id: turnId(node.id, 1),
            seq: seq++,
            question: old.question,
            answer: old.answer,
            status: old.status === 'answered' ? 'answered' : 'error',
            error: old.status === 'generating' ? INTERRUPTED : old.error,
            imageAssetIds: imageAssetId ? [imageAssetId] : undefined,
            createdAt: old.createdAt,
          });
        }
      } else {
        const pairs = old.messages ? pairedTurns(old.messages) : splitConversation(old.content);
        if (!old.messages && !pairs.length && old.content) {
          node.kind = 'document';
          node.documentFormat = 'text';
          node.content = old.content;
        } else {
          node.turns = pairs.map((pair, index) => ({
            ...pair,
            id: turnId(node.id, index + 1),
            seq: seq++,
            status: 'answered',
            createdAt: old.createdAt,
          }));
        }
      }
      converted.set(old.id, node);
      nodes.push(node);
      view.nodes[node.id] = {
        scrollTop: old.scrollTop ?? defaultNodeView.scrollTop,
        scrollLeft: old.scrollLeft ?? defaultNodeView.scrollLeft,
        pageIndex: old.pageIndex ?? defaultNodeView.pageIndex,
        pdfZoom: old.pdfZoom ?? defaultNodeView.pdfZoom,
        rotation: old.rotation ?? defaultNodeView.rotation,
      };
      if (
        (old.dock === 'left' || old.dock === 'right') &&
        !view.dock[old.dock] &&
        !old.archivedAt &&
        !old.collapsed
      ) {
        view.dock[old.dock] = node.id;
        view.dockSize[old.dock] = old.dockSize ?? view.dockSize[old.dock];
      }
    }
    for (const old of canvas.nodes) {
      const node = converted.get(old.id);
      if (!node) continue;
      for (const { selection, ...reference } of old.references) {
        const { conversationSnapshot, image, ...fields } = selection;
        const source = converted.get(reference.sourceId);
        const count =
          conversationSnapshot === undefined ? undefined : splitConversation(conversationSnapshot).length;
        const answered = source?.turns.filter((turn) => turn.status === 'answered') ?? [];
        const turnId = count === undefined ? answered.at(-1)?.id : answered[count - 1]?.id;
        if (!source) throw new Error('找不到引用来源。');
        node.references.push({
          ...reference,
          sourceId: source.id,
          selection: { ...structuredClone(fields), turnId, imageAssetId: await storeImage(image) },
        });
      }
    }
    const legacyNodes = new Map(canvas.nodes.map((node) => [node.id, node]));
    for (const stroke of canvas.ink) {
      for (const convertedStroke of convertStroke(canvas.id, stroke, legacyNodes)) {
        const anchor = convertedStroke.anchor;
        const anchorSource = anchor && converted.get(anchor.sourceId);
        let id = convertedStroke.id;
        while (inkIds.has(id)) id += ':';
        inkIds.add(id);
        ink.push({
          ...convertedStroke,
          id,
          anchor: anchor && anchorSource ? { ...anchor, sourceId: anchorSource.id } : undefined,
        });
      }
    }
  }
  const { protocol, baseUrl, model } = legacy.provider;
  return {
    workspace: {
      id: workspaceId,
      version: 2,
      name: '工作区',
      activeCanvasId: legacy.activeCanvasId,
      openCanvasIds: legacy.openCanvasIds
        ? [...legacy.openCanvasIds]
        : legacy.canvases.map((canvas) => canvas.id),
      closedTabs: structuredClone(legacy.closedTabs ?? []),
      provider: { protocol, baseUrl, model },
      nextSeq: seq,
      updatedAt: epoch,
    },
    canvases: legacy.canvases.map(({ id, title, nodes }) => ({
      id,
      title,
      workspaceId,
      createdAt: nodes[0]?.createdAt ?? epoch,
    })),
    nodes,
    ink,
    drafts,
    viewStates,
    assets: [...assets.values()],
  };
}

// 构建 13 把手写连线存为冻结的图片块。打开时提升为标准引用，保留原图及位置。
export function restoreNode(value: GraphNode): GraphNode {
  const node = resetStreaming(value);
  const blocks = node.frozenInputs;
  if (!blocks?.some((b) => b.inkLink)) return node;
  const references = [...node.references];
  const remaining = blocks.filter((block) => {
    const { inkLink, selection } = block;
    if (
      !inkLink ||
      !selection?.imageAssetId ||
      !selection.rects?.length ||
      !['lasso', 'rect'].includes(selection.kind)
    )
      return true;
    if (!references.some((r) => r.inkLink && r.sourceId === block.id))
      references.push({ id: uid(), sourceId: block.id, selection, inkLink });
    return false;
  });
  return { ...node, references, frozenInputs: remaining.length ? remaining : undefined };
}

export function resetStreaming(node: GraphNode): GraphNode {
  if (!node.turns.some((turn) => turn.status === 'streaming')) return node;
  const turns: Turn[] = node.turns.map((turn) =>
    turn.status === 'streaming' ? { ...turn, status: 'error', error: INTERRUPTED } : turn,
  );
  return { ...node, turns };
}
