import { hashText } from '../services/assets';
import { serializeMaterial, type ContextBlock } from './context';

export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const SUMMARY_HEADINGS = ['[背景与定义]', '[已确立结论]', '[关键数据/公式]', '[未决问题]'] as const;
const MIN_UNIT_TOKENS = 3000;

export function contextBudget(contextWindow = DEFAULT_CONTEXT_WINDOW) {
  const reserveOutput = Math.min(16_000, Math.floor(contextWindow * 0.15));
  const reserveFixed = 2500;
  const reserveFiles = 12_000;
  const upstreamMax = Math.min(64_000, contextWindow - reserveOutput - reserveFixed - reserveFiles);
  return {
    reserveOutput,
    reserveFixed,
    reserveFiles,
    upstreamMax,
    high: 0.65 * upstreamMax,
    low: 0.45 * upstreamMax,
  };
}

export function estimateTokens(text: string, blocks = 1): number {
  const cjkCharacter =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303f\uff00-\uffef]/u;
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (cjkCharacter.test(char)) cjk++;
    else other++;
  }
  return (other / 3.8 + cjk * 1.45 + blocks * 8) * 1.12;
}

const blockTokens = (block: ContextBlock) => estimateTokens(serializeMaterial(block));
const pureText = ({ kind, assetId }: ContextBlock) => kind !== 'image' && !assetId;

interface Segment {
  blocks: ContextBlock[];
  distance: number;
  tokens: number;
}

export function linearSegments(blocks: ContextBlock[], frontier: string[], selected: ReadonlySet<string>) {
  const protectedIds = new Set(selected);
  const recent = blocks
    .filter(({ kind }) => kind === 'turn')
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 2);
  for (const { id } of recent) protectedIds.add(id);
  const children = new Map<string, ContextBlock[]>();
  for (const block of blocks) {
    for (const parent of block.parentIds) {
      const siblings = children.get(parent) ?? [];
      siblings.push(block);
      children.set(parent, siblings);
    }
  }
  const directParents = new Set(frontier);
  const distances = new Map<string, number>();
  for (const { id } of [...blocks].reverse()) {
    const next = children.get(id) ?? [];
    const distance =
      directParents.has(id) || next.length === 0
        ? 1
        : 1 + Math.min(...next.map((child) => distances.get(child.id) ?? 0));
    distances.set(id, distance);
  }
  const eligible = new Set(
    blocks
      .filter(
        (block) =>
          block.kind === 'turn' &&
          pureText(block) &&
          !block.imageAssetId &&
          !block.imageAssetIds?.length &&
          !protectedIds.has(block.id) &&
          block.parentIds.length === 1 &&
          children.get(block.id)?.length === 1,
      )
      .map(({ id }) => id),
  );
  const segments: Segment[] = [];
  for (const block of blocks) {
    if (!eligible.has(block.id) || eligible.has(block.parentIds[0])) continue;
    const chain = [block];
    let next = children.get(block.id)?.[0];
    while (next && eligible.has(next.id)) {
      chain.push(next);
      next = children.get(next.id)?.[0];
    }
    const tokens = chain.reduce((sum, item) => sum + blockTokens(item), 0);
    if (tokens >= MIN_UNIT_TOKENS)
      segments.push({ blocks: chain, distance: distances.get(block.id) ?? 0, tokens });
  }
  return segments.sort((a, b) => b.distance - a.distance || b.tokens - a.tokens);
}

export interface CompressionUnit {
  unitHash: string;
  blockHashes: string[];
  summary: string;
}

export interface CompressionCache {
  read: () => Promise<CompressionUnit[]>;
  touch: (unitHashes: string[]) => Promise<void>;
  write: (unit: CompressionUnit) => Promise<CompressionUnit>;
}

export const compressionUnitHash = (blockHashes: string[]) => hashText(JSON.stringify(blockHashes));

function truncateTurn(text: string) {
  const chars = Array.from(text);
  return chars.length > 800
    ? `${chars.slice(0, 400).join('')}\n[已截断]\n${chars.slice(-400).join('')}`
    : text;
}

function validSummary(summary: string) {
  const headings = summary.match(/^\[(?:背景与定义|已确立结论|关键数据\/公式|未决问题)\]$/gm);
  return (
    summary.startsWith(`${SUMMARY_HEADINGS[0]}\n`) && headings?.join('\n') === SUMMARY_HEADINGS.join('\n')
  );
}

interface Range {
  blocks: ContextBlock[];
  blockHashes: string[];
  cached?: CompressionUnit;
}

function splitRange(
  blocks: ContextBlock[],
  hashes: string[],
  cachedByFirst: ReadonlyMap<string, CompressionUnit[]>,
): Range[] {
  const ranges: Range[] = [];
  const add = (start: number, end: number, cached?: CompressionUnit) => {
    if (start < end)
      ranges.push({ blocks: blocks.slice(start, end), blockHashes: hashes.slice(start, end), cached });
  };
  let gapStart = 0;
  for (let index = 0; index < hashes.length;) {
    const cached = cachedByFirst
      .get(hashes[index])
      ?.find(
        ({ blockHashes }) =>
          blockHashes.length <= hashes.length - index &&
          blockHashes.every((value, i) => hashes[index + i] === value),
      );
    if (cached) {
      add(gapStart, index);
      const end = index + cached.blockHashes.length;
      add(index, end, cached);
      gapStart = index = end;
    } else index++;
  }
  add(gapStart, blocks.length);
  return ranges;
}

export async function compressContext(
  blocks: ContextBlock[],
  frontier: string[],
  selected: ReadonlySet<string>,
  budget: ReturnType<typeof contextBudget>,
  cache: CompressionCache,
  summarize: (text: string) => Promise<string>,
  signal: AbortSignal,
): Promise<ContextBlock[]> {
  const segments = linearSegments(blocks, frontier, selected);
  if (!segments.length) return blocks;
  const byFirstHash = new Map<string, CompressionUnit[]>();
  for (const unit of await cache.read()) {
    const first = unit.blockHashes[0];
    const entries = byFirstHash.get(first) ?? [];
    entries.push(unit);
    byFirstHash.set(first, entries);
  }
  for (const entries of byFirstHash.values())
    entries.sort((a, b) => b.blockHashes.length - a.blockHashes.length);

  let total = blocks.filter(pureText).reduce((sum, block) => sum + blockTokens(block), 0);
  const overHigh = total >= budget.high;
  if (!overHigh && !byFirstHash.size) return blocks;
  const ranges: Range[] = [];
  for (const { blocks: chain } of segments) {
    signal.throwIfAborted();
    const hashes = await Promise.all(chain.map(({ text }) => hashText(text)));
    ranges.push(...splitRange(chain, hashes, byFirstHash));
  }
  const reused = new Set(ranges.flatMap(({ cached }) => (cached ? [cached.unitHash] : [])));
  if (reused.size) await cache.touch([...reused]);

  const replacements = new Map<string, ContextBlock | undefined>();
  const aliases = new Map<string, string>();
  const apply = (range: ContextBlock[], summary: string) => {
    const [first, ...rest] = range;
    const replacement = { ...first, text: summary };
    replacements.set(first.id, replacement);
    for (const block of rest) {
      aliases.set(block.id, first.id);
      replacements.set(block.id, undefined);
    }
    total += blockTokens(replacement) - range.reduce((sum, block) => sum + blockTokens(block), 0);
  };

  for (const { blocks: range, blockHashes, cached } of ranges) {
    signal.throwIfAborted();
    if (cached) {
      apply(range, cached.summary);
      continue;
    }
    if (
      !overHigh ||
      total < budget.low ||
      range.reduce((sum, block) => sum + blockTokens(block), 0) < MIN_UNIT_TOKENS
    )
      continue;
    const unitHash = await compressionUnitHash(blockHashes);
    const input = range.map(({ text }) => text).join('\n\n');
    let reply = '';
    try {
      reply = await summarize(input);
    } catch {
      signal.throwIfAborted();
    }
    signal.throwIfAborted();
    const summary = reply.replace(/\r\n?/g, '\n').trim();
    if (validSummary(summary)) {
      const saved = await cache.write({ unitHash, blockHashes, summary });
      apply(range, saved.summary);
    } else {
      for (const block of range) apply([block], truncateTurn(block.text));
    }
  }
  if (!replacements.size) return blocks;
  return blocks.flatMap((block) => {
    const retained = replacements.has(block.id) ? replacements.get(block.id) : block;
    if (!retained) return [];
    const parentIds = [...new Set(retained.parentIds.map((id) => aliases.get(id) ?? id))].sort();
    return [{ ...retained, parentIds }];
  });
}
