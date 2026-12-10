export type AppShortcut = 'newTab' | 'closeTab' | 'reopenTab' | 'undo' | 'redo' | 'save';
export function shortcutFor(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'isComposing'>,
): AppShortcut | undefined {
  if (event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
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
  }
}
export function isEditing(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    (!!target.closest('input,textarea,select') || (target instanceof HTMLElement && target.isContentEditable))
  );
}
export const modalOpen = () => !!document.querySelector('dialog[open]');
