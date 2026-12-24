import { useLayoutEffect } from "react";

// Several exercises and the notes editor can have pending changes at once.
let dirtyEditors = 0;

function beforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

export function useUnsavedChanges(isDirty: boolean) {
  useLayoutEffect(() => {
    if (!isDirty) return;
    if (++dirtyEditors === 1)
      window.addEventListener("beforeunload", beforeUnload);
    return () => {
      if (--dirtyEditors === 0)
        window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [isDirty]);
}

export function watchRoute(onChange: () => void) {
  let activeHash = location.hash;
  let index = history.state?.routeIndex ?? 0;
  history.replaceState({ routeIndex: index }, "");

  function change() {
    if (location.hash === activeHash) return;
    // A new hash has no state. Back/Forward restores the previous entry's index.
    const target = history.state?.routeIndex ?? index + 1;
    if (
      dirtyEditors &&
      !window.confirm(
        "В уроке есть несохранённые изменения. Выйти без сохранения?",
      )
    ) {
      // Rewind the attempted navigation without overwriting the destination.
      if (target !== index) history.go(index - target);
      else
        history.pushState(
          { routeIndex: index },
          "",
          activeHash || location.pathname,
        );
      return;
    }
    activeHash = location.hash;
    index = target;
    history.replaceState({ routeIndex: index }, "");
    onChange();
  }
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
}
