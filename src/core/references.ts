import { projectPointToNodeEdge, selectionPortPoint } from './geometry';
import type { InkStroke, InputSource, EdgePort, SourceSelection } from './types';

export const REFERENCE_COLOR_COUNT = 6;

export const referenceColorSlot = (index: number) => (index % REFERENCE_COLOR_COUNT) + 1;
export const referenceColor = (slot: number) => `var(--ref-${slot})`;
export const referenceBackground = (slot: number) => `var(--ref-${slot}-bg)`;
export const referenceFill = (color: string, opacity: number) =>
  `color-mix(in srgb, ${color} ${opacity * 100}%, transparent)`;

export interface ReferenceHighlight {
  id: string;
  selection: SourceSelection;
  color: string;
}

// 手写选区的坐标相对原笔画平移。端点、路由和样式由普通引用保存。
export function inkRegion(source: InputSource, ink: InkStroke[], port?: EdgePort) {
  const link = source.inkLink;
  const rect = source.selection.rects?.[0];
  if (!link || !rect) return;
  const stroke = ink.find((s) => s.id === link.strokeId);
  if (!stroke?.points.length || stroke.anchor) return;
  const dx = stroke.points[0].x - link.at.x,
    dy = stroke.points[0].y - link.at.y;
  const box = { ...rect, x: rect.x + dx, y: rect.y + dy };
  const polygon = source.selection.polygon?.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  const start = { x: link.from.x + dx, y: link.from.y + dy };
  const side = (port ?? projectPointToNodeEdge(box, start)).side;
  return { box, polygon, side, point: port ? selectionPortPoint(box, port, [box], polygon) : start };
}
