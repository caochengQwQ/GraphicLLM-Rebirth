import { describe, expect, it } from 'vitest';
import { hitInk, inkBounds, inkWindowAt, projectInkOffset, selectInk } from '../../src/core/ink';
import { projectTextInkOrigin } from '../../src/core/textInk';
import { buildContext } from '../../src/core/context';
import { makeNode, wholeSource } from '../../src/core/types';
import { validateCapture } from '../../src/services/capture';
import { clampUnitRect } from '../../src/core/geometry';
import { pageAtOffset } from '../../src/services/readingPosition';
import { nativeHttpResponse } from '../../src/services/native';
const image = 'data:image/png;base64,aGVsbG8=';

describe('editable ink', () => {
  const parts = [
    [
      { x: 0, y: 10, pressure: 0.5 },
      { x: 100, y: 10, pressure: 0.5 },
    ],
  ];
  it('erases a crossed stroke even when no pointer sample lands on it', () => {
    expect(hitInk(parts, { x: 50, y: 30 }, 3, { x: 50, y: -20 })).toBe(true);
    expect(hitInk(parts, { x: 120, y: 30 }, 3, { x: 120, y: -20 })).toBe(false);
  });
  it('selects a line crossing a small rectangle or lasso', () => {
    expect(
      selectInk(
        parts,
        [
          { x: 45, y: 5 },
          { x: 55, y: 15 },
        ],
        'rect',
      ),
    ).toBe(true);
    expect(
      selectInk(
        parts,
        [
          { x: 45, y: 5 },
          { x: 55, y: 5 },
          { x: 55, y: 15 },
          { x: 45, y: 15 },
        ],
        'lasso',
      ),
    ).toBe(true);
    expect(
      selectInk(
        parts,
        [
          { x: 45, y: 15 },
          { x: 55, y: 30 },
        ],
        'rect',
      ),
    ).toBe(false);
  });
});

describe('capture attachments', () => {
  it('includes pasted and upstream image assets while excluding unrelated screenshots', () => {
    const target = makeNode('dialog', { x: 0, y: 0 });
    const source = { ...makeNode('document', { x: 100, y: 100 }), imageAssetId: 'upstream' };
    const unrelated = { ...makeNode('document', { x: 300, y: 300 }), imageAssetId: 'unrelated' };
    target.references = [{ id: 'image-ref', ...wholeSource(source) }];
    const context = buildContext(
      { [source.id]: source, [unrelated.id]: unrelated },
      target,
      'Read this',
      {},
      ['pasted'],
    );
    expect(context.upstreamImages).toEqual(['upstream']);
    expect(context.turnImages).toEqual(['pasted']);
  });
  it('rejects malformed capture ids, remote image references, and unintentional empty submissions', () => {
    expect(() => validateCapture({ id: '../escape', image, mode: 'image', question: '' })).toThrow();
    expect(() =>
      validateCapture({ id: 'test', image: 'https://external.test/image.png', mode: 'image', question: '' }),
    ).toThrow();
    expect(() => validateCapture({ id: 'test', image, mode: 'ask', question: '' })).toThrow();
    expect(validateCapture({ id: 'test', image, mode: 'question', question: '' }).mode).toBe('question');
    expect(
      validateCapture({ id: 'test', image, mode: 'question', question: '', syncToCanvas: false })
        .syncToCanvas,
    ).toBe(false);
    expect(() =>
      validateCapture({ id: 'test', image, mode: 'question', question: '', syncToCanvas: 'false' }),
    ).toThrow();
  });
});

it('clamps all four PDF crop edges before calculating width and height', () => {
  expect(clampUnitRect({ x: -0.25, y: -0.5, width: 0.75, height: 2 })).toEqual({
    x: 0,
    y: 0,
    width: 0.5,
    height: 1,
  });
  expect(clampUnitRect({ x: 0.5, y: 0.75, width: 0.9, height: 0.8 })).toEqual({
    x: 0.5,
    y: 0.75,
    width: 0.5,
    height: 0.25,
  });
  expect(clampUnitRect({ x: -2, y: 2, width: 1, height: 1 })).toEqual({ x: 0, y: 1, width: 0, height: 0 });
});

it('measures ink with hundreds of thousands of points', () => {
  const points = Array.from({ length: 250000 }, (_, n) => ({ x: 10 - n, y: n / 2, pressure: 1 }));
  expect(
    inkBounds([{ id: 'long', canvasId: 'canvas', points, color: '#1C1F22', width: 3 }], {
      project: (point) => point,
    }),
  ).toEqual({ x: -249997, y: -8, width: 250015, height: 125015.5 });
});

it('uses no body for native HTTP 204 and keeps a body for success with content', () => {
  expect(nativeHttpResponse(new ReadableStream(), 204).body).toBeNull();
  const body = new ReadableStream<Uint8Array>();
  expect(nativeHttpResponse(body, 200).body).toBe(body);
});

it('looks up pages at boundaries in long documents', () => {
  const tops = Array.from({ length: 1000 }, (_, i) => i * 743);
  expect(pageAtOffset(tops, -5)).toBe(0);
  expect(pageAtOffset(tops, 743 * 540 - 1)).toBe(539);
  expect(pageAtOffset(tops, 743 * 540)).toBe(540);
  expect(pageAtOffset(tops, 1e9)).toBe(999);
});

it('projects offsets in CSS pixels from a text origin after reflow', () => {
  const pressure = 0.72;
  const sample = { x: 23, y: -5, pressure };
  const offsetPx = { x: 8.5, y: 4 };
  for (const zoom of [0.6, 1, 2.5]) {
    const before = projectInkOffset(
      sample,
      projectTextInkOrigin({ x: 293, y: 189 }, offsetPx, zoom),
      zoom,
      0,
    );
    const after = projectInkOffset(sample, projectTextInkOrigin({ x: 138, y: 222 }, offsetPx, zoom), zoom, 0);
    expect(before.x).toBeCloseTo(293 + (offsetPx.x + sample.x) * zoom);
    expect(before.y).toBeCloseTo(189 + (offsetPx.y + sample.y) * zoom);
    expect(after.x - before.x).toBeCloseTo(138 - 293);
    expect(after.y - before.y).toBeCloseTo(222 - 189);
    expect(after.pressure).toBe(pressure);
  }
});

it('picks the top window by layer, z-index, then paint order in an overlap', () => {
  const rect = { x: 10, y: 10, width: 250, height: 300 };
  const point = { x: 120, y: 80 };
  const behind = { id: 'behind', rect, layerZ: 1, z: 1, order: 0 };
  const later = { ...behind, id: 'later', order: 1 };
  const selected = { ...behind, id: 'selected', z: 3 };
  const docked = { ...behind, id: 'docked', layerZ: 4 };
  expect(inkWindowAt([behind, later], point)).toBe(later.id);
  expect(inkWindowAt([later, selected], point)).toBe(selected.id);
  expect(inkWindowAt([selected, docked], point)).toBe(docked.id);
  expect(inkWindowAt([selected, docked], { x: 270, y: 80 })).toBeUndefined();
});
