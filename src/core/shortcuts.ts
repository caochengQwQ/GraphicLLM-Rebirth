import type { FocusScope } from './types';

export type AppShortcut = 'newTab' | 'closeTab' | 'reopenTab' | 'undo' | 'redo' | 'save' | 'find' | 'search';
/** 只由桌面版菜单触发。 */
export type MenuCommand = AppShortcut | 'selectAll';
export function shortcutFor(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'isComposing'>,
): AppShortcut | undefined {
  if (event.isComposing || event.altKey || event.metaKey === event.ctrlKey) return;
  switch (event.key.toLowerCase()) {
    case 't':
      return event.shiftKey ? 'reopenTab' : 'newTab';
    case 'w':
      return event.shiftKey ? undefined : 'closeTab';
    case 'z':
      return event.shiftKey ? 'redo' : 'undo';
    case 'y':
      return event.shiftKey ? undefined : 'redo';
    case 's':
      return event.shiftKey ? undefined : 'save';
    case 'f':
      return event.shiftKey ? undefined : 'find';
    case 'k':
      return event.shiftKey ? undefined : 'search';
  }
}

export function resolveFocusScope(
  target: EventTarget | null,
  textSelected = false,
  objectsSelected = false,
): FocusScope {
  if (
    target instanceof Element &&
    (target.closest('input,textarea,select') || (target instanceof HTMLElement && target.isContentEditable))
  )
    return 'input';
  if (textSelected) return 'text';
  return objectsSelected ? 'objects' : 'canvas';
}
export const modalOpen = () => !!document.querySelector('dialog[open]');
