import type { DocumentPage, GraphDocument, GraphNode } from './types';

export type SearchScope = 'all' | 'canvas' | 'documents' | 'dialogs' | 'archived';
export type SearchLocation =
  | { kind: 'title' | 'document' }
  | { kind: 'question' | 'answer'; turnId: string }
  | { kind: 'pdf'; pageIndex: number }
  | { kind: 'reference' | 'frozen'; referenceId: string; pageIndex?: number };

export interface SearchHit {
  nodeId: string;
  canvasId: string;
  location: SearchLocation;
  occurrence: number;
  excerpt: string;
  start: number;
  end: number;
}

export type SearchTarget = SearchHit & { query: string; nonce: number };
export type PdfPages = ReadonlyMap<string, DocumentPage[]>;

export function searchPattern(query: string) {
  const words = query.trim().split(/\s+/u).filter(Boolean);
  if (words.length)
    return new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'giu');
}

export function textMatches(text: string, pattern: RegExp) {
  return [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function* locations(node: GraphNode, pages: PdfPages): Generator<[SearchLocation, string]> {
  yield [{ kind: 'title' }, node.title];
  yield [{ kind: 'document' }, node.content];
  for (const { pageIndex, text } of node.assetId ? (pages.get(node.assetId) ?? []) : [])
    yield [{ kind: 'pdf', pageIndex }, text];
  for (const turn of node.turns) {
    if (turn.question !== node.title || turn !== node.turns[0])
      yield [{ kind: 'question', turnId: turn.id }, turn.question];
    yield [{ kind: 'answer', turnId: turn.id }, turn.answer];
  }
  for (const { id, selection } of node.references)
    yield [{ kind: 'reference', referenceId: id, pageIndex: selection.pageIndex }, selection.quote];
  for (const { id, selection } of node.frozenInputs ?? []) {
    if (selection)
      yield [{ kind: 'frozen', referenceId: id, pageIndex: selection.pageIndex }, selection.quote];
  }
}

export function searchWorkspace(doc: GraphDocument, pages: PdfPages, query: string, scope: SearchScope) {
  const pattern = searchPattern(query);
  if (!pattern) return [];
  const hits: SearchHit[] = [];
  for (const node of Object.values(doc.nodesById).sort((a, b) => a.seq - b.seq)) {
    if (scope === 'canvas' && node.canvasId !== doc.workspace.activeCanvasId) continue;
    if (scope === 'documents' && node.kind !== 'document') continue;
    if (scope === 'dialogs' && node.kind !== 'dialog') continue;
    if (scope === 'archived' && !node.archivedAt) continue;
    for (const [location, text] of locations(node, pages)) {
      textMatches(text, pattern).forEach(({ start, end }, occurrence) => {
        const left = Math.max(0, start - 48);
        const right = Math.min(text.length, end + 72);
        hits.push({
          nodeId: node.id,
          canvasId: node.canvasId,
          location,
          occurrence,
          excerpt: `${left ? '…' : ''}${text.slice(left, right)}${right < text.length ? '…' : ''}`,
          start: start - left + Number(left > 0),
          end: end - left + Number(left > 0),
        });
      });
    }
  }
  return hits;
}
