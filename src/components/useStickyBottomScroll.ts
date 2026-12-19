import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { GenerationRun, Turn } from '../core/types';

const AT_BOTTOM_THRESHOLD = 24;

type ScrollElement = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>;
type InitialPosition = 'preserve' | 'bottom';

export function createStickyBottomScroll(element: ScrollElement, initial: InitialPosition) {
  const atBottom = () =>
    element.scrollHeight - element.scrollTop - element.clientHeight <= AT_BOTTOM_THRESHOLD;
  let stuck = initial === 'bottom' || atBottom();
  let lastTop = element.scrollTop;
  let runId: string | undefined;

  const onScroll = () => {
    // 内容增高也会拉大底部距离，只有实际向上滚动才取消跟随。
    if (atBottom()) stuck = true;
    else if (element.scrollTop < lastTop) stuck = false;
    lastTop = element.scrollTop;
  };

  const sync = () => {
    // 流式更新可能早于浏览器派发本次滚动事件。
    onScroll();
    if (!stuck) return;
    element.scrollTop = element.scrollHeight;
    lastTop = element.scrollTop;
  };

  const update = (nextRunId?: string) => {
    if (nextRunId && nextRunId !== runId) {
      stuck = true;
      lastTop = element.scrollTop;
    }
    runId = nextRunId;
    sync();
  };

  return { onScroll, sync, update };
}

type ElementRef = RefObject<HTMLDivElement | null>;

interface StickyBottomOptions {
  turns: Turn[] | undefined;
  run?: GenerationRun;
  contentRef?: ElementRef;
  initial: InitialPosition;
}

export function useStickyBottomScroll(
  scrollRef: ElementRef,
  { turns, run, contentRef, initial }: StickyBottomOptions,
) {
  const controller = useRef<ReturnType<typeof createStickyBottomScroll> | null>(null);
  const enabled = !!turns;

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!enabled || !element) return;
    const scroll = createStickyBottomScroll(element, initial);
    controller.current = scroll;
    element.addEventListener('scroll', scroll.onScroll, { passive: true });

    const resize = new ResizeObserver(scroll.sync);
    const content = contentRef?.current;
    const observe = () => {
      resize.disconnect();
      resize.observe(element);
      if (content) resize.observe(content);
      else for (const child of element.children) resize.observe(child);
    };
    // 浮窗列表高度封顶后，需跟踪每轮对话和异步插入的附件。
    const children = content ? undefined : new MutationObserver(observe);
    children?.observe(element, { childList: true });
    observe();

    return () => {
      element.removeEventListener('scroll', scroll.onScroll);
      children?.disconnect();
      resize.disconnect();
      controller.current = null;
    };
  }, [scrollRef, contentRef, enabled, initial]);

  useLayoutEffect(() => {
    controller.current?.update(run?.runId);
  }, [turns, run]);
}
