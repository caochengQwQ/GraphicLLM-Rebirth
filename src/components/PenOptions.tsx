import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { PenLine, ChevronDown, Check } from 'lucide-react';
import { INK_COLORS } from '../core/inkColors';
import { FloatingMenu } from './FloatingMenu';
import { TooltipButton } from './TooltipButton';
import './penOptions.css';

const presets: { label: string; color: (typeof INK_COLORS)[number]; width: number }[] = [
  { label: '细记', color: INK_COLORS[0], width: 2 },
  { label: '书写', color: INK_COLORS[0], width: 3 },
  { label: '批注', color: INK_COLORS[2], width: 3 },
  { label: '重点', color: INK_COLORS[3], width: 6 },
];
const minWidth = 0.5;
const maxWidth = 12;
const preference = 'graphicllm:pen-settings';
const defaults = { presets, active: 1, hold: true, recognize: false };
function readSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(preference) ?? 'null') as typeof defaults;
    if (
      Number.isInteger(saved?.active) &&
      presets[saved.active] &&
      saved.presets.length === presets.length &&
      saved.presets.every(
        (p) =>
          INK_COLORS.includes(p.color) &&
          Number.isFinite(p.width) &&
          p.width >= minWidth &&
          p.width <= maxWidth,
      )
    ) {
      return {
        ...defaults,
        active: saved.active,
        hold: saved.hold !== false,
        recognize: saved.recognize === true,
        presets: presets.map((p, i) => ({
          ...p,
          width: saved.presets[i].width,
          color: saved.presets[i].color,
        })),
      };
    }
  } catch {
    /* 无法访问本地设置时使用默认值。 */
  }
  return defaults;
}
export function usePenSettings() {
  const [settings, set] = useState(readSettings);
  useEffect(() => {
    try {
      localStorage.setItem(preference, JSON.stringify(settings));
    } catch {
      /* 仅本次有效。 */
    }
  }, [settings]);
  return {
    ...settings,
    ...settings.presets[settings.active],
    change: (patch: Partial<typeof settings>) => set((old) => ({ ...old, ...patch })),
    customize: (patch: Partial<(typeof presets)[number]>) =>
      set((old) => ({
        ...old,
        presets: old.presets.map((p, i) => (i === old.active ? { ...p, ...patch } : p)),
      })),
  };
}
export type PenSettings = ReturnType<typeof usePenSettings>;
export function PenOptions({
  pen,
  active,
  disabled,
  toggle,
  choose,
  open,
  setOpen,
  canvas = false,
}: {
  pen: PenSettings;
  active: boolean;
  disabled: boolean;
  toggle: () => void;
  choose: () => void;
  open: boolean;
  setOpen: (v: boolean) => void;
  canvas?: boolean;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const select = () => {
    if (!active) choose();
  };
  return (
    <>
      <TooltipButton
        className="pen-main"
        tooltip="画笔 (P)"
        placement="bottom"
        aria-label="画笔"
        aria-pressed={active}
        disabled={disabled}
        onClick={toggle}
      >
        <PenLine size={17} />
        <span style={{ background: pen.color }} />
      </TooltipButton>
      <TooltipButton
        ref={anchor}
        className="pen-expand"
        tooltip="画笔设置"
        placement="bottom"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronDown size={15} />
      </TooltipButton>
      <FloatingMenu
        open={open && !disabled}
        close={() => setOpen(false)}
        anchor={anchor}
        placement="bottom"
        className="pen-palette"
        label="画笔设置"
      >
        <div className="pen-section-title">
          <strong>画笔预设</strong>
          <button onClick={() => pen.customize(presets[pen.active])}>重置当前笔</button>
        </div>
        <div className="pen-presets">
          {pen.presets.map((p, i) => (
            <button
              key={p.label}
              aria-pressed={i === pen.active}
              onClick={() => {
                pen.change({ active: i });
                select();
              }}
            >
              <svg width="45" height="21" viewBox="0 0 48 24" aria-hidden="true">
                <path
                  d="M5 17 Q 18 2 23 12 T43 6"
                  fill="none"
                  strokeLinecap="round"
                  stroke={p.color}
                  strokeWidth={p.width}
                />
              </svg>
              {p.label}
            </button>
          ))}
        </div>
        <div className="palette-colors">
          {INK_COLORS.map((color) => (
            <button
              key={color}
              aria-label={`墨水颜色 ${color}`}
              aria-pressed={pen.color === color}
              style={{ '--ink-color': color } as CSSProperties}
              onClick={() => {
                pen.customize({ color });
                select();
              }}
            >
              {pen.color === color && <Check size={17} />}
            </button>
          ))}
        </div>
        <label className="pen-width">
          <span>粗细</span>
          <svg width="100%" height="20" aria-hidden="true">
            <line
              x1="6%"
              x2="94%"
              y1="10"
              y2="10"
              strokeLinecap="round"
              stroke={pen.color}
              strokeWidth={pen.width}
            />
          </svg>
          <output>{pen.width.toFixed(2)} px</output>
          <input
            type="range"
            aria-label="笔迹粗细"
            aria-valuetext={pen.width.toFixed(2) + ' px'}
            min={minWidth}
            max={maxWidth}
            step="any"
            value={pen.width}
            style={{ accentColor: pen.color }}
            onChange={(event) => {
              pen.customize({ width: event.currentTarget.valueAsNumber });
              select();
            }}
          />
        </label>
        <div className="menu-divider" />
        <button
          className="pen-switch"
          role="switch"
          aria-label="停笔圈选并引出"
          aria-checked={pen.hold}
          onClick={() => {
            if (!pen.hold) select();
            pen.change({ hold: !pen.hold });
          }}
        >
          <span>
            停笔圈选并引出<small>画圈后停一下，不抬笔直接拖出箭头</small>
          </span>
          <i />
        </button>
        {canvas && (
          <button
            className="pen-switch"
            role="switch"
            aria-checked={pen.recognize}
            onClick={() => pen.change({ recognize: !pen.recognize })}
          >
            识别手绘箭头
            <i />
          </button>
        )}
      </FloatingMenu>
    </>
  );
}
