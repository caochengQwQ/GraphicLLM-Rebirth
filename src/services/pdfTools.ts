import type { DocumentPage, Rect } from '../core/types';
import { getDocumentPages } from './persistence';
import { readPdfImage } from './pdf';

function freezeSchema<T extends object>(schema: T): Readonly<T> {
  for (const child of Object.values(schema)) {
    if (child && typeof child === 'object') freezeSchema(child);
  }
  return Object.freeze(schema);
}

const definitions = freezeSchema([
  {
    name: 'search_source',
    description: 'Search one inherited PDF by keyword or phrase. Returns page numbers and matching passages.',
    parameters: {
      type: 'object',
      properties: {
        source_id: { type: 'string', description: 'ID of an inherited file block.' },
        query: { type: 'string' },
        max_results: { type: 'integer', minimum: 1, maximum: 15 },
      },
      required: ['source_id', 'query'],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    name: 'read_pages',
    description: 'Read up to five pages of PDF text, or render one page or region as an image.',
    parameters: {
      type: 'object',
      properties: {
        source_id: { type: 'string', description: 'ID of an inherited file block.' },
        start_page: { type: 'integer', minimum: 1, description: 'One-based first page.' },
        end_page: { type: 'integer', minimum: 1, description: 'One-based last page, inclusive.' },
        mode: { type: 'string', enum: ['text', 'image'], default: 'text' },
        region: {
          type: 'object',
          description:
            'Optional image crop in unrotated page coordinates, normalized to [0, 1] from the top left.',
          properties: {
            x: { type: 'number', minimum: 0, maximum: 1 },
            y: { type: 'number', minimum: 0, maximum: 1 },
            width: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
            height: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
          },
          required: ['x', 'y', 'width', 'height'],
          additionalProperties: false,
        },
      },
      required: ['source_id', 'start_page', 'end_page'],
      additionalProperties: false,
    },
    strict: false,
  },
] as const);

export const chatPdfTools = Object.freeze(
  definitions.map((definition) => Object.freeze({ type: 'function', function: definition })),
);
export const responsesPdfTools = Object.freeze(
  definitions.map((definition) => Object.freeze({ type: 'function', ...definition })),
);

function terms(text: string) {
  return (
    text
      .toLowerCase()
      .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' $& ')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

function passages(text: string) {
  return text.split(/\n[^\S\n]*\n/).flatMap((paragraph) => {
    const parts: string[] = [];
    for (let start = 0; start < paragraph.length;) {
      const end = Math.min(start + 1000, paragraph.length);
      const space = paragraph.lastIndexOf(' ', end);
      const lineBreak = paragraph.lastIndexOf('\n', end);
      const boundary = Math.max(space, lineBreak);
      const cut = end < paragraph.length && boundary > start + 500 ? boundary : end;
      const part = paragraph.slice(start, cut).trim();
      if (part) parts.push(part);
      start = cut;
    }
    return parts;
  });
}

export function searchDocumentPages<T extends Pick<DocumentPage, 'pageIndex' | 'text'>>(
  pages: readonly T[],
  query: string,
  maxResults = 6,
) {
  const phrase = query.trim().toLowerCase();
  if (!phrase) return [];
  const queryTerms = [...new Set(terms(phrase))];
  const frequencies = new Map(queryTerms.map((term) => [term, 0]));
  const corpus = pages.flatMap((source) =>
    passages(source.text).map((snippet) => {
      const tokens = terms(snippet);
      const counts = new Map<string, number>();
      for (const token of tokens) {
        if (frequencies.has(token)) counts.set(token, (counts.get(token) ?? 0) + 1);
      }
      for (const token of counts.keys()) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
      return { source, snippet, counts, length: tokens.length };
    }),
  );
  const average = corpus.reduce((sum, part) => sum + part.length, 0) / corpus.length || 1;
  return corpus
    .map(({ source, snippet, counts, length }) => {
      const exact = snippet.toLowerCase().includes(phrase);
      const rank = [...counts].reduce((sum, [token, count]) => {
        const frequency = frequencies.get(token) ?? 0;
        const rarity = Math.log(1 + (corpus.length - frequency + 0.5) / (frequency + 0.5));
        return sum + (rarity * (count * 2.2)) / (count + 1.2 * (0.25 + (0.75 * length) / average));
      }, 0);
      return { source, snippet, exact, rank };
    })
    .filter(({ exact, rank }) => exact || rank > 0)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.rank - a.rank)
    .slice(0, maxResults)
    .map(({ source, snippet }) => ({ source, page: source.pageIndex + 1, snippet }));
}

export interface PdfToolSource {
  hash: string;
  title: string;
  pageCount: number;
}

export interface PdfToolResult {
  text: string;
  image?: string;
}

export type PdfToolRunner = (
  name: string,
  args: string,
  onStatus: (status: string) => void,
) => Promise<PdfToolResult>;

export const pdfToolError = (error: string): PdfToolResult => ({ text: JSON.stringify({ error }) });

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const fields = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
const integerIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

function isRegion(value: unknown): value is Rect {
  if (!record(value) || !fields(value, ['x', 'y', 'width', 'height'])) return false;
  const { x, y, width, height } = value;
  return (
    typeof x === 'number' &&
    typeof y === 'number' &&
    typeof width === 'number' &&
    typeof height === 'number' &&
    x >= 0 &&
    y >= 0 &&
    width > 0 &&
    height > 0 &&
    x + width <= 1 &&
    y + height <= 1
  );
}

export function createPdfTools(
  sources: ReadonlyMap<string, PdfToolSource>,
  allowImages = true,
): PdfToolRunner {
  return async (name, raw, onStatus) => {
    let args: unknown;
    try {
      args = JSON.parse(raw);
    } catch {
      return pdfToolError('Expected JSON tool arguments.');
    }
    if (!record(args) || typeof args.source_id !== 'string')
      return pdfToolError('Expected a file source_id.');
    const source = sources.get(args.source_id);
    if (!source) return pdfToolError('The file source_id is outside this question’s context.');
    const { hash, title, pageCount } = source;
    if (name === 'search_source') {
      const { query, max_results: maxResults = 6 } = args;
      if (
        !fields(args, ['source_id', 'query', 'max_results']) ||
        typeof query !== 'string' ||
        !query.trim() ||
        !integerIn(maxResults, 1, 15)
      )
        return pdfToolError('Expected a nonempty query and max_results from 1 to 15.');
      onStatus(`正在检索《${title}》…`);
      const pages = await getDocumentPages(hash);
      const matches = searchDocumentPages(pages, query, maxResults).map(({ page, snippet }) => ({
        page,
        snippet,
      }));
      return { text: JSON.stringify({ source_id: args.source_id, matches }) };
    }
    if (name !== 'read_pages') return pdfToolError('Unknown PDF tool.');
    const { start_page: start, end_page: end, mode = 'text', region } = args;
    if (
      !fields(args, ['source_id', 'start_page', 'end_page', 'mode', 'region']) ||
      !integerIn(start, 1, pageCount) ||
      !integerIn(end, start, pageCount) ||
      (mode !== 'text' && mode !== 'image') ||
      (mode === 'text' && (end - start >= 5 || region !== undefined)) ||
      (mode === 'image' && (start !== end || (region !== undefined && !isRegion(region))))
    )
      return pdfToolError(
        'Read at most five pages of text or one image, with an optional normalized crop for images.',
      );
    onStatus(`正在查阅《${title}》第 ${start} 页…`);
    if (mode === 'image' && allowImages) {
      return {
        text: JSON.stringify({ source_id: args.source_id, page: start, mode }),
        image: await readPdfImage(hash, start - 1, region as Rect | undefined),
      };
    }
    const pages = await getDocumentPages(hash, start - 1, end - 1);
    return {
      text: pages
        .map(({ pageIndex, text }) => `[PAGE ${pageIndex + 1}]\n${text}`)
        .join('\n\n')
        .slice(0, 20_000),
    };
  };
}
