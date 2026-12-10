import { describe, expect, it } from 'vitest';
import { hitInk, selectInk } from '../../src/core/ink';
import { buildContext, createQuestion } from '../../src/core/graph';
import { makeCanvas, makeNode, wholeSource } from '../../src/core/types';
import { requestBody } from '../../src/services/ai';
import { validateCapture } from '../../src/services/capture';
const image = 'data:image/png;base64,aGVsbG8=';
const settings = {
  mode: 'remote' as const,
  protocol: 'responses' as const,
  model: 'vision',
  baseUrl: 'https://model.test/v1',
};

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
  it('sends an attached image with a sourceless question on both protocols', () => {
    const canvas = makeCanvas(),
      node = makeNode('question', { x: 0, y: 0 });
    node.image = image;
    node.question = 'Read this';
    canvas.nodes.push(node);
    const plan = buildContext(canvas, node.id);
    expect(plan.ordered).toHaveLength(0);
    expect(node.references).toHaveLength(0);
    expect(JSON.stringify(requestBody(settings, plan, node.question))).toContain('input_image');
    expect(JSON.stringify(requestBody({ ...settings, protocol: 'chat' }, plan, node.question))).toContain(
      'image_url',
    );
  });
  it('includes upstream image nodes but excludes unrelated screenshots', () => {
    let canvas = makeCanvas();
    const source = makeNode('document', { x: 0, y: 0 });
    source.image = image;
    const unrelated = makeNode('document', { x: 0, y: 0 });
    unrelated.image = 'data:image/png;base64,dW5yZWxhdGVk';
    canvas.nodes = [source, unrelated];
    const result = createQuestion(canvas, [wholeSource(source)], { x: 100, y: 100 });
    canvas = result.canvas;
    const body = JSON.stringify(requestBody(settings, buildContext(canvas, result.node.id), 'Read this'));
    expect(body).toContain(image);
    expect(body).not.toContain(unrelated.image);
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
