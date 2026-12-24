import { useEffect, useRef, useState } from 'react';
import { Camera, ClipboardPaste, Crop, ImagePlus, Pencil, Send, X } from 'lucide-react';
import {
  captureOverlay,
  cropImage,
  imageFromFile,
  screenImage,
  submitCapture,
  openMainWindow,
  readCaptureResult,
  recentCaptureResults,
  uid,
} from '../services/capture';
import { isNativeApp, nativeCapture } from '../services/native';
import type { Point, Rect } from '../core/types';
import { bounds } from '../core/geometry';
import { captureWorkspaceId, readWorkspaceRecords } from '../services/persistence';
import type { CaptureResult } from '../core/types';
import { Markdown } from './Markdown';
import { TooltipButton } from './TooltipButton';

export function CaptureWindow() {
  const [image, setImage] = useState<string>(),
    [region, setRegion] = useState<Rect>(),
    [question, setQuestion] = useState('');
  const [receiptMode, setReceiptMode] = useState<'image' | 'question' | 'ask'>('image');
  const [syncToCanvas, setSyncToCanvas] = useState(false);
  const [receiptSync, setReceiptSync] = useState(false);
  const [receiptId, setReceiptId] = useState<string>(),
    [receipt, setReceipt] = useState<CaptureResult>();
  const [receiptWorkspaceId, setReceiptWorkspaceId] = useState<string>();
  const [receiptImage, setReceiptImage] = useState<string>();
  const [recent, setRecent] = useState<CaptureResult[]>([]);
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
      setMessage('');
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
        const workspace =
          receiptSync && receiptWorkspaceId ? await readWorkspaceRecords(receiptWorkspaceId) : undefined;
        const node = workspace?.nodes.find((item) => item.captureId === receiptId);
        const turn = node?.turns.at(-1);
        const draft = workspace?.drafts.find((item) => item.nodeId === node?.id);
        const result = receiptSync
          ? node && (turn || receiptMode !== 'ask')
            ? {
                id: receiptId,
                question: turn?.question ?? draft?.text ?? node.content,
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
  }, [receiptId, receiptMode, receiptSync, receiptWorkspaceId]);
  useEffect(() => {
    if (overlay) return;
    let active = true;
    // 读不出旧摘录时仍可继续截取。
    void recentCaptureResults().then(
      (results) => {
        if (active) setRecent(results);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [overlay, receiptId]);
  const edit = (result: CaptureResult, picture?: string) => {
    setImage(picture);
    setQuestion(result.question);
    setRegion(undefined);
    setReceiptId(undefined);
    setReceipt(undefined);
  };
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
      const workspaceId = captureWorkspaceId();
      const cropped = await selectedImage();
      await submitCapture({ id, image: cropped, mode, question, syncToCanvas, workspaceId });
      setReceiptWorkspaceId(workspaceId);
      setReceiptImage(cropped);
      setReceiptMode(mode);
      setReceiptSync(syncToCanvas);
      setReceiptId(id);
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setReceipt(undefined);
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
    } catch (error) {
      setMessage((error as Error).message);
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
        <strong>摘录窗口</strong>
        {overlay && (
          <button
            className="icon-button"
            aria-label="取消"
            onClick={() => void window.graphicllmDesktop?.cancelCapture()}
          >
            <X size={20} />
          </button>
        )}
        {!overlay && (
          <button className="secondary-button" onClick={() => void openMainWindow()}>
            画布
          </button>
        )}
      </header>
      {!overlay && (
        <label className="capture-sync-option">
          <input
            type="checkbox"
            role="switch"
            aria-label="同步到画布"
            checked={syncToCanvas}
            onChange={(event) => setSyncToCanvas(event.target.checked)}
          />
          当前画布
        </label>
      )}
      {!overlay && (
        <div className="capture-buttons">
          {!isNativeApp() && (
            <TooltipButton
              className="icon-button"
              tooltip="截取屏幕"
              placement="bottom"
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
            </TooltipButton>
          )}
          <TooltipButton
            className="icon-button"
            tooltip="粘贴内容"
            placement="bottom"
            onClick={() => void pasteImage()}
          >
            <ClipboardPaste size={17} />
          </TooltipButton>
          <TooltipButton
            className="icon-button"
            tooltip="选择图片"
            placement="bottom"
            onClick={() => picker.current?.click()}
          >
            <ImagePlus size={17} />
          </TooltipButton>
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
            <img ref={preview} src={image} alt="摘录预览" draggable={false} />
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
          <div className="capture-empty" aria-hidden="true">
            <Crop size={24} />
          </div>
        )}
      </section>
      {overlay ? (
        <footer>
          <span>Esc 取消</span>
          <button
            className="primary-button"
            disabled={!region || region.width < 0.003 || region.height < 0.003}
            onClick={async () => {
              if (image) await window.graphicllmDesktop?.finishCapture(await selectedImage());
            }}
          >
            保存
          </button>
        </footer>
      ) : (
        <>
          {region && (
            <button className="ghost-button capture-reset" onClick={() => setRegion(undefined)}>
              取消
            </button>
          )}
          <textarea
            className="capture-question"
            aria-label="输入问题…"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="输入问题…"
            rows={3}
          />
          <footer>
            <button className="secondary-button" disabled={!image || busy} onClick={() => void send('image')}>
              保存
            </button>
            <button
              className="secondary-button"
              disabled={!image || busy}
              onClick={() => void send('question')}
            >
              新建对话
            </button>
            <button
              className="primary-button"
              disabled={!image || !question.trim() || busy}
              onClick={() => void send('ask')}
            >
              <Send size={16} />
              发送
            </button>
          </footer>
        </>
      )}
      {receipt && (
        <CaptureReceipt
          label="摘录窗口"
          result={receipt}
          image={receiptImage}
          onEdit={() => edit(receipt, receiptImage)}
        />
      )}
      {recent
        .filter(({ id }) => id !== receiptId)
        .map((result) => (
          <CaptureReceipt
            key={result.id}
            result={result}
            image={result.image}
            onEdit={() => edit(result, result.image)}
          />
        ))}
      {message && (
        <p className="capture-message" role="status">
          {message}
        </p>
      )}
    </main>
  );
}

function CaptureReceipt({
  label,
  result,
  image,
  onEdit,
}: {
  label?: string;
  result: CaptureResult;
  image?: string;
  onEdit: () => void;
}) {
  return (
    <section className="capture-receipt prose" aria-label={label}>
      {result.question && <strong>{result.question}</strong>}
      {image && <img className="markdown-image" src={image} alt="摘录图片" />}
      {result.answer && <Markdown>{result.answer}</Markdown>}
      {result.error && (
        <p className="inline-error" role="alert">
          {result.error}
        </p>
      )}
      <TooltipButton
        className="icon-button"
        tooltip="重新编辑"
        disabled={result.status === 'streaming'}
        onClick={onEdit}
      >
        <Pencil size={16} />
      </TooltipButton>
    </section>
  );
}
