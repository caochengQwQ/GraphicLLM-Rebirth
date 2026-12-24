import { bounds, clampUnitRect, inPolygon, intersects, rotatePoint, rotateRect } from '../core/geometry';
import { drawInk } from '../core/ink';
import {
  uid,
  type InkStroke,
  type InputSource,
  type Point,
  type Rect,
  type SourceSelection,
} from '../core/types';
import { caretAtPoint } from '../core/textInk';

import { makeAsset, parseDataUrl } from './assets';
import { putAsset } from './persistence';

const snapshots = new WeakMap<SourceSelection, string>();
export function inkSelectionSource(
  selection: SourceSelection,
  inkLink: NonNullable<InputSource['inkLink']>,
  image: string,
): InputSource {
  snapshots.set(selection, image);
  return { sourceId: uid(), selection, inkLink };
}

export async function persistSelectionSources(sources: InputSource[]) {
  return Promise.all(
    sources.map(async (source) => {
      const data = snapshots.get(source.selection);
      if (!data) return source;
      const asset = await makeAsset(parseDataUrl(data), '');
      await putAsset(asset);
      return { ...source, selection: { ...source.selection, imageAssetId: asset.hash } };
    }),
  );
}

const referenceTextFilter: NodeFilter = {
  acceptNode: (node) =>
    node.parentElement?.closest('svg,button,.katex-mathml')
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT,
};
function referenceText(root: Node): string {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, referenceTextFilter);
  let text = '',
    node: Node | null;
  while ((node = walker.nextNode())) text += node.textContent ?? '';
  return text;
}

/** PDF 的换行只是排版：中日文直接相连，其他文字用空格隔开。 */
const joinPdfLines = (text: string) =>
  text
    .replace(
      /(?<=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{P}])\s*\n\s*(?=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}])/gu,
      '',
    )
    .replace(/\s*\n\s*/g, ' ');

/** Range 会把完整选中的元素和其中的文字各返回一个矩形，只取文字的，底色才不会画两遍。 */
function textRects(range: Range): DOMRect[] {
  const { startContainer, startOffset, endContainer, endOffset, commonAncestorContainer: root } = range;
  if (root instanceof Text) return [...range.getClientRects()];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const part = document.createRange();
  const rects: DOMRect[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!range.intersectsNode(node)) continue;
    part.selectNodeContents(node);
    if (node === startContainer) part.setStart(node, startOffset);
    if (node === endContainer) part.setEnd(node, endOffset);
    rects.push(...part.getClientRects());
  }
  return rects;
}

/** Caret APIs snap to nearby text; confirm a visible glyph actually contains the pointer. */
export function textAtPoint(surface: HTMLElement, point: Point): boolean {
  const caret = caretAtPoint(point);
  const node = caret?.node;
  const offset = caret?.offset ?? 0;
  if (
    !node ||
    node.nodeType !== Node.TEXT_NODE ||
    !surface.contains(node) ||
    node.parentElement?.closest('button,svg,.katex-mathml')
  )
    return false;
  const value = node.textContent ?? '';
  const range = document.createRange();
  for (const index of [offset, offset - 1]) {
    if (index < 0 || index >= value.length || !value[index].trim()) continue;
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    if (
      [...range.getClientRects()].some(
        (rect) =>
          point.x >= rect.left - 0.5 &&
          point.x <= rect.right + 0.5 &&
          point.y >= rect.top &&
          point.y <= rect.bottom,
      )
    )
      return true;
  }
  return false;
}

export function findSurface(
  nodeId: string,
  pageIndex?: number,
  turnId?: string,
  scope: ParentNode = document,
): HTMLElement | null {
  const selector = `[data-source-surface="${CSS.escape(nodeId)}"]`;
  const page = pageIndex === undefined ? '' : `[data-page-index="${pageIndex}"]`;
  const turn = turnId === undefined ? '' : `[data-turn-id="${CSS.escape(turnId)}"]`;
  return scope.querySelector<HTMLElement>(selector + page + turn);
}
export function normalizedPoint(surface: HTMLElement, point: Point): Point {
  const rect = surface.getBoundingClientRect();
  return rotatePoint(
    { x: (point.x - rect.x) / rect.width, y: (point.y - rect.y) / rect.height },
    -Number(surface.dataset.rotation ?? 0),
  );
}
export function screenPoint(surface: HTMLElement, point: Point): Point {
  const rect = surface.getBoundingClientRect();
  const p = rotatePoint(point, Number(surface.dataset.rotation ?? 0));
  return { x: rect.x + p.x * rect.width, y: rect.y + p.y * rect.height };
}
function normalizedRect(surface: HTMLElement, rect: DOMRect): Rect {
  const base = surface.getBoundingClientRect();
  return rotateRect(
    {
      x: (rect.x - base.x) / base.width,
      y: (rect.y - base.y) / base.height,
      width: rect.width / base.width,
      height: rect.height / base.height,
    },
    -Number(surface.dataset.rotation ?? 0),
  );
}
function snapshot(surface: HTMLElement, rect: Rect, ink: InkStroke[], polygon?: Point[]): string | undefined {
  const source = surface.querySelector('canvas');
  if (!source || !source.width) return;
  const clipped = clampUnitRect(rect);
  const x = clipped.x * source.width,
    y = clipped.y * source.height;
  const width = clipped.width * source.width,
    height = clipped.height * source.height;
  if (width < 1 || height < 1) return;
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(width, height));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (polygon) {
    ctx.beginPath();
    polygon.forEach((p, i) =>
      ctx[i ? 'lineTo' : 'moveTo']((p.x * source.width - x) * scale, (p.y * source.height - y) * scale),
    );
    ctx.closePath();
    ctx.clip();
  }
  ctx.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
  // PDF 底图和页内笔迹均使用未旋转的页面坐标。只合成当前页，沿用上方的套索裁剪。
  const unit = Number(surface.dataset.inkScale) || 1;
  const pageWidth = parseFloat(surface.style.width) / unit;
  const pageHeight = parseFloat(surface.style.height) / unit;
  if (pageWidth && pageHeight) {
    const sx = canvas.width / width;
    const sy = canvas.height / height;
    ctx.setTransform(
      (source.width * sx) / pageWidth,
      0,
      0,
      (source.height * sy) / pageHeight,
      -x * sx,
      -y * sy,
    );
    for (const stroke of ink) {
      const a = stroke.anchor;
      if (
        a?.kind !== 'page' ||
        a.sourceId !== surface.dataset.sourceSurface ||
        a.pageIndex !== Number(surface.dataset.pageIndex)
      )
        continue;
      ctx.save();
      ctx.translate(a.point.x * pageWidth, a.point.y * pageHeight);
      drawInk(ctx, stroke.points, stroke.color, stroke.width / unit);
      ctx.restore();
    }
  }
  return canvas.toDataURL('image/png');
}
export function selectedTextSource(ink: InkStroke[]): InputSource | undefined {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  const startElement =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as Element)
      : range.startContainer.parentElement;
  const surface = startElement?.closest<HTMLElement>('[data-source-surface]');
  const sourceId = surface?.dataset.sourceSurface;
  if (!surface || !sourceId || !surface.contains(range.endContainer)) return;
  const contents = range.cloneContents();
  const pdf = surface.dataset.pageIndex !== undefined;
  const text = contents.querySelector('button,.katex-mathml')
    ? referenceText(contents).trim()
    : selection.toString().trim();
  const quote = pdf ? joinPdfLines(text) : text;
  if (!quote) return;
  const rects = (pdf ? textRects(range) : [...range.getClientRects()])
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => normalizedRect(surface, r));
  const before = range.cloneRange();
  before.selectNodeContents(surface);
  before.setEnd(range.startContainer, range.startOffset);
  const startOffset = referenceText(before.cloneContents()).length;
  const result: SourceSelection = {
    kind: 'text',
    turnId: surface.dataset.turnId,
    quote,
    rects,
    startOffset,
    endOffset: startOffset + referenceText(contents).length,
  };
  if (pdf) {
    result.pageIndex = Number(surface.dataset.pageIndex);
    if (rects.length) {
      const image = snapshot(
        surface,
        bounds(rects.flatMap((r) => [r, { x: r.x + r.width, y: r.y + r.height }])),
        ink,
      );
      if (image) snapshots.set(result, image);
    }
  }
  return { sourceId, selection: result };
}
/** 全选正在阅读的正文：有选区时选它所在的一段，否则选阅读区中央的那一段（PDF 为一页）。 */
export function selectAllText(pane?: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection) return false;
  const anchor = selection.isCollapsed ? null : selection.anchorNode;
  let surface = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest<HTMLElement>(
    '[data-source-surface]',
  );
  if (!surface && pane) {
    const { top, height } = pane.getBoundingClientRect();
    const middle = top + height / 2;
    let nearest = Infinity;
    for (const item of pane.querySelectorAll<HTMLElement>('[data-source-surface]')) {
      const rect = item.getBoundingClientRect();
      const distance = Math.max(rect.top - middle, middle - rect.bottom, 0);
      if (distance < nearest) [surface, nearest] = [item, distance];
    }
  }
  if (!surface) return false;
  selection.selectAllChildren(surface);
  return true;
}
// 对图片及文本上的批注按屏幕位置裁剪。原文另存为可检索的引用，不把圈线画进图片。
function materialSnapshot(surface: HTMLElement, polygon: Point[], ink: InkStroke[]) {
  const host = surface.closest<HTMLElement>('.reading-paper,.node-scroll');
  if (!host) return;
  const region = bounds(polygon);
  if (region.width < 1 || region.height < 1) return;
  const ids = new Set(
    ink.filter((s) => s.anchor?.sourceId === surface.dataset.sourceSurface).map((s) => s.id),
  );
  const paths = [...host.querySelectorAll<SVGPathElement>('.document-ink path')].filter(
    (path) => ids.has(path.dataset.inkId!) && intersects(region, path.getBoundingClientRect()),
  );
  const images = [...surface.querySelectorAll('img')].filter(
    (image) =>
      image.complete &&
      image.naturalWidth &&
      (image.src.startsWith('blob:') || image.src.startsWith('data:')) &&
      intersects(region, image.getBoundingClientRect()),
  );
  if (!paths.length && !images.length) return;
  const canvas = document.createElement('canvas');
  const scale = Math.min(2, 1600 / Math.max(region.width, region.height));
  canvas.width = Math.ceil(region.width * scale);
  canvas.height = Math.ceil(region.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-region.x, -region.y);
  ctx.beginPath();
  for (const p of polygon) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.clip();
  for (const image of images) {
    const r = image.getBoundingClientRect();
    ctx.drawImage(image, r.x, r.y, r.width, r.height);
  }
  for (const path of paths) {
    const m = path.getScreenCTM();
    if (!m) continue;
    ctx.save();
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.fillStyle = path.getAttribute('fill') ?? '#1c1f22';
    ctx.fill(new Path2D(path.getAttribute('d') ?? ''));
    ctx.restore();
  }
  return canvas.toDataURL('image/png');
}

export function regionSource(
  surface: HTMLElement,
  clientPoints: Point[],
  kind: 'rect' | 'lasso',
  ink: InkStroke[],
): InputSource | undefined {
  const sourceId = surface.dataset.sourceSurface;
  if (!sourceId) return;
  const frame = surface.getBoundingClientRect();
  const rotation = -Number(surface.dataset.rotation ?? 0);
  const normalize = (p: Point) =>
    rotatePoint({ x: (p.x - frame.x) / frame.width, y: (p.y - frame.y) / frame.height }, rotation);
  const region = bounds(clientPoints);
  const normalized = clientPoints.map(normalize);
  const box =
    surface.dataset.pageIndex === undefined ? bounds(normalized) : clampUnitRect(bounds(normalized));
  const polygon =
    kind === 'lasso'
      ? normalized
      : [
          box,
          { x: box.x + box.width, y: box.y },
          { x: box.x + box.width, y: box.y + box.height },
          { x: box.x, y: box.y + box.height },
        ];
  let quote = '',
    firstOffset: number | undefined,
    lastOffset: number | undefined,
    offset = 0;
  let previous: DOMRect | undefined;
  const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT, referenceTextFilter);
  const range = document.createRange();
  let text: Node | null;
  while ((text = walker.nextNode())) {
    const value = text.textContent ?? '';
    // 长文档只测量与圈选范围相交的文本，避免停笔时逐字读取整份文档的布局。
    range.selectNodeContents(text);
    if (!intersects(region, range.getBoundingClientRect())) {
      offset += value.length;
      continue;
    }
    for (let i = 0; i < value.length; i++) {
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const r = range.getBoundingClientRect();
      const p = normalize({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
      if (inPolygon(p, polygon)) {
        if (previous && r.y > previous.y + previous.height * 0.7) quote += '\n';
        quote += value[i];
        firstOffset ??= offset + i;
        lastOffset = offset + i + 1;
        previous = r;
      }
    }
    offset += value.length;
  }
  const selection: SourceSelection = {
    kind,
    turnId: surface.dataset.turnId,
    quote: quote.trim(),
    rects: [box],
    polygon: kind === 'lasso' ? polygon : undefined,
    startOffset: firstOffset,
    endOffset: lastOffset,
  };
  if (surface.dataset.pageIndex !== undefined) {
    selection.pageIndex = Number(surface.dataset.pageIndex);
    const image = snapshot(surface, box, ink, kind === 'lasso' ? polygon : undefined);
    if (image) snapshots.set(selection, image);
  } else if (kind === 'lasso') {
    const image = materialSnapshot(surface, clientPoints, ink);
    if (image) snapshots.set(selection, image);
  }
  return { sourceId, selection };
}

export function selectionRects(surface: HTMLElement, selection: SourceSelection): Rect[] {
  if (selection.pageIndex !== undefined && Number(surface.dataset.pageIndex) !== selection.pageIndex)
    return [];
  if (
    selection.kind === 'text' &&
    selection.pageIndex === undefined &&
    selection.startOffset === undefined &&
    selection.quote
  ) {
    const start = referenceText(surface).indexOf(selection.quote);
    if (start >= 0)
      selection = { ...selection, startOffset: start, endOffset: start + selection.quote.length };
  }
  if (
    selection.kind === 'text' &&
    selection.pageIndex === undefined &&
    selection.startOffset !== undefined &&
    selection.endOffset !== undefined
  ) {
    const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT, referenceTextFilter);
    const range = document.createRange();
    let offset = 0,
      text: Node | null;
    const rects: Rect[] = [];
    while ((text = walker.nextNode())) {
      const end = offset + (text.textContent?.length ?? 0);
      if (selection.startOffset < end && selection.endOffset > offset) {
        range.setStart(text, Math.max(0, selection.startOffset - offset));
        range.setEnd(text, Math.min(end - offset, selection.endOffset - offset));
        for (const r of range.getClientRects()) {
          if (r.width > 0 && r.height > 0) rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
        }
      }
      offset = end;
      if (offset >= selection.endOffset) break;
    }
    if (rects.length) return rects;
  }
  const base = surface.getBoundingClientRect();
  return (selection.rects ?? []).map((rect) => {
    const rotated = rotateRect(rect, Number(surface.dataset.rotation ?? 0));
    return {
      x: base.x + rotated.x * base.width,
      y: base.y + rotated.y * base.height,
      width: rotated.width * base.width,
      height: rotated.height * base.height,
    };
  });
}

export function selectionRect(surface: HTMLElement, selection: SourceSelection): Rect | undefined {
  const rects = selectionRects(surface, selection);
  return rects.length
    ? bounds(rects.flatMap((r) => [r, { x: r.x + r.width, y: r.y + r.height }]))
    : undefined;
}

export function visibleSelectionRects(surface: HTMLElement, selection: SourceSelection): Rect[] {
  const nativeSelection = window.getSelection();
  const range =
    nativeSelection?.rangeCount && !nativeSelection.isCollapsed ? nativeSelection.getRangeAt(0) : undefined;
  let rects: Rect[];
  if (
    selection.kind === 'text' &&
    range &&
    surface.contains(range.startContainer) &&
    surface.contains(range.endContainer)
  ) {
    const lines = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
    rects = lines.length === 1 ? [range.getBoundingClientRect()] : lines;
  } else rects = selectionRects(surface, selection);
  for (const clip of [
    surface.closest('.node-scroll,.pdf-scroll'),
    surface.closest('.node-window'),
    surface.closest('.canvas'),
  ]) {
    if (!clip) continue;
    const box = clip.getBoundingClientRect();
    rects = rects
      .filter((rect) => intersects(rect, box))
      .map((rect) => {
        const x = Math.max(rect.x, box.x),
          y = Math.max(rect.y, box.y);
        return {
          x,
          y,
          width: Math.min(rect.x + rect.width, box.right) - x,
          height: Math.min(rect.y + rect.height, box.bottom) - y,
        };
      });
  }
  return rects.sort((a, b) => a.y - b.y || a.x - b.x);
}
