import { confirmChange } from "./ClassConfirm";
import { useLayoutEffect } from "react";

// Several exercises and the notes editor can have pending changes at once.
let dirtyEditors = 0;

export function hasUnsavedChanges() {
  return dirtyEditors > 0;
}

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

  let guard: AbortController | undefined;
  async function change() {
    guard?.abort();
    const request = (guard = new AbortController());
    if (location.hash === activeHash) return;
    // A new hash has no state. Back/Forward restores the previous entry's index.
    const target = history.state?.routeIndex ?? index + 1;
    const requestedHash = location.hash;
    const proceed =
      !dirtyEditors ||
      (await confirmChange(
        "Есть несохранённые изменения. Выйти без сохранения?",
        request.signal,
      ));
    if (request.signal.aborted || requestedHash !== location.hash) return;
    if (!proceed) {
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
  return () => {
    guard?.abort();
    window.removeEventListener("hashchange", change);
  };
}
