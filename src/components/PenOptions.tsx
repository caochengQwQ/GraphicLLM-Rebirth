import type { CSSProperties } from 'react';
import { INK_COLORS } from '../core/inkColors';
import type { PenSettings } from './canvas/useInkGestures';

export function PenOptions({ ink }: { ink: PenSettings }) {
  return (
    <>
      <div className="palette-colors">
        {INK_COLORS.map((color, index) => (
          <button
            key={color}
            aria-label={`墨水颜色 ${color}`}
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
    </>
  );
}
