import { useEffect, useRef, type RefObject } from 'react';
import { bounds } from '../core/geometry';
import { dockLayout } from '../core/docking';
import { vacantQuestionPosition, vacantPositionNear } from '../core/graph';
import { store } from '../core/store';
import {
  makeNode,
  uid,
  NODE_MIN_SIZE,
  NODE_SIZES,
  type Canvas,
  type DocumentFormat,
  type FrozenContextBlock,
  type Rect,
  type Point,
  type Turn,
} from '../core/types';
import { makeAsset, parseDataUrl } from '../services/assets';
import {
  acknowledgeCapture,
  hasCapture,
  onCapturesReady,
  pendingCaptures,
  validateCapture,
  imageFromFile,
  type CaptureItem,
} from '../services/capture';
import { processDetachedCapture } from '../services/captureSession';
import { pairedTurns, splitConversation } from '../services/migrations';
import { ensurePdfManifest } from '../services/pdf';
import { putAsset } from '../services/persistence';
import { addNode } from './nodeActions';
import type { CanvasNavigation } from './useCanvasNavigation';
import type { useGeneration } from './useGeneration';

export function useSources({
  canvas,
  readOnly,
  busy,
  setBusy,
  navigation,
  setDialog,
  generation,
  running,
  flushNow,
  showToast,
}: {
  canvas: Canvas;
  readOnly: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
  navigation: CanvasNavigation;
  setDialog: (value: 'add' | null) => void;
  generation: ReturnType<typeof useGeneration>;
  running: RefObject<Map<string, AbortController>>;
  flushNow: () => Promise<void>;
  showToast: (message: string) => void;
}) {
  const { apiKey, sendHandler } = generation;
  const { setPage, setFocusId } = navigation;
  const sourcePosition = useRef<Point | undefined>(undefined);
  type LocalCapture = CaptureItem & {
    preferred?: Point;
    excerpt?: { rect: Rect; polygon?: Point[]; inkLink?: FrozenContextBlock['inkLink'] };
  };
  const captureHandler = useRef<(item: LocalCapture, focus?: boolean) => Promise<boolean>>(async () => false);
  const openAdd = (at?: Point) => {
    if (readOnly) return;
    sourcePosition.current = at;
    setDialog('add');
  };
  const positionForNewSource = (index = 0, size: { width: number; height: number } = NODE_SIZES.M) => {
    const current = store.getCanvas(canvas.id) ?? canvas;
    const preferred = sourcePosition.current
      ? { x: sourcePosition.current.x + index * 36, y: sourcePosition.current.y + index * 36 }
      : {
          x: (-current.view.viewport.x + 80) / current.view.viewport.zoom + index * 36,
          y: (-current.view.viewport.y + 115) / current.view.viewport.zoom + index * 36,
        };
    return vacantPositionNear(current, preferred, size);
  };
  const turnsFromPairs = (pairs: ReturnType<typeof pairedTurns>, createdAt: string): Turn[] =>
    pairs.map((pair) => ({ ...pair, id: uid(), seq: 0, status: 'answered', createdAt }));
  const addText = (
    title: string,
    content: string,
    kind: 'document' | 'dialog',
    documentFormat?: DocumentFormat,
  ) => {
    if (readOnly) return;
    const pairs = kind === 'dialog' ? splitConversation(content) : [];
    const node = makeNode(pairs.length ? 'dialog' : 'document', positionForNewSource(), title);
    if (pairs.length) node.turns = turnsFromPairs(pairs, node.createdAt);
    else {
      node.content = content;
      node.documentFormat = kind === 'dialog' ? 'text' : (documentFormat ?? 'markdown');
    }
    addNode(canvas.id, node);
    setDialog(null);
    setPage('canvas');
  };
  const addFiles = async (files: File[]) => {
    if (readOnly || busy || !files.length) return;
    const canvasId = canvas.id;
    setBusy(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.size > 80 * 1024 * 1024) throw new Error('单份材料不能超过 80 MB。');
        const ext = file.name.split('.').at(-1)?.toLowerCase();
        if (file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext ?? '')) {
          await captureHandler.current({
            id: uid(),
            image: await imageFromFile(file),
            mode: 'image',
            question: '',
          });
          continue;
        }
        const node = makeNode(
          'document',
          positionForNewSource(i, ext === 'pdf' ? NODE_SIZES.L : NODE_SIZES.M),
          file.name.replace(/\.[^.]+$/, ''),
        );
        if (ext === 'pdf') {
          const data = file.slice(0, file.size, 'application/pdf');
          const asset = await makeAsset(data, file.name);
          await putAsset(asset);
          const { pageCount } = await ensurePdfManifest(asset.hash, data);
          Object.assign(node, NODE_SIZES.L, { assetId: asset.hash, pageCount });
        } else if (['txt', 'md', 'markdown', 'json'].includes(ext ?? '')) {
          if (file.size > 5 * 1024 * 1024) throw new Error('文本材料不能超过 5 MB。');
          const text = await file.text();
          if (ext === 'json') {
            const parsed = JSON.parse(text);
            const messages = Array.isArray(parsed) ? parsed : parsed?.messages;
            if (!Array.isArray(messages) || !messages.length)
              throw new Error('对话 JSON 需要包含 messages 数组，每项具有 role 和 content。');
            const pairs = pairedTurns(
              messages.map((message) => {
                if (!message || typeof message.role !== 'string' || typeof message.content !== 'string')
                  throw new Error('对话消息的 role 和 content 必须是文本。');
                return message;
              }),
            );
            if (pairs.length) {
              Object.assign(node, NODE_SIZES.M, {
                kind: 'dialog',
                turns: turnsFromPairs(pairs, node.createdAt),
              });
            } else {
              node.content = text;
              node.documentFormat = 'text';
            }
          } else {
            node.content = text;
            node.documentFormat = ext === 'txt' ? 'text' : 'markdown';
          }
        } else throw new Error('支持 PDF、Markdown、纯文本与对话 JSON 文件。');
        addNode(canvasId, node);
      }
      setDialog(null);
      setPage('canvas');
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  captureHandler.current = async (input, focus = false) => {
    const targetStore = store;
    if (targetStore.get().interaction.readOnly) return false;
    const item = validateCapture(input);
    if (item.syncToCanvas === false) {
      const controller = new AbortController();
      running.current.set(item.id, controller);
      try {
        await processDetachedCapture(
          item,
          { ...store.get().document.workspace.provider },
          apiKey,
          controller.signal,
          (error) => showToast(error.message),
        );
      } finally {
        running.current.delete(item.id);
      }
      return true;
    }
    if (hasCapture(store.records(), item.id)) {
      await flushNow();
      return true;
    }
    const canvasId = store.get().document.workspace.activeCanvasId;
    const active = store.getCanvas(canvasId);
    if (!active) return false;
    const v = active.view.viewport;
    const leftInset = active.view.dock.left ? active.view.dockSize.left : 0;
    const drop = focus ? input.preferred : undefined;
    const excerpt = focus ? input.excerpt : undefined;
    const preferred =
      drop && Number.isFinite(drop.x) && Number.isFinite(drop.y)
        ? drop
        : { x: (leftInset + 75 - v.x) / v.zoom, y: (130 - v.y) / v.zoom };
    const node = makeNode(
      item.mode === 'image' ? 'document' : 'dialog',
      vacantPositionNear(active, preferred, NODE_SIZES.M),
      item.mode === 'image' ? '摘录窗口' : '新建对话',
    );
    // 手写提问先尝试留在当前可视区，窄分屏优先保留已有问题与原文的相对位置。
    const stage = focus && document.querySelector<HTMLElement>('.canvas');
    if (stage) {
      const { insets } = dockLayout(active, stage.clientWidth, stage.clientHeight);
      const top = (stage.querySelector<HTMLElement>('.canvas-toolbar')?.offsetHeight ?? 52) + 40;
      const bottom = (stage.querySelector<HTMLElement>('.zoom-controls')?.offsetHeight ?? 52) + 28;
      const visible = {
        x: (insets.left + 16 - v.x) / v.zoom,
        y: (top - v.y) / v.zoom,
        width: (stage.clientWidth - insets.left - insets.right - 32) / v.zoom,
        height: (stage.clientHeight - top - bottom) / v.zoom,
      };
      const selected = new Set(store.get().interaction.selectedInkIds);
      const avoid = active.ink
        .filter((s) => !s.anchor && selected.has(s.id) && s.points.length)
        .map((s) => bounds(s.points));
      if (avoid.length) {
        const below = Math.max(...avoid.map((r) => r.y + r.height)) + 24 / v.zoom;
        Object.assign(
          node,
          vacantPositionNear(active, { ...preferred, y: Math.max(preferred.y, below) }, NODE_SIZES.M),
        );
      }
      for (const size of [NODE_SIZES.M, NODE_SIZES.S, { ...NODE_SIZES.S, width: NODE_MIN_SIZE.width }]) {
        const at = vacantQuestionPosition(active, [], visible, preferred, size, avoid);
        if (at) {
          Object.assign(node, at, size);
          break;
        }
      }
    }
    const asset = await makeAsset(parseDataUrl(item.image), '');
    await putAsset(asset);
    if (targetStore !== store || targetStore.get().interaction.readOnly || !targetStore.getCanvas(canvasId))
      return false;
    node.captureId = item.id;
    if (item.mode === 'image') node.imageAssetId = asset.hash;
    if (excerpt) {
      node.frozenInputs = [
        {
          id: uid(),
          seq: 0,
          parentIds: [],
          kind: 'image',
          sourceTitle: '手写选区',
          text: '引用内容为圈选的手写笔迹，见选区图片。',
          selection: {
            kind: excerpt.polygon ? 'lasso' : 'rect',
            quote: '',
            imageAssetId: asset.hash,
            rects: [excerpt.rect],
            polygon: excerpt.polygon,
          },
          inkLink: excerpt.inkLink,
        },
      ];
    }
    addNode(canvasId, node);
    if (!excerpt && item.mode !== 'image') store.draft(node.id, item.question, [asset.hash]);
    setPage('canvas');
    if (focus) store.interact({ selectedInkIds: [], selectedNodeIds: [], activeSelection: undefined });
    setFocusId(focus && item.mode !== 'image' ? node.id : undefined);
    await flushNow();
    if (!excerpt) showToast('已添加图片');
    if (item.mode === 'ask') sendHandler.current(canvasId, node.id);
    return true;
  };
  useEffect(() => {
    if (readOnly) return;
    let working = false,
      disposed = false;
    const receive = async () => {
      if (working || disposed) return;
      working = true;
      try {
        while (!disposed) {
          const items = await pendingCaptures();
          if (!items.length) break;
          for (const { key, item } of items) {
            if (item && !(await captureHandler.current(item))) return;
            await acknowledgeCapture(key);
          }
        }
      } catch (error) {
        showToast((error as Error).message);
      } finally {
        working = false;
      }
    };
    const off = onCapturesReady(() => {
      void receive();
    });
    const local = (event: Event) => {
      void captureHandler
        .current((event as CustomEvent).detail, true)
        .catch((error) => showToast(error.message));
    };
    window.addEventListener('graphicllm:capture-local', local);
    void receive();
    return () => {
      disposed = true;
      off();
      window.removeEventListener('graphicllm:capture-local', local);
    };
  }, [readOnly]);

  const pasteContent = (text: string, at: Point) => {
    sourcePosition.current = at;
    addText('粘贴内容', text, 'document', 'text');
    sourcePosition.current = undefined;
  };
  const pasteFiles = (files: File[], at: Point) => {
    sourcePosition.current = at;
    void addFiles(files).finally(() => {
      sourcePosition.current = undefined;
    });
  };
  return { openAdd, positionForNewSource, addText, addFiles, pasteContent, pasteFiles };
}
