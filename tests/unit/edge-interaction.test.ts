import { createElement, type PointerEvent as ReactPointerEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useDockingView } from '../../src/components/canvas/useDockingView';
import { usePointerRouter, type PointerRouter } from '../../src/components/canvas/usePointerRouter';
import { initializeStore, WorkspaceStore } from '../../src/core/store';
import type { GraphNode } from '../../src/core/types';
import { encodeCanvasImage } from '../../src/services/canvasImage';
import { encodeWorkspace, readWorkspaceFile } from '../../src/services/workspaceFile';
import { workspaceFixture } from '../fixtures/workspace';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('指针移动超过 3 像素后才捕获，预览不写入，松手和重置各产生一次历史记录', async () => {
  const records = workspaceFixture();
  const [source, , target] = records.nodes;
  const ref = target.references[0];
  ref.route = { x: 590, y: 70, label: '中间条件', labelT: 1, labelOffset: { x: 12, y: 26 } };
  ref.label = '推导';
  ref.labelPosition = { progress: 0.27, offset: { x: -0.1, y: -0.08 } };
  ref.toAnchor = { side: 'top', offset: 0.6 };
  records.viewStates[0].dock = { left: source.id };
  records.viewStates[0].viewport = { x: 20, y: 30, zoom: 0.5 };
  const store = new WorkspaceStore(records);
  initializeStore(store);
  const canvas = store.getCanvas(target.canvasId)!;
  const current = () => store.get().document.nodesById[target.id].references[0];
  const capture = vi.fn();
  const root = {
    getBoundingClientRect: () => ({ x: 50, y: 40 }),
    setPointerCapture: capture,
    hasPointerCapture: () => false,
  } as unknown as HTMLDivElement;
  let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let router!: PointerRouter;
  let preview: Map<string, Partial<GraphNode>> | undefined;
  function Harness() {
    const view = useDockingView(canvas, { current: root }, { current: null });
    router = usePointerRouter({
      view,
      placement: { arrow: () => ({ kind: 'idle' }) },
      setPreview: (changes) => {
        preview = changes;
      },
    } as Parameters<typeof usePointerRouter>[0]);
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  const pointer = (x: number, y: number) =>
    ({
      button: 0,
      pointerId: 7,
      pointerType: 'mouse',
      clientX: x,
      clientY: y,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }) as unknown as ReactPointerEvent;
  const press = () => router.startAnchor(pointer(432, 100), target.id, ref.id, 'fromAnchor');
  press();
  router.move(pointer(432, 103));
  router.up(pointer(432, 103) as unknown as PointerEvent);
  expect(capture).not.toHaveBeenCalled();
  expect(store.canUndo()).toBe(false);
  press();
  router.move(pointer(60, 240));
  expect(capture).toHaveBeenCalledWith(7);
  frame(0);
  expect(preview?.get(target.id)?.references?.[0].fromAnchor).toEqual({ side: 'right', offset: 0.25 });
  expect(current().fromAnchor).toBeUndefined();
  router.up(pointer(60, 640) as unknown as PointerEvent);
  expect(preview).toBeUndefined();
  const saved = { ...ref, fromAnchor: { side: 'right', offset: 0.75 } };
  expect(current()).toEqual(saved);
  const file = new File([await encodeWorkspace(store.records())], '端点.gllm');
  expect((await readWorkspaceFile(file)).nodes.find((n) => n.id === target.id)!.references[0]).toEqual(saved);
  router.clearAnchor(target.id, ref.id, 'fromAnchor');
  expect(current()).toEqual(ref);
  store.executeHistoryCommand('undo');
  expect(current()).toEqual(saved);
  store.executeHistoryCommand('undo');
  expect(current()).toEqual(ref);
  expect(store.canUndo()).toBe(false);
  store.executeHistoryCommand('redo');
  expect(current()).toEqual(saved);
});

it('PNG 按顶边和底边比例绘制两段曲线，箭头沿终点法向朝内', async () => {
  const records = workspaceFixture();
  const [source, , target] = records.nodes;
  target.references[0].fromAnchor = { side: 'top', offset: 0.25 };
  target.references[0].toAnchor = { side: 'bottom', offset: 0.5 };
  target.references[0].route = {
    x: 600,
    y: 120,
    label: '中间条件',
    labelT: 1,
    labelOffset: { x: 12, y: 24 },
  };
  const canvas = new WorkspaceStore(records).getCanvas(target.canvasId)!;
  const context = {
    fillRect: vi.fn(),
    setTransform: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    stroke: vi.fn(),
    save: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    fill: vi.fn(),
    restore: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    fillText: vi.fn(),
    measureText: () => ({ width: 10 }),
  };
  const output = { getContext: () => context, toBlob: (done: BlobCallback) => done(new Blob()) };
  vi.stubGlobal('document', { createElement: () => output });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '12px' }));
  vi.stubGlobal('Path2D', class {});
  const stage = { getBoundingClientRect: () => ({ x: 0, y: 0 }) } as HTMLElement;
  await encodeCanvasImage(canvas, stage, new Map(), new Map(), 'paper', []);
  const x = source.x + source.width / 4;
  const y = source.y - 2;
  const endX = target.x + target.width / 2;
  const endY = target.y + target.height + 2;
  expect(context.moveTo).toHaveBeenCalledWith(x, y);
  expect(context.bezierCurveTo).toHaveBeenCalledTimes(2);
  const [first, last] = context.bezierCurveTo.mock.calls;
  expect(first[0]).toBe(x);
  expect(first[1]).toBeLessThan(y);
  expect(first.slice(4)).toEqual([600, 120]);
  expect(last[2]).toBe(endX);
  expect(last[3]).toBeGreaterThan(endY);
  expect(last.slice(4)).toEqual([endX, endY]);
  expect(context.fillText).toHaveBeenCalledWith('中间条件', endX + 12, endY + 24, 34);
  expect(context.translate).toHaveBeenCalledWith(endX, endY);
  expect(context.rotate).toHaveBeenCalledWith(-Math.PI / 2);
});
