import { displayRect, scrollBindings } from '../core/docking';
import {
  bounds,
  chooseEdgeSides,
  curveSegments,
  edgeLabelLayout,
  edgePortPoint,
  edgeSideNormal,
} from '../core/geometry';
import { visibleEdges } from '../core/graph';
import { drawInk, inkGeometry, segments } from '../core/ink';
import { inkRegion, REFERENCE_COLOR_COUNT } from '../core/references';
import type { Canvas, Draft, GraphNode, Point, Rect } from '../core/types';
import type { ExportPages } from './workspaceExport';

export type CanvasBackground = 'paper' | 'white';
const padding = 48;
const scale = 2;
const arrowhead = 'M 0 0 L 9 4.5 L 0 9 L 2.2 4.5 Z';

function preview(node: GraphNode, pages: ExportPages, draft?: string) {
  if (node.assetId) return pages.get(node.assetId)?.find((page) => page.text)?.text ?? '';
  if (node.kind === 'document') return node.content;
  return [...node.turns.map((turn) => `${turn.question}\n${turn.answer}`), ...(draft ? [draft] : [])].join(
    '\n',
  );
}

function previewLines(context: CanvasRenderingContext2D, text: string, width: number, count: number) {
  const lines: string[] = [];
  let line = '';
  const fragments = text.slice(0, 2400).match(/\n|[^\S\n]+|[^\s\p{Script=Han}]+|\p{Script=Han}/gu) ?? [];
  for (const fragment of fragments) {
    if (lines.length === count) break;
    if (fragment === '\n' || context.measureText(line + fragment).width > width) {
      lines.push(line.trimEnd());
      line = fragment === '\n' ? '' : fragment.trimStart();
    } else line += line ? fragment : fragment.trimStart();
  }
  if (line && lines.length < count) lines.push(line.trimEnd());
  return lines;
}

export type CanvasImages = ReadonlyMap<string, ImageBitmap>;

export function encodeCanvasImage(
  canvas: Canvas,
  stage: HTMLElement,
  pages: ExportPages,
  images: CanvasImages,
  background: CanvasBackground,
  drafts: Draft[],
  selected?: string[],
) {
  const selectedIds = selected && new Set(selected);
  const draftText = new Map(drafts.map(({ nodeId, text }) => [nodeId, text.trim()]));
  const nodes = canvas.nodes.filter(
    (node) => !node.archivedAt && !node.collapsed && (!selectedIds || selectedIds.has(node.id)),
  );
  const bindings = scrollBindings(canvas);
  const rects = new Map(nodes.map((node) => [node.id, displayRect(node, canvas.view, bindings)]));
  const edges = visibleEdges(canvas).flatMap(({ from, to, reference, referenceIndex, collapsedIds }) => {
    const ink =
      !selectedIds && reference.inkLink
        ? inkRegion(reference, canvas.ink, collapsedIds.length ? undefined : reference.fromAnchor)
        : undefined;
    const source = ink?.box ?? rects.get(from.id);
    const target = rects.get(to.id);
    if (!source || !target) return [];
    const { fromRight, toRight } = chooseEdgeSides(source, target);
    const fromPort = collapsedIds.length ? undefined : reference.fromAnchor;
    const toPort = reference.toAnchor;
    const start =
      ink?.point ??
      (fromPort
        ? edgePortPoint(source, fromPort)
        : {
            x: fromRight ? source.x + source.width + 2 : source.x - 2,
            y: source.y + Math.max(44, source.height / 2),
          });
    const end = toPort
      ? edgePortPoint(target, toPort)
      : {
          x: toRight ? target.x + target.width + 2 : target.x - 2,
          y: target.y + 56 + (referenceIndex % 3) * 16,
        };
    const route = (
      reference.routes?.length ? reference.routes : reference.route ? [reference.route] : []
    ).map((p) => ({ ...p, y: p.y + target.y - to.y }));
    const fromDir = edgeSideNormal(ink?.side ?? fromPort?.side ?? (fromRight ? 'right' : 'left'));
    const toDir = edgeSideNormal(toPort?.side ?? (toRight ? 'right' : 'left'));
    const curves = curveSegments(start, end, route, fromDir, toDir);
    const layout = edgeLabelLayout(start, curves);
    const at = reference.label ? layout.position(reference) : undefined;
    const labels = route.flatMap((wp) =>
      wp.label ? [{ ...layout.position(wp, wp, at), label: wp.label }] : [],
    );
    if (at && reference.label) labels.push({ ...at, label: reference.label });
    return [
      {
        start,
        end,
        curves,
        toDir,
        labels,
        customColor: reference.color,
        color: `--ref-${(referenceIndex % REFERENCE_COLOR_COUNT) + 1}`,
      },
    ];
  });
  const geometry = inkGeometry(stage, canvas);
  const frame = stage.getBoundingClientRect();
  const viewport = canvas.view.viewport;
  const projected = canvas.ink.flatMap((stroke) => {
    if (!stroke.anchor) return selectedIds ? [] : [{ stroke, paths: [stroke.points] }];
    const sourceId = stroke.anchor.sourceId;
    const target = rects.get(sourceId);
    const article = stage.querySelector<HTMLElement>(`.node-window[data-node-id="${CSS.escape(sourceId)}"]`);
    if (!target || !article) return [];
    const view = article.getBoundingClientRect();
    const paths = segments(stroke, geometry).map((points) =>
      points.map((point) => ({
        ...point,
        x: target.x + ((frame.x + viewport.x + point.x * viewport.zoom - view.x) * target.width) / view.width,
        y:
          target.y +
          ((frame.y + viewport.y + point.y * viewport.zoom - view.y) * target.height) / view.height,
      })),
    );
    return [{ stroke, paths }];
  });
  const points: Point[] = [];
  for (const rect of rects.values()) points.push(rect, { x: rect.x + rect.width, y: rect.y + rect.height });
  for (const { start, curves, labels } of edges) {
    points.push(start);
    for (const { x, y } of labels) points.push({ x: x - 100, y: y - 12 }, { x: x + 100, y: y + 12 });
    for (const segment of curves) points.push(...segment);
  }
  for (const { stroke, paths } of projected) {
    const radius = stroke.width / 2;
    for (const path of paths)
      for (const { x, y } of path)
        points.push({ x: x - radius, y: y - radius }, { x: x + radius, y: y + radius });
  }
  const box = bounds(points);
  const output = document.createElement('canvas');
  output.width = Math.ceil((box.width + padding * 2) * scale);
  output.height = Math.ceil((box.height + padding * 2) * scale);
  const context = output.getContext('2d');
  if (!context) throw new Error('无法绘制画布图片。');
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  context.fillStyle = token(background === 'paper' ? '--bg-canvas' : '--bg-surface');
  context.fillRect(0, 0, output.width, output.height);
  context.setTransform(scale, 0, 0, scale, (padding - box.x) * scale, (padding - box.y) * scale);
  context.lineWidth = 1.75;
  for (const { start, end, curves, toDir, color, customColor } of edges) {
    context.strokeStyle = context.fillStyle = customColor ?? token(color);
    context.beginPath();
    context.moveTo(start.x, start.y);
    for (const [a, b, point] of curves) context.bezierCurveTo(a.x, a.y, b.x, b.y, point.x, point.y);
    context.stroke();
    context.save();
    context.translate(end.x, end.y);
    context.rotate(Math.atan2(-toDir.y, -toDir.x));
    context.translate(-9, -4.5);
    context.fill(new Path2D(arrowhead));
    context.restore();
  }
  const cards = new Map(nodes.map((node) => [node.id, node]));
  const drawCard = (node: GraphNode, { x, y, width, height }: Rect) => {
    context.save();
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, y, width, height, parseFloat(token('--radius-window')));
    context.fillStyle = token('--bg-surface');
    context.fill();
    context.strokeStyle = token('--border-default');
    context.stroke();
    context.clip();
    if (node.kind === 'dialog') {
      context.fillStyle = token('--accent-primary');
      context.fillRect(x, y, width, 2);
    }
    context.fillStyle = token('--border-subtle');
    context.fillRect(x, y + 44, width, 1);
    context.fillStyle = token('--text-primary');
    context.font = `600 16px ${style.fontFamily}`;
    context.fillText(node.title, x + 16, y + 28, width - 32);
    context.fillStyle = token('--text-secondary');
    context.font = `15px ${style.fontFamily}`;
    context.beginPath();
    context.rect(x + 16, y + 52, width - 32, height - 64);
    context.clip();
    const image = node.imageAssetId ? images.get(node.imageAssetId) : undefined;
    const rows = Math.floor((height - 64) / 24);
    const lines = previewLines(
      context,
      preview(node, pages, draftText.get(node.id)),
      width - 32,
      image ? Math.floor(rows / 2) : rows,
    );
    for (const [i, line] of lines.entries()) context.fillText(line, x + 16, y + 72 + i * 24);
    if (image) {
      const top = 56 + lines.length * 24;
      const fit = Math.min(1, (width - 32) / image.width, (height - 12 - top) / image.height);
      const w = image.width * fit;
      context.drawImage(image, x + (width - w) / 2, y + top, w, image.height * fit);
    }
    context.restore();
  };
  for (const [id, rect] of rects) {
    const node = cards.get(id);
    if (node) drawCard(node, rect);
  }
  context.save();
  context.font = `600 12px ${style.fontFamily}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineWidth = 1.25;
  for (const { labels, color, customColor } of edges) {
    context.strokeStyle = customColor ?? token(color);
    for (const { x, y, label } of labels) {
      const width = Math.min(200, Math.max(54, context.measureText(label).width + 20));
      context.beginPath();
      context.roundRect(x - width / 2, y - 12, width, 24, 12);
      context.fillStyle = token('--bg-surface');
      context.fill();
      context.stroke();
      context.fillStyle = token('--text-primary');
      context.fillText(label, x, y, width - 20);
    }
  }
  context.restore();
  for (const { stroke, paths } of projected)
    for (const path of paths) drawInk(context, path, stroke.color, stroke.width);
  return new Promise<Blob>((resolve, reject) =>
    output.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('无法编码画布图片。'));
    }, 'image/png'),
  );
}
