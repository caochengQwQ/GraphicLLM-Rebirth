import {
  ClipboardPaste,
  Download,
  FileText,
  LayoutTemplate,
  MessageSquare,
  Plus,
  type LucideIcon,
} from 'lucide-react';
import type { RefObject } from 'react';
import { autoLayout } from '../../core/graph';
import { store } from '../../core/store';
import type { Point } from '../../core/types';
import { clipboardState } from '../../services/nodeClipboard';
import { FloatingMenu } from '../FloatingMenu';
import type { CanvasClipboard } from './useCanvasClipboard';
import type { DockingView } from './useDockingView';

export function CanvasMenu({
  view,
  anchor,
  clipboard,
  onNewQuestion,
  onAdd,
  onNewCanvas,
  onFiles,
}: {
  view: DockingView;
  anchor: RefObject<HTMLButtonElement | null>;
  clipboard: CanvasClipboard;
  onNewQuestion: (at: Point) => void;
  onAdd: (at: Point) => void;
  onNewCanvas: () => void;
  onFiles: () => void;
}) {
  const { contextMenu, readOnly } = store.get().interaction;
  if (!contextMenu) return null;
  const { world, screen } = contextMenu;
  const close = () => store.interact({ contextMenu: undefined });
  const item = (Icon: LucideIcon, label: string, action: () => void, disabled = false) => (
    <button
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        action();
        close();
      }}
    >
      <Icon size={16} />
      {label}
    </button>
  );
  return (
    <FloatingMenu
      open
      close={close}
      anchor={anchor}
      point={screen}
      label="画布右键菜单"
      className="canvas-context-menu"
    >
      {!readOnly && item(MessageSquare, '新建对话', () => onNewQuestion(world))}
      {item(FileText, '导入文档', () => onAdd(world), readOnly)}
      {item(LayoutTemplate, '自动布局', () => store.canvas(view.canvas.id, autoLayout), readOnly)}
      <hr />
      {item(
        ClipboardPaste,
        '粘贴内容',
        () => {
          const payload = clipboardState.get();
          if (payload) void clipboard.applyPaste(payload, world);
        },
        readOnly || !clipboardState.get(),
      )}
      {item(Plus, '新建空白画布', onNewCanvas, readOnly)}
      {item(Download, '保存与导出', onFiles)}
      <hr />
      <label className="reference-opacity" data-controls>
        <span>
          引用高亮透明度 <output>{Math.round((1 - view.canvas.view.referenceOpacity) * 100)}%</output>
        </span>
        <input
          type="range"
          disabled={readOnly}
          aria-label="引用高亮透明度"
          min="0"
          max="100"
          value={Math.round((1 - view.canvas.view.referenceOpacity) * 100)}
          onChange={(event) =>
            store.view(view.canvas.id, (view) => ({
              ...view,
              referenceOpacity: 1 - Number(event.target.value) / 100,
            }))
          }
        />
      </label>
    </FloatingMenu>
  );
}
