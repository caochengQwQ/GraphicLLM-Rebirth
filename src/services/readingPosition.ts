import { useLayoutEffect, type RefObject } from 'react';
import type { GraphNode } from '../core/types';

/** Safari can report elastic overscroll outside the document's real limits. */
export function readingPosition(element: HTMLElement) {
  return {
    top: Math.max(0, Math.min(element.scrollTop, element.scrollHeight - element.clientHeight)),
    left: Math.max(0, Math.min(element.scrollLeft, element.scrollWidth - element.clientWidth)),
  };
}

/** Restore once content dimensions exist, before scroll events can move already-restored branches. */
export function useReadingPosition(
  ref: RefObject<HTMLDivElement | null>,
  node: GraphNode,
  update: (patch: Partial<GraphNode>, history?: boolean) => void,
  ready = true,
  legacyTop = 0,
) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!ready || !element) return;
    element.scrollTop = node.scrollTop ?? legacyTop;
    element.scrollLeft = node.scrollLeft ?? 0;
    element.dataset.readingReady = 'true';
    if (node.scrollTop !== element.scrollTop || node.scrollLeft !== element.scrollLeft)
      update({ scrollTop: element.scrollTop, scrollLeft: element.scrollLeft }, false);
  }, [ref, node.id, node.scrollTop, node.scrollLeft, ready]);
}
