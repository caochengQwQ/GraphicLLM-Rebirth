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
  const [loaded, setLoaded] = useState('');
  const [failed, setFailed] = useState('');
  if (!src || (!embeddedImage.test(src) && !/^https:\/\//i.test(src)))
    return (
      <span className="image-placeholder">
        [图片：{alt || src || '未提供图片'} · 请使用内嵌图片或 HTTPS 图片链接]
      </span>
    );
  if ((embeddedImage.test(src) || loaded === src) && failed !== src)
    return (
      <img
        className="markdown-image"
        src={src}
        alt={alt || '文档图片'}
        title={title}
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setFailed(src)}
      />
    );
  return (
    <button
      type="button"
      className="markdown-image-load"
      data-controls
      onClick={() => {
        setFailed('');
        setLoaded(src);
      }}
    >
      {failed === src ? '图片加载失败，点击重试' : '加载外链图片'}：{alt || title || src}
    </button>
  );
}

function followHeading(event: MouseEvent<HTMLAnchorElement>, href?: string) {
  if (!href?.startsWith('#')) return;
  event.preventDefault();
  let id: string;
  try {
    id = decodeURIComponent(href.slice(1));
  } catch {
    return;
  }
  const surface = event.currentTarget.closest('.prose');
  const heading = [...(surface?.querySelectorAll<HTMLElement>('[id]') ?? [])].find(
    (element) => element.id === `markdown-${id}` || element.id === id,
  );
  const scroll = heading?.closest<HTMLElement>('.node-scroll,.source-preview,.capture-answer');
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
      {children}
    </ReactMarkdown>
  );
});
