import { useState, type ButtonHTMLAttributes, type Ref } from 'react';
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useMergeRefs,
  useRole,
  type Placement,
} from '@floating-ui/react';

export function TooltipButton({
  tooltip,
  placement = 'right',
  ref,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  tooltip: string;
  placement?: Placement;
  ref?: Ref<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(8), flip(), shift({ padding: 8 })],
  });
  const reference = useMergeRefs([refs.setReference, ref]);
  const hover = useHover(context, {
    enabled: matchMedia('(hover: hover) and (pointer: fine)').matches,
    mouseOnly: true,
    delay: { open: 100, close: 0 },
    move: false,
  });
  const focus = useFocus(context, { visibleOnly: true });
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'tooltip' });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss, role]);
  return (
    <>
      <button ref={reference} {...getReferenceProps({ 'aria-label': tooltip, ...props })}>
        {children}
      </button>
      {open && !props['aria-expanded'] && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            className="quick-tooltip"
            {...getFloatingProps()}
          >
            {tooltip}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
