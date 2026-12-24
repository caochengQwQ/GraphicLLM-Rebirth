import { useEffect, useRef, type RefObject } from 'react';
import { vacantPositionNear } from '../core/graph';
import { store } from '../core/store';
import {
  makeNode,
  uid,
  NODE_SIZES,
  type Canvas,
  type DocumentFormat,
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
import { hasWorkspace, putAsset } from '../services/persistence';
import { decodeText } from '../services/textFile';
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
  const { apiKey, provider, keyLoaded, sendHandler } = generation;
  const { setPage, setFocusId } = navigation;
  const sourcePosition = useRef<Point | undefined>(undefined);
  const captureHandler = useRef<(item: CaptureItem) => Promise<boolean>>(async () => false);
  const openAdd = (at?: Point) => {
    if (readOnly) return;
    sourcePosition.current = at;
    setDialog('add');
  };
  const vacantPosition = (at: Point | undefined, index = 0, size = NODE_SIZES.M) => {
    const current = store.getCanvas(canvas.id) ?? canvas;
    const { x, y, zoom } = current.view.viewport;
    const start = at ?? { x: (80 - x) / zoom, y: (115 - y) / zoom };
    return vacantPositionNear(current, { x: start.x + index * 36, y: start.y + index * 36 }, size);
  };
  const positionForNewSource = () => vacantPosition(sourcePosition.current);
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
  /** 不传位置时放在当前视野的左上方。 */
  const addFiles = async (files: File[], at?: Point) => {
    if (readOnly || busy || !files.length) return;
    const canvasId = canvas.id;
    setBusy(true);
    const failures: string[] = [];
    const added: string[] = [];
    for (const file of files) {
      try {
        if (file.size > 80 * 1024 * 1024) throw new Error('单份材料不能超过 80 MB。');
        const ext = file.name.split('.').at(-1)?.toLowerCase();
        // 粘贴的截图没有自己的文件名，浏览器一律叫 image.png。
        const title = file.name === 'image.png' ? '摘录图片' : file.name.replace(/\.[^.]+$/, '');
        const node = makeNode(
          'document',
          vacantPosition(at, added.length, ext === 'pdf' ? NODE_SIZES.L : NODE_SIZES.M),
          title,
        );
        if (file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext ?? '')) {
          const asset = await makeAsset(parseDataUrl(await imageFromFile(file)), file.name);
          await putAsset(asset);
          node.imageAssetId = asset.hash;
        } else if (ext === 'pdf') {
          const data = file.slice(0, file.size, 'application/pdf');
          const asset = await makeAsset(data, file.name);
          await putAsset(asset);
          const { pageCount } = await ensurePdfManifest(asset.hash, data);
          Object.assign(node, NODE_SIZES.L, { assetId: asset.hash, pageCount });
        } else if (['txt', 'md', 'markdown', 'json'].includes(ext ?? '')) {
          if (file.size > 5 * 1024 * 1024) throw new Error('文本材料不能超过 5 MB。');
          const text = decodeText(await file.arrayBuffer());
          if (ext === 'json') {
            let parsed;
            try {
              parsed = JSON.parse(text);
            } catch {
              throw new Error('不是有效的 JSON 文件，请检查内容是否完整。');
            }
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
        addNode(canvasId, node, false);
        added.push(node.id);
      } catch (e) {
        failures.push(`“${file.name}”未导入：${(e as Error).message}`);
      }
    }
    setBusy(false);
    if (added.length) {
      setDialog(null);
      setPage('canvas');
      store.interact({ revealNodeIds: added });
    }
    if (failures.length) showToast(failures.join('\n'));
  };
  captureHandler.current = async (input) => {
    const targetStore = store;
    if (targetStore.get().interaction.readOnly) return false;
    const item = validateCapture(input);
    if (item.syncToCanvas === false) {
      const controller = new AbortController();
      running.current.set(item.id, controller);
      try {
        await processDetachedCapture(item, { ...provider }, apiKey, controller.signal, (error) =>
          showToast(error.message),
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
    const preferred = { x: (leftInset + 75 - v.x) / v.zoom, y: (130 - v.y) / v.zoom };
    const node = makeNode(
      item.mode === 'image' ? 'document' : 'dialog',
      vacantPositionNear(active, preferred, NODE_SIZES.M),
      item.mode === 'image' ? '摘录窗口' : '新建对话',
    );
    const asset = await makeAsset(parseDataUrl(item.image), '');
    await putAsset(asset);
    if (targetStore !== store || targetStore.get().interaction.readOnly || !targetStore.getCanvas(canvasId))
      return false;
    node.captureId = item.id;
    if (item.mode === 'image') {
      node.imageAssetId = asset.hash;
      node.content = item.question.trim();
      node.documentFormat = 'text';
    }
    // 截图随时可能送达，不能打断正在看的位置。
    addNode(canvasId, node, false);
    if (item.mode !== 'image') store.draft(node.id, item.question, [asset.hash]);
    setPage('canvas');
    setFocusId(undefined);
    await flushNow();
    showToast('已添加图片');
    if (item.mode === 'ask') sendHandler.current(canvasId, node.id);
    return true;
  };
  useEffect(() => {
    // 密钥异步读取，读完前发送会误报未配置。
    if (readOnly || !keyLoaded) return;
    const owner = store;
    const workspaceId = owner.get().document.workspace.id;
    let working = false,
      disposed = false;
    const receive = async () => {
      if (working || disposed) return;
      working = true;
      try {
        while (!disposed) {
          let handled = false;
          for (const { key, item } of await pendingCaptures()) {
            // 切换工作区后，本界面的密钥不能再用于新工作区，剩余截图留给所属工作区。
            if (disposed || store !== owner) return;
            const target = item?.workspaceId;
            if (target && target !== workspaceId) {
              if (await hasWorkspace(target)) continue;
              showToast('截图所属的工作区已删除，未发送。');
            } else if (item && !(await captureHandler.current(item))) return;
            await acknowledgeCapture(key);
            handled = true;
          }
          if (!handled) break;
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
    void receive();
    return () => {
      disposed = true;
      off();
    };
  }, [readOnly, keyLoaded]);

  const pasteContent = (text: string, at: Point) => {
    sourcePosition.current = at;
    const firstLine = text.split('\n').find((line) => line.trim()) ?? '';
    addText([...firstLine.trim()].slice(0, 30).join(''), text, 'document', 'text');
    sourcePosition.current = undefined;
  };
  const addDialogFiles = (files: File[]) => addFiles(files, sourcePosition.current);
  return { openAdd, positionForNewSource, addText, addFiles, addDialogFiles, pasteContent };
}
