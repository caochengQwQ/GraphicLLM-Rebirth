import { useEffect, useRef, type RefObject } from 'react';
import { resolveFocusScope, modalOpen, shortcutFor, type AppShortcut } from '../core/shortcuts';
import { executeHistoryCommand, store } from '../core/store';
import { onNativeFile } from '../services/native';
import type { CanvasNavigation } from './useCanvasNavigation';

export function useAppListeners({
  navigation,
  workspaceJob,
  save,
  restore,
  addFiles,
  showToast,
}: {
  navigation: CanvasNavigation;
  workspaceJob: RefObject<boolean>;
  save: () => void;
  restore: (file: File) => Promise<void>;
  addFiles: (files: File[]) => Promise<void>;
  showToast: (message: string) => void;
}) {
  const {
    search,
    find,
    tabs: { addCanvas, closeCanvas, reopenCanvas },
  } = navigation;
  const handlers = useRef<(action: AppShortcut, native?: boolean) => void>(() => {});
  const nativeFileHandler = useRef<(file: File) => Promise<void>>(async () => {});
  const nativeFileQueue = useRef(Promise.resolve());
  handlers.current = (command, native = false) => {
    const { interaction } = store.get();
    const scope = resolveFocusScope(
      document.activeElement,
      !!window.getSelection()?.toString(),
      !!(interaction.selectedInkIds.length || interaction.selectedNodeIds.length),
    );
    if ((command === 'undo' || command === 'redo') && scope === 'input') {
      if (native) window.graphicllmDesktop?.edit(command);
      return;
    }
    if (modalOpen()) return;
    if (workspaceJob.current) return;
    if (command === 'search') search();
    if (command === 'find') find(interaction);
    if (command === 'newTab') addCanvas();
    if (command === 'closeTab') closeCanvas(store.get().document.workspace.activeCanvasId);
    if (command === 'reopenTab') reopenCanvas();
    if (command === 'save') save();
    if (command === 'undo' || command === 'redo') executeHistoryCommand(command);
  };
  nativeFileHandler.current = (file) => {
    if (/\.gllm$/i.test(file.name)) return restore(file);
    return addFiles([file]);
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const command = shortcutFor(event);
      if (!command || event.defaultPrevented) return;
      if ((command === 'undo' || command === 'redo') && resolveFocusScope(event.target) === 'input') return;
      event.preventDefault();
      if (!event.repeat) handlers.current(command);
    };
    window.addEventListener('keydown', keydown);
    const unsubscribe = window.graphicllmDesktop?.onShortcut((command) => {
      if (command !== 'selectAll') return handlers.current(command, true);
      // 与按下快捷键走同一套判断，页面没有处理时才全选文字。
      const mac = /Mac/.test(navigator.platform);
      const event = new KeyboardEvent('keydown', {
        key: 'a',
        code: 'KeyA',
        metaKey: mac,
        ctrlKey: !mac,
        bubbles: true,
        cancelable: true,
      });
      if ((document.activeElement ?? document.body).dispatchEvent(event))
        window.graphicllmDesktop?.edit('selectAll');
    });
    const nativeShortcut = (event: Event) => {
      const command = (event as CustomEvent).detail;
      if (['newTab', 'closeTab', 'reopenTab', 'save', 'undo', 'redo', 'find', 'search'].includes(command))
        handlers.current(command);
    };
    const nativeError = (event: Event) => showToast(String((event as CustomEvent).detail));
    const stopInteraction = () => window.dispatchEvent(new Event('graphicllm:cancel-interaction'));
    const removeFileListener = onNativeFile((file) => {
      nativeFileQueue.current = nativeFileQueue.current
        .then(() => nativeFileHandler.current(file))
        .catch((error) => showToast(error.message));
    });
    window.addEventListener('graphicllm:native-shortcut', nativeShortcut);
    window.addEventListener('graphicllm:native-error', nativeError);
    window.addEventListener('graphicllm:background', stopInteraction);
    return () => {
      window.removeEventListener('keydown', keydown);
      unsubscribe?.();
      removeFileListener();
      window.removeEventListener('graphicllm:native-shortcut', nativeShortcut);
      window.removeEventListener('graphicllm:native-error', nativeError);
      window.removeEventListener('graphicllm:background', stopInteraction);
    };
  }, []);
  return handlers;
}
