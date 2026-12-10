import { useRef, type CSSProperties, type RefObject } from 'react';
import {
  ChevronDown,
  Eraser,
  Fingerprint,
  Hand,
  MoreHorizontal,
  MousePointer2,
  Palette,
  PenLine,
  Redo2,
  Scan,
  Undo2,
} from 'lucide-react';
import { executeHistoryCommand, store } from '../../core/store';
import { INK_COLORS } from '../../core/inkColors';
import { FloatingMenu } from '../FloatingMenu';
import { SelectionOptions } from '../SelectionOptions';
import { TooltipButton } from '../TooltipButton';
import type { DockingView } from './useDockingView';
import type { InkGestures } from './useInkGestures';
import type { CanvasTool } from './usePointerRouter';
import type { CanvasSelection } from './useSelection';

export function CanvasToolbar({
  view,
  toolbar,
  menuAnchor,
  tool,
  setTool,
  fingerInk,
  setFingerInk,
  palette,
  setPalette,
  ink,
  selection,
}: {
  view: DockingView;
  toolbar: RefObject<HTMLDivElement | null>;
  menuAnchor: RefObject<HTMLButtonElement | null>;
  tool: CanvasTool;
  setTool: (tool: CanvasTool) => void;
  fingerInk: boolean;
  setFingerInk: (value: boolean) => void;
  palette: boolean;
  setPalette: (value: boolean) => void;
  ink: InkGestures;
  selection: CanvasSelection;
}) {
  const shapeAnchor = useRef<HTMLButtonElement>(null);
  const paletteAnchor = useRef<HTMLButtonElement>(null);
  const { readOnly, contextMenu } = store.get().interaction;
  return (
    <div
      ref={toolbar}
      className="canvas-toolbar"
      data-controls
      style={{
        left: view.centerX,
        top: view.dock.insets.top + 24,
        maxWidth: view.size.width - view.dock.insets.left - view.dock.insets.right - 16,
      }}
    >
      <TooltipButton
        ref={menuAnchor}
        tooltip="画布"
        placement="bottom"
        aria-expanded={!!contextMenu}
        aria-label="Canvas menu"
        onClick={() => {
          const box = menuAnchor.current?.getBoundingClientRect();
          if (!box) return;
          const frame = view.root.current!.getBoundingClientRect();
          store.interact({
            contextMenu: contextMenu
              ? undefined
              : {
                  screen: { x: box.left, y: box.bottom },
                  world: view.toWorld({
                    x: frame.left + view.dock.insets.left + 70,
                    y: frame.top + view.dock.insets.top + 120,
                  }),
                },
          });
        }}
      >
        <MoreHorizontal size={18} />
      </TooltipButton>
      <TooltipButton
        tooltip="Select (V)"
        placement="bottom"
        aria-label="Select"
        aria-pressed={tool === 'select'}
        onClick={() => setTool('select')}
      >
        <MousePointer2 size={18} />
      </TooltipButton>
      <TooltipButton
        ref={shapeAnchor}
        tooltip="Selection shape"
        placement="bottom"
        aria-expanded={selection.menuOpen}
        onClick={() => selection.setMenuOpen(!selection.menuOpen)}
      >
        <ChevronDown size={13} />
      </TooltipButton>
      {selection.menuOpen && (
        <FloatingMenu
          open
          close={() => selection.setMenuOpen(false)}
          anchor={shapeAnchor}
          className="shape-menu"
          label="Selection shape"
        >
          <SelectionOptions
            lasso={selection.lasso}
            onChange={(value) => {
              selection.changeLasso(value);
              setTool('select');
            }}
          />
        </FloatingMenu>
      )}
      <TooltipButton
        tooltip="Pan (H / Space)"
        placement="bottom"
        aria-label="Pan"
        aria-pressed={tool === 'hand'}
        onClick={() => setTool('hand')}
      >
        <Hand size={18} />
      </TooltipButton>
      <span className="tool-divider" aria-hidden="true" />
      <TooltipButton
        tooltip="Pen (P)"
        placement="bottom"
        aria-label="Pen"
        disabled={readOnly}
        aria-pressed={tool === 'pen'}
        onClick={() => setTool('pen')}
      >
        <PenLine size={18} />
      </TooltipButton>
      {(tool === 'pen' || tool === 'eraser') && (
        <TooltipButton
          className="touch-only"
          tooltip="Draw with touch"
          placement="bottom"
          aria-pressed={fingerInk}
          onClick={() => setFingerInk(!fingerInk)}
        >
          <Fingerprint size={18} />
        </TooltipButton>
      )}
      <TooltipButton
        tooltip="Eraser (E)"
        placement="bottom"
        aria-label="Eraser"
        disabled={readOnly}
        aria-pressed={tool === 'eraser'}
        onClick={() => setTool('eraser')}
      >
        <Eraser size={18} />
      </TooltipButton>
      <TooltipButton
        ref={paletteAnchor}
        tooltip="Pen options"
        placement="bottom"
        disabled={readOnly}
        aria-expanded={palette}
        onClick={() => setPalette(!palette)}
      >
        <Palette size={18} />
      </TooltipButton>
      <FloatingMenu
        open={palette}
        close={() => setPalette(false)}
        anchor={paletteAnchor}
        label="Pen options"
        className="pen-palette"
      >
        <div className="palette-tools">
          <button
            onClick={() => {
              setTool('pen');
              setPalette(false);
            }}
            aria-label="Pen"
          >
            <PenLine size={16} />
          </button>
          <button
            onClick={() => {
              setTool('eraser');
              setPalette(false);
            }}
            aria-label="Eraser"
          >
            <Eraser size={16} />
          </button>
        </div>
        <div className="palette-colors">
          {INK_COLORS.map((color, index) => (
            <button
              key={color}
              aria-label={`Ink color ${color}`}
              aria-pressed={color === ink.color}
              style={{ '--ink-color': `var(--ink-${index + 1})` } as CSSProperties}
              onClick={() => ink.setColor(color)}
            />
          ))}
        </div>
        <div className="palette-widths">
          {[2, 3, 6, 10].map((width) => (
            <button key={width} aria-pressed={ink.width === width} onClick={() => ink.setWidth(width)}>
              {width} px
            </button>
          ))}
        </div>
      </FloatingMenu>
      {tool === 'pen' && (
        <TooltipButton
          tooltip="Recognize gestures"
          placement="bottom"
          aria-pressed={ink.recognize}
          onClick={() => ink.setRecognize(!ink.recognize)}
        >
          <Scan size={15} />
        </TooltipButton>
      )}
      <span className="tool-divider" aria-hidden="true" />
      <TooltipButton
        tooltip="撤销"
        placement="bottom"
        disabled={!store.canUndo()}
        onClick={() => executeHistoryCommand('undo')}
      >
        <Undo2 size={17} />
      </TooltipButton>
      <TooltipButton
        tooltip="Redo"
        placement="bottom"
        disabled={!store.canRedo()}
        onClick={() => executeHistoryCommand('redo')}
      >
        <Redo2 size={17} />
      </TooltipButton>
    </div>
  );
}
