import { useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import type { Reference } from '../../core/types';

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

export interface EdgeInspectorProps {
  x: number;
  y: number;
  reference: Reference;
  defaultColor: string;
  prefs: EdgeDisplayPrefs;
  onPrefsChange: (next: EdgeDisplayPrefs) => void;
  onUpdate: (patch: Partial<Pick<Reference, 'color' | 'opacity' | 'label' | 'labelT'>>) => void;
  onClose: () => void;
}

export function EdgeInspector({
  x,
  y,
  reference,
  defaultColor,
  prefs,
  onPrefsChange,
  onUpdate,
  onClose,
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
    <div
      className="edge-inspector"
      data-controls
      style={{ left: x, top: y }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="edge-inspector-row">
        <div className="edge-inspector-colors" role="group" aria-label="连线颜色">
          {EDGE_PRESET_COLORS.map((hex) => (
            <button
              key={hex}
              type="button"
              className={`edge-color-dot ${activeColor.toLowerCase() === hex.toLowerCase() ? 'active' : ''}`}
              style={{ background: hex }}
              title={`颜色 ${hex}`}
              aria-label={`连线颜色 ${hex}`}
              onClick={() => onUpdate({ color: hex })}
            />
          ))}
        </div>
        <label className="edge-inspector-opacity" title="连线透明度">
          <span>{Math.round(opacity * 100)}%</span>
          <input
            type="range"
            min={0.2}
            max={1}
            step={0.05}
            value={opacity}
            aria-label="连线透明度"
            onChange={(e) => onUpdate({ opacity: Number(e.target.value) })}
          />
        </label>
        <button type="button" className="icon-button" aria-label="关闭连线设置" onClick={onClose}>
          <X size={13} />
        </button>
      </div>
      <div className="edge-inspector-row">
        <input
          type="text"
          className="edge-label-input"
          placeholder="输入连线注释（如：推导依据）"
          maxLength={40}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={commitLabel}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitLabel();
              onClose();
            } else if (e.key === 'Escape') {
              onClose();
            }
          }}
        />
      </div>
      <div className="edge-inspector-divider" />
      <div className="edge-inspector-toggles">
        <label className="edge-toggle">
          <input
            type="checkbox"
            checked={prefs.edgeOnTop}
            onChange={(e) => onPrefsChange({ ...prefs, edgeOnTop: e.target.checked })}
          />
          <span>箭头置顶（跨节点淡化）</span>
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
    </div>
  );
}
