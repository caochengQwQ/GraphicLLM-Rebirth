import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { GraphNode, NodeViewState } from '../core/types';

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

/** 改变卡片宽度会重新折行。以可见区顶部的段落为准，让它在改变前后停在同一高度。 */
export function keepReadingPosition(pane: HTMLElement | null, change: () => void) {
  if (!pane || pane.scrollTop < 1 || pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 24)
    return change();
  const { top } = pane.getBoundingClientRect();
  const block = [
    ...pane.querySelectorAll<HTMLElement>(
      ':is(.question-text,.node-content) :is(p,li,h1,h2,h3,h4,h5,h6,pre,tr)',
    ),
  ].find((element) => element.getBoundingClientRect().bottom > top + 1);
  if (!block) return change();
  const offset = block.getBoundingClientRect().top - top;
  change();
  const rect = pane.getBoundingClientRect();
  const scale = rect.height / pane.offsetHeight;
  pane.scrollTop += (block.getBoundingClientRect().top - rect.top - offset) / scale;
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

// 两种视图的页宽、页间距与缩放不同，切换时传递视口中线落在页内的比例。
// 只交给下一次挂载使用，避免旧位置覆盖刷新时从工作区恢复的阅读记录。
type PdfFocus = { index: number; fraction: number; atStart: boolean; reading: boolean };
const transfers = new WeakMap<GraphNode, PdfFocus>();

export function transferPdfFocus(node: GraphNode, reading: boolean) {
  if (!node.assetId || typeof document === 'undefined') return;
  const id = CSS.escape(node.id);
  const pane = reading
    ? document.querySelector<HTMLElement>(`[data-node-id="${id}"] .pdf-scroll`)
    : document
        .querySelector<HTMLElement>(`[data-reading-source="${id}"]`)
        ?.closest<HTMLElement>('.reading-scroll');
  if (!pane) return;
  const frames = [...pane.querySelectorAll<HTMLElement>('[data-page-frame]')];
  if (!frames.length) return;
  const rect = pane.getBoundingClientRect();
  const middle = rect.y + rect.height / 2;
  const index = pageAtOffset(
    frames.map((frame) => frame.getBoundingClientRect().top),
    middle,
  );
  const page = frames[index].getBoundingClientRect();
  if (!page.height) return;
  const fraction = Math.max(0, Math.min(1, (middle - page.y) / page.height));
  transfers.set(node, { index, fraction, atStart: pane.scrollTop === 0, reading });
}

export function transferredPdfTop(node: GraphNode, pane: HTMLElement, reading: boolean) {
  const focus = transfers.get(node);
  if (!focus || focus.reading !== reading) return;
  const page = pane.querySelector<HTMLElement>(`[data-page-frame="${focus.index}"]`)?.getBoundingClientRect();
  if (!page?.height || !pane.clientHeight) return;
  transfers.delete(node);
  if (focus.atStart) return 0;
  const rect = pane.getBoundingClientRect();
  const delta = page.y + focus.fraction * page.height - rect.y - rect.height / 2;
  return Math.max(0, pane.scrollTop + (delta * pane.offsetHeight) / rect.height);
}
