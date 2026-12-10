import { expect, it } from 'vitest';
import { validateRecords, validateLegacyWorkspace } from '../../src/services/workspaceRecords';
import { migrateV1ToV2, resetStreaming, type LegacyWorkspace } from '../../src/services/migrations';
import { hashAsset } from '../../src/services/assets';
import { INTERRUPTED } from '../../src/core/types';
import { embeddedPng } from '../fixtures/markdown';

type LegacyNode = LegacyWorkspace['canvases'][number]['nodes'][number];
const createdAt = '2026-11-05T12:00:00.000Z';
const node = (id: string, fields: Partial<LegacyNode> = {}): LegacyNode => ({
  id,
  kind: 'question',
  title: id,
  x: 10,
  y: 30,
  width: 250,
  height: 185,
  content: '',
  question: 'Question',
  answer: 'Partial answer',
  status: 'answered',
  pageIndex: 0,
  pdfZoom: 1,
  rotation: 0,
  references: [],
  collapsed: false,
  createdAt,
  ...fields,
});

function legacy(nodes: LegacyNode[]): LegacyWorkspace {
  return {
    version: 1,
    activeCanvasId: 'origin',
    provider: { mode: 'demo', protocol: 'chat', model: ' untouched-model ', baseUrl: ' http://localhost ' },
    canvases: [{ id: 'origin', title: 'Test', viewport: { x: 6, y: -9, zoom: 1.5 }, nodes, ink: [] }],
  };
}

it('hashes PDF and node/turn/selection image bytes and deduplicates content', async () => {
  const pdfData = new TextEncoder().encode('PDF bytes').buffer;
  const input = legacy([
    node('pdf', { kind: 'document', assetId: 'old-pdf', pageCount: 3, content: 'Old extracted PDF text' }),
    node('image', { kind: 'document', image: embeddedPng, content: '' }),
    node('answered', {
      image: embeddedPng,
      references: [
        {
          id: 'ref',
          sourceId: 'pdf',
          selection: { kind: 'rect', quote: '', pageIndex: 2, image: embeddedPng },
        },
      ],
    }),
  ]);
  const before = structuredClone(input);
  const data = await migrateV1ToV2(validateLegacyWorkspace(input), [
    { id: 'old-pdf', name: 'old.pdf', data: pdfData },
  ]);
  expect(input).toEqual(before);
  expect(data.assets).toHaveLength(2);
  const pdf = await hashAsset(pdfData);
  const image = data.assets.find((asset) => asset.mimeType === 'image/png')!;
  expect(image.hash).toBe(await hashAsset(image.data));
  expect(data.nodes[0]).toMatchObject({ assetId: pdf, content: '', pageCount: 3, width: 300, height: 200 });
  expect(data.nodes[1].imageAssetId).toBe(image.hash);
  expect(data.nodes[2].turns[0].imageAssetIds).toEqual([image.hash]);
  expect(data.nodes[2].references[0].selection.imageAssetId).toBe(image.hash);
  expect(JSON.stringify(data.nodes)).not.toContain('base64,');
  expect(validateRecords(data)).toBe(data);
  await expect(migrateV1ToV2(input)).rejects.toThrow('工作区缺少 PDF 原文件。');
});

it('migrates all question statuses and preserves images on the applicable turn or draft', async () => {
  const source = legacy([
    node('answered', { image: embeddedPng }),
    node('demonstration', { image: embeddedPng, answerMode: 'demo' }),
    node('draft', { status: 'draft', image: embeddedPng }),
    node('interrupted', { status: 'generating', image: embeddedPng }),
    node('failed-partial', { status: 'error', image: embeddedPng, error: 'Remote failure' }),
    node('failed-empty', { status: 'error', answer: '', image: embeddedPng }),
  ]);
  const first = await migrateV1ToV2(source);
  expect(await migrateV1ToV2(source)).toEqual(first);
  const hash = first.assets[0].hash;
  expect(first.nodes.map(({ turns }) => turns[0]?.status)).toEqual([
    'answered',
    undefined,
    undefined,
    'error',
    'error',
    undefined,
  ]);
  expect(first.nodes[3].turns[0]).toMatchObject({
    error: INTERRUPTED,
    answer: 'Partial answer',
    imageAssetIds: [hash],
  });
  expect(first.nodes[4].turns[0].error).toBe('Remote failure');
  expect(first.drafts).toEqual(
    ['demonstration', 'draft', 'failed-empty'].map((nodeId) => ({
      nodeId,
      text: 'Question',
      imageAssetIds: [hash],
      updatedAt: createdAt,
    })),
  );
  expect(first.workspace.provider).toEqual({
    protocol: 'chat',
    model: ' untouched-model ',
    baseUrl: ' http://localhost ',
  });
  const seq = first.nodes.flatMap((node) => [node.seq, ...node.turns.map((turn) => turn.seq)]);
  expect(seq).toEqual(Array.from({ length: seq.length }, (_, i) => i + 1));
  expect(first.workspace.nextSeq).toBe(seq.length + 1);
  const stored = {
    ...first.nodes[0],
    turns: first.nodes[0].turns.map((turn) => ({ ...turn, status: 'streaming' as const })),
  };
  expect(resetStreaming(stored).turns[0]).toMatchObject({
    status: 'error',
    error: INTERRUPTED,
    answer: 'Partial answer',
  });
  expect(stored.turns[0].status).toBe('streaming');
});

it('pairs adjacent messages, splits content-only dialogues, maps snapshots by complete rounds and preserves unsplittable text', async () => {
  const prefix = '**我：** First question\n\n**AI：** First answer\n\n**我：** Unpaired';
  const data = await migrateV1ToV2(
    legacy([
      node('messages', {
        kind: 'conversation',
        messages: [
          { role: 'assistant', content: 'Orphan' },
          { role: 'user', content: 'Question 1' },
          { role: 'assistant', content: 'Answer 1' },
          { role: 'user', content: 'Question 2' },
          { role: 'assistant', content: 'Answer 2' },
          { role: 'user', content: 'Orphan' },
        ],
      }),
      node('content', {
        kind: 'conversation',
        content:
          '**我：** First question\n\n**AI：** First answer\n\n**我：** Second\n\n**AI：** Second answer',
      }),
      node('opaque', { kind: 'conversation', content: 'Original transcript without turn delimiters.' }),
      node('branch', {
        references: [
          {
            id: 'first',
            sourceId: 'messages',
            selection: { kind: 'whole', quote: '', conversationSnapshot: prefix },
          },
          {
            id: 'second',
            sourceId: 'content',
            selection: { kind: 'text', quote: 'First answer', conversationSnapshot: prefix },
          },
          { id: 'whole', sourceId: 'content', selection: { kind: 'whole', quote: '' } },
          { id: 'opaque-ref', sourceId: 'opaque', selection: { kind: 'whole', quote: '' } },
        ],
      }),
    ]),
  );
  const [messages, content, opaque, branch] = data.nodes;
  expect(messages.turns.map((turn) => turn.question)).toEqual(['Question 1', 'Question 2']);
  expect(content.turns.map((turn) => turn.answer)).toEqual(['First answer', 'Second answer']);
  expect(opaque).toMatchObject({
    kind: 'document',
    documentFormat: 'text',
    content: 'Original transcript without turn delimiters.',
  });
  expect(branch.references.map((ref) => ref.selection.turnId)).toEqual([
    messages.turns[0].id,
    content.turns[0].id,
    content.turns[1].id,
    undefined,
  ]);
  expect(branch.references[0].selection).not.toHaveProperty('conversationSnapshot');
});

it('extracts view state, keeps valid page anchors and freezes old text ink at its world coordinates', async () => {
  const input = legacy([
    node('left', { kind: 'document', dock: 'left', dockSize: 260, scrollTop: 50, scrollLeft: 12 }),
    node('top', { kind: 'document', dock: 'top', pageIndex: 4, pdfZoom: 1.75, rotation: 90 }),
    node('duplicate', { kind: 'document', dock: 'left' }),
  ]);
  input.canvases[0].referenceOpacity = 0.4;
  input.canvases[0].ink = [
    {
      id: 'old-text',
      color: '#1C1F22',
      points: [{ x: 123, y: 45, pressure: 0.5, anchor: { sourceId: 'left', point: { x: 0.1, y: 0.3 } } }],
    },
    {
      id: 'page',
      color: '#1C1F22',
      points: [
        { x: 32, y: 54, pressure: 0.5, anchor: { sourceId: 'top', pageIndex: 4, point: { x: 0.4, y: 0.5 } } },
      ],
    },
  ];
  const data = await migrateV1ToV2(input);
  expect(data.workspace.openCanvasIds).toEqual(['origin']);
  expect(data.workspace.closedTabs).toEqual([]);
  expect(data.viewStates[0]).toMatchObject({
    dock: { left: 'left' },
    dockSize: { left: 260 },
    viewport: input.canvases[0].viewport,
    referenceOpacity: 0.4,
    nodes: { left: { scrollTop: 50, scrollLeft: 12 }, top: { rotation: 90, pdfZoom: 1.75, pageIndex: 4 } },
  });
  expect(data.nodes[0]).not.toHaveProperty('dock');
  expect(data.nodes[0]).not.toHaveProperty('scrollTop');
  expect(data.canvases[0]).not.toHaveProperty('viewport');
  expect(data.ink[0].anchor).toBeUndefined();
  expect(data.ink[0].points).toEqual([{ x: 123, y: 45, pressure: 0.5 }]);
  expect(data.ink[1].anchor).toEqual({
    kind: 'page',
    sourceId: 'top',
    pageIndex: 4,
    point: { x: 0.4, y: 0.5 },
  });
});

it('normalizes v1 IDs that were only unique within each canvas', async () => {
  const input = legacy([
    node('source', { kind: 'document' }),
    node('target', {
      references: [{ id: 'reference', sourceId: 'source', selection: { kind: 'whole', quote: '' } }],
    }),
  ]);
  input.canvases.push({ ...structuredClone(input.canvases[0]), id: 'second' });
  const data = await migrateV1ToV2(validateLegacyWorkspace(input));
  expect(new Set(data.nodes.map((item) => item.id)).size).toBe(4);
  expect(data.nodes[3].references[0].sourceId).toBe(data.nodes[2].id);
  expect(validateRecords(data)).toBe(data);
});
