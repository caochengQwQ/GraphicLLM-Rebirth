import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loadMathjaxPlugin, Markdown, setMathEngine } from '../../src/components/Markdown';
import { markdownDocument } from '../fixtures/markdown';
import { workspaceFixture } from '../fixtures/workspace';
import { validateRecords } from '../../src/services/workspaceRecords';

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
    expect(html).toContain('image-placeholder');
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
    const workspace = workspaceFixture();
    const node = workspace.nodes[0];
    node.content = markdownDocument;
    node.documentFormat = 'markdown';
    const restored = validateRecords(JSON.parse(JSON.stringify(workspace)));
    expect(restored.nodes[0]).toMatchObject({
      content: markdownDocument,
      documentFormat: 'markdown',
    });
    delete node.documentFormat;
    expect(validateRecords(workspace).nodes[0].documentFormat).toBeUndefined();
    Object.assign(node, { documentFormat: 'unsupported' });
    expect(() => validateRecords(workspace)).toThrow();
  });

  it('renders LaTeX \\(...\\) and \\[...\\] delimiters via KaTeX while leaving code untouched', () => {
    const html = render(
      String.raw`令 \(u=XT\)：\(X''+\lambda X=0\)，代码块 ` +
        '`\\(x\\)`' +
        String.raw`

\[
T'' + (\lambda + 1)T = 0
\]`,
    );
    expect(html).toContain('katex-mathml');
    expect(html).toContain('katex-display');
    expect(html).toContain('<span class="mord mathnormal">λ</span>');
    expect(html).not.toContain('(X&#x27;&#x27;+\\lambda');
    expect(html).toContain('<code>\\(x\\)</code>');
  });

  it('supports switching to MathJax SVG renderer cleanly', async () => {
    await loadMathjaxPlugin();
    setMathEngine('mathjax');
    try {
      const html = render(String.raw`令 \(u=XT\)，满足 $X''+\lambda X=0$`);
      expect(html).toContain('<svg');
      expect(html).not.toContain('(X&#x27;&#x27;+\\lambda');
    } finally {
      setMathEngine('katex');
    }
  });
});
