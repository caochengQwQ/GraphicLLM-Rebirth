import { ClipboardPaste, FileText, LayoutTemplate, MessageSquare, type LucideIcon } from 'lucide-react';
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
}: {
  view: DockingView;
  anchor: RefObject<HTMLButtonElement | null>;
  clipboard: CanvasClipboard;
  onNewQuestion: (at: Point) => void;
  onAdd: (at: Point) => void;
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
      label="画布"
      className="canvas-context-menu"
    >
      {!readOnly && item(MessageSquare, '新建对话', () => onNewQuestion(world))}
      {item(FileText, '导入文档', () => onAdd(world), readOnly)}
      {item(
        ClipboardPaste,
        '粘贴内容',
        () => {
          const payload = clipboardState.get();
          if (payload) void clipboard.applyPaste(payload, world);
        },
        readOnly || !clipboardState.get(),
      )}
      {item(LayoutTemplate, '自动布局', () => store.canvas(view.canvas.id, autoLayout), readOnly)}
    </FloatingMenu>
  );
}
