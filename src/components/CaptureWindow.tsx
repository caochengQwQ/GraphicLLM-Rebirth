import { useEffect, useRef, useState } from 'react';
import { Camera, ClipboardPaste, Crop, ImagePlus, Send, X } from 'lucide-react';
import {
  captureOverlay,
  cropImage,
  imageFromFile,
  screenImage,
  submitCapture,
  openMainWindow,
  readCaptureResult,
  uid,
} from '../services/capture';
import { isNativeApp, nativeCapture } from '../services/native';
import type { Point, Rect } from '../core/types';
import { bounds } from '../core/geometry';
import { readSavedWorkspace } from '../services/persistence';
import type { CaptureResult } from '../core/types';
import { Markdown } from './Markdown';

export function CaptureWindow() {
  const [image, setImage] = useState<string>(),
    [region, setRegion] = useState<Rect>(),
    [question, setQuestion] = useState('');
  const [receiptMode, setReceiptMode] = useState<'image' | 'question' | 'ask'>('image');
  const [syncToCanvas, setSyncToCanvas] = useState(false);
  const [receiptSync, setReceiptSync] = useState(false);
  const [receiptId, setReceiptId] = useState<string>(),
    [receipt, setReceipt] = useState<CaptureResult>();
  const [receiptImage, setReceiptImage] = useState<string>();
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null),
    preview = useRef<HTMLImageElement>(null),
    start = useRef<Point | undefined>(undefined);
  const overlay = captureOverlay();
  const receive = async (file?: File) => {
    if (!file) return;
    try {
      setImage(await imageFromFile(file));
      setRegion(undefined);
      setMessage('拖动框选需要的区域，未框选时使用整张图片。');
    } catch (error) {
      setMessage((error as Error).message);
    }
  };
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find((file) => file.type.startsWith('image/'));
      if (file) {
        event.preventDefault();
        void receive(file);
      }
    };
    window.addEventListener('paste', paste);
    const offImage = window.graphicllmDesktop?.onCaptureImage((value) => {
      setImage(value);
      setRegion(undefined);
    });
    if (overlay) void window.graphicllmDesktop?.overlayImage().then((value) => setImage(value));
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (overlay) void window.graphicllmDesktop?.cancelCapture();
        else setRegion(undefined);
      }
    };
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('paste', paste);
      window.removeEventListener('keydown', escape);
      offImage?.();
    };
  }, []);
  useEffect(() => {
    if (!receiptId) return;
    let disposed = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      let finished = false;
      try {
        const workspace = receiptSync ? await readSavedWorkspace() : undefined;
        const node = workspace?.nodes.find((item) => item.captureId === receiptId);
        const turn = node?.turns.at(-1);
        const draft = workspace?.drafts.find((item) => item.nodeId === node?.id);
        const result = receiptSync
          ? node && (turn || receiptMode !== 'ask')
            ? {
                id: receiptId,
                question: turn?.question ?? draft?.text ?? '',
                answer: turn?.answer ?? '',
                status: turn?.status ?? ('answered' as const),
                error: turn?.error,
              }
            : undefined
          : await readCaptureResult(receiptId);
        if (!disposed && result) {
          setReceipt(result);
          finished = result.status !== 'streaming';
        }
      } finally {
        if (!disposed && !finished)
          timer = setTimeout(() => {
            void refresh().catch(() => {});
          }, 700);
      }
    };
    void refresh().catch(() => {});
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [receiptId, receiptMode, receiptSync]);
  const point = (event: { clientX: number; clientY: number }) => {
    const rect = preview.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.x) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.y) / rect.height)),
    };
  };
  const selectedImage = () =>
    region && region.width > 0.003 && region.height > 0.003
      ? cropImage(image!, region)
      : Promise.resolve(image!);
  const send = async (mode: 'image' | 'question' | 'ask') => {
    if (!image || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const id = uid();
      const cropped = await selectedImage();
      await submitCapture({ id, image: cropped, mode, question, syncToCanvas });
      setReceiptImage(cropped);
      setReceiptMode(mode);
      setReceiptSync(syncToCanvas);
      setReceiptId(id);
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setReceipt(undefined);
      setMessage(
        syncToCanvas ? '已发送到主窗口，画布会自动接收。' : '内容留在摘录助手中，当前画布不会添加节点。',
      );
      setImage(undefined);
      setRegion(undefined);
      setQuestion('');
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const pasteImage = async () => {
    try {
      if (isNativeApp()) {
        setImage(await nativeCapture.paste());
        setRegion(undefined);
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((type) => type.startsWith('image/'));
        if (type) {
          await receive(new File([await item.getType(type)], 'Clipboard.png', { type }));
          return;
        }
      }
      setMessage('剪贴板里没有图片。可以直接粘贴或拖入截图。');
    } catch {
      setMessage('请使用系统粘贴操作，或拖入／选择一张截图。');
    }
  };
  return (
    <main
      className={`capture-window ${overlay ? 'capture-overlay' : ''}`}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        void receive(event.dataTransfer.files[0]);
      }}
    >
      <header>
        <div>
          <strong>摘录助手</strong>
          <small>框选内容，独立提问</small>
        </div>
        {overlay && (
          <button aria-label="取消截图" onClick={() => void window.graphicllmDesktop?.cancelCapture()}>
            <X size={20} />
          </button>
        )}
        {!overlay && (
          <button aria-label="打开主画布" onClick={() => void openMainWindow()}>
            打开画布
          </button>
        )}
      </header>
      {!overlay && (
        <label className="capture-sync-option">
          <input
            type="checkbox"
            role="switch"
            aria-label="同步到当前画布"
            checked={syncToCanvas}
            onChange={(event) => setSyncToCanvas(event.target.checked)}
          />
          <span>
            同步到当前画布
            <small>{syncToCanvas ? '之后提交的摘录会添加到画布' : '关闭时仅在此窗口保留和提问'}</small>
          </span>
        </label>
      )}
      {!overlay && (
        <div className="capture-buttons">
          {!isNativeApp() && (
            <button
              onClick={async () => {
                try {
                  const value = await screenImage();
                  if (value) {
                    setImage(value);
                    setRegion(undefined);
                  }
                } catch (error) {
                  setMessage((error as Error).message);
                }
              }}
            >
              <Camera size={17} />
              截取屏幕
            </button>
          )}
          <button onClick={() => void pasteImage()}>
            <ClipboardPaste size={17} />
            粘贴图片
          </button>
          <button onClick={() => picker.current?.click()}>
            <ImagePlus size={17} />
            选择图片
          </button>
        </div>
      )}
      <input
        hidden
        ref={picker}
        type="file"
        accept="image/*"
        onChange={(event) => {
          void receive(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <section className="capture-stage">
        {image ? (
          <div
            className="capture-image-box"
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              start.current = point(event);
              setRegion(undefined);
            }}
            onPointerMove={(event) => {
              if (start.current) setRegion(bounds([start.current, point(event)]));
            }}
            onPointerUp={() => {
              start.current = undefined;
            }}
            onPointerCancel={() => {
              start.current = undefined;
              setRegion(undefined);
            }}
          >
            <img ref={preview} src={image} alt="待框选的截图" draggable={false} />
            {region && (
              <div
                className="capture-region"
                style={{
                  left: `${region.x * 100}%`,
                  top: `${region.y * 100}%`,
                  width: `${region.width * 100}%`,
                  height: `${region.height * 100}%`,
                }}
              />
            )}
          </div>
        ) : (
          <div className="capture-empty">
            <Crop size={34} />
            <h2>把内容带到这里</h2>
            <p>
              {isNativeApp()
                ? '系统截图后拷贝并粘贴到这里，也可以拖入图片。将这个窗口与阅读 App 并排使用。'
                : '截取屏幕、粘贴图片，或拖入截图。'}
              <br />
              {syncToCanvas ? '主画布会收到你提交的内容。' : '默认独立使用，可开启同步后将内容加入画布。'}
            </p>
          </div>
        )}
      </section>
      {overlay ? (
        <footer>
          <span>拖动框选 · Esc 取消</span>
          <button
            className="primary-button"
            disabled={!region || region.width < 0.003 || region.height < 0.003}
            onClick={async () => {
              if (image) await window.graphicllmDesktop?.finishCapture(await selectedImage());
            }}
          >
            使用选区
          </button>
        </footer>
      ) : (
        <>
          {image && (
            <button className="capture-reset" onClick={() => setRegion(undefined)}>
              取消框选，使用整张
            </button>
          )}
          <label className="capture-question">
            关于这张图的问题
            <textarea
              aria-label="摘录问题"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="例如：解释选中的公式…"
              rows={3}
            />
          </label>
          <footer>
            <button disabled={!image || busy} onClick={() => void send('image')}>
              {syncToCanvas ? '添加图片节点' : '保留摘录'}
            </button>
            <button disabled={!image || busy} onClick={() => void send('question')}>
              {syncToCanvas ? '新建问题' : '准备问题'}
            </button>
            <button
              className="primary-button"
              disabled={!image || !question.trim() || busy}
              onClick={() => void send('ask')}
            >
              <Send size={16} />
              提问
            </button>
          </footer>
        </>
      )}
      {receipt && (
        <section className="capture-receipt prose" aria-label="摘录回答">
          {receipt.question && <strong>{receipt.question}</strong>}
          {receiptImage && <img className="markdown-image" src={receiptImage} alt="已保留的摘录" />}
          {receipt.answer && <Markdown>{receipt.answer}</Markdown>}
          {receipt.error && <p>{receipt.error}</p>}
          <button
            className="secondary-button"
            disabled={receipt.status === 'streaming'}
            onClick={() => {
              setImage(receiptImage);
              setQuestion(receipt.question);
              setRegion(undefined);
              setReceiptId(undefined);
              setReceipt(undefined);
            }}
          >
            继续编辑摘录
          </button>
        </section>
      )}
      {message && (
        <p className="capture-message" role="status">
          {message}
        </p>
      )}
    </main>
  );
}
