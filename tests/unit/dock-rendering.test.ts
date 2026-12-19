import { readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_EDGE_PREFS, saveEdgeDisplayPrefs } from '../../src/components/canvas/EdgeInspector';
import { EdgeLayer, EdgeStroke, measureEdge } from '../../src/components/canvas/EdgeLayer';
import type { DockingView } from '../../src/components/canvas/useDockingView';
import { displayRect, dockLayout, scrollBindings } from '../../src/core/docking';
import { curvePointAt, selectionPortPoint } from '../../src/core/geometry';
import { visibleEdges } from '../../src/core/graph';
import { WorkspaceStore } from '../../src/core/store';
import type { Point } from '../../src/core/types';
import { readingWorkspace } from '../fixtures/reading';

afterEach(() => vi.unstubAllGlobals());

it('置顶开关同步切换连线和端点层级', () => {
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  vi.stubGlobal('localStorage', { setItem: vi.fn() });
  try {
    for (const edgeOnTop of [true, false]) {
      saveEdgeDisplayPrefs({ ...DEFAULT_EDGE_PREFS, edgeOnTop });
      const markup = renderToStaticMarkup(
        createElement(EdgeLayer, {
          view: { canvas, display: new Map() } as DockingView,
          edges: [],
          selected: new Set<string>(),
          readOnly: false,
          startRoute: vi.fn(),
          onArchivedSource: vi.fn(),
          anchors: {
            insertWaypoint: { current: undefined },
            startAnchor: vi.fn(),
            clearAnchor: vi.fn(),
            activeAnchor: undefined,
          },
        }),
      );
      for (const layer of ['edges-layer', 'edge-handles-layer']) {
        expect(markup).toContain(`class="${layer}" style="z-index:${edgeOnTop ? 5 : 0}"`);
      }
    }
  } finally {
    saveEdgeDisplayPrefs(DEFAULT_EDGE_PREFS);
  }
});

it('实际 SVG 连同点击路径一起渲染时，遮挡内外的像素透明度分别为 15% 和 100%', () => {
  const markup = renderToStaticMarkup(
    createElement(EdgeStroke, {
      d: 'M 5 40 L 195 40',
      dashed: false,
      markerId: 'arrow',
      edgeBounds: { x: 0, y: 0, width: 200, height: 80 },
      occluders: [{ x: 60, y: 10, width: 80, height: 60 }],
      onClick: vi.fn(),
      onDoubleClick: vi.fn(),
    }),
  );
  const styles = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8');
  const anchorStyles = readFileSync(
    new URL('../../src/components/canvas/edgeAnchors.css', import.meta.url),
    'utf8',
  );
  const css = (styles + anchorStyles).replaceAll('var(--reference-color)', '#0d9488');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80">
    <style><![CDATA[${css}]]></style><g class="reference-edge">${markup}</g></svg>`;
  const { pixels } = new Resvg(svg).render();
  const alpha = (x: number, y: number) => pixels[(y * 200 + x) * 4 + 3];
  expect(alpha(20, 40)).toBeGreaterThan(200);
  expect(alpha(100, 40) / alpha(20, 40)).toBeCloseTo(0.15, 2);
  expect(alpha(100, 44)).toBe(0);
});

it.each([0, 2, 10, -3])('水平间距 %d 且落差极大时两轴均不折返', (dx) => {
  const from = { x: 0, y: 0 },
    to = { x: dx, y: 620 };
  let prev = from;
  for (let i = 1; i <= 100; i++) {
    const p = curvePointAt(from, to, i / 100, undefined, 1, -1);
    expect(p.y).toBeGreaterThan(prev.y);
    expect(p.y - prev.y).toBeGreaterThan(3);
    expect(dx < 0 ? p.x <= prev.x : p.x >= prev.x).toBe(true);
    prev = p;
  }
});

it('多行文字与套索的端点落在真实轮廓，不落在外接框空白处', () => {
  const rect = { x: 0, y: 0, width: 100, height: 100 };
  const port = { side: 'right', offset: 0.5 } as const;
  expect(
    selectionPortPoint(rect, port, [
      { ...rect, height: 10 },
      { ...rect, y: 40, width: 80, height: 60 },
    ]),
  ).toEqual({ x: 80, y: 50 });
  expect(
    selectionPortPoint(
      rect,
      port,
      [],
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 100 },
      ],
    ),
  ).toEqual({ x: 50, y: 50 });
});

it('分屏遮罩使用滚动后的世界坐标，选区只在完全离开正文上下边界后切换虚线', () => {
  vi.stubGlobal('CSS', { escape: (id: string) => id });
  const records = readingWorkspace();
  const canvas = new WorkspaceStore(records).getCanvas(records.workspace.activeCanvasId)!;
  const [source, , target, card, hidden, archived] = canvas.nodes;
  canvas.nodes = [source, target, card, hidden, archived];
  canvas.view.dock = { left: source.id };
  canvas.view.viewport = { x: -65, y: 20, zoom: 1.14 };
  canvas.view.dockOffsets.left = -700;
  canvas.view.dockBaselines[card.id] = -50;
  canvas.view.dockBaselines[target.id] = -700;
  const ref = target.references[0];
  ref.selection = { kind: 'rect', quote: '', pageIndex: 0 };
  Object.assign(card, { x: 420, y: 800, references: [{ ...ref, id: 'other' }] });
  Object.assign(hidden, { x: 420, y: 150, collapsed: true });
  Object.assign(archived, { x: 420, y: 150, archivedAt: '2026-12-15' });
  const bindings = scrollBindings(canvas);
  canvas.view.dockSize.left = 350;
  const dock = dockLayout(canvas, 1400, 800);
  const display = new Map(
    canvas.nodes.map((n) => [n.id, displayRect(n, canvas.view, bindings, dock.rects.get(n.id))]),
  );
  const { x, y, zoom } = canvas.view.viewport;
  const toWorld = (p: Point) => ({ x: (p.x - 30 - x) / zoom, y: (p.y - 45 - y) / zoom });
  const toClient = (p: Point) => ({ x: p.x * zoom + x + 30, y: p.y * zoom + y + 45 });
  const box = (x: number, y: number, width: number, height: number) => ({
    x,
    y,
    width,
    height,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
  });
  let mark = box(140, 240, 110, 60);
  const surface = {
    querySelector: () => ({ querySelectorAll: () => [{ getBoundingClientRect: () => mark }] }),
  };
  const pdf = {
    getBoundingClientRect: () => box(30, 45, 350, 800),
    querySelector: (s: string) =>
      s.includes('data-source-surface') ? surface : { getBoundingClientRect: () => box(30, 130, 350, 700) },
  };
  const dialog = { getBoundingClientRect: () => box(960, 245, 350, 360), querySelector: () => null };
  const root = {
    current: {
      getBoundingClientRect: () => box(30, 45, 1400, 800),
      querySelector: (s: string) => (s.includes('"left"') ? pdf : dialog),
    },
  };
  const view = { canvas, root, bindings, display, toWorld, toClient } as unknown as DockingView;
  const edge = visibleEdges(canvas)[0];
  const measure = () => measureEdge(view, edge)!;
  expect(measure().occluders).toEqual([{ x: 420, y: 150, width: card.width, height: card.height }]);
  display.set(card.id, { ...display.get(card.id)!, x: 190, width: 110 });
  expect(measure().occluders).toEqual([]);
  expect(toClient(measure().from)).toEqual({ x: 250, y: 270 });
  for (const [top, expected, clipped] of [
    [80, 135, false], // 高亮仅剩 130 至 140px 可见，取侧边中点。
    [70, 130, true],
    [830, 830, true],
  ] as const) {
    mark = box(140, top, 110, 60);
    const { from } = measure();
    expect(from.clipped).toBe(clipped);
    expect(toClient(from).y).toBeCloseTo(expected);
  }
  // 目标远高于选区时，左右停靠仍朝画布出线，手动端点优先。
  mark = box(30, 750, 350, 30);
  dialog.getBoundingClientRect = () => box(420, 100, 350, 360);
  expect(measure().from).toMatchObject({ ...toWorld({ x: 380, y: 765 }), dir: { x: 1, y: 0 } });
  canvas.view.dock = { right: source.id };
  expect(measure().from).toMatchObject({ ...toWorld({ x: 30, y: 765 }), dir: { x: -1, y: 0 } });
  ref.fromAnchor = { side: 'top', offset: 0.25 };
  expect(measure().from).toMatchObject({ ...toWorld({ x: 117.5, y: 750 }), dir: { x: 0, y: -1 } });
  // 取消停靠后，即使目标卡片离开画布，也应从可见的选区边缘引出实线。
  canvas.view.dock = {};
  mark = box(140, 240, 110, 60);
  dialog.getBoundingClientRect = () => box(1600, 245, 350, 360);
  ref.fromAnchor = { side: 'bottom', offset: 0.25 };
  const floating = measure();
  expect(floating.offscreen).toBe(false);
  expect(floating.from.clipped).toBe(false);
  expect(toClient(floating.from).x).toBeCloseTo(167.5);
  expect(toClient(floating.from).y).toBeCloseTo(300);
});
