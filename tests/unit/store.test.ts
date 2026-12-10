import { beforeEach, expect, it } from 'vitest';
import { store } from '../../src/core/store';
import { initialWorkspace } from '../../src/core/seed';

beforeEach(() => store.initialize(initialWorkspace()));

it('never restores a generating history snapshot without an active request', () => {
  const canvas = store.get().canvases[0],
    node = canvas.nodes[2];
  store.node(canvas.id, node.id, { status: 'generating', answer: 'Partial output' });
  store.node(canvas.id, canvas.nodes[0].id, { x: 500 });
  store.node(canvas.id, node.id, { status: 'answered', answer: 'Finished output' }, false);
  store.undo();
  expect(store.get().canvases[0].nodes[2]).toMatchObject({ status: 'error', answer: 'Partial output' });
  store.redo();
  expect(store.get().canvases[0].nodes[2].status).toBe('answered');
});

it('discards stale redo after editing a question, but retains it across viewport changes', () => {
  const canvas = store.get().canvases[0],
    node = canvas.nodes[2];
  store.node(canvas.id, node.id, { x: 1000 });
  store.undo();
  store.canvas(canvas.id, (c) => ({ ...c, viewport: { ...c.viewport, zoom: 0.8 } }), false);
  expect(store.canRedo()).toBe(true);
  store.node(canvas.id, node.id, { question: 'A different question' }, false);
  expect(store.canRedo()).toBe(false);
});
