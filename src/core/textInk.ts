import type { Point, TextInkAnchor } from './types';

export function caretAtPoint({ x, y }: Point) {
  const caret = document.caretPositionFromPoint?.(x, y);
  if (caret) return { node: caret.offsetNode, offset: caret.offset };
  const range = document.caretRangeFromPoint?.(x, y);
  if (range) return { node: range.startContainer, offset: range.startOffset };
}

type TextBlock = Text[];

function blocksFor(surface: HTMLElement): TextBlock[] {
  const answer = surface.matches('.node-content') ? surface : surface.querySelector('.node-content');
  const question = surface.querySelector('.question-text');
  const roots = [...(question ? [question] : []), ...(answer?.childNodes ?? [])];
  return roots.flatMap((root) => {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = root instanceof Text ? root : walker.nextNode();
    while (node) {
      if (node instanceof Text && !node.parentElement?.closest('svg,button,.katex-mathml')) nodes.push(node);
      node = walker.nextNode();
    }
    return nodes.some((text) => text.data.trim()) ? [nodes] : [];
  });
}

const distanceToRect = (point: Point, rect: DOMRect) =>
  Math.hypot(
    Math.max(rect.left - point.x, point.x - rect.right, 0),
    Math.max(rect.top - point.y, point.y - rect.bottom, 0),
  );

function characterAt(node: Text, caretOffset: number, point: Point) {
  let best: { start: number; end: number; rect: DOMRect; distance: number } | undefined;
  const range = document.createRange();
  for (const index of new Set([caretOffset, caretOffset - 1])) {
    if (index < 0 || index >= node.length) continue;
    const code = node.data.charCodeAt(index);
    const start =
      index > 0 && code >= 0xdc00 && code <= 0xdfff && (node.data.codePointAt(index - 1) ?? 0) > 0xffff
        ? index - 1
        : index;
    const end = start + ((node.data.codePointAt(start) ?? 0) > 0xffff ? 2 : 1);
    range.setStart(node, start);
    range.setEnd(node, end);
    const rect = range.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const gap = distanceToRect(point, rect);
    if (!best || gap < best.distance) best = { start, end, rect, distance: gap };
  }
  return best;
}

function nearestOffset(text: Text, point: Point, clip: DOMRect) {
  const range = document.createRange();
  const gap = (start: number, end: number) => {
    range.setStart(text, start);
    range.setEnd(text, end);
    let closest = Infinity;
    for (const rect of range.getClientRects())
      if (rect.width && rect.height && rect.bottom > clip.top && rect.top < clip.bottom)
        closest = Math.min(closest, distanceToRect(point, rect));
    return closest;
  };
  let low = 0;
  let high = text.length;
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (gap(low, middle) <= gap(middle, high)) high = middle;
    else low = middle;
  }
  return low;
}

export function textInkAnchor(
  surface: HTMLElement,
  point: Point,
  unit: number,
  clip: DOMRect,
): Omit<TextInkAnchor, 'kind' | 'sourceId' | 'turnId'> | undefined {
  const blocks = blocksFor(surface);
  const atCaret = (caret: ReturnType<typeof caretAtPoint>) => {
    if (!caret || !(caret.node instanceof Text)) return;
    const blockIndex = blocks.findIndex((block) => block.includes(caret.node as Text));
    if (blockIndex < 0) return;
    const character = characterAt(caret.node, caret.offset, point);
    if (!character || character.rect.bottom <= clip.top || character.rect.top >= clip.bottom) return;
    let offset = 0;
    for (const text of blocks[blockIndex]) {
      if (text === caret.node) break;
      offset += text.length;
    }
    return {
      blockIndex,
      charStart: offset + character.start,
      charEnd: offset + character.end,
      offsetPx: { x: (point.x - character.rect.x) / unit, y: (point.y - character.rect.y) / unit },
    };
  };

  const nearest = atCaret(caretAtPoint(point));
  if (nearest) return nearest;

  const range = document.createRange();
  let near: { rect: DOMRect; node: Text } | undefined;
  let gap = Infinity;
  for (const block of blocks) {
    for (const node of block) {
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height || rect.bottom <= clip.top || rect.top >= clip.bottom) continue;
        const distance = distanceToRect(point, rect);
        if (distance < gap) {
          near = { rect, node };
          gap = distance;
        }
      }
    }
  }
  if (near) {
    const { rect, node } = near;
    return (
      atCaret(
        caretAtPoint({
          x: Math.max(rect.left + 0.5, Math.min(rect.right - 0.5, point.x)),
          y: Math.max(rect.top + 0.5, Math.min(rect.bottom - 0.5, point.y)),
        }),
      ) ?? atCaret({ node, offset: nearestOffset(node, point, clip) })
    );
  }
}

export function textInkOrigin(surface: HTMLElement, anchor: TextInkAnchor): Point | undefined {
  // Earlier v2 ink uses an empty character span for a material-relative offset.
  if (anchor.charStart === anchor.charEnd)
    return (surface.querySelector('.node-content') ?? surface).getBoundingClientRect();
  const block = blocksFor(surface)[anchor.blockIndex];
  if (!block) return;
  let offset = 0;
  for (const text of block) {
    const end = offset + text.length;
    if (anchor.charStart >= offset && anchor.charEnd <= end) {
      const range = document.createRange();
      range.setStart(text, anchor.charStart - offset);
      range.setEnd(text, anchor.charEnd - offset);
      return range.getBoundingClientRect();
    }
    offset = end;
  }
}

export function projectTextInkOrigin(character: Point, offset: Point, unit: number): Point {
  return { x: character.x + offset.x * unit, y: character.y + offset.y * unit };
}
