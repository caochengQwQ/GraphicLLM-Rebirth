import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { ScrollGesture } from '../../core/scrollGesture';
import { modalOpen, resolveFocusScope } from '../../core/shortcuts';
import { store } from '../../core/store';
import { selectAllText } from '../../services/selection';
import type { CanvasClipboard } from './useCanvasClipboard';
import { clientPoint, type DockingView } from './useDockingView';
import type { Placement } from './usePlacement';
import type { CanvasTool, PointerRouter } from './usePointerRouter';
import type { CanvasSelection } from './useSelection';

const WASD_PAN_KEY = 'graphicllm:wasdPan';

function loadWasdPan(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(WASD_PAN_KEY) === '1';
  } catch {
    return false;
  }
}

let cachedWasdPan = loadWasdPan();
const wasdPanListeners = new Set<() => void>();

export function getWasdPanEnabled(): boolean {
  return cachedWasdPan;
}

export function setWasdPanEnabled(enabled: boolean) {
  cachedWasdPan = enabled;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(WASD_PAN_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  for (const listener of wasdPanListeners) listener();
}

export function useWasdPanEnabled(): [boolean, (next: boolean) => void] {
  const enabled = useSyncExternalStore(
    (cb) => {
      wasdPanListeners.add(cb);
      return () => wasdPanListeners.delete(cb);
    },
    () => cachedWasdPan,
    () => cachedWasdPan,
  );
  return [enabled, setWasdPanEnabled];
}

const ARROW_PAN_CODES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const WASD_PAN_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);

function readingStep(key: string, pane: HTMLElement) {
  const page = pane.clientHeight * 0.9;
  const steps: Record<string, number> = {
    ArrowUp: -60,
    ArrowDown: 60,
    PageUp: -page,
    PageDown: page,
    Home: -pane.scrollHeight,
    End: pane.scrollHeight,
  };
  return steps[key] as number | undefined;
}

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
    let panFrame = 0;
    let panLastTime = 0;
    let panCanvasId = '';
    const panKeys = new Set<string>();
    const PAN_SPEED = 720;
    const PAN_INITIAL_STEP = 16;

    const stopKeyboardPan = () => {
      panKeys.clear();
      panCanvasId = '';
      if (panFrame) {
        cancelAnimationFrame(panFrame);
        panFrame = 0;
      }
      panLastTime = 0;
    };

    const panDirection = () => {
      const up = panKeys.has('ArrowUp') || panKeys.has('KeyW');
      const down = panKeys.has('ArrowDown') || panKeys.has('KeyS');
      const left = panKeys.has('ArrowLeft') || panKeys.has('KeyA');
      const right = panKeys.has('ArrowRight') || panKeys.has('KeyD');
      const dx = (left ? 1 : 0) - (right ? 1 : 0);
      const dy = (up ? 1 : 0) - (down ? 1 : 0);
      if (!dx && !dy) return undefined;
      const scale = dx && dy ? Math.SQRT1_2 : 1;
      return { x: dx * scale, y: dy * scale };
    };

    // 分屏时最后点过的正文，方向键和全选作用于它而不是背后的画布。
    let reader: HTMLElement | undefined;
    const readingPane = () => (reader?.isConnected ? reader : undefined);

    const canKeyboardPan = () => {
      const { router, view } = latest.current;
      const state = store.get().interaction;
      if (
        document.hidden ||
        modalOpen() ||
        state.contextMenu ||
        state.arrowState.kind !== 'idle' ||
        router.action.current ||
        router.owner.current ||
        document.querySelector('.floating-menu, .edge-inspector')
      )
        return false;
      if (document.activeElement !== view.root.current) return false;
      const scope = resolveFocusScope(
        document.activeElement,
        !!(state.activeSelection || window.getSelection()?.toString()),
        !!(state.selectedNodeIds.length || state.selectedInkIds.length),
      );
      return scope === 'canvas';
    };

    const stepKeyboardPan = (now: number) => {
      panFrame = 0;
      if (!panKeys.size || latest.current.view.canvas.id !== panCanvasId || !canKeyboardPan()) {
        stopKeyboardPan();
        return;
      }
      const dir = panDirection();
      if (dir) {
        const dt = panLastTime ? Math.min(50, Math.max(0, now - panLastTime)) / 1000 : 0;
        if (dt > 0) {
          latest.current.view.panViewport({ x: dir.x * PAN_SPEED * dt, y: dir.y * PAN_SPEED * dt });
        }
      }
      panLastTime = now;
      panFrame = requestAnimationFrame(stepKeyboardPan);
    };

    const startKeyboardPan = () => {
      panCanvasId = latest.current.view.canvas.id;
      if (panFrame) return;
      panLastTime = performance.now();
      panFrame = requestAnimationFrame(stepKeyboardPan);
    };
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
      stopKeyboardPan();
      cancelAnimationFrame(selectionFrame);
      wheelGesture.reset();
      router.reset();
      placement.cancel();
      selection.clear();
      selection.setMenuOpen(false);
      store.interact({ contextMenu: undefined });
    };

    const keydown = (event: KeyboardEvent) => {
      // macOS 按住 ⌘ 时不派发其他键的 keyup，继续记录按键会让画布一直平移。
      if (event.metaKey || event.ctrlKey || event.altKey) stopKeyboardPan();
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
          if (scope === 'text' || scope === 'canvas') {
            if (selectAllText(readingPane())) return;
          }
          const ids = view.canvas.nodes
            .filter((node) => !node.archivedAt && !node.collapsed && !view.dock.rects.has(node.id))
            .map((node) => node.id);
          // 写在卡片里的笔迹本来就跟随卡片一起移动、复制和删除。
          const inkIds = view.canvas.ink.filter((stroke) => !stroke.anchor).map((stroke) => stroke.id);
          store.interact({ selectedNodeIds: ids, selectedInkIds: inkIds });
          return;
        }
        if (k === 'd' && scope === 'objects' && !state.readOnly && !event.repeat) {
          event.preventDefault();
          void latest.current.clipboard.duplicate();
          return;
        }
      }
      if (scope === 'input' || event.ctrlKey || event.metaKey || event.altKey) return;
      const pane = scope === 'objects' ? undefined : readingPane();
      const step = pane && readingStep(event.key, pane);
      if (pane && step !== undefined) {
        event.preventDefault();
        pane.scrollTop += step;
        return;
      }
      const isPanCode =
        ARROW_PAN_CODES.has(event.code) || (getWasdPanEnabled() && WASD_PAN_CODES.has(event.code));
      if (!event.shiftKey && event.keyCode !== 229 && isPanCode) {
        if (!canKeyboardPan()) return;
        const fresh = !panKeys.has(event.code);
        if (fresh && event.repeat) return;
        event.preventDefault();
        panKeys.add(event.code);
        if (fresh) {
          const dir = panDirection();
          if (dir) view.panViewport({ x: dir.x * PAN_INITIAL_STEP, y: dir.y * PAN_INITIAL_STEP });
        }
        startKeyboardPan();
        return;
      }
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
      if (panKeys.delete(event.code) && !panKeys.size) stopKeyboardPan();
    };
    const blur = () => {
      const { router, wheelGesture, placement } = latest.current;
      stopKeyboardPan();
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
    const visibilityChange = () => {
      if (document.hidden) stopKeyboardPan();
    };
    const outsideRelease = (event: PointerEvent) => {
      const { router } = latest.current;
      const kind = router.action.current?.kind;
      if (
        (kind === 'text' ||
          kind === 'anchor' ||
          kind === 'route' ||
          kind === 'ink' ||
          kind === 'erase' ||
          kind === 'pan') &&
        !element.contains(event.target as Node)
      )
        router.up(event);
    };
    const pencilAction = (event: Event) => latest.current.pencilAction(String((event as CustomEvent).detail));
    const copy = (event: ClipboardEvent) => latest.current.clipboard.copy(event, false);
    const cut = (event: ClipboardEvent) => latest.current.clipboard.copy(event, true);
    const paste = (event: ClipboardEvent) => latest.current.clipboard.paste(event);

    // 画布手势会拦下空白处的按下事件，所以在 window 上监听。
    const pressed = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!element.contains(target)) return;
      reader = target.closest<HTMLElement>('.docked-node :is(.node-scroll,.pdf-scroll)') ?? undefined;
      if (!target.closest('.node-window,[data-controls]'))
        latest.current.clipboard.rememberPoint(clientPoint(event));
    };

    window.addEventListener('pointerdown', pressed, true);
    element.addEventListener('focusin', revealEditor);
    window.addEventListener('graphicllm:viewport', revealEditor);
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('scroll', scroll, true);
    element.addEventListener('graphicllm:geometry', scroll);
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', visibilityChange);
    window.addEventListener('graphicllm:cancel-interaction', cancelInteraction);
    document.addEventListener('selectionchange', selectionChanged);
    window.addEventListener('pointerup', outsideRelease);
    window.addEventListener('graphicllm:pencil', pencilAction);
    window.addEventListener('copy', copy);
    window.addEventListener('cut', cut);
    window.addEventListener('paste', paste);

    return () => {
      stopKeyboardPan();
      latest.current.wheelGesture.reset();
      latest.current.router.dispose();
      cancelAnimationFrame(revealFrame);
      cancelAnimationFrame(selectionFrame);
      window.removeEventListener('pointerdown', pressed, true);
      element.removeEventListener('focusin', revealEditor);
      window.removeEventListener('graphicllm:viewport', revealEditor);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('scroll', scroll, true);
      element.removeEventListener('graphicllm:geometry', scroll);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', visibilityChange);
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
