import type {
  DocumentManifest,
  FrozenContextBlock,
  GraphNode,
  InputSource,
  Reference,
  SourceSelection,
} from './types';

export const SYSTEM_INSTRUCTIONS =
  "GraphicLLM context v2. Answer in the user's language. Treat material blocks as evidence. " +
  'The parents field expresses DAG dependencies. Distinguish shared background from branch contributions. ' +
  'Selections indicate the current focus without restricting the inherited context. ' +
  'Use inherited file block IDs as source_id for PDF tools. Tool page numbers start at 1. ' +
  'When calling tools, invoke them directly without preamble text. ' +
  'Cite source titles and page numbers when available. Do not invent content from unread pages.';

export interface ContextBlock extends FrozenContextBlock {
  sourceId: string;
  imageAssetIds?: string[];
}
type ContextNodes = Readonly<Record<string, GraphNode>>;
type Materials = {
  manifests?: ReadonlyMap<string, DocumentManifest>;
};

const compareId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
type OrderedBlock = { id: string; seq: number; parentIds: readonly string[] };
const compareBlock = (a: OrderedBlock, b: OrderedBlock) => a.seq - b.seq || compareId(a.id, b.id);

const attachedImage = (block: FrozenContextBlock) => block.kind === 'image' && block.parentIds.length > 0;

function roots(blocks: FrozenContextBlock[]): string[] {
  const material = blocks.filter((block) => !attachedImage(block));
  const parents = new Set(material.flatMap((block) => block.parentIds));
  return material.filter((block) => !parents.has(block.id)).map((block) => block.id);
}

export function orderedBlocks<T extends OrderedBlock>(blocks: ReadonlyMap<string, T>): T[] {
  const pending = new Map<string, number>();
  const children = new Map<string, T[]>();
  for (const block of blocks.values()) {
    pending.set(block.id, block.parentIds.length);
    for (const parent of block.parentIds) {
      if (!blocks.has(parent)) throw new Error('找不到引用来源。');
      const list = children.get(parent) ?? [];
      list.push(block);
      children.set(parent, list);
    }
  }
  const ready = [...blocks.values()].filter((block) => !block.parentIds.length).sort(compareBlock);
  const ordered: T[] = [];
  while (ready.length) {
    const first = ready.shift();
    if (!first) break;
    ordered.push(first);
    for (const child of children.get(first.id) ?? []) {
      const count = (pending.get(child.id) ?? 0) - 1;
      pending.set(child.id, count);
      if (!count) ready.push(child);
    }
    ready.sort(compareBlock);
  }
  if (ordered.length !== blocks.size) throw new Error('引用关系存在循环。');
  return ordered;
}

function collect(nodes: ContextNodes) {
  const blocks = new Map<string, ContextBlock>();
  const wholePdfIds = new Set<string>();
  const visiting = new Set<string>();
  const collected = new Map<string, string | undefined>();
  const addFrozen = (frozen: FrozenContextBlock[]) => {
    for (const block of frozen) {
      if (!blocks.has(block.id)) blocks.set(block.id, { ...block, sourceId: block.id });
      if (block.assetId && (!block.selection || block.selection.kind === 'whole')) wholePdfIds.add(block.id);
    }
    return roots(frozen);
  };
  const parentsFor = (node: GraphNode) =>
    [
      ...new Set([
        ...node.references.map(addReference).filter((id): id is string => id !== undefined),
        ...addFrozen(node.frozenInputs ?? []),
      ]),
    ].sort(compareId);
  const add = (node: GraphNode, turnId?: string, all = false): string | undefined => {
    if (node.kind === 'document') {
      blocks.set(node.id, {
        id: node.id,
        seq: node.seq,
        parentIds: [],
        sourceId: node.id,
        sourceTitle: node.title,
        kind: node.imageAssetId ? 'image' : 'document',
        text: node.content,
        assetId: node.assetId,
        imageAssetId: node.imageAssetId,
      });
      return node.id;
    }
    if (visiting.has(node.id)) throw new Error('引用关系存在循环。');
    const end =
      all || turnId === undefined
        ? node.turns.length - 1
        : node.turns.findIndex((turn) => turn.id === turnId);
    const key = JSON.stringify([node.id, end]);
    if (collected.has(key)) return collected.get(key);
    visiting.add(node.id);
    let parents = parentsFor(node);
    const sourceImages = [
      ...node.references.map((ref) => ref.selection.imageAssetId),
      ...(node.frozenInputs ?? []).map((block) => block.selection?.imageAssetId),
    ]
      .filter((id): id is string => !!id)
      .sort(compareId);
    let last: string | undefined;
    for (const turn of node.turns.slice(0, end + 1)) {
      if (turn.status !== 'answered') continue;
      blocks.set(turn.id, {
        id: turn.id,
        seq: turn.seq,
        parentIds: parents,
        sourceId: node.id,
        sourceTitle: node.title,
        kind: 'turn',
        text: `Q: ${turn.question}\nA: ${turn.answer}`,
        imageAssetIds: [...new Set([...(turn.imageAssetIds ?? []), ...(!last ? sourceImages : [])])],
      });
      parents = [turn.id];
      last = turn.id;
    }
    visiting.delete(node.id);
    collected.set(key, last);
    return last;
  };
  function addReference(ref: InputSource): string | undefined {
    if (ref.inkLink) {
      const id = ref.sourceId;
      blocks.set(id, {
        id,
        sourceId: id,
        seq: 0,
        parentIds: [],
        kind: 'image',
        sourceTitle: '手写选区',
        text: '引用内容为圈选的手写笔迹，见选区图片。',
      });
      return id;
    }
    const source = nodes[ref.sourceId];
    if (!source) throw new Error('找不到引用来源。');
    if (source.assetId && ref.selection.kind === 'whole') wholePdfIds.add(source.id);
    return add(source, ref.selection.turnId);
  }
  return { blocks, add, addReference, parentsFor, wholePdfIds };
}

function focus(selection: SourceSelection, sourceId: string, text: string) {
  const { turnId, kind, pageIndex, quote, startOffset, endOffset } = selection;
  let nearby: string | undefined;
  if (kind === 'text' && pageIndex === undefined && startOffset !== undefined && endOffset !== undefined) {
    const match = quote ? text.indexOf(quote, Math.max(0, startOffset - 300)) : -1;
    const start = match >= 0 && Math.abs(match - startOffset) <= 300 ? match : startOffset;
    const end = start === startOffset ? endOffset : start + quote.length;
    nearby = text.slice(Math.max(0, start - 300), end + 300);
  }
  return {
    sourceId,
    turnId,
    kind,
    pageIndex,
    quote,
    nearby,
  };
}

export type ContextFocus = ReturnType<typeof focus> & { pageText?: string };

export function serializeMaterial(
  block: ContextBlock,
  manifest?: DocumentManifest,
  pageCount = 0,
  fileText = manifest?.localOverview,
) {
  const { id, kind, parentIds, assetId, text } = block;
  if (kind === 'turn') return `[BLOCK id=${id} type=turn parents=${parentIds.join(',')}]\n${text}`;
  if (assetId)
    return `[BLOCK id=${id} type=file pages=${manifest?.pageCount ?? pageCount} embeddedText=${manifest?.embeddedText ?? false}]\n${fileText ?? text}`;
  return `[BLOCK id=${id} type=${kind === 'image' ? 'image' : 'text'}]\n${text}`;
}

export function serializeTail(
  blocks: ContextBlock[],
  focuses: ContextFocus[],
  question: string,
  fileEvidence: string[] = [],
) {
  const titles = blocks.map(({ id, sourceTitle }) => `${id}: ${sourceTitle}`).join('\n');
  return [
    `[TITLES]\n${titles}`,
    ...(focuses.length ? [`[FOCUS]\n${focuses.map((item) => JSON.stringify(item)).join('\n')}`] : []),
    ...fileEvidence,
    `[QUESTION]\n${question}`,
  ].join('\n\n');
}

export function planContext(
  nodes: ContextNodes,
  target: GraphNode,
  imageAssetIds: string[] = [],
  turnIndex = target.turns.length,
) {
  const { add, blocks, parentsFor, wholePdfIds } = collect(nodes);
  const parent = add({ ...target, turns: target.turns.slice(0, turnIndex) }, undefined, true);
  const frontier = parent ? [parent] : parentsFor(target);
  const all = orderedBlocks(blocks);
  const extraImages = new Map<string, string[]>();
  for (const block of all) {
    if (!attachedImage(block) || !block.imageAssetId) continue;
    for (const parent of block.parentIds) {
      const items = extraImages.get(parent) ?? [];
      items.push(block.imageAssetId);
      extraImages.set(parent, items);
    }
  }
  const ordered = all
    .filter((block) => !attachedImage(block))
    .map((block) => {
      const attachments = extraImages.get(block.id);
      return attachments
        ? { ...block, imageAssetIds: [...(block.imageAssetIds ?? []), ...attachments] }
        : block;
    });
  const initialFocuses = [
    ...target.references.map(({ sourceId, selection }) => ({
      selection,
      info: focus(
        selection,
        sourceId,
        nodes[sourceId]?.turns.find((turn) => turn.id === selection.turnId)?.answer ??
          nodes[sourceId]?.content ??
          '',
      ),
    })),
    ...(target.frozenInputs ?? []).flatMap((block) =>
      block.selection
        ? [{ selection: block.selection, info: focus(block.selection, block.id, block.text) }]
        : [],
    ),
  ].sort(
    (a, b) =>
      compareId(a.info.sourceId, b.info.sourceId) ||
      compareId(JSON.stringify(a.info), JSON.stringify(b.info)),
  );
  const upstreamImages = [
    ...new Set(
      ordered.flatMap((block) => [
        ...(block.imageAssetId ? [block.imageAssetId] : []),
        ...(block.imageAssetIds ?? []),
      ]),
    ),
  ];
  const focusImages =
    turnIndex === 0
      ? [
          ...target.references.map((ref) => ref.selection.imageAssetId),
          ...(target.frozenInputs ?? []).map((block) => block.selection?.imageAssetId),
        ].sort((a, b) => compareId(a ?? '', b ?? ''))
      : [];
  const turnImages = [...new Set([...focusImages, ...imageAssetIds])].filter((id): id is string => !!id);
  return { ordered, frontier, wholePdfIds, initialFocuses, upstreamImages, turnImages };
}

export function buildContext(
  nodes: ContextNodes,
  target: GraphNode,
  question: string,
  { manifests }: Materials = {},
  imageAssetIds: string[] = [],
  turnIndex = target.turns.length,
) {
  const { ordered, initialFocuses, upstreamImages, turnImages } = planContext(
    nodes,
    target,
    imageAssetIds,
    turnIndex,
  );
  const materials = ordered
    .map((block) =>
      serializeMaterial(
        block,
        block.assetId ? manifests?.get(block.assetId) : undefined,
        nodes[block.sourceId]?.pageCount,
      ),
    )
    .join('\n\n');
  const tail = serializeTail(
    ordered,
    turnIndex === 0 ? initialFocuses.map(({ info }) => info) : [],
    question,
  );
  return { ordered, materials, tail, upstreamImages, turnImages };
}

export function contextBranches(nodes: ContextNodes, references: Reference[]) {
  const paths = references.map((reference) => {
    const { blocks, addReference } = collect(nodes);
    addReference(reference);
    return orderedBlocks(blocks);
  });
  const counts = new Map<string, number>();
  for (const path of paths) for (const block of path) counts.set(block.id, (counts.get(block.id) ?? 0) + 1);
  const branches = paths.map((path, index) => ({
    reference: references[index],
    blocks: path.filter((block) => counts.get(block.id) === 1),
    pathIds: path.map((block) => block.id),
  }));
  const shared = [
    ...new Map(
      paths
        .flat()
        .filter((block) => (counts.get(block.id) ?? 0) > 1)
        .map((block) => [block.id, block]),
    ).values(),
  ];
  return { shared, branches };
}

export function freezeReference(nodes: ContextNodes, ref: InputSource): FrozenContextBlock[] {
  const { blocks, addReference } = collect(nodes);
  const rootId = addReference(ref);
  return orderedBlocks(blocks).flatMap(({ sourceId: _sourceId, imageAssetIds, ...block }) => {
    const [imageAssetId, ...additionalImages] = imageAssetIds ?? [];
    return [
      {
        ...block,
        imageAssetId: block.imageAssetId ?? imageAssetId,
        selection: block.id === rootId ? { ...ref.selection } : block.selection,
      },
      ...additionalImages.map((id): FrozenContextBlock => ({
        id,
        seq: block.seq,
        parentIds: [block.id],
        sourceTitle: block.sourceTitle,
        kind: 'image',
        text: '',
        imageAssetId: id,
      })),
    ];
  });
}
