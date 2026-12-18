import { memo, useState, type MouseEvent } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import rehypeSlug from 'rehype-slug';
import 'katex/dist/katex.min.css';

const remarkPlugins: Options['remarkPlugins'] = [remarkGfm, remarkMath];
const rehypePlugins: Options['rehypePlugins'] = [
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
  if (plainText) return <div className="plain-text-content">{children}</div>;
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
      urlTransform={(url, key) => (key === 'src' && embeddedImage.test(url) ? url : defaultUrlTransform(url))}
    >
      {normalizeLatexDelimiters(children)}
    </ReactMarkdown>
  );
});
