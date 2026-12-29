import { tr } from '../i18n';
import { useLayoutEffect } from 'react';
const unsaved = new Set<symbol>();
export function hasUnsavedChanges() {
  return unsaved.size > 0;
}
export function canLeave() {
  return !unsaved.size || window.confirm(tr('Остались несохранённые изменения. Покинуть страницу?'));
}
export function useWarnOnLeave(dirty: boolean) {
  // The navigation guard must agree with the visible form before the next browser event.
  useLayoutEffect(() => {
    if (!dirty) return;
    const key = Symbol();
    unsaved.add(key);
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      unsaved.delete(key);
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty]);
}
export const go = (section: string) => {
  location.hash = section;
};
export function safeUrl(url?: string | null) {
  if (!url) return;
  try {
    const target = new URL(url);
    return target.protocol === 'https:' ? target.href : undefined;
  } catch {
    return;
  }
}
