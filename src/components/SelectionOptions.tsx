import { useId } from 'react';
import { Lasso, RectangleHorizontal, TextCursor } from 'lucide-react';
import type { SelectionShape, SelectionTargets } from '../core/selection';

export function SelectionOptions({
  shape,
  targets,
  onShape,
  onTargets,
}: {
  shape: SelectionShape;
  targets: SelectionTargets;
  onShape: (shape: SelectionShape) => void;
  onTargets: (targets: SelectionTargets) => void;
}) {
  const group = useId();
  return (
    <div className="selection-options">
      <div className="selection-shapes" role="radiogroup" aria-label="选择形状">
        {(
          [
            ['text', '文本', TextCursor],
            ['rect', '矩形', RectangleHorizontal],
            ['lasso', '自由', Lasso],
          ] as const
        ).map(([value, label, Icon]) => (
          <label key={value} className="selection-shape-option">
            <input
              type="radio"
              name={group}
              value={value}
              checked={shape === value}
              onChange={() => onShape(value)}
            />
            <span>
              <Icon size={20} />
              <span>{label}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="selection-targets">
        {(
          [
            ['nodes', '框选节点'],
            ['ink', '框选笔迹'],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            <span>{label}</span>
            <input
              type="checkbox"
              role="switch"
              checked={targets[key]}
              onChange={(event) => onTargets({ ...targets, [key]: event.target.checked })}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
