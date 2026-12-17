import { useRef } from 'react';
import { inkGeometry } from '../../core/ink';
import { modalOpen, resolveFocusScope } from '../../core/shortcuts';
import { store } from '../../core/store';
import { nodeText, type Point } from '../../core/types';
import {
  clipboardState,
  copyNodes,
  NODE_CLIPBOARD_TYPE,
  parseNodeClipboard,
  pasteNodes,
  pasteOffset,
  type NodeClipboard,
} from '../../services/nodeClipboard';
import { getAsset, referencedAssets } from '../../services/persistence';
import type { DockingView } from './useDockingView';

export function useCanvasClipboard(
  view: DockingView,
  options: {
    onToast: (message: string) => void;
    onPasteContent: (text: string, at: Point) => void;
    onPasteFiles: (files: File[], at: Point) => void;
    onPasteObjects: () => void;
  },
) {
  const sequence = useRef({ id: '', count: 0 });
  const canvasId = view.canvas.id;

  const applyPaste = async (payload: NodeClipboard, at?: Point) => {
    if (store.get().interaction.readOnly) return;
    const assets = referencedAssets({
      nodes: payload.nodes.map((node) => ({
        ...node,
        frozenInputs: [
          ...(node.frozenInputs ?? []),
          ...(payload.external[node.id] ?? []).flatMap((entry) => entry.blocks),
        ],
      })),
    });
    try {
      if ((await Promise.all([...assets].map(getAsset))).some((asset) => !asset))
        throw new Error('剪贴板引用的 PDF 不在本工作区，请先打开原 .gllm 文件。');
    } catch (error) {
      options.onToast((error as Error).message);
      return;
    }
    const target = store.getCanvas(canvasId);
    if (!target || store.get().document.workspace.activeCanvasId !== canvasId) return;
    const source = store.getCanvas(payload.sourceCanvasId);
    const moving = store.get().interaction.cutState?.clipboardId === payload.id;
    if (moving && source && source.id !== target.id)
      for (const node of payload.nodes) store.abortRun(node.id);
    if (sequence.current.id !== payload.id) sequence.current = { id: payload.id, count: 0 };
    const result = pasteNodes(
      payload,
      target,
      pasteOffset(payload, at, ++sequence.current.count),
      moving,
      store.getCanvas(payload.sourceCanvasId),
    );
    if (result.source) store.replaceCanvases([result.source, result.target]);
    else store.canvas(canvasId, () => result.target, result.moved ? 'Move objects' : 'Paste objects');
    if (!result.moved) {
      const drafts = store.get().draftsByNodeId;
      payload.nodes.forEach((node, index) => {
        const draft = drafts[node.id];
        const nextId = result.ids[index];
        if (nextId && draft && (draft.text || draft.imageAssetIds.length))
          store.draft(nextId, draft.text, [...draft.imageAssetIds]);
      });
    }
    store.interact({
      cutState: undefined,
      selectedNodeIds: result.ids,
      selectedInkIds: result.inkIds,
      activeSelection: undefined,
      contextMenu: undefined,
    });
    options.onPasteObjects();
    view.root.current?.focus({ preventScroll: true });
    if (result.ids.length) options.onToast(`已粘贴 ${result.ids.length} 个节点`);
  };

  const scope = () => {
    const { activeSelection, selectedNodeIds, selectedInkIds } = store.get().interaction;
    return resolveFocusScope(
      document.activeElement,
      !!(activeSelection || window.getSelection()?.toString()),
      !!(selectedNodeIds.length || selectedInkIds.length),
    );
  };

  const copy = (event: ClipboardEvent, cut: boolean) => {
    if (modalOpen() || !event.clipboardData || !view.root.current) return;
    const { activeSelection, selectedNodeIds, selectedInkIds, readOnly } = store.get().interaction;
    const focus = scope();
    if (focus === 'text') {
      if (cut || activeSelection?.selection.quote) {
        event.preventDefault();
        if (!cut) event.clipboardData.setData('text/plain', activeSelection?.selection.quote ?? '');
      }
      return;
    }
    if (focus !== 'objects' || (cut && readOnly)) return;
    const geometry = inkGeometry(view.root.current, view.canvas);
    const payload = copyNodes(view.canvas, selectedNodeIds, selectedInkIds, geometry);
    if (!payload.nodes.length && !payload.ink.length) return;
    try {
      event.clipboardData.setData(NODE_CLIPBOARD_TYPE, JSON.stringify(payload));
      event.clipboardData.setData(
        'text/plain',
        payload.nodes.map((node) => `${node.title}\n${nodeText(node)}`).join('\n\n'),
      );
    } catch (error) {
      options.onToast((error as Error).message);
      return;
    }
    event.preventDefault();
    clipboardState.set(payload);
    store.interact({
      cutState: cut ? { clipboardId: payload.id, canvasId, nodeIds: selectedNodeIds } : undefined,
    });
    if (cut) options.onToast('已剪切，粘贴后移动');
  };

  const duplicate = () => {
    if (modalOpen() || store.get().interaction.readOnly || !view.root.current) return;
    const { selectedNodeIds, selectedInkIds } = store.get().interaction;
    if (!selectedNodeIds.length && !selectedInkIds.length) return;
    const geometry = inkGeometry(view.root.current, view.canvas);
    const payload = copyNodes(view.canvas, selectedNodeIds, selectedInkIds, geometry);
    if (!payload.nodes.length && !payload.ink.length) return;
    return applyPaste(payload);
  };

  const paste = (event: ClipboardEvent) => {
    if (modalOpen() || store.get().interaction.readOnly || scope() === 'input' || !event.clipboardData)
      return;
    const data = event.clipboardData;
    const content = data.getData(NODE_CLIPBOARD_TYPE);
    const files = [...data.files];
    const text = data.getData('text/plain');
    if (!content && !files.length && !text.trim()) return;
    event.preventDefault();
    store.interact({ activeSelection: undefined });
    window.getSelection()?.removeAllRanges();
    if (content) {
      let payload: NodeClipboard;
      try {
        payload = parseNodeClipboard(content);
      } catch (error) {
        options.onToast((error as Error).message);
        return;
      }
      void applyPaste(payload);
    } else {
      const v = view.view().viewport;
      const at = { x: (view.dock.insets.left + 80 - v.x) / v.zoom, y: (130 - v.y) / v.zoom };
      if (files.length) options.onPasteFiles(files, at);
      else options.onPasteContent(text, at);
    }
  };

  return { applyPaste, copy, paste, duplicate };
}

export type CanvasClipboard = ReturnType<typeof useCanvasClipboard>;
