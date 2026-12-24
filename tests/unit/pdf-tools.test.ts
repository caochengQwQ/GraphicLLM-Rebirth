import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { PdfEngine, PdfiumNative } from '@embedpdf/engines/pdfium';
import { PdfActionType, PdfZoomMode, type PdfTextRun } from '@embedpdf/models';
import { init } from '@embedpdf/pdfium';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  makeNode,
  wholeSource,
  type DocumentManifest,
  type DocumentPage,
  type GraphNode,
} from '../../src/core/types';
import { joinHyphenated } from '../../src/core/pdfText';
import { modelContext } from '../../src/services/modelContext';
import { describePdf, ensurePdfManifest, pdfOutline, pdfTextFragments } from '../../src/services/pdf';
import {
  chatPdfTools,
  createPdfTools,
  responsesPdfTools,
  searchDocumentPages,
} from '../../src/services/pdfTools';
import { linesPdf, multipagePdf } from '../fixtures/pdf';

const io = vi.hoisted(() => ({
  getAsset: vi.fn(),
  getDocumentPages: vi.fn(),
  getManifest: vi.fn(),
  putPdfIndex: vi.fn(),
}));
vi.mock('../../src/services/persistence', () => ({ ...io, compressionCache: {} }));

let engine: PdfEngine<Blob>;
vi.mock('@embedpdf/engines/pdfium-worker-engine', () => ({ createPdfiumEngine: async () => engine }));

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  const wasmBinary = Uint8Array.from(await readFile(require.resolve('@embedpdf/pdfium/pdfium.wasm'))).buffer;
  engine = new PdfEngine(new PdfiumNative(await init({ wasmBinary }), { fontFallback: null }), {
    imageConverter: async (pixels) => {
      const { width, height } = pixels();
      return new Blob([JSON.stringify({ width, height })]);
    },
  });
});
afterAll(async () => {
  await engine?.destroy().toPromise();
});

const manifests = new Map<string, DocumentManifest>();
const storedPages = new Map<string, DocumentPage[]>();
const page = (pageIndex: number, text: string, hash = 'pdf-hash'): DocumentPage => ({
  hash,
  pageIndex,
  text,
});
beforeEach(() => {
  vi.resetAllMocks();
  manifests.clear();
  storedPages.clear();
  vi.stubGlobal('location', { href: 'http://localhost/' });
  io.getManifest.mockImplementation(async (hash: string) => manifests.get(hash));
  io.getAsset.mockResolvedValue({
    hash: 'pdf-hash',
    mimeType: 'application/pdf',
    data: Uint8Array.from(multipagePdf(8, [2400, 3200])).buffer,
  });
  io.getDocumentPages.mockImplementation(async (hash: string, start = 0, end = Infinity) =>
    (storedPages.get(hash) ?? []).filter(({ pageIndex }) => pageIndex >= start && pageIndex <= end),
  );
  io.putPdfIndex.mockImplementation(async (manifest: DocumentManifest, pages: DocumentPage[]) => {
    manifests.set(manifest.hash, manifest);
    storedPages.set(manifest.hash, pages);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('indexes every page through PDFium and shares the in-flight index between callers', async () => {
  const results = await Promise.all([ensurePdfManifest('pdf-hash'), ensurePdfManifest('pdf-hash')]);
  expect(results[0]).toBe(results[1]);
  expect(results[0]).toMatchObject({ pageCount: 8, embeddedText: true, outline: [] });
  expect(results[0].localOverview).toContain('A selected passage on page 1.');
  expect(results[0].localOverview).not.toContain('Continuous page 8');
  const pages = storedPages.get('pdf-hash');
  expect(pages?.map(({ pageIndex }) => pageIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(pages?.at(-1)?.text).toContain('A selected passage on page 8.');
  expect(await ensurePdfManifest('pdf-hash')).toBe(results[0]);
  expect(io.putPdfIndex).toHaveBeenCalledTimes(1);
});

it('renders a deterministic bookmark tree, 600-character excerpt, and per-page embedded text threshold', () => {
  const destination = (pageIndex: number) => ({
    pageIndex,
    zoom: { mode: PdfZoomMode.FitPage as const },
    view: [],
  });
  const outline = pdfOutline(
    [
      {
        title: 'Introduction',
        target: { type: 'destination', destination: destination(0) },
        children: [
          {
            title: 'Method\n details',
            target: { type: 'action', action: { type: PdfActionType.Goto, destination: destination(2) } },
          },
          {
            title: 'External source',
            target: {
              type: 'action',
              action: { type: PdfActionType.RemoteGoto, destination: destination(1) },
            },
          },
        ],
      },
    ],
    3,
  );
  const excerpt = '文'.repeat(600);
  const manifest = describePdf(
    'pdf-hash',
    3,
    [page(0, ` \n${excerpt}hidden`), page(1, 'another page')],
    outline,
  );
  expect(manifest.localOverview).toBe(
    `Pages: 3\nEmbedded text: true\nOutline:\n- Introduction (p. 1)\n  - Method details (p. 3)\n  - External source\nPage 1 excerpt:\n${excerpt}`,
  );
  expect(
    describePdf('pdf-hash', 3, [page(0, ' \n'), page(1, '字'.repeat(29)), page(2, 'text')], []).localOverview,
  ).toBe('Pages: 3\nEmbedded text: false');
  expect(describePdf('pdf-hash', 2, [page(0, ''), page(1, '字'.repeat(30))], []).embeddedText).toBe(true);
});

it('ranks case-insensitive substrings and BM25 hits with page numbers and passage context', () => {
  const pages = [
    page(0, 'This lattice forms a diagram.\n\nThe DIAGRAM shows a rare lattice, marked with a dashed line.'),
    page(1, 'A LATTICE DIAGRAM appears here alongside its legend.'),
    page(2, 'An unrelated paragraph identifies the study author.'),
    page(3, 'A biolattice surrounds the sensor.'),
  ];
  const hits = searchDocumentPages(pages, 'lattice diagram', 2);
  expect(hits[0]).toMatchObject({ page: 2, snippet: expect.stringContaining('alongside its legend') });
  expect(hits[1].page).toBe(1);
  expect(searchDocumentPages(pages, 'IOLATTICE').map(({ page }) => page)).toEqual([4]);
  expect(searchDocumentPages([page(2, '图形分析解释实验结果')], '图形分析')[0]).toMatchObject({ page: 3 });
  expect(searchDocumentPages(pages, 'No hits here?').map(({ page }) => page)).toEqual([2]);
});

it('validates inherited tool scope, read ranges and schema order before accessing page records', async () => {
  const runner = createPdfTools(
    new Map([['file-node', { hash: 'pdf-hash', title: 'Report', pageCount: 8 }]]),
  );
  const statuses = vi.fn();
  const run = (name: string, args: object) =>
    runner(name, JSON.stringify({ source_id: 'file-node', ...args }), statuses);
  expect(responsesPdfTools.map(({ name }) => name)).toEqual(['search_source', 'read_pages']);
  expect(
    chatPdfTools.map(({ function: definition }) => Object.keys(definition.parameters.properties)),
  ).toEqual([
    ['source_id', 'query', 'max_results'],
    ['source_id', 'start_page', 'end_page', 'mode', 'region'],
  ]);
  expect((await run('search_source', { source_id: 'pdf-hash', query: 'figure' })).text).toContain('outside');
  expect((await run('search_source', { query: 'figure', max_results: 16 })).text).toContain('from 1 to 15');
  for (const invalid of [
    { start_page: 0, end_page: 1 },
    { start_page: 1, end_page: 6 },
    { start_page: 7, end_page: 10 },
    { start_page: 1, end_page: 2, mode: 'image' },
    { start_page: 1, end_page: 1, mode: 'image', region: { x: 0.2, y: 0, width: 0.9, height: 1 } },
  ])
    expect(JSON.parse((await run('read_pages', invalid)).text)).toHaveProperty('error');
  expect(io.getDocumentPages).not.toHaveBeenCalled();
  expect(io.getAsset).not.toHaveBeenCalled();
  expect(statuses).not.toHaveBeenCalled();

  storedPages.set('pdf-hash', [
    page(0, 'Lattice diagram. ' + 'x'.repeat(19_000)),
    page(1, 'More context ' + 'y'.repeat(5000)),
  ]);
  const search = await run('search_source', { query: 'lattice', max_results: 1 });
  expect(JSON.parse(search.text)).toMatchObject({
    source_id: 'file-node',
    matches: [{ page: 1, snippet: expect.stringContaining('Lattice diagram') }],
  });
  expect(statuses).toHaveBeenLastCalledWith('正在检索《Report》…');
  const result = await run('read_pages', { start_page: 1, end_page: 5 });
  expect(result.text).toHaveLength(20_000);
  expect(result.text).toContain('[PAGE 2]\nMore context');
  expect(io.getDocumentPages).toHaveBeenLastCalledWith('pdf-hash', 0, 4);
  expect(statuses).toHaveBeenLastCalledWith('正在查阅《Report》第 1 页…');
});

function mockImageRendering() {
  const bitmap = vi.fn(async (blob: Blob) => ({
    ...(blob.type === 'image/png' ? { width: 320, height: 160 } : JSON.parse(await blob.text())),
    close: vi.fn(),
  }));
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: vi.fn() }),
    toDataURL: () => 'data:image/png;base64,AQ==',
  };
  vi.stubGlobal('createImageBitmap', bitmap);
  vi.stubGlobal('document', { createElement: () => canvas });
  return { bitmap, canvas };
}

it('renders one requested crop through PDFium and limits the longest rendered edge to 1280 pixels', async () => {
  const { bitmap, canvas } = mockImageRendering();
  const runner = createPdfTools(
    new Map([['file-node', { hash: 'pdf-hash', title: 'Report', pageCount: 8 }]]),
  );
  const result = await runner(
    'read_pages',
    JSON.stringify({
      source_id: 'file-node',
      start_page: 3,
      end_page: 3,
      mode: 'image',
      region: { x: 0.25, y: 0.125, width: 0.5, height: 0.5 },
    }),
    vi.fn(),
  );
  expect(result.image).toBe('data:image/png;base64,AQ==');
  expect(JSON.parse(result.text)).toMatchObject({ page: 3, mode: 'image' });
  expect(await bitmap.mock.results[0].value).toMatchObject({ width: 960, height: 1280 });
  expect(canvas).toMatchObject({ width: 960, height: 1280 });
  expect(io.getDocumentPages).not.toHaveBeenCalled();
});

function pdfContext(count: number, selection: 'whole' | 'text', pageIndex = 1) {
  const origin = { x: 0, y: 0 };
  const file = { ...makeNode('document', origin, 'PDF details'), id: 'file-node', assetId: 'pdf-hash' };
  const dialog = makeNode('dialog', origin);
  dialog.references = [{ id: 'ref', ...wholeSource(file) }];
  if (selection === 'text')
    dialog.references[0].selection = { kind: 'text', quote: 'Selected text', pageIndex };
  const prepare = (question = 'What did the rare experiment find?') =>
    modelContext({ [file.id]: file } as Record<string, GraphNode>, dialog, question, [], {
      workspaceId: 'workspace',
      apiKey: '',
      settings: { protocol: 'responses', baseUrl: '', model: '' },
      signal: new AbortController().signal,
    });
  const pages = Array.from({ length: count }, (_, index) =>
    page(index, `Page ${index + 1} content with enough embedded text to qualify.`),
  );
  manifests.set(file.assetId, describePdf(file.assetId, count, pages, []));
  storedPages.set(file.assetId, pages);
  return { prepare, pages, dialog };
}

it.each(['rect', 'lasso'] as const)(
  '%s 优先使用选区截图，禁用图片时恢复选区与页文，独立组合工具开关',
  async (kind) => {
    const { bitmap } = mockImageRendering();
    const { prepare, dialog } = pdfContext(6, 'text', 2);
    dialog.references[0].selection = { kind, pageIndex: 2, quote: '公式文本层', imageAssetId: '截图' };
    io.getAsset.mockResolvedValue({ hash: '截图', mimeType: 'image/png', data: new ArrayBuffer(1) });
    const normal = await prepare();
    expect(normal.turnImages).toEqual(['data:image/png;base64,AQ==']);
    expect(normal.tail).not.toContain('公式文本层');
    const local = await normal.withoutTools!();
    expect(local.turnImages).toEqual(normal.turnImages);
    expect(local.tail).not.toContain('公式文本层');
    const text = await normal.withoutImages!();
    expect(text).toMatchObject({ turnImages: [], upstreamImages: [] });
    expect(text.tail).toContain('公式文本层');
    expect(text.tail).toContain('"pageText":"Page 3 content');
    const args = { source_id: 'file-node', start_page: 3, end_page: 3, mode: 'image' };
    const result = await text.runTool!('read_pages', JSON.stringify(args), vi.fn());
    expect(result.image).toBeUndefined();
    expect(result.text).toContain('Page 3 content');
    const both = await local.withoutImages!();
    expect(both).toMatchObject({ turnImages: [], upstreamImages: [] });
    expect(both.tail).toContain('公式文本层');
    expect(both.tail).toContain('Page 2 content');
    expect(both.tail).toContain('Page 3 content');
    expect((await text.withoutTools!()).tail).toBe(both.tail);
    expect(bitmap).toHaveBeenCalledTimes(1);
  },
);

it('追问回落时将上游截图替换为文件摘录，不重复首轮焦点', async () => {
  mockImageRendering();
  const { prepare, dialog } = pdfContext(6, 'text', 2);
  dialog.references[0].selection = { kind: 'rect', pageIndex: 2, quote: '上游选区', imageAssetId: '截图' };
  dialog.turns.push({
    id: '首轮',
    seq: 1,
    question: '问题',
    answer: '回答',
    status: 'answered',
    createdAt: '',
  });
  io.getAsset.mockResolvedValue({ hash: '截图', mimeType: 'image/png', data: new ArrayBuffer(1) });
  const normal = await prepare('追问');
  expect(normal.upstreamImages).toHaveLength(1);
  const text = await normal.withoutImages!();
  expect(text).toMatchObject({ upstreamImages: [], turnImages: [] });
  expect(text.tail).not.toContain('[FOCUS]');
  expect(text.tail).toContain('[FILE PASSAGES]');
  expect(text.tail).toContain('上游选区');
  expect(text.tail).toContain('Page 3 content');
});

it('没有已存截图时按需裁剪 PDF，文本回落不再裁图', async () => {
  const { bitmap } = mockImageRendering();
  const { prepare, dialog } = pdfContext(6, 'text', 2);
  dialog.references[0].selection = { kind: 'rect', pageIndex: 2, quote: '裁剪区域' };
  const normal = await prepare();
  expect(normal.turnImages).toHaveLength(1);
  expect(normal.tail).not.toContain('裁剪区域');
  const text = await normal.withoutImages!();
  expect(text.turnImages).toEqual([]);
  expect(text.tail).toContain('裁剪区域');
  expect(text.tail).toContain('Page 3 content');
  expect(bitmap).toHaveBeenCalledTimes(1);
});

it('expands an eligible short text PDF only in the fragment context and keeps whole and tool-free references at the overview', async () => {
  const selected = await pdfContext(3, 'text').prepare();
  expect(selected.materials).toContain('[PAGE 3]\nPage 3 content');
  expect(selected.tail).toContain('Selected text');
  expect(selected.tail).toContain('Page 2 content');
  const fallback = await selected.withoutTools?.();
  expect(fallback?.materials).not.toContain('Page 3 content');
  const whole = await pdfContext(3, 'whole').prepare();
  expect(whole.materials).toBe(fallback?.materials);
  expect(whole.tail).not.toContain('Page 2 content');
});

it('adds selected and surrounding pages before the six BM25 passages without attaching a long PDF', async () => {
  const { prepare, pages } = pdfContext(12, 'text', 8);
  pages[3].text = 'A rare experiment found a local optimum.';
  const normal = await prepare();
  expect(normal.materials).toContain('pages=12');
  expect(normal.tail).toContain('Page 9 content');
  expect(normal.tail).not.toContain('Page 8 content');
  expect(normal.tail).not.toContain('Page 10 content');
  const local = await normal.withoutTools?.();
  expect(local?.materials).toBe(normal.materials);
  const tail = local?.tail ?? '';
  const order = [
    'Selected text',
    'Page 9 content',
    'Page 8 content',
    'Page 10 content',
    'A rare experiment found',
  ].map((text) => tail.indexOf(text));
  expect(order[0]).toBeGreaterThan(-1);
  expect(order.every((value, index) => index === 0 || value > order[index - 1])).toBe(true);
  expect(tail).not.toContain('Page 12 content');
  expect(
    JSON.parse(
      (
        await normal.runTool?.(
          'search_source',
          JSON.stringify({ source_id: 'pdf-hash', query: 'test' }),
          vi.fn(),
        )
      )?.text ?? '{}',
    ),
  ).toHaveProperty('error');
});

it('joins single-character PDF text runs into lines without merging columns or rows', () => {
  const run = (text: string, x: number, y: number, width = 6) =>
    ({ text, rect: { origin: { x, y }, size: { width, height: 12 } }, fontSize: 12 }) as PdfTextRun;
  expect(
    pdfTextFragments([
      run('M', 10, 20),
      run('a', 16, 20),
      run(' ', 22, 20),
      run('b\r\n', 28, 20),
      run('n', 34, 20),
      run('left', 10, 40, 24),
      run('right', 200, 40, 30),
    ]).map(({ text, x, width }) => [text, x, width]),
  ).toEqual([
    ['Ma b\n', 10, 24],
    ['n', 34, 6],
    ['left', 10, 24],
    ['right', 200, 30],
  ]);
});

it('joins words hyphenated at a line end and keeps other lines apart', () => {
  const line = (text: string, y: number): PdfTextRun =>
    ({ text, fontSize: 10, rect: { origin: { x: 10, y }, size: { width: 100, height: 10 } } }) as PdfTextRun;
  expect(
    pdfTextFragments([line('on a single device.\r\n', 10), line('while keep', 22), line('ing pace\r\n', 34)])
      .map(({ text }) => text)
      .join(''),
  ).toBe('on a single device.\nwhile keeping pace\n');
  expect(joinHyphenated('while keep\uFFFEing pace')).toBe('while keeping pace');
});

it('indexes a real PDF without the hyphenation marker', async () => {
  const data = new Blob([
    new Uint8Array(linesPdf(['median latency while keep-', 'ing throughput within bounds'])),
  ]);
  await ensurePdfManifest('hyphenated', data);
  const [manifest, pages] = io.putPdfIndex.mock.calls[0];
  expect(pages[0].text).toContain('while keeping throughput');
  expect(manifest.localOverview).not.toContain('\uFFFE');
  expect(searchDocumentPages(pages, 'keeping throughput', 5)).toHaveLength(1);
});
