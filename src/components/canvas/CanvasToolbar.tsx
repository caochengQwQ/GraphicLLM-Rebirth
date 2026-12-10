import { useRef, type RefObject } from 'react';
import {
  ChevronDown,
  Eraser,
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
import { FloatingMenu } from '../FloatingMenu';
import { SelectionOptions } from '../SelectionOptions';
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
      style={{ left: view.centerX, top: view.dock.insets.top + 21 }}
    >
      <button
        ref={menuAnchor}
        aria-expanded={!!contextMenu}
        aria-label="画布菜单"
        title="画布菜单（也可在空白处右键或长按）"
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
      </button>
      <button
        title="选择 (V)"
        aria-label="选择"
        className={tool === 'select' ? 'active' : ''}
        onClick={() => setTool('select')}
      >
        <MousePointer2 size={18} />
        <span>选择</span>
      </button>
      <button
        ref={shapeAnchor}
        aria-expanded={selection.menuOpen}
        className="shape-menu-button"
        aria-label="选择方式"
        onClick={() => selection.setMenuOpen(!selection.menuOpen)}
      >
        <ChevronDown size={13} />
      </button>
      {selection.menuOpen && (
        <FloatingMenu
          open
          close={() => selection.setMenuOpen(false)}
          anchor={shapeAnchor}
          className="shape-menu"
          label="选择方式菜单"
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
      <button
        title="平移 (H / 按住空格)"
        aria-label="平移"
        className={tool === 'hand' ? 'active' : ''}
        onClick={() => setTool('hand')}
      >
        <Hand size={18} />
      </button>
      <span className="tool-divider" />
      <button
        title="手写 (P)"
        aria-label="手写"
        disabled={readOnly}
        className={tool === 'pen' ? 'active' : ''}
        onClick={() => setTool('pen')}
      >
        <PenLine size={18} />
        <span>手写</span>
      </button>
      {(tool === 'pen' || tool === 'eraser') && (
        <button
          className={`touch-only ${fingerInk ? 'active' : ''}`}
          aria-label="手指书写"
          aria-pressed={fingerInk}
          onClick={() => setFingerInk(!fingerInk)}
        >
          手指
        </button>
      )}
      <button
        title="橡皮擦 · 整笔擦除 (E)"
        aria-label="橡皮擦"
        disabled={readOnly}
        className={tool === 'eraser' ? 'active' : ''}
        onClick={() => setTool('eraser')}
      >
        <Eraser size={18} />
      </button>
      <button
        ref={paletteAnchor}
        title="画笔选项"
        aria-label="画笔选项"
        disabled={readOnly}
        aria-expanded={palette}
        onClick={() => setPalette(!palette)}
      >
        <Palette size={18} />
      </button>
      <FloatingMenu
        open={palette}
        close={() => setPalette(false)}
        anchor={paletteAnchor}
        label="画笔选项"
        className="pen-palette"
      >
        <div className="palette-tools">
          <button
            onClick={() => {
              setTool('pen');
              setPalette(false);
            }}
          >
            画笔
          </button>
          <button
            onClick={() => {
              setTool('eraser');
              setPalette(false);
            }}
          >
            橡皮擦
          </button>
        </div>
        <div className="palette-colors">
          {['#1C1F22', '#0F766E', '#DC2626', '#2563EB', '#D97706', '#7C3AED'].map((color) => (
            <button
              key={color}
              aria-label={`笔色 ${color}`}
              aria-pressed={color === ink.color}
              style={{ background: color }}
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
        <button
          className={`gesture-toggle ${ink.recognize ? 'active' : ''}`}
          aria-pressed={ink.recognize}
          onClick={() => ink.setRecognize(!ink.recognize)}
        >
          <Scan size={15} />
          识别手势
        </button>
      )}
      <span className="tool-divider" />
      <button
        title="撤销 (⌘Z)"
        aria-label="撤销"
        disabled={!store.canUndo()}
        onClick={() => executeHistoryCommand('undo')}
      >
        <Undo2 size={17} />
      </button>
      <button
        title="重做 (⇧⌘Z)"
        aria-label="重做"
        disabled={!store.canRedo()}
        onClick={() => executeHistoryCommand('redo')}
      >
        <Redo2 size={17} />
      </button>
    </div>
  );
}
