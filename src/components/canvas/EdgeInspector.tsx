import { useState } from 'react';
import { X } from 'lucide-react';
import type { Reference } from '../../core/types';

const EDGE_PRESET_COLORS = ['#0F766E', '#2563EB', '#D97706', '#E11D48', '#7C3AED', '#475569'];

export interface EdgeInspectorProps {
  x: number;
  y: number;
  reference: Reference;
  defaultColor: string;
  onUpdate: (patch: Partial<Pick<Reference, 'color' | 'opacity' | 'label' | 'labelT'>>) => void;
  onClose: () => void;
}

export function EdgeInspector({ x, y, reference, defaultColor, onUpdate, onClose }: EdgeInspectorProps) {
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
    </div>
  );
}
