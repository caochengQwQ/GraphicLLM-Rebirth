import { strToU8, zipSync } from 'fflate';
import { freezeReference, orderedBlocks } from '../core/context';
import { cleanView } from '../core/store';
import type { Asset, DocumentPage, GraphNode, SourceSelection, WorkspaceRecords } from '../core/types';
import { assetExtensions } from './assets';
import { getAsset } from './persistence';
import { readPdfPages } from './pdf';

export type ExportScope = 'canvas' | 'selection' | 'workspace';

export function exportContent(
  records: WorkspaceRecords,
  scope: Exclude<ExportScope, 'workspace'>,
  selection: string[],
) {
  const canvasId = records.workspace.activeCanvasId;
  const canvas = records.canvases.find(({ id }) => id === canvasId);
  if (!canvas) throw new Error('无法读取本地工作区');
  const sources = Object.fromEntries(
    records.nodes.filter((node) => node.canvasId === canvasId).map((node) => [node.id, node]),
  );
  const selected = new Set(selection);
  const nodes = Object.values(sources).filter((node) => scope === 'canvas' || selected.has(node.id));
  return { canvas, sources, nodes };
}

export function scopedWorkspace(
  records: WorkspaceRecords,
  scope: ExportScope,
  selection: string[],
): WorkspaceRecords {
  if (scope === 'workspace') return records;
  const { canvas, sources, nodes } = exportContent(records, scope, selection);
  const ids = new Set(nodes.map(({ id }) => id));
  const portable = nodes.map((node) => {
    const external = node.references.filter((ref) => !ref.inkLink && !ids.has(ref.sourceId));
    if (!external.length) return node;
    const frozen = new Map((node.frozenInputs ?? []).map((block) => [block.id, block]));
    for (const ref of external)
      for (const block of freezeReference(sources, ref))
        if (!frozen.has(block.id) || block.selection) frozen.set(block.id, block);
    return {
      ...node,
      references: node.references.filter((ref) => ref.inkLink || ids.has(ref.sourceId)),
      frozenInputs: [...frozen.values()],
    };
  });
  const portableById = Object.fromEntries(portable.map((node) => [node.id, node]));
  return {
    workspace: { ...records.workspace, openCanvasIds: [canvas.id], closedTabs: [] },
    canvases: [canvas],
    nodes: portable,
    ink: records.ink.filter(
      (stroke) =>
        stroke.canvasId === canvas.id &&
        (stroke.anchor ? ids.has(stroke.anchor.sourceId) : scope === 'canvas'),
    ),
    viewStates: records.viewStates
      .filter((view) => view.canvasId === canvas.id)
      .map((view) => cleanView(view, portableById)),
    // .gllm 会分享给别人，不带未发送的草稿。
    drafts: [],
  };
}

export function exportOrder(nodes: GraphNode[]) {
  const ids = new Set(nodes.map(({ id }) => id));
  const entries = nodes.map(
    (node) =>
      [
        node.id,
        {
          id: node.id,
          seq: node.seq,
          node,
          parentIds: [...new Set(node.references.map((ref) => ref.sourceId).filter((id) => ids.has(id)))],
        },
      ] as const,
  );
  return orderedBlocks(new Map(entries)).map(({ node }) => node);
}

export function exportCitations(node: GraphNode, sources: Record<string, GraphNode>) {
  return [
    ...node.references.map(({ sourceId, selection, inkLink }) => {
      if (inkLink) return { title: '手写选区', selection, imageAssetId: selection.imageAssetId };
      const source = sources[sourceId];
      if (!source) throw new Error('找不到引用来源。');
      return { title: source.title, selection, imageAssetId: selection.imageAssetId };
    }),
    ...(node.frozenInputs ?? []).flatMap((block) =>
      block.selection
        ? [
            {
              title: block.sourceTitle,
              selection: block.selection,
              imageAssetId: block.selection.imageAssetId ?? block.imageAssetId,
            },
          ]
        : [],
    ),
  ];
}

export function citationText(title: string, selection: SourceSelection) {
  return `引用自《${title}》${selection.pageIndex === undefined ? '' : `p.${selection.pageIndex + 1}`}`;
}

export type ExportContent = ReturnType<typeof exportContent>;
export type ExportPages = ReadonlyMap<string, DocumentPage[]>;
export async function exportPages({ nodes }: ExportContent, readOnly: boolean): Promise<ExportPages> {
  const ids = new Set(nodes.flatMap((node) => node.assetId ?? []));
  return new Map(
    await Promise.all([...ids].map(async (hash) => [hash, await readPdfPages(hash, readOnly)] as const)),
  );
}

const text = (value: string) => value.replace(/[\\`*_{}\[\]()<>#+!|]/g, '\\$&');
/** 纯文本里的换行和缩进在 Markdown 中会被合并：有缩进的内容放进代码块，其余保留换行。 */
function plainText(value: string) {
  if (!/^[ \t]+\S/m.test(value)) return text(value).replace(/([^\n])\r?\n(?=[^\r\n])/g, '$1  \n');
  const longest = Math.max(2, ...[...value.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${value}\n${fence}`;
}
export const UNFINISHED_ANSWER = '（回答未完成）';
/** 中途停止的回答可能停在代码块里，不补上结尾，后面的内容都会变成代码。 */
function closeFence(answer: string) {
  let open = '';
  for (const line of answer.split('\n')) {
    const [, fence, rest] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (!fence) continue;
    if (!open) open = fence;
    else if (fence[0] === open[0] && fence.length >= open.length && !rest.trim()) open = '';
  }
  return open ? `${answer}\n${open}` : answer;
}
const heading = (value: string) => text(value.replace(/\s+/g, ' '));

export function markdownExport(content: ExportContent, pages: ExportPages, image: (hash: string) => string) {
  const output = [`# ${heading(content.canvas.title)}`];
  const attachment = (hash: string) => `![](${image(hash)})`;
  for (const node of exportOrder(content.nodes)) {
    output.push(`## ${heading(node.title)}`);
    if (node.content) output.push(node.documentFormat === 'text' ? plainText(node.content) : node.content);
    if (node.imageAssetId) output.push(attachment(node.imageAssetId));
    for (const { pageIndex, text: page } of node.assetId ? (pages.get(node.assetId) ?? []) : [])
      if (page) output.push(`### p.${pageIndex + 1}`, text(page));
    for (const turn of node.turns) {
      const question = turn.question
        .split(/\r?\n/)
        .map((line) => (line.trim() ? `**${text(line)}**` : ''))
        .join('  \n');
      output.push(question);
      turn.imageAssetIds?.forEach((hash) => output.push(attachment(hash)));
      if (turn.status === 'answered') {
        if (turn.answer) output.push(turn.answer);
      } else output.push(...(turn.answer ? [closeFence(turn.answer)] : []), UNFINISHED_ANSWER);
    }
    for (const { title, selection, imageAssetId } of exportCitations(node, content.sources)) {
      const quote = selection.quote.split(/\r?\n/).map((line) => `> ${text(line)}`);
      output.push(
        [
          `> ${citationText(heading(title), selection)}`,
          ...(selection.quote ? ['>', ...quote] : []),
          ...(imageAssetId ? ['>', `> ${attachment(imageAssetId)}`] : []),
        ].join('\n'),
      );
    }
  }
  return `${output.join('\n\n')}\n`;
}

export async function exportImageAsset(hash: string): Promise<Asset> {
  const asset = await getAsset(hash);
  if (!asset) throw new Error('找不到部分 PDF 原文件，无法完整导出。');
  return asset;
}

export async function encodeMarkdown(content: ExportContent, pages: ExportPages) {
  const hashes = new Set<string>();
  const assetLink = (hash: string) => {
    hashes.add(hash);
    return `assets/${hash}`;
  };
  let markdown = markdownExport(content, pages, assetLink);
  const assets = await Promise.all([...hashes].map(exportImageAsset));
  const files: Record<string, Uint8Array> = {};
  for (const { hash, mimeType, data } of assets) {
    const extension = assetExtensions[mimeType as keyof typeof assetExtensions];
    const path = `assets/${hash}.${extension}`;
    files[path] = new Uint8Array(data);
    markdown = markdown.replaceAll(`](assets/${hash})`, `](${path})`);
  }
  const embedded = new Map<string, string>();
  markdown = markdown.replace(
    /(!\[[^\]\n]*\]\(<?)(data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2}))(?=[>\s)])/g,
    (match, prefix: string, url: string, extension: string, base64: string) => {
      if (base64.includes('=') ? base64.length % 4 !== 0 : base64.length % 4 === 1) return match;
      let path = embedded.get(url);
      if (!path) {
        path = `assets/embedded-${embedded.size + 1}.${extension}`;
        files[path] = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        embedded.set(url, path);
      }
      return `${prefix}${path}`;
    },
  );
  if (!Object.keys(files).length)
    return { blob: new Blob([markdown], { type: 'text/markdown' }), extension: 'md' };
  files['index.md'] = strToU8(markdown);
  return { blob: new Blob([zipSync(files) as BlobPart], { type: 'application/zip' }), extension: 'zip' };
}

export function exportName(title: string) {
  return title.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || 'GraphicLLM';
}
