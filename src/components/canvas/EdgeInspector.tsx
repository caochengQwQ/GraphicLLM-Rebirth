import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Trash2, X } from 'lucide-react';
import type { Reference, Point, Rect } from '../../core/types';

const EDGE_PRESET_COLORS = ['#0F766E', '#2563EB', '#D97706', '#E11D48', '#7C3AED', '#475569'];

export interface EdgeDisplayPrefs {
  edgeOnTop: boolean;
  lengthFade: boolean;
  lengthFadeMin: number;
}

export const DEFAULT_EDGE_PREFS: EdgeDisplayPrefs = {
  edgeOnTop: true,
  lengthFade: true,
  lengthFadeMin: 0.35,
};

export function loadEdgeDisplayPrefs(): EdgeDisplayPrefs {
  try {
    const raw = localStorage.getItem('graphicllm:edgeDisplayPrefs');
    if (!raw) return DEFAULT_EDGE_PREFS;
    const parsed = JSON.parse(raw) as Partial<EdgeDisplayPrefs>;
    return {
      edgeOnTop: typeof parsed.edgeOnTop === 'boolean' ? parsed.edgeOnTop : DEFAULT_EDGE_PREFS.edgeOnTop,
      lengthFade: typeof parsed.lengthFade === 'boolean' ? parsed.lengthFade : DEFAULT_EDGE_PREFS.lengthFade,
      lengthFadeMin:
        typeof parsed.lengthFadeMin === 'number' && Number.isFinite(parsed.lengthFadeMin)
          ? Math.max(0.15, Math.min(0.9, parsed.lengthFadeMin))
          : DEFAULT_EDGE_PREFS.lengthFadeMin,
    };
  } catch {
    return DEFAULT_EDGE_PREFS;
  }
}

let cachedEdgePrefs: EdgeDisplayPrefs = loadEdgeDisplayPrefs();
const edgePrefListeners = new Set<() => void>();

export function saveEdgeDisplayPrefs(prefs: EdgeDisplayPrefs) {
  cachedEdgePrefs = prefs;
  try {
    localStorage.setItem('graphicllm:edgeDisplayPrefs', JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
  for (const listener of edgePrefListeners) listener();
}

export function useEdgeDisplayPrefs(): [EdgeDisplayPrefs, (next: EdgeDisplayPrefs) => void] {
  const prefs = useSyncExternalStore(
    (cb) => {
      edgePrefListeners.add(cb);
      return () => edgePrefListeners.delete(cb);
    },
    () => cachedEdgePrefs,
    () => cachedEdgePrefs,
  );
  return [prefs, saveEdgeDisplayPrefs];
}

export const annotationScale = (zoom: number) => Math.min(1.15, Math.max(0.72, zoom));

type Size = Pick<Rect, 'width' | 'height'>;

// 先尝试上下两侧，再尝试左右。使用缩放后的实际尺寸，避开注释、端点和曲线。
function panelPosition(
  stage: Size,
  panel: Size,
  anchor: Point,
  avoid: Point[],
  scale: number,
  topInset: number,
) {
  const width = panel.width * scale,
    height = panel.height * scale;
  const edge = 8;
  const gap = 16 * scale + 12;
  const left = anchor.x - width / 2,
    top = anchor.y - height / 2;
  const maxLeft = stage.width - width - edge,
    maxTop = stage.height - height - edge;
  const minTop = maxTop >= topInset ? topInset : edge;
  const candidates = [
    { x: left, y: anchor.y - height - gap },
    { x: left, y: Math.max(anchor.y + gap, avoid[0].y + 16) },
    { x: left, y: anchor.y + gap },
    { x: anchor.x + 110 * scale + 8, y: top },
    { x: anchor.x - width - 110 * scale - 8, y: top },
  ];
  return candidates
    .map(({ x, y }) => {
      const l = Math.max(edge, Math.min(maxLeft, x));
      const zoomBar = l + width > stage.width - 264 && maxTop > minTop + 70 ? 70 : 0;
      const t = Math.max(minTop, Math.min(maxTop - zoomBar, y));
      const covers = (p: Point, dx: number, dy: number) =>
        p.x > l - dx && p.x < l + width + dx && p.y > t - dy && p.y < t + height + dy;
      const cost =
        (covers(anchor, 116, 16) ? 10000 : 0) +
        avoid.reduce((n, p, i) => n + (covers(p, 10, 10) ? (i < 3 ? 1000 : 50) : 0), 0) +
        Math.hypot(l - x, t - y);
      return { left: l, top: t, cost };
    })
    .sort((a, b) => a.cost - b.cost)[0];
}

interface PanelLayout {
  anchor: Point;
  avoid: Point[];
  stage: Size;
  topInset: number;
  zoom: number;
}

export interface EdgeInspectorProps extends PanelLayout {
  reference: Reference;
  defaultColor: string;
  prefs: EdgeDisplayPrefs;
  onPrefsChange: (next: EdgeDisplayPrefs) => void;
  onUpdate: (patch: Partial<Pick<Reference, 'color' | 'opacity' | 'label' | 'labelT'>>) => void;
  onClose: () => void;
}

function InspectorPanel({
  anchor,
  avoid,
  stage,
  topInset,
  zoom,
  title,
  children,
}: PanelLayout & { title: string; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 272, height: 172 });
  useLayoutEffect(() => {
    const el = panel.current!;
    const measure = () =>
      setSize((old) =>
        old.width === el.offsetWidth && old.height === el.offsetHeight
          ? old
          : { width: el.offsetWidth, height: el.offsetHeight },
      );
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  // 窄屏上给连线本身留出空间，不让设置框随放大占满视口。
  const verticalSpace = Math.max(anchor.y - topInset, stage.height - Math.max(anchor.y, avoid[0].y) - 78);
  const fit = stage.width < 600 || stage.height < 600 ? (verticalSpace - 10) / (size.height + 16) : 1.15;
  const scale = annotationScale(
    Math.min(zoom, (stage.width * 0.65) / size.width, (stage.height * 0.38) / size.height, fit),
  );
  const { left, top } = panelPosition(stage, size, anchor, avoid, scale, topInset);
  return (
    <div
      className="edge-inspector"
      data-controls
      ref={panel}
      role="group"
      aria-label={title}
      style={{
        left,
        top,
        transform: `scale(${scale})`,
        maxWidth: (stage.width - 16) / scale,
        maxHeight: (stage.height - 16) / scale,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

export function WaypointInspector({
  value,
  onSave,
  onDelete,
  onClose,
  ...layout
}: PanelLayout & {
  value: string;
  onSave: (label: string) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(value);
  const commit = () => {
    if (label.trim() !== value) onSave(label.trim());
  };
  return (
    <InspectorPanel {...layout} title="控制点设置">
      <div className="edge-inspector-row">
        <strong>控制点标签</strong>
        <button
          className="icon-button"
          style={{ marginLeft: 'auto' }}
          aria-label="关闭控制点设置"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      <input
        type="text"
        className="edge-label-input"
        aria-label="控制点标签"
        placeholder="输入标签"
        maxLength={40}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') {
            e.currentTarget.blur();
            onClose();
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <div className="edge-inspector-row">
        {onDelete && (
          <button className="danger-action" onClick={onDelete}>
            <Trash2 size={15} />
            删除控制点
          </button>
        )}
        <button className="primary-button" style={{ marginLeft: 'auto' }} onClick={onClose}>
          完成
        </button>
      </div>
    </InspectorPanel>
  );
}

export function EdgeInspector({
  reference,
  defaultColor,
  prefs,
  onPrefsChange,
  onUpdate,
  onClose,
  ...layout
}: EdgeInspectorProps) {
  const [label, setLabel] = useState(reference.label ?? '');
  const opacity = reference.opacity ?? 1;
  const activeColor = reference.color ?? defaultColor;

  const commitLabel = () => {
    const trimmed = label.trim();
    if (trimmed !== (reference.label ?? '')) {
      onUpdate({ label: trimmed || undefined });
    }
  };

  return (
    <InspectorPanel {...layout} title="连线设置">
      <div className="edge-inspector-row">
        <div className="edge-inspector-colors" role="group" aria-label="连线颜色">
          {EDGE_PRESET_COLORS.map((hex) => (
            <button
              key={hex}
              type="button"
              className={`edge-color-dot ${activeColor.toLowerCase() === hex.toLowerCase() ? 'active' : ''}`}
              style={{ color: hex }}
              aria-pressed={activeColor.toLowerCase() === hex.toLowerCase()}
              title={`颜色 ${hex}`}
              aria-label={`连线颜色 ${hex}`}
              onClick={() => onUpdate({ color: hex })}
            />
          ))}
        </div>
        <button type="button" className="icon-button" aria-label="关闭连线设置" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="edge-inspector-row">
        <input
          type="text"
          className="edge-label-input"
          aria-label="连线注释"
          placeholder="输入连线注释"
          maxLength={40}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={commitLabel}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              commitLabel();
              onClose();
            } else if (e.key === 'Escape') {
              onClose();
            }
          }}
        />
      </div>
      <label className="edge-inspector-opacity edge-opacity-main" title="连线透明度">
        <span>透明度</span>
        <input
          type="range"
          min={0.2}
          max={1}
          step={0.05}
          value={opacity}
          aria-label="连线透明度"
          onChange={(e) => onUpdate({ opacity: Number(e.target.value) })}
        />
        <span>{Math.round(opacity * 100)}%</span>
      </label>
      <div className="edge-inspector-divider" />
      <div className="edge-inspector-toggles">
        <label className="edge-toggle" title="跨节点重合段自动淡化">
          <input
            type="checkbox"
            checked={prefs.edgeOnTop}
            onChange={(e) => onPrefsChange({ ...prefs, edgeOnTop: e.target.checked })}
          />
          <span>箭头置顶</span>
        </label>
        <div className="edge-inspector-row">
          <label className="edge-toggle">
            <input
              type="checkbox"
              checked={prefs.lengthFade}
              onChange={(e) => onPrefsChange({ ...prefs, lengthFade: e.target.checked })}
            />
            <span>长箭头渐隐</span>
          </label>
          {prefs.lengthFade && (
            <label className="edge-inspector-opacity" title="长箭头最低透明度">
              <span>≥{Math.round(prefs.lengthFadeMin * 100)}%</span>
              <input
                type="range"
                min={0.15}
                max={0.9}
                step={0.05}
                value={prefs.lengthFadeMin}
                aria-label="长箭头透明度下限"
                onChange={(e) => onPrefsChange({ ...prefs, lengthFadeMin: Number(e.target.value) })}
              />
            </label>
          )}
        </div>
      </div>
    </InspectorPanel>
  );
}
