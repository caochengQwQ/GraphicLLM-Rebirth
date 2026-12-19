import { useLayoutEffect, useRef, useState } from 'react';
import {
  clampReadingZoom,
  computeFitZoom,
  isHorizontalLocked,
  READING_PAGE_WIDTH,
  READING_GUTTER,
} from '../../core/reading';
import type { GraphNode, ReadingViewState } from '../../core/types';
import { readingPosition, transferredPdfTop } from '../../services/readingPosition';
import { updateReading } from './readingActions';

const pageInset = 24;

export function useReadingViewport(canvasId: string, reading: ReadingViewState, doc: GraphNode) {
  const scroll = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, paperHeight: 0 });
  const [left, setLeft] = useState(0);
  const { width, height, paperHeight } = size;
  const { fit, scrollTop } = reading;
  const zoom = fit && width ? computeFitZoom(width) : reading.zoom;
  const locked = isHorizontalLocked(width, zoom, fit);
  const pageWidth = READING_PAGE_WIDTH * zoom;
  const gutter = locked ? 0 : READING_GUTTER;
  const x = Math.max(gutter / 2, (width - pageWidth) / 2) - left;
  const top = scrollTop * zoom;
  const ready = width > 0 && paperHeight > 0;
  const previous = useRef<{ zoom: number; height: number; width: number; left: number; locked: boolean }>(
    undefined,
  );

  useLayoutEffect(() => {
    const pane = scroll.current;
    const sheet = paper.current;
    if (!pane || !sheet) return;
    const measure = () => {
      const next = { width: pane.clientWidth, height: pane.clientHeight, paperHeight: sheet.offsetHeight };
      setSize((old) =>
        old.width === next.width && old.height === next.height && old.paperHeight === next.paperHeight
          ? old
          : next,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    observer.observe(sheet);
    measure();
    return () => observer.disconnect();
  }, []);

  const sync = () => {
    const pane = scroll.current;
    if (!pane || !ready) return;
    const position = readingPosition(pane);
    setLeft(position.left);
    if (position.top / zoom !== scrollTop || reading.zoom !== zoom)
      updateReading(canvasId, { zoom, scrollTop: position.top / zoom });
  };
  useLayoutEffect(() => {
    const pane = scroll.current;
    if (!pane || !ready) return;
    const old = previous.current;
    if (!old || old.zoom !== zoom || old.width !== width || old.height !== height) {
      const center = old ? scrollTop + (old.height / 2 - pageInset) / old.zoom : 0;
      pane.scrollTop = old
        ? center * zoom - height / 2 + pageInset
        : (transferredPdfTop(doc, pane, true) ?? top);
      const offset =
        old && !old.locked
          ? (old.left + old.width / 2 - READING_GUTTER / 2) / old.zoom
          : READING_PAGE_WIDTH / 2;
      pane.scrollLeft = locked ? 0 : offset * zoom + gutter / 2 - width / 2;
      sync();
    }
    previous.current = { zoom, width, height, left: pane.scrollLeft, locked };
  }, [ready, zoom, width, height, left, locked]);

  const manual = (value: number) => updateReading(canvasId, { zoom: clampReadingZoom(value), fit: false });
  useLayoutEffect(() => {
    const pane = scroll.current?.closest<HTMLElement>('.reading-view');
    if (!pane) return;

    let pinch: number | undefined;
    const scale = (ratio: number) => {
      manual((previous.current?.zoom ?? zoom) * ratio);
    };
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      scale(Math.exp(-event.deltaY * 0.005));
    };
    const touch = (event: TouchEvent) => {
      if (
        event.touches.length !== 2 ||
        [...event.touches].some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus')
      ) {
        pinch = undefined;
        return;
      }
      event.preventDefault();
      const [a, b] = event.touches;
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinch) scale(distance / pinch);
      pinch = distance;
    };
    let gestureScale = 1;
    const gesture = (event: Event) => {
      event.preventDefault();
      const value = (event as Event & { scale: number }).scale;
      if (event.type === 'gesturechange' && !pinch) scale(value / gestureScale);
      gestureScale = value;
    };
    const controller = new AbortController();
    const options = { passive: false, signal: controller.signal };
    pane.addEventListener('wheel', wheel, options);
    pane.addEventListener('touchstart', touch, options);
    pane.addEventListener('touchmove', touch, options);
    pane.addEventListener('touchend', touch, options);
    pane.addEventListener('touchcancel', touch, options);
    for (const name of ['gesturestart', 'gesturechange', 'gestureend'])
      pane.addEventListener(name, gesture, options);
    return () => controller.abort();
  }, [canvasId]);

  return {
    scroll,
    paper,
    ready,
    width,
    height,
    paperHeight,
    zoom,
    locked,
    pageWidth,
    pageInset,
    pageTop: pageInset - top,
    gutter,
    x,
    top,
    sync,
    manual,
    jump: (anchorY: number) =>
      scroll.current?.scrollTo({ top: Math.max(0, anchorY - 160), behavior: 'smooth' }),
  };
}

export type ReadingViewport = ReturnType<typeof useReadingViewport>;
