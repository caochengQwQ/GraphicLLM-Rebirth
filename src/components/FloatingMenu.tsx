import {
  autoUpdate,
  flip,
  FloatingFocusManager,
  FloatingPortal,
  offset,
  shift,
  useDismiss,
  useFloating,
  useInteractions,
  type Placement,
} from '@floating-ui/react';
import { useEffect, useLayoutEffect, type ReactNode, type RefObject } from 'react';
import type { Point } from '../core/types';

/** Render menus outside transformed node layers and position in viewport coordinates. */
export function FloatingMenu({
  open,
  close,
  anchor,
  point,
  className = '',
  children,
  placement = 'bottom-start',
  label,
}: {
  open: boolean;
  close: () => void;
  anchor?: RefObject<HTMLElement | null>;
  point?: Point;
  className?: string;
  children: ReactNode;
  placement?: Placement;
  label: string;
}) {
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: (value) => {
      if (!value) close();
    },
    strategy: 'fixed',
    placement,
    middleware: [offset(8), flip(), shift({ padding: 10 })],
    whileElementsMounted: autoUpdate,
  });
  const dismiss = useDismiss(context, {
    outsidePressEvent: 'pointerdown',
    capture: { outsidePress: true, escapeKey: true },
    outsidePress: (event) => !anchor?.current?.contains(event.target as Node),
    escapeKey: true,
  });
  const { getFloatingProps } = useInteractions([dismiss]);
  useLayoutEffect(() => {
    refs.setReference(
      point
        ? {
            getBoundingClientRect: () => ({
              x: point.x,
              y: point.y,
              top: point.y,
              bottom: point.y,
              left: point.x,
              right: point.x,
              width: 0,
              height: 0,
            }),
          }
        : (anchor?.current ?? null),
    );
  }, [point?.x, point?.y, anchor, refs]);
  useEffect(() => {
    if (!open) return;
    // Canvas pointer capture stops React propagation before Floating UI's deferred target listener.
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!refs.floating.current?.contains(target) && !anchor?.current?.contains(target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) close();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open, close, anchor, refs]);
  if (!open) return null;
  return (
    <FloatingPortal>
      {/* 菜单渲染在页面末尾，要把它接到触发按钮之后，Tab 才能直接进入。 */}
      <FloatingFocusManager context={context} modal={false} initialFocus={-1} returnFocus={false}>
        <div
          {...getFloatingProps()}
          ref={refs.setFloating}
          style={floatingStyles}
          className={`floating-menu ${className}`}
          role="menu"
          aria-label={label}
          data-controls
        >
          {children}
        </div>
      </FloatingFocusManager>
    </FloatingPortal>
  );
}
