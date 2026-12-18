import { memo, useEffect, useState, useSyncExternalStore, type MouseEvent } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import rehypeSlug from 'rehype-slug';
import 'katex/dist/katex.min.css';

export type MathEngine = 'katex' | 'mathjax';
const MATH_ENGINE_KEY = 'graphicllm.mathEngine';
const mathEngineListeners = new Set<() => void>();
let cachedMathEngine: MathEngine = (() => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(MATH_ENGINE_KEY) === 'mathjax'
      ? 'mathjax'
      : 'katex';
  } catch {
    return 'katex';
  }
})();

export function getMathEngine(): MathEngine {
  return cachedMathEngine;
}

export function setMathEngine(next: MathEngine) {
  if (cachedMathEngine === next) return;
  cachedMathEngine = next;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(MATH_ENGINE_KEY, next);
  } catch {
    /* ignore storage failures */
  }
  for (const listener of mathEngineListeners) listener();
}

export function useMathEngine(): MathEngine {
  return useSyncExternalStore(
    (cb) => {
      mathEngineListeners.add(cb);
      return () => mathEngineListeners.delete(cb);
    },
    () => cachedMathEngine,
    () => cachedMathEngine,
  );
}

type Pluggable = NonNullable<Options['rehypePlugins']>[number];
let cachedMathjaxPlugin: Pluggable | undefined;
let mathjaxLoadPromise: Promise<Pluggable> | undefined;

export function loadMathjaxPlugin(): Promise<Pluggable> {
  if (cachedMathjaxPlugin) return Promise.resolve(cachedMathjaxPlugin);
  if (!mathjaxLoadPromise) {
    mathjaxLoadPromise = import('rehype-mathjax').then((mod) => {
      cachedMathjaxPlugin = mod.default as Pluggable;
      return cachedMathjaxPlugin;
    });
  }
  return mathjaxLoadPromise;
}

const remarkPlugins: Options['remarkPlugins'] = [remarkGfm, remarkMath];
const katexRehypePlugins: Options['rehypePlugins'] = [
  [rehypeKatex, { trust: false, strict: 'ignore', maxExpand: 1000, maxSize: 20 }],
  [rehypeHighlight, { detect: false }],
  [rehypeSlug, { prefix: 'markdown-' }],
];
const embeddedImage = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;

function MarkdownImage({ src, alt, title }: { src?: string; alt?: string; title?: string }) {
  const [failed, setFailed] = useState('');
  if (!src || !embeddedImage.test(src) || failed === src)
    return <span className="image-placeholder">{alt || title || src}</span>;
  return (
    <img
      className="markdown-image"
      src={src}
      alt={alt || 'Image'}
      title={title}
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(src)}
    />
  );
}

function followHeading(event: MouseEvent<HTMLAnchorElement>, href?: string) {
  if (!href?.startsWith('#')) return;
  event.preventDefault();
  const id = new URLSearchParams(`id=${href.slice(1).replaceAll('+', '%2B').replaceAll('&', '%26')}`).get(
    'id',
  );
  const surface = event.currentTarget.closest('.prose');
  const heading = [...(surface?.querySelectorAll<HTMLElement>('[id]') ?? [])].find(
    (element) => element.id === `markdown-${id}` || element.id === id,
  );
  const scroll = heading?.closest<HTMLElement>(
    '.node-scroll,.source-preview,.capture-receipt,.reading-scroll,.reading-turns',
  );
  if (!heading || !scroll) return;
  const scale = scroll.getBoundingClientRect().width / scroll.offsetWidth;
  scroll.scrollTop += (heading.getBoundingClientRect().top - scroll.getBoundingClientRect().top) / scale;
}

const components: Components = {
  a: ({ children, href }) => (
    <a
      href={href}
      target={href?.startsWith('#') ? undefined : '_blank'}
      rel="noopener noreferrer"
      onClick={(event) => followHeading(event, href)}
    >
      {children}
    </a>
  ),
  img: ({ src, alt, title }) => (
    <MarkdownImage src={typeof src === 'string' ? src : undefined} alt={alt} title={title} />
  ),
  table: ({ children, ...props }) => {
    const { node: _, ...attributes } = props;
    return (
      <div className="markdown-table-scroll">
        <table {...attributes}>{children}</table>
      </div>
    );
  },
};

const codeSegmentRe = /(```[\s\S]*?```|`[^`\n]+`)/g;

export function normalizeLatexDelimiters(input: string): string {
  if (!input.includes('\\(') && !input.includes('\\[')) return input;
  return input
    .split(codeSegmentRe)
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // preserve fenced/inline code untouched
      return part
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, body: string) => `\n$$\n${body.trim()}\n$$\n`)
        .replace(/\\\(([^\n]*?)\\\)/g, (_, body: string) => `$${body.trim()}$`);
    })
    .join('');
}

export const Markdown = memo(function Markdown({
  children,
  plainText = false,
}: {
  children: string;
  plainText?: boolean;
}) {
  const engine = useMathEngine();
  const [mjxPlugin, setMjxPlugin] = useState<Pluggable | undefined>(() => cachedMathjaxPlugin);

  useEffect(() => {
    if (engine !== 'mathjax' || mjxPlugin) return;
    let alive = true;
    void loadMathjaxPlugin().then((plugin) => {
      if (alive) setMjxPlugin(() => plugin);
    });
    return () => {
      alive = false;
    };
  }, [engine, mjxPlugin]);

  if (plainText) return <div className="plain-text-content">{children}</div>;
  const activeRehypePlugins: Options['rehypePlugins'] =
    engine === 'mathjax' && mjxPlugin
      ? [mjxPlugin, [rehypeHighlight, { detect: false }], [rehypeSlug, { prefix: 'markdown-' }]]
      : katexRehypePlugins;

  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={activeRehypePlugins}
      components={components}
      urlTransform={(url, key) => (key === 'src' && embeddedImage.test(url) ? url : defaultUrlTransform(url))}
    >
      {normalizeLatexDelimiters(children)}
    </ReactMarkdown>
  );
});
