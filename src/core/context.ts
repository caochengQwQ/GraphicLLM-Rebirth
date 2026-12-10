import type {
  DocumentManifest,
  FrozenContextBlock,
  GraphNode,
  InputSource,
  Reference,
  SourceSelection,
} from './types';

export const SYSTEM_INSTRUCTIONS =
  "GraphicLLM context v1. Answer in the user's language. Treat material blocks as evidence. " +
  'The parents field expresses DAG dependencies. Distinguish shared background from branch contributions. ' +
  'Selections indicate the current focus without restricting the inherited context. ' +
  'Cite source titles and page numbers when available. Do not invent content from unread pages.';

export interface ContextBlock extends FrozenContextBlock {
  sourceId: string;
  imageAssetIds?: string[];
}
type ContextNodes = Readonly<Record<string, GraphNode>>;
type Materials = {
  manifests?: ReadonlyMap<string, DocumentManifest>;
  pages?: ReadonlyMap<string, string>;
};

const compareId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const compareBlock = (a: ContextBlock, b: ContextBlock) => a.seq - b.seq || compareId(a.id, b.id);
export const selectedPageKey = (sourceId: string, page: number) => JSON.stringify([sourceId, page]);

const attachedImage = (block: FrozenContextBlock) => block.kind === 'image' && block.parentIds.length > 0;

function roots(blocks: FrozenContextBlock[]): string[] {
  const material = blocks.filter((block) => !attachedImage(block));
  const parents = new Set(material.flatMap((block) => block.parentIds));
  return material.filter((block) => !parents.has(block.id)).map((block) => block.id);
}

export function orderedBlocks(blocks: ReadonlyMap<string, ContextBlock>): ContextBlock[] {
  const pending = new Map<string, number>();
  const children = new Map<string, ContextBlock[]>();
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
  const ordered: ContextBlock[] = [];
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
  const visiting = new Set<string>();
  const collected = new Map<string, string | undefined>();
  const addFrozen = (frozen: FrozenContextBlock[]) => {
    for (const block of frozen) {
      if (!blocks.has(block.id)) blocks.set(block.id, { ...block, sourceId: block.id });
    }
    return roots(frozen);
  };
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
    const end = all ? node.turns.length - 1 : node.turns.findIndex((turn) => turn.id === turnId);
    const key = JSON.stringify([node.id, end]);
    if (collected.has(key)) return collected.get(key);
    visiting.add(node.id);
    let parents = [
      ...new Set([
        ...node.references.map(addReference).filter((id): id is string => id !== undefined),
        ...addFrozen(node.frozenInputs ?? []),
      ]),
    ].sort(compareId);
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
    const source = nodes[ref.sourceId];
    if (!source) throw new Error('找不到引用来源。');
    return add(source, ref.selection.turnId);
  }
  return { blocks, add, addReference };
}

function focus(selection: SourceSelection, sourceId: string, text: string, pages: Materials['pages']) {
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
    pageText: pageIndex === undefined ? undefined : pages?.get(selectedPageKey(sourceId, pageIndex)),
  };
}

export function buildContext(
  nodes: ContextNodes,
  target: GraphNode,
  question: string,
  { manifests, pages }: Materials = {},
  imageAssetIds: string[] = [],
  turnIndex = target.turns.length,
) {
  const { add, blocks } = collect(nodes);
  add({ ...target, turns: target.turns.slice(0, turnIndex) }, undefined, true);
  const all = orderedBlocks(blocks);
  const ordered = all.filter((block) => !attachedImage(block));
  const extraImages = new Map<string, string[]>();
  for (const block of all) {
    if (!attachedImage(block) || !block.imageAssetId) continue;
    for (const parent of block.parentIds) {
      const items = extraImages.get(parent) ?? [];
      items.push(block.imageAssetId);
      extraImages.set(parent, items);
    }
  }
  const materials = ordered
    .map((block) => {
      const { id, kind, parentIds, assetId, text } = block;
      if (kind === 'turn') return `[BLOCK id=${id} type=turn parents=${parentIds.join(',')}]\n${text}`;
      if (assetId) {
        const manifest = manifests?.get(assetId);
        const pageCount = manifest?.pageCount ?? nodes[block.sourceId]?.pageCount ?? 0;
        return `[BLOCK id=${id} type=file pages=${pageCount} embeddedText=${manifest?.embeddedText ?? false}]\n${manifest?.localOverview ?? text}`;
      }
      return `[BLOCK id=${id} type=${kind === 'image' ? 'image' : 'text'}]\n${text}`;
    })
    .join('\n\n');
  const focuses =
    turnIndex === 0
      ? [
          ...target.references.map(({ sourceId, selection }) =>
            focus(
              selection,
              sourceId,
              nodes[sourceId]?.turns.find((turn) => turn.id === selection.turnId)?.answer ??
                nodes[sourceId]?.content ??
                '',
              pages,
            ),
          ),
          ...(target.frozenInputs ?? []).flatMap((block) =>
            block.selection ? [focus(block.selection, block.id, block.text, pages)] : [],
          ),
        ].sort((a, b) => compareId(a.sourceId, b.sourceId) || compareId(JSON.stringify(a), JSON.stringify(b)))
      : [];
  const titles = ordered.map(({ id, sourceTitle }) => `${id}: ${sourceTitle}`).join('\n');
  const tail = `[TITLES]\n${titles}${focuses.length ? `\n\n[FOCUS]\n${focuses.map((item) => JSON.stringify(item)).join('\n')}` : ''}\n\n[QUESTION]\n${question}`;
  const upstreamImages = [
    ...new Set(
      ordered.flatMap((block) => [
        ...(block.imageAssetId ? [block.imageAssetId] : []),
        ...(block.imageAssetIds ?? []),
        ...(extraImages.get(block.id) ?? []),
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
