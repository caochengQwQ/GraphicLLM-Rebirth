import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { NodeViewState } from '../core/types';

/** Safari can report elastic overscroll outside the document's real limits. */
export function readingPosition(element: HTMLElement) {
  return {
    top: Math.max(0, Math.min(element.scrollTop, element.scrollHeight - element.clientHeight)),
    left: Math.max(0, Math.min(element.scrollLeft, element.scrollWidth - element.clientWidth)),
  };
}

export function useReadingPosition(
  ref: RefObject<HTMLDivElement | null>,
  view: NodeViewState,
  ready = true,
  initialTop?: () => number | undefined,
) {
  const restored = useRef(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!ready || !element || restored.current) return;
    element.scrollTop = initialTop?.() ?? view.scrollTop;
    element.scrollLeft = view.scrollLeft;
    element.dataset.readingReady = 'true';
    restored.current = true;
  }, [ref, view, ready, initialTop]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      element.dispatchEvent(new Event('graphicllm:geometry', { bubbles: true })),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, ready]);
}

export function pageAtOffset(tops: readonly number[], offset: number) {
  let low = 0;
  let high = tops.length;
  while (low < high) {
    const center = Math.floor((low + high) / 2);
    if (tops[center] <= offset) low = center + 1;
    else high = center;
  }
  return Math.max(0, low - 1);
}
