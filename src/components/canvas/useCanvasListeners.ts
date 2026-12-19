import { useEffect, useRef } from 'react';
import type { ScrollGesture } from '../../core/scrollGesture';
import { modalOpen, resolveFocusScope } from '../../core/shortcuts';
import { store } from '../../core/store';
import type { CanvasClipboard } from './useCanvasClipboard';
import { clientPoint, type DockingView } from './useDockingView';
import type { Placement } from './usePlacement';
import type { CanvasTool, PointerRouter } from './usePointerRouter';
import type { CanvasSelection } from './useSelection';

export function useCanvasListeners(handlers: {
  view: DockingView;
  router: PointerRouter;
  tool: CanvasTool;
  setTool: (tool: CanvasTool) => void;
  selection: CanvasSelection;
  placement: Placement;
  wheelGesture: ScrollGesture<HTMLElement | 'canvas'>;
  deleteSelection: () => void;
  pencilAction: (command: string) => void;
  clipboard: CanvasClipboard;
}) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const element = latest.current.view.root.current;
    if (!element) return;
    let revealFrame = 0;
    let selectionFrame = 0;
    const revealEditor = () => {
      if (revealFrame) return;
      revealFrame = requestAnimationFrame(() => {
        revealFrame = 0;
        latest.current.view.revealEditor();
      });
    };

    const wheel = (event: WheelEvent) => {
      const { view, wheelGesture } = latest.current;
      if (modalOpen()) return;
      if (event.ctrlKey || event.metaKey) {
        wheelGesture.reset();
        event.preventDefault();
        view.zoomAt(view.view().viewport.zoom * Math.exp(-event.deltaY * 0.006), clientPoint(event));
        return;
      }
      const target = event.target as Element;
      const scroller = target.closest<HTMLElement>('.node-scroll,.pdf-scroll');
      const next =
        !scroller && target.closest('[data-controls],button,input,textarea,.canvas-context-menu')
          ? undefined
          : (scroller ?? 'canvas');
      const owner = wheelGesture.owner(next, event.timeStamp, clientPoint(event));
      if (!owner) return;
      const unit = event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? element.clientHeight : 1;
      if (owner !== 'canvas') {
        if (owner.contains(target)) return;
        event.preventDefault();
        if (owner.isConnected) {
          const scale = owner.getBoundingClientRect().width / owner.offsetWidth;
          owner.scrollTop += (event.deltaY * unit) / scale;
          owner.scrollLeft += (event.deltaX * unit) / scale;
        }
      } else {
        event.preventDefault();
        view.panViewport({ x: -event.deltaX * unit, y: -event.deltaY * unit });
      }
    };

    const cancelInteraction = () => {
      const { placement, router, selection, wheelGesture } = latest.current;
      cancelAnimationFrame(selectionFrame);
      wheelGesture.reset();
      router.reset();
      placement.cancel();
      selection.clear();
      selection.setMenuOpen(false);
      store.interact({ contextMenu: undefined });
    };

    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || modalOpen()) return;
      const { router, setTool, view, deleteSelection } = latest.current;
      if (event.key === 'Escape') {
        if (event.repeat) return;
        if (router.cancelSnap()) {
          event.preventDefault();
          return;
        }
        const cur = store.get().interaction;
        const hadPending = Boolean(
          cur.activeSelection ||
          cur.contextMenu ||
          cur.arrowState.kind !== 'idle' ||
          cur.selectedNodeIds.length ||
          cur.selectedInkIds.length ||
          cur.cutState ||
          window.getSelection()?.toString(),
        );
        cancelInteraction();
        store.interact({ cutState: undefined });
        if (!hadPending && (latest.current.tool === 'pen' || latest.current.tool === 'eraser')) {
          setTool('select');
          event.preventDefault();
        }
        return;
      }
      const state = store.get().interaction;
      const scope = resolveFocusScope(
        event.target,
        !!(state.activeSelection || window.getSelection()?.toString()),
        !!(state.selectedNodeIds.length || state.selectedInkIds.length),
      );
      if ((event.key === 'Delete' || event.key === 'Backspace') && scope !== 'input') {
        if (scope !== 'canvas') event.preventDefault();
        if (scope === 'objects' && !event.repeat && !state.readOnly) deleteSelection();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const k = event.key.toLowerCase();
        if (event.key === '=' || event.key === '+') {
          event.preventDefault();
          const rect = view.root.current?.getBoundingClientRect();
          if (rect)
            view.zoomAt(view.view().viewport.zoom * 1.2, {
              x: rect.x + rect.width / 2,
              y: rect.y + rect.height / 2,
            });
          return;
        }
        if (event.key === '-') {
          event.preventDefault();
          const rect = view.root.current?.getBoundingClientRect();
          if (rect)
            view.zoomAt(view.view().viewport.zoom / 1.2, {
              x: rect.x + rect.width / 2,
              y: rect.y + rect.height / 2,
            });
          return;
        }
        if (event.key === '0') {
          event.preventDefault();
          const rect = view.root.current?.getBoundingClientRect();
          if (rect) view.zoomAt(1, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
          return;
        }
        if (k === 'a' && scope !== 'input') {
          event.preventDefault();
          const ids = view.canvas.nodes
            .filter((node) => !node.archivedAt && !node.collapsed && !view.dock.rects.has(node.id))
            .map((node) => node.id);
          store.interact({ selectedNodeIds: ids, selectedInkIds: [] });
          return;
        }
        if (k === 'd' && scope === 'objects' && !state.readOnly && !event.repeat) {
          event.preventDefault();
          void latest.current.clipboard.duplicate();
          return;
        }
      }
      if (scope === 'input' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === '?') {
        event.preventDefault();
        window.dispatchEvent(new Event('graphicllm:open-help'));
        return;
      }
      if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        router.space.current = true;
      }
      const switchTool = (next: CanvasTool) => {
        const activeKind = router.action.current?.kind;
        if (activeKind === 'ink' || activeKind === 'erase') router.reset();
        setTool(next);
      };
      const key = event.key.toLowerCase();
      if (key === 'v') switchTool('select');
      if (key === 'h') switchTool('hand');
      if (!state.readOnly && key === 'p') switchTool('pen');
      if (!state.readOnly && key === 'e') switchTool('eraser');
      if (key === 'f') view.fit();
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.code === 'Space') latest.current.router.space.current = false;
    };
    const blur = () => {
      const { router, wheelGesture, placement } = latest.current;
      cancelAnimationFrame(selectionFrame);
      router.space.current = false;
      wheelGesture.reset();
      router.reset();
      placement.cancel();
    };
    const scroll = (event: Event) => latest.current.view.geometryChanged(event);
    const selectionChanged = () => {
      cancelAnimationFrame(selectionFrame);
      selectionFrame = requestAnimationFrame(() => {
        const { selection, tool, router, placement } = latest.current;
        if (
          tool === 'select' &&
          placement.arrow().kind === 'idle' &&
          !router.owner.current &&
          !modalOpen() &&
          resolveFocusScope(document.activeElement) !== 'input'
        )
          selection.native();
      });
    };
    const outsideRelease = (event: PointerEvent) => {
      const { router } = latest.current;
      const kind = router.action.current?.kind;
      if (
        (kind === 'text' || kind === 'anchor' || kind === 'route' || kind === 'ink' || kind === 'erase') &&
        !element.contains(event.target as Node)
      )
        router.up(event);
    };
    const pencilAction = (event: Event) => latest.current.pencilAction(String((event as CustomEvent).detail));
    const copy = (event: ClipboardEvent) => latest.current.clipboard.copy(event, false);
    const cut = (event: ClipboardEvent) => latest.current.clipboard.copy(event, true);
    const paste = (event: ClipboardEvent) => latest.current.clipboard.paste(event);

    element.addEventListener('focusin', revealEditor);
    window.addEventListener('graphicllm:viewport', revealEditor);
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('scroll', scroll, true);
    element.addEventListener('graphicllm:geometry', scroll);
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', blur);
    window.addEventListener('graphicllm:cancel-interaction', cancelInteraction);
    document.addEventListener('selectionchange', selectionChanged);
    window.addEventListener('pointerup', outsideRelease);
    window.addEventListener('graphicllm:pencil', pencilAction);
    window.addEventListener('copy', copy);
    window.addEventListener('cut', cut);
    window.addEventListener('paste', paste);

    return () => {
      latest.current.wheelGesture.reset();
      latest.current.router.dispose();
      cancelAnimationFrame(revealFrame);
      cancelAnimationFrame(selectionFrame);
      element.removeEventListener('focusin', revealEditor);
      window.removeEventListener('graphicllm:viewport', revealEditor);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('scroll', scroll, true);
      element.removeEventListener('graphicllm:geometry', scroll);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
      window.removeEventListener('graphicllm:cancel-interaction', cancelInteraction);
      document.removeEventListener('selectionchange', selectionChanged);
      window.removeEventListener('pointerup', outsideRelease);
      window.removeEventListener('graphicllm:pencil', pencilAction);
      window.removeEventListener('copy', copy);
      window.removeEventListener('cut', cut);
      window.removeEventListener('paste', paste);
    };
  }, []);
}
