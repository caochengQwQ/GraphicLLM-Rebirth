import { useRef, useState } from 'react';
import { ChevronDown, LayoutGrid, RotateCcw, Trash2 } from 'lucide-react';
import type { CanvasMeta, WorkspaceMeta } from '../core/types';
import { FloatingMenu } from './FloatingMenu';

export function CanvasDirectory({
  workspace,
  canvases,
  disabled,
  onOpen,
  onDelete,
}: {
  workspace: WorkspaceMeta;
  canvases: Record<string, CanvasMeta>;
  disabled: boolean;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const openIds = new Set(workspace.openCanvasIds);
  const closedIds = Object.keys(canvases).filter((id) => !openIds.has(id));
  const group = (ids: readonly string[], closed: boolean) => (
    <div role="group" aria-label={closed ? 'Closed canvases' : 'Open canvases'} data-closed={closed}>
      {ids.map((id) => (
        <div className="canvas-directory-row" key={id}>
          <button
            role="menuitem"
            aria-current={id === workspace.activeCanvasId ? 'true' : undefined}
            onClick={() => {
              setOpen(false);
              onOpen(id);
            }}
          >
            {closed ? <RotateCcw size={16} /> : <LayoutGrid size={16} />}
            <span>{canvases[id]?.title}</span>
          </button>
          <button
            role="menuitem"
            className="icon-button danger-action"
            aria-label="删除"
            title="删除"
            disabled={disabled}
            onClick={() => {
              setOpen(false);
              onDelete(id);
            }}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
    </div>
  );
  return (
    <>
      <button
        ref={anchor}
        className="new-tab"
        aria-label="Canvas directory"
        title="画布"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronDown size={17} />
      </button>
      {open && (
        <FloatingMenu
          open
          close={() => setOpen(false)}
          anchor={anchor}
          label="画布"
          className="canvas-directory"
        >
          {group(workspace.openCanvasIds, false)}
          {closedIds.length > 0 && (
            <>
              <div className="menu-divider" role="separator" />
              {group(closedIds, true)}
            </>
          )}
        </FloatingMenu>
      )}
    </>
  );
}
