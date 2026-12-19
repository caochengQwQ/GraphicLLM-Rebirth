import { useId, useMemo } from 'react';
import { curve, edgePortPoint, pathD, projectPointToNodeEdge } from '../../core/geometry';
import type { GraphNode } from '../../core/types';
import type { DockingView } from './useDockingView';

// 自由画布的引用没有文档卡片。用笔迹作为连线起点，原笔迹删除后仍保留会话里的引用快照。
export function InkCitations({ view, nodes }: { view: DockingView; nodes: GraphNode[] }) {
  const marker = useId();
  const ink = useMemo(() => new Map(view.canvas.ink.map((s) => [s.id, s])), [view.canvas.ink]);
  const links = nodes.flatMap((node) => {
    const target = view.display.get(node.id);
    if (!target) return [];
    return (node.frozenInputs ?? []).flatMap((block) => {
      const link = block.inkLink;
      if (!link) return [];
      const stroke = ink.get(link.strokeId);
      if (!stroke?.points.length || stroke.anchor) return [];
      const dx = stroke.points[0].x - link.at.x,
        dy = stroke.points[0].y - link.at.y;
      const from = { x: link.from.x + dx, y: link.from.y + dy };
      const port = projectPointToNodeEdge(target, from);
      const to = edgePortPoint(target, port, 5);
      return [
        <g key={node.id + block.id} data-ink-reference={block.id}>
          {block.selection?.polygon && (
            <path
              transform={`translate(${dx} ${dy})`}
              d={pathD(block.selection.polygon) + 'Z'}
              strokeDasharray="5 4"
              fill="currentColor"
              fillOpacity={0.06}
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path
            d={curve(from, to, undefined, undefined, port.side)}
            markerEnd={`url(#${marker})`}
            vectorEffect="non-scaling-stroke"
          />
          <circle cx={from.x} cy={from.y} r={3.5} fill="currentColor" />
        </g>,
      ];
    });
  });
  return links.length ? (
    <svg
      className="ink-citations"
      width="1"
      height="1"
      aria-hidden="true"
      stroke="currentColor"
      strokeWidth={1.8}
      fill="none"
    >
      <defs>
        <marker id={marker} markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
          <path d="M1 1 L6 4 L1 7" strokeWidth="1.5" strokeLinecap="round" />
        </marker>
      </defs>
      {links}
    </svg>
  ) : null;
}
