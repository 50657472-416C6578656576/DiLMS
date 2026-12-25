import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiError } from "../api";
import { useUnsavedChanges } from "../navigation";
import { errorText } from "../studio";
import {
  accepted,
  autosave,
  begin,
  conflict,
  edit,
  editor,
  failed,
  keepLocal,
  patch,
  receive,
  type Snapshot,
  type Write,
} from "./notes";

export function useAutosave(
  remote: Snapshot,
  write: (request: Write) => Promise<Snapshot>,
  automatic = true,
) {
  const [state, set] = useState(() => editor(remote));
  const [composing, setComposing] = useState(false);
  const started = useRef(0);
  const finish = useRef<(() => void) | undefined>(undefined);
  const { sending, error, manual, retry, text } = state;
  const conflictKind = conflict(state);
  const dirty = Object.keys(patch(state)).length > 0;
  const busy = !!sending;
  const saved = state.saved && !busy && !dirty;
  useUnsavedChanges(busy || dirty);

  useLayoutEffect(() => {
    set((previous) => receive(previous, remote));
  }, [remote]);

  // A request owns one immutable patch. Keystrokes and refreshes can update
  // the editor but cannot start a second POST or replace the original base.
  useEffect(() => {
    if (!sending) return;
    let active = true;
    started.current = 0;
    write(sending).then(
      (result) => {
        if (active) set((previous) => accepted(previous, result));
      },
      (reason) => {
        if (!active) return;
        finish.current = undefined;
        const transient =
          !(reason instanceof ApiError) ||
          reason.status >= 500 ||
          reason.status === 200;
        const message =
          transient && automatic
            ? "Нет связи с сервером. Оставьте страницу открытой, мы повторим сохранение."
            : errorText(reason);
        set((previous) => failed(previous, message, transient));
      },
    );
    return () => {
      active = false;
    };
  }, [sending]);

  useEffect(() => {
    if (!saved) return;
    finish.current?.();
    finish.current = undefined;
  }, [saved]);

  useEffect(() => {
    if (
      !automatic ||
      busy ||
      !dirty ||
      composing ||
      conflictKind ||
      manual ||
      (error && !retry)
    ) {
      started.current = 0;
      return;
    }
    const now = Date.now();
    started.current ||= now;
    const flush = () => {
      if (!retry || navigator.onLine) set(autosave);
    };
    const hide = () => {
      if (document.hidden) flush();
    };
    const timeout = window.setTimeout(
      flush,
      retry ? 5000 : Math.min(1000, Math.max(0, started.current + 5000 - now)),
    );
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("online", flush);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [
    automatic,
    busy,
    dirty,
    composing,
    conflictKind,
    manual,
    error,
    retry,
    text,
  ]);

  return {
    busy,
    dirty,
    saved,
    error,
    manual,
    conflict: conflictKind,
    remote: state.remote,
    value: (key: string) => text[key] ?? state.remote.values[key],
    change(key: string, value: string) {
      finish.current = undefined;
      set((previous) => edit(previous, key, value));
    },
    onCompositionStart: () => setComposing(true),
    onCompositionEnd: () => setComposing(false),
    submit(afterSave?: () => void) {
      if (busy || composing || conflictKind || !dirty) return;
      finish.current = afterSave;
      set(begin);
    },
    discard() {
      if (busy) return;
      setComposing(false);
      finish.current = undefined;
      set(editor(state.remote));
    },
    keepLocal: () => set(keepLocal),
  };
}
