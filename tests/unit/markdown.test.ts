import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../../src/components/Markdown';
import { markdownDocument } from '../fixtures/markdown';
import { initialWorkspace } from '../../src/core/seed';
import { validateWorkspace } from '../../src/services/persistence';

const render = (children: string, plainText = false) =>
  renderToStaticMarkup(createElement(Markdown, { children, plainText }));

describe('Markdown documents', () => {
  it('renders GFM, highlighted code, local math, heading anchors, and embedded images', () => {
    const html = render(markdownDocument);
    expect(html).toContain('<table>');
    expect(html).toContain('<del>removed text</del>');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('hljs-keyword');
    expect(html).toContain('katex-display');
    expect(html).toContain('katex-mathml');
    expect(html).toContain('id="markdown-details"');
    expect(html).toContain('class="markdown-image"');
    expect(html).toContain('加载外链图片');
    expect(html).not.toContain('<img src="https:');
  });

  it('keeps scriptable links, raw HTML, and trusted math commands inert', () => {
    const html = render(String.raw`<script>alert(1)</script>

[Unsafe](javascript:alert%281%29)

![Unsafe image](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)

$\href{javascript:alert(1)}{unsafe}$

$\includegraphics{https://images.example.test/private.png}$`);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('src="data:image/svg+xml');
    expect(html).not.toContain('src="https:');
  });

  it('preserves unknown code languages, malformed formulas, and literal plain text', () => {
    expect(render('```unknown-language\n<literal>\n```')).toContain('&lt;literal&gt;');
    expect(render(String.raw`$\invalidcommand{x}$`)).toContain('\\invalidcommand');
    const html = render('# Literal\n\n**not bold**', true);
    expect(html).toContain('plain-text-content');
    expect(html).toContain('# Literal\n\n**not bold**');
    expect(html).not.toContain('<h1');
  });

  it('preserves original Markdown and format through validation, and accepts older documents', () => {
    const workspace = initialWorkspace();
    const node = workspace.canvases[0].nodes[0];
    node.content = markdownDocument;
    node.documentFormat = 'markdown';
    const restored = validateWorkspace(JSON.parse(JSON.stringify(workspace)));
    expect(restored.canvases[0].nodes[0]).toMatchObject({
      content: markdownDocument,
      documentFormat: 'markdown',
    });
    delete node.documentFormat;
    expect(validateWorkspace(workspace).canvases[0].nodes[0].documentFormat).toBeUndefined();
    Object.assign(node, { documentFormat: 'unsupported' });
    expect(() => validateWorkspace(workspace)).toThrow();
  });
});
