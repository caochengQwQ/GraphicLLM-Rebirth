import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { searchPattern, textMatches, type SearchLocation, type SearchTarget } from '../core/search';
import type { DocumentPage, Rect } from '../core/types';
import { readPdfPages } from '../services/pdf';

function rangesIn(element: HTMLElement, pattern: RegExp, pdf = false) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest('svg,button,.katex-mathml') && !element.closest('button')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  const parts: { node: Text; start: number; end: number }[] = [];
  let text = '';
  for (let node = walker.nextNode(); node instanceof Text; node = walker.nextNode()) {
    if (pdf && text) text += ' ';
    const start = text.length;
    text += node.data;
    parts.push({ node, start, end: text.length });
  }
  let first = 0;
  return textMatches(text, pattern).map(({ start, end }) => {
    while (first < parts.length && parts[first].end <= start) first++;
    const ranges: Range[] = [];
    for (let i = first; i < parts.length && parts[i].start < end; i++) {
      const part = parts[i];
      const range = document.createRange();
      range.setStart(part.node, Math.max(0, start - part.start));
      range.setEnd(part.node, Math.min(part.end, end) - part.start);
      ranges.push(range);
    }
    return ranges;
  });
}

function locationRoot(article: HTMLElement, location: SearchLocation) {
  if (location.kind === 'title') return article.querySelector<HTMLElement>('.node-heading strong');
  if (location.kind === 'document') return article.querySelector<HTMLElement>('.node-scroll .node-content');
  if (location.kind === 'pdf')
    return article.querySelector<HTMLElement>(`[data-page-frame="${location.pageIndex}"] .pdf-text-layer`);
  if ('turnId' in location) {
    const turn = article.querySelector<HTMLElement>(
      `.dialog-turn[data-turn-id="${CSS.escape(location.turnId)}"]`,
    );
    const body = turn?.querySelector<HTMLElement>(
      location.kind === 'question' ? '.question-text' : '.node-content',
    );
    return body?.offsetHeight ? body : article.querySelector<HTMLElement>('.node-heading strong');
  }
  if ('referenceId' in location)
    return article.querySelector<HTMLElement>(
      `.reference-list [data-citation-id="${CSS.escape(location.referenceId)}"] small`,
    );
  return null;
}

const scrollSelector = '.node-scroll,.pdf-scroll,.reading-scroll,.reference-list';

function reveal(root: HTMLElement, rect: DOMRect) {
  const scroll = root.closest<HTMLElement>(scrollSelector);
  if (!scroll) return;
  const box = scroll.getBoundingClientRect();
  const scale = box.width / scroll.offsetWidth;
  if (rect.top < box.top + 16 || rect.bottom > box.bottom - 16)
    scroll.scrollTop += (rect.top - box.top - (box.height - rect.height) / 2) / scale;
  if (rect.left < box.left || rect.right > box.right)
    scroll.scrollLeft += (rect.left - box.left - (box.width - rect.width) / 2) / scale;
}

type DrawMatch = { ranges: Range[]; element: HTMLElement };
type Overlay = Rect & { active: boolean };

function positionHighlights(article: HTMLElement, matches: DrawMatch[], active?: DrawMatch) {
  const parent = article.getBoundingClientRect();
  const scale = parent.width / article.offsetWidth;
  const clips = new Map<HTMLElement, DOMRect>();
  const overlays: Overlay[] = [];
  for (const match of matches) {
    const scroll = match.element.closest<HTMLElement>(scrollSelector);
    let clip = scroll && clips.get(scroll);
    if (scroll && !clip) {
      clip = scroll.getBoundingClientRect();
      clips.set(scroll, clip);
    }
    clip ??= parent;
    const rects = match.ranges.length
      ? match.ranges.flatMap((range) => [...range.getClientRects()])
      : [match.element.getBoundingClientRect()];
    for (const rect of rects) {
      const x = Math.max(rect.left, clip.left, parent.left);
      const y = Math.max(rect.top, clip.top, parent.top);
      const width = Math.min(rect.right, clip.right, parent.right) - x;
      const height = Math.min(rect.bottom, clip.bottom, parent.bottom) - y;
      if (width <= 0 || height <= 0) continue;
      overlays.push({
        x: (x - parent.left) / scale - article.clientLeft,
        y: (y - parent.top) / scale - article.clientTop,
        width: width / scale,
        height: height / scale,
        active: match === active,
      });
    }
  }
  return overlays;
}

export function NodeSearch({
  assetId,
  readOnly,
  target,
  close,
  focusNonce,
  onError,
}: {
  assetId?: string;
  readOnly: boolean;
  target?: SearchTarget;
  close?: () => void;
  focusNonce?: number;
  onError: (message: string) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<DocumentPage[]>([]);
  const [index, setIndex] = useState(0);
  const [count, setCount] = useState(0);
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const pattern = useMemo(() => searchPattern(target?.query ?? query), [target, query]);
  const pageHits = useMemo(
    () =>
      pattern
        ? pages.flatMap(({ pageIndex, text }) =>
            textMatches(text, pattern).map((_, occurrence) => ({ pageIndex, occurrence })),
          )
        : [],
    [pages, pattern],
  );
  useEffect(() => {
    if (!close || !assetId) return;
    let active = true;
    void readPdfPages(assetId, readOnly).then(
      (value) => {
        if (active) setPages(value);
      },
      (error: Error) => {
        if (active) onError(error.message);
      },
    );
    return () => {
      active = false;
    };
  }, [Boolean(close), assetId, readOnly]);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [focusNonce]);
  useLayoutEffect(() => {
    const article = anchor.current?.closest<HTMLElement>('.node-window,.reading-view');
    if (!article || !pattern) {
      setCount(0);
      setOverlays([]);
      return;
    }
    let matches: DrawMatch[] = [];
    let active: DrawMatch | undefined;
    let frame = 0;
    let pulse: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    let revealed = false;
    let movedToPage = false;
    let citation: HTMLElement | null | undefined;
    const measure = () => {
      if (!expired) setOverlays(positionHighlights(article, matches, active));
    };
    const queueMeasure = () => {
      if (frame || expired) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    const collect = (element: HTMLElement, pdf = false): DrawMatch[] =>
      rangesIn(element, pattern, pdf).map((ranges) => ({ ranges, element }));
    const refresh = () => {
      if (expired) return;
      if (target && target.location.kind !== 'pdf') {
        const element = locationRoot(article, target.location);
        citation = element?.closest<HTMLElement>('[data-citation-id]');
        citation?.setAttribute('data-search-citation', '');
        active = element ? (collect(element)[target.occurrence] ?? { ranges: [], element }) : undefined;
        matches = active ? [active] : [];
      } else if (assetId) {
        const hit =
          target?.location.kind === 'pdf'
            ? { pageIndex: target.location.pageIndex, occurrence: target.occurrence }
            : pageHits[Math.min(index, pageHits.length - 1)];
        setCount(pageHits.length);
        matches = [];
        active = undefined;
        for (const layer of article.querySelectorAll<HTMLElement>('.pdf-text-layer')) {
          const page = layer.closest<HTMLElement>('[data-page-index]');
          if (!page) continue;
          const current = hit?.pageIndex === Number(page.dataset.pageIndex);
          if (target && !current) continue;
          const found = layer.firstChild ? collect(layer, true) : [];
          if (current && hit) {
            active = found[hit.occurrence];
            if (!active && !movedToPage) {
              const pageBox = page.getBoundingClientRect();
              const height = Math.min(
                pageBox.height,
                page.closest('.pdf-scroll,.reading-scroll')?.clientHeight ?? pageBox.height,
              );
              reveal(layer, new DOMRect(pageBox.x, pageBox.y, pageBox.width, height));
              movedToPage = true;
            }
            if (!active && layer.firstChild) active = { ranges: [], element: layer };
          }
          matches.push(...(target ? (active ? [active] : []) : found));
        }
      } else {
        matches = [
          ...article.querySelectorAll<HTMLElement>(
            '.node-scroll :is(.question-text,.node-content), .reading-paper .node-content',
          ),
        ].flatMap((element) => (element.offsetHeight ? collect(element) : []));
        setCount(matches.length);
        active = matches[Math.min(index, matches.length - 1)];
      }
      if (active && !revealed) {
        const rect = active.ranges[0]?.getBoundingClientRect() ?? active.element.getBoundingClientRect();
        reveal(active.element, rect);
        revealed = true;
        if (target)
          pulse = setTimeout(() => {
            expired = true;
            citation?.removeAttribute('data-search-citation');
            setOverlays([]);
          }, 1200);
      }
      measure();
    };
    const observer = new MutationObserver(refresh);
    for (const element of article.querySelectorAll(`${scrollSelector},.node-heading`))
      observer.observe(element, { characterData: true, childList: true, subtree: true });
    const resize = new ResizeObserver(queueMeasure);
    resize.observe(article);
    for (const scroll of article.querySelectorAll(scrollSelector)) resize.observe(scroll);
    article.addEventListener('scroll', queueMeasure, true);
    article.addEventListener('graphicllm:geometry', queueMeasure);
    refresh();
    return () => {
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(pulse);
      citation?.removeAttribute('data-search-citation');
      article.removeEventListener('scroll', queueMeasure, true);
      article.removeEventListener('graphicllm:geometry', queueMeasure);
    };
  }, [pattern, target, assetId, pageHits, index]);

  const step = (offset: number) => setIndex((Math.min(index, count - 1) + offset + count) % count);
  return (
    <>
      <div
        ref={anchor}
        className="node-find"
        data-controls
        hidden={!close}
        role="search"
        aria-label="搜索"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.stopPropagation();
            close?.();
          } else if (
            event.target === input.current &&
            ['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)
          ) {
            event.preventDefault();
            if (count) step(event.key === 'ArrowUp' || event.shiftKey ? -1 : 1);
          }
        }}
      >
        {close && (
          <>
            <Search size={16} aria-hidden="true" />
            <input
              ref={input}
              type="search"
              placeholder="搜索"
              aria-label="搜索"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setIndex(0);
              }}
            />
            <output>
              {count ? Math.min(index + 1, count) : 0}/{count}
            </output>
            <button
              title="上一个"
              aria-label="上一个"
              className="icon-button"
              disabled={!count}
              onClick={() => step(-1)}
            >
              <ChevronUp size={16} />
            </button>
            <button
              title="下一个"
              aria-label="下一个"
              className="icon-button"
              disabled={!count}
              onClick={() => step(1)}
            >
              <ChevronDown size={16} />
            </button>
            <button title="关闭" aria-label="关闭" className="icon-button" onClick={close}>
              <X size={16} />
            </button>
          </>
        )}
      </div>
      <div className="node-search-highlights" aria-hidden="true">
        {overlays.map(({ x, y, width, height, active }, i) => (
          <span
            key={i}
            data-active={active}
            data-pulse={Boolean(target)}
            style={{ left: x, top: y, width, height }}
          />
        ))}
      </div>
    </>
  );
}
