import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  compressContext,
  contextBudget,
  estimateTokens,
  linearSegments,
  type CompressionCache,
  type CompressionUnit,
} from '../../src/core/compression';
import { serializeMaterial, type ContextBlock } from '../../src/core/context';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const front = (blocks: ContextBlock[]) => blocks.slice(-1).map(({ id }) => id);
const source: ContextBlock = {
  id: 'source',
  seq: 0,
  parentIds: [],
  sourceId: 'source',
  sourceTitle: 'Material title',
  kind: 'document',
  text: 'Original material.',
};
const turn = (id: string, parentIds: string[], seq: number, length = 11_000): ContextBlock => ({
  id,
  seq,
  parentIds,
  sourceId: 'dialog',
  sourceTitle: 'Dialog title',
  kind: 'turn',
  text: `Q: ${id}?\nA: start-${id} ${'x'.repeat(length)} end-${id}`,
});
const chain = (count: number) => [
  source,
  ...Array.from({ length: count }, (_, index) =>
    turn(`turn-${index + 1}`, [index ? `turn-${index}` : 'source'], index + 1),
  ),
];
const summary = (conclusion: string) =>
  `[背景与定义]\nBackground\n[已确立结论]\n${conclusion}\n[关键数据/公式]\nData\n[未决问题]\nOpen questions`;
const lowWindow = contextBudget(26_000);
const abortSignal = () => new AbortController().signal;

function memoryCache() {
  const units = new Map<string, CompressionUnit>();
  return {
    read: vi.fn(async () => [...units.values()]),
    touch: vi.fn(async (_hashes: string[]) => {}),
    write: vi.fn(async (unit: CompressionUnit) => {
      units.set(unit.unitHash, unit);
      return unit;
    }),
  } satisfies CompressionCache;
}

it('calculates the context budget and token estimates using the fixed formulas', () => {
  expect(contextBudget()).toEqual({
    reserveOutput: 16_000,
    reserveFixed: 2500,
    reserveFiles: 12_000,
    upstreamMax: 64_000,
    high: 41_600,
    low: 28_800,
  });
  expect(lowWindow).toEqual({
    reserveOutput: 3900,
    reserveFixed: 2500,
    reserveFiles: 12_000,
    upstreamMax: 7600,
    high: 4940,
    low: 3420,
  });
  expect(estimateTokens('AB中文', 2)).toBeCloseTo((2 / 3.8 + 2 * 1.45 + 16) * 1.12);
});

it('uses only inherited edges, keeps splits and joins outside candidate segments, and protects the focus and latest two turns', () => {
  const blocks = chain(8);
  const outside = turn('side', ['turn-2'], 9);
  const merge = turn('merge', ['side', 'turn-8'], 10);
  const ids = (items: ReturnType<typeof linearSegments>) =>
    items.map(({ blocks }) => blocks.map(({ id }) => id));
  expect(ids(linearSegments(blocks, front(blocks), new Set(['turn-3'])))).toEqual([
    ['turn-1', 'turn-2'],
    ['turn-4', 'turn-5', 'turn-6'],
  ]);
  const inherited = [...blocks, outside, merge];
  expect(ids(linearSegments(inherited, front(inherited), new Set(['turn-3'])))).toEqual([
    ['turn-4', 'turn-5', 'turn-6', 'turn-7', 'turn-8'],
    ['turn-1'],
  ]);
});

it('prioritizes distance and then length, and stops below the low watermark', async () => {
  const blocks = [
    source,
    ...chain(5).slice(1),
    turn('right-1', ['source'], 6, 42_000),
    turn('right-2', ['right-1'], 7, 30_000),
    turn('join', ['turn-5', 'right-2'], 8),
    turn('latest', ['join'], 9),
  ];
  const segments = linearSegments(blocks, front(blocks), new Set());
  expect(segments.map(({ blocks }) => blocks[0].id)).toEqual(['turn-1', 'right-1']);
  expect(segments[0].tokens).toBeLessThan(segments[1].tokens);
  const equallyOld = [
    source,
    turn('short', ['source'], 1),
    turn('long', ['source'], 2, 40_000),
    turn('join', ['short', 'long'], 3),
    turn('latest', ['join'], 4),
  ];
  expect(linearSegments(equallyOld, front(equallyOld), new Set()).map(({ blocks }) => blocks[0].id)).toEqual([
    'long',
    'short',
  ]);

  const shortTurns = blocks.map((block) =>
    block.id === 'join' || block.id === 'latest' ? { ...block, text: block.id } : block,
  );
  const summarize = vi.fn(async (_text: string) => summary('A compact conclusion'));
  const result = await compressContext(
    shortTurns,
    front(shortTurns),
    new Set(),
    { ...lowWindow, high: 30_000, low: 26_000 },
    memoryCache(),
    summarize,
    abortSignal(),
  );
  expect(summarize).toHaveBeenCalledTimes(1);
  expect(summarize.mock.calls.flat().join('')).toContain('end-turn-5');
  expect(result.map(({ id }) => id)).toEqual(['source', 'turn-1', 'right-1', 'right-2', 'join', 'latest']);
  expect(result.find(({ id }) => id === 'join')?.parentIds).toEqual(['right-2', 'turn-1']);
});

it('stores the ordered content hash and reuses the same summary bytes when an exact range is inherited in a longer segment', async () => {
  const blocks = chain(5);
  const cache = memoryCache();
  const summarize = vi.fn(async () => summary('Original conclusion with exact spacing.'));
  const compressed = await compressContext(
    blocks,
    front(blocks),
    new Set(),
    lowWindow,
    cache,
    summarize,
    abortSignal(),
  );
  const blockHashes = blocks.slice(1, 4).map(({ text }) => hash(text));
  const unitHash = hash(JSON.stringify(blockHashes));
  expect(cache.write).toHaveBeenCalledExactlyOnceWith({
    unitHash,
    blockHashes,
    summary: summary('Original conclusion with exact spacing.'),
  });
  const extended = chain(6).map((block) => ({ ...block, sourceTitle: 'Renamed' }));
  const reused = await compressContext(
    extended,
    front(extended),
    new Set(),
    contextBudget(),
    cache,
    summarize,
    abortSignal(),
  );
  expect(summarize).toHaveBeenCalledTimes(1);
  expect(cache.touch).toHaveBeenCalledExactlyOnceWith([unitHash]);
  expect(serializeMaterial(reused[1])).toBe(serializeMaterial(compressed[1]));
  expect(reused[2].parentIds).toEqual(['turn-1']);
});

it('never replays the cached suffix when a question inherits only an earlier prefix', async () => {
  const blocks = chain(5);
  const cache = memoryCache();
  const summarize = vi.fn(async (text: string) =>
    summary(text.includes('end-turn-3') ? 'Private later fact' : 'Inherited prefix'),
  );
  await compressContext(blocks, front(blocks), new Set(), lowWindow, cache, summarize, abortSignal());
  const middle = [...blocks.slice(0, 3), turn('branch-1', ['turn-2'], 6), turn('branch-2', ['branch-1'], 7)];
  const result = await compressContext(
    middle,
    front(middle),
    new Set(),
    lowWindow,
    cache,
    summarize,
    abortSignal(),
  );
  expect(summarize).toHaveBeenCalledTimes(2);
  expect(summarize.mock.lastCall?.[0]).not.toContain('end-turn-3');
  expect(result[1].text).toContain('Inherited prefix');
  expect(JSON.stringify(result)).not.toContain('Private later fact');
});

it('falls back to each turn’s first and last 400 characters without writing a cache entry', async () => {
  const blocks = chain(5);
  const cache = memoryCache();
  const summarize = vi.fn().mockRejectedValueOnce(new Error('Model unavailable'));
  const result = await compressContext(
    blocks,
    front(blocks),
    new Set(),
    lowWindow,
    cache,
    summarize,
    abortSignal(),
  );
  expect(result.map(({ id }) => id)).toEqual(blocks.map(({ id }) => id));
  expect(result[1].text).toBe(`${blocks[1].text.slice(0, 400)}\n[已截断]\n${blocks[1].text.slice(-400)}`);
  expect(result.slice(-2)).toEqual(blocks.slice(-2));
  expect(cache.write).not.toHaveBeenCalled();
});
