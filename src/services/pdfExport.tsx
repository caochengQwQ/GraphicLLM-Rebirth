import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Markdown } from '../components/Markdown';
import type { Canvas } from '../core/types';
import { download } from './persistence';
import { captureNativeCanvas, isNativeApp } from './native';

/** A paginated reading copy accompanies the visible canvas overview. */
export async function exportCanvasPdf(canvas: Canvas) {
  const [{ toPng }, { jsPDF }] = await Promise.all([import('html-to-image'), import('jspdf')]);
  await document.fonts.ready;
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const liveCanvas = document.querySelector<HTMLElement>('[data-testid="canvas"]');
  const overview = liveCanvas
    ? isNativeApp()
      ? await captureNativeCanvas(liveCanvas)
      : await toPng(liveCanvas, {
          pixelRatio: 1.5,
          backgroundColor: '#f4f6f9',
          filter: (element) =>
            !(
              element instanceof Element &&
              element.matches(
                '.canvas-toolbar,.canvas-context-menu,.selection-actions,.selection-popover,.zoom-controls,.canvas-hint,.canvas-breadcrumb,.placement-banner,.route-handle',
              )
            ),
        })
    : undefined;
  const container = document.createElement('div');
  container.className = 'pdf-export-host';
  container.style.cssText =
    'position:fixed;left:-20000px;top:0;z-index:-1;pointer-events:none;width:794px;color:#293b35;font:15px/1.8 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;background:white';
  document.body.append(container);
  const sheets: HTMLElement[] = [];
  let body: HTMLElement;
  const sheet = () => {
    const page = document.createElement('section');
    page.style.cssText =
      'width:794px;height:1123px;padding:48px 55px 55px;position:relative;background:white;box-sizing:border-box;overflow:hidden';
    const header = document.createElement('div');
    header.textContent = `GraphicLLM  /  ${canvas.title}`;
    header.style.cssText =
      'font-size:11px;color:#6d8b7e;border-bottom:1px solid #dce7e1;padding-bottom:12px;margin-bottom:23px;letter-spacing:.5px';
    page.append(header);
    body = document.createElement('div');
    body.className = 'prose';
    body.style.cssText = 'height:930px;display:flow-root;overflow:hidden;font-size:15px';
    page.append(body);
    container.append(page);
    sheets.push(page);
    return page;
  };
  const element = (tag: string, text: string) => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  const append = (block: HTMLElement) => {
    if (!sheets.length) sheet();
    block.style.maxWidth = '100%';
    body.append(block);
    if (body.scrollHeight <= body.clientHeight + 1) return;
    block.remove();
    if (body.childElementCount) sheet();
    body.append(block);
    if (body.scrollHeight <= body.clientHeight + 1) return;
    block.remove();
    const text = block.textContent ?? '';
    if (!text) return;
    let rest = text;
    while (rest) {
      const part = element('p', '');
      part.style.cssText = 'margin:0 0 16px;white-space:pre-wrap;overflow-wrap:anywhere';
      body.append(part);
      let low = 1,
        high = rest.length,
        fits = 0;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        part.textContent = rest.slice(0, mid);
        if (body.scrollHeight <= body.clientHeight + 1) {
          fits = mid;
          low = mid + 1;
        } else high = mid - 1;
      }
      if (!fits) {
        part.remove();
        sheet();
        continue;
      }
      part.textContent = rest.slice(0, fits);
      rest = rest.slice(fits);
      if (rest) sheet();
    }
  };
  const paragraph = (text: string) => {
    const p = element('p', text);
    p.style.cssText = 'margin:0 0 16px;overflow-wrap:anywhere;white-space:pre-wrap';
    append(p);
  };
  const addMarkdown = (text: string, plainText = false) => {
    const host = document.createElement('div');
    const root = createRoot(host);
    flushSync(() => root.render(<Markdown plainText={plainText}>{text || '（空白节点）'}</Markdown>));
    const blocks = [...host.children].map((child) => child.cloneNode(true) as HTMLElement);
    root.unmount();
    for (const block of blocks) {
      block.style.cssText += `;margin:0 0 16px;overflow-wrap:anywhere;white-space:${plainText || block.tagName === 'PRE' ? 'pre-wrap' : 'normal'}`;
      append(block);
    }
  };
  const image = async (src: string, alt: string, maxHeight = 650) => {
    const img = document.createElement('img');
    img.src = src;
    img.alt = alt;
    await img.decode();
    img.style.cssText = `display:block;max-width:100%;max-height:${maxHeight}px;object-fit:contain;margin:14px 0 22px;border:1px solid #e0e9e4;border-radius:5px`;
    append(img);
  };
  try {
    sheet();
    const title = element('h1', canvas.title);
    title.style.cssText = 'font-size:29px;line-height:1.5;margin:10px 0 16px';
    append(title);
    paragraph(
      `${canvas.nodes.length} 个节点 · ${canvas.nodes.reduce((count, n) => count + n.references.length, 0)} 处引用`,
    );
    if (overview) {
      paragraph('当前视图概览');
      await image(overview, '当前画布和笔迹', 640);
    }
    paragraph(
      '下文保留当前画布中的完整材料文本、问答和引用区域快照。原始 PDF、可编辑笔迹和所有画布保存在 .gllm 工作区文件中。',
    );
    const titles = new Map(canvas.nodes.map((n) => [n.id, n.title]));
    for (const [index, node] of canvas.nodes.entries()) {
      sheet();
      const heading = element('h2', `${index + 1}. ${node.title}`);
      heading.style.cssText = 'font-size:22px;line-height:1.6;margin:0 0 16px';
      append(heading);
      paragraph(
        `${node.kind === 'document' ? '材料' : node.kind === 'conversation' ? 'AI 对话基底' : '问题节点'}${node.archivedAt ? ' · 已归档' : ''}${node.collapsed ? ' · 已折叠' : ''}`,
      );
      if (node.image) await image(node.image, '节点附图', 540);
      for (const reference of node.references) {
        paragraph(
          `引用：${titles.get(reference.sourceId) ?? '来源'}${reference.selection.pageIndex !== undefined ? ` · 第 ${reference.selection.pageIndex + 1} 页` : ''}\n${reference.selection.kind === 'whole' ? '整个来源' : reference.selection.quote || '区域图像'}`,
        );
        if (reference.selection.image) await image(reference.selection.image, '引用区域快照', 450);
      }
      if (node.kind === 'question') {
        paragraph(`问题：${node.question || '（尚未输入）'}`);
        addMarkdown(node.answer || '（尚未回答）');
      } else {
        addMarkdown(node.content, node.documentFormat === 'text');
        if (node.answer) {
          paragraph(`进行中的问题：${node.question}`);
          addMarkdown(node.answer);
        }
      }
      if (node.error) paragraph(`状态：${node.error}`);
    }
    await document.fonts.ready;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    for (const [index, page] of sheets.entries()) {
      const footer = element('div', `${index + 1} / ${sheets.length}`);
      footer.style.cssText = 'position:absolute;bottom:24px;right:55px;font-size:11px;color:#81978a';
      page.append(footer);
      // WebKit may omit nested data images when SVG foreignObject is rasterized.
      const png = isNativeApp()
        ? (
            await (
              await import('html2canvas')
            ).default(page, { scale: 2, backgroundColor: '#ffffff', logging: false })
          ).toDataURL('image/png')
        : await toPng(page, { pixelRatio: 2, backgroundColor: '#ffffff', cacheBust: false });
      if (index) pdf.addPage();
      pdf.addImage(png, 'PNG', 0, 0, 210, 297, undefined, 'FAST');
    }
    pdf.setProperties({
      title: canvas.title,
      subject: 'GraphicLLM canvas reading copy',
      creator: 'GraphicLLM',
    });
    await download(pdf.output('blob'), `${canvas.title.replace(/[\\/:*?"<>|]/g, '_')}.pdf`);
  } finally {
    container.remove();
  }
}
