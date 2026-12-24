import { useState } from 'react';
import { flushSync } from 'react-dom';
import { FileCode, FileText, Image, LoaderCircle, Printer } from 'lucide-react';
import { type CanvasBackground } from '../services/canvasImage';
import { type ExportScope } from '../services/workspaceExport';
import { Dialog } from './Dialogs';

export type ExportFormat = 'gllm' | 'markdown' | 'pdf' | 'png';
const scopes: [ExportScope, string][] = [
  ['canvas', '当前画布'],
  ['selection', '选中节点'],
  ['workspace', '整个工作区'],
];
const formats = [
  { id: 'gllm', label: '工程文件 (.gllm)', Icon: FileText },
  { id: 'markdown', label: 'Markdown (.md)', Icon: FileCode },
  { id: 'pdf', label: '打印 / 导出 PDF', Icon: Printer },
  { id: 'png', label: '画布图像 (.png)', Icon: Image },
] as const;

export function ExportDialog({
  close,
  hasSelection,
  onExport,
}: {
  close: () => void;
  hasSelection: boolean;
  onExport: (scope: ExportScope, format: ExportFormat, background: CanvasBackground) => Promise<void>;
}) {
  const [scope, setScope] = useState<ExportScope>('canvas');
  const [format, setFormat] = useState<ExportFormat>('gllm');
  const [background, setBackground] = useState<CanvasBackground>('paper');
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState('');
  if (printing) return null;
  return (
    <Dialog
      title="导出"
      className="export-dialog"
      close={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <button onClick={close} disabled={busy}>
            取消
          </button>
          <button
            className="primary-button"
            disabled={busy || (scope === 'selection' && !hasSelection)}
            onClick={() => {
              setBusy(true);
              setError('');
              if (format === 'pdf') flushSync(() => setPrinting(true));
              void onExport(scope, format, background).then(close, (error: Error) => {
                setError(error.message);
                setPrinting(false);
                setBusy(false);
              });
            }}
          >
            {busy && <LoaderCircle className="spin" size={16} role="status" aria-label="处理中" />}
            导出
          </button>
        </>
      }
    >
      <div className="export-scopes" role="group" aria-label="导出">
        {scopes.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={scope === id}
            disabled={
              busy || (id === 'workspace' && format !== 'gllm') || (id === 'selection' && !hasSelection)
            }
            onClick={() => setScope(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="export-formats" role="group" aria-label="格式">
        {formats.map(({ id, label, Icon }) => (
          <button
            key={id}
            aria-pressed={format === id}
            disabled={busy}
            onClick={() => {
              setFormat(id);
              if (id !== 'gllm' && scope === 'workspace') setScope('canvas');
            }}
          >
            <Icon size={20} />
            {label}
          </button>
        ))}
      </div>
      {format === 'png' && (
        <div className="export-background" role="group" aria-label="背景">
          <button
            title="暖纸"
            aria-label="暖纸"
            data-background="paper"
            aria-pressed={background === 'paper'}
            disabled={busy}
            onClick={() => setBackground('paper')}
          />
          <button
            title="纯白"
            aria-label="纯白"
            data-background="white"
            aria-pressed={background === 'white'}
            disabled={busy}
            onClick={() => setBackground('white')}
          />
        </div>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
