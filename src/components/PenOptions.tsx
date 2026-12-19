import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { PenLine, ChevronDown, Check, Plus, Pencil, Trash2 } from 'lucide-react';
import { INK_COLORS } from '../core/inkColors';
import { FloatingMenu } from './FloatingMenu';
import { TooltipButton } from './TooltipButton';
import './penOptions.css';

type Preset = { label: string; color: string; width: number };
const presets: Preset[] = [
  { label: '细记', color: INK_COLORS[0], width: 2 },
  { label: '书写', color: INK_COLORS[0], width: 3 },
  { label: '批注', color: INK_COLORS[2], width: 3 },
  { label: '重点', color: INK_COLORS[3], width: 6 },
];
const minWidth = 0.5;
const maxWidth = 12;
const preference = 'graphicllm:pen-settings';
const defaults = { presets, active: 1, hold: true, recognize: false, fingerInk: false };
function readSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(preference) ?? 'null') as typeof defaults | null;
    const fingerInk = saved?.fingerInk ?? localStorage.getItem('graphicllm:fingerInk') === '1';
    if (
      !saved ||
      !Array.isArray(saved.presets) ||
      saved.presets.length < presets.length ||
      !saved.presets.every(
        (p) =>
          typeof p?.label === 'string' &&
          p.label.trim() &&
          /^#[0-9a-f]{6}$/i.test(p.color) &&
          Number.isFinite(p.width) &&
          p.width >= minWidth &&
          p.width <= maxWidth,
      )
    )
      return { ...defaults, fingerInk };
    return {
      active: Number.isInteger(saved.active) && saved.presets[saved.active] ? saved.active : defaults.active,
      hold: saved.hold !== false,
      recognize: saved.recognize === true,
      fingerInk: fingerInk === true,
      presets: saved.presets.map((p, i) => ({
        label: presets[i]?.label ?? p.label,
        width: p.width,
        color: p.color,
      })),
    };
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
  const [edit, setEdit] = useState<'add' | 'rename' | 'delete'>();
  const [name, setName] = useState('');
  useEffect(() => {
    if (!open) setEdit(undefined);
  }, [open]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const menu = list.current;
    const selected = menu?.children[pen.active] as HTMLElement | undefined;
    if (menu && selected) {
      const offset = selected.getBoundingClientRect().top - menu.getBoundingClientRect().top;
      if (offset < 0 || offset + selected.offsetHeight > menu.clientHeight) menu.scrollTop += offset;
    }
  }, [open, pen.active]);
  const custom = pen.active >= presets.length;
  const save = () => {
    const label = name.trim();
    if (edit === 'delete') {
      pen.change({ presets: pen.presets.filter((_, i) => i !== pen.active), active: pen.active - 1 });
    } else if (!label) return;
    else if (edit === 'add') {
      pen.change({
        presets: [...pen.presets, { label, width: pen.width, color: pen.color }],
        active: pen.presets.length,
      });
      select();
    } else pen.customize({ label });
    setEdit(undefined);
  };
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
          <div className="pen-preset-actions">
            {custom ? (
              <>
                <button
                  aria-label="重命名画笔"
                  onClick={() => {
                    setName(pen.label);
                    setEdit('rename');
                  }}
                >
                  <Pencil size={15} />
                </button>
                <button aria-label="删除画笔" onClick={() => setEdit('delete')}>
                  <Trash2 size={15} />
                </button>
              </>
            ) : (
              <button onClick={() => pen.customize(presets[pen.active])}>重置当前笔</button>
            )}
            <button
              onClick={() => {
                let n = 1;
                while (pen.presets.some((p) => p.label === '自定义 ' + n)) n++;
                setName('自定义 ' + n);
                setEdit('add');
              }}
            >
              <Plus size={16} />
              添加画笔
            </button>
          </div>
        </div>
        {edit && (
          <form
            className="pen-name"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            {edit === 'delete' ? (
              <span>删除「{pen.label}」？</span>
            ) : (
              <input
                aria-label="画笔名称"
                placeholder="画笔名称"
                autoFocus
                value={name}
                maxLength={24}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setName(e.target.value)}
              />
            )}
            <button type="button" onClick={() => setEdit(undefined)}>
              取消
            </button>
            <button
              type="submit"
              className={edit === 'delete' ? 'danger-action' : 'primary-button'}
              disabled={edit !== 'delete' && !name.trim()}
            >
              {edit === 'delete' ? '确认删除' : '保存预设'}
            </button>
          </form>
        )}
        <div ref={list} className="pen-presets">
          {pen.presets.map((p, i) => (
            <button
              key={i}
              title={p.label}
              aria-pressed={i === pen.active}
              onClick={() => {
                setEdit(undefined);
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
              <span>{p.label}</span>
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
          <input
            className="pen-custom-color"
            type="color"
            aria-label="自定义颜色"
            value={pen.color}
            onChange={(event) => {
              pen.customize({ color: event.currentTarget.value.toUpperCase() });
              select();
            }}
          />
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
          aria-label="按住圈线引出"
          aria-checked={pen.hold}
          onClick={() => {
            if (!pen.hold) select();
            pen.change({ hold: !pen.hold });
          }}
        >
          <span>
            按住圈线引出<small>画圈抬笔，再按住圈线，选中后拖出箭头</small>
          </span>
          <i />
        </button>
        <button
          className="pen-switch"
          role="switch"
          aria-label="触控手写"
          aria-checked={pen.fingerInk}
          onClick={() => {
            if (!pen.fingerInk) select();
            pen.change({ fingerInk: !pen.fingerInk });
          }}
        >
          <span>
            触控手写<small>开启后可用手指写字，关闭后用手指滚动</small>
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
