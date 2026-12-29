import { tr } from '../i18n';
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { message } from '../api/client';
import { useWarnOnLeave } from '../lib/navigation';
import { fieldName, uiText } from './text';

type Snapshot = { value: string; version: number | null; target?: number };
type Editor<T extends Snapshot> = {
  base: T;
  server: T;
  text: string;
  pending: boolean;
  resend: boolean;
  saved: boolean;
  error: string | null;
  due: number;
};

function clean<T extends Snapshot>(server: T): Editor<T> {
  return {
    base: server,
    server,
    text: server.value,
    pending: false,
    resend: false,
    saved: false,
    error: null,
    due: 0,
  };
}
function same(a: Snapshot, b: Snapshot) {
  return a.target === b.target && a.version === b.version && a.value === b.value;
}
function changed(state: Editor<Snapshot>) {
  return (
    state.pending ||
    state.resend ||
    !!state.error ||
    state.text !== state.base.value ||
    !same(state.base, state.server)
  );
}

// Keep the first edit's base separate from background reads and the last request in flight.
// The parent keys the editor by recipient. A target change within it only permits discarding the draft.
export function useAutoNote<T extends Snapshot>(
  source: T,
  save: (base: T, text: string, signal: AbortSignal) => Promise<T>,
  refresh?: () => Promise<void>,
) {
  const [state, setState] = useState(() => clean(source));
  const [composing, setComposing] = useState(false);
  const observed = useRef(source);
  const request = useRef<AbortController | null>(null);
  const { base, server, text, pending, error, due } = state;
  const dirty = changed(state);
  const conflict = !same(base, server);
  useWarnOnLeave(dirty);
  useLayoutEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (same(source, observed.current)) return;
    if (source.target !== observed.current.target) {
      request.current?.abort();
      request.current = null;
    }
    observed.current = source;
    setState((prev) => {
      if (same(prev.server, source)) return prev;
      if (prev.pending && prev.base.target !== source.target)
        return { ...prev, pending: false, error: tr('Сохранение не подтверждено.'), server: source };
      if (prev.server.target === source.target && (prev.server.version ?? -1) > (source.version ?? -1))
        return prev;
      return changed(prev) ? { ...prev, server: source } : clean(source);
    });
  }, [source]);

  const ready = dirty && !pending && !conflict && !error && !composing && base.target === source.target;
  const send = useEffectEvent(async () => {
    if (!ready || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setState((prev) => ({ ...prev, pending: true, resend: false }));
    try {
      const saved = await save(base, text, controller.signal);
      if (controller.signal.aborted) return;
      setState((prev) => ({
        ...prev,
        pending: false,
        saved: saved.value === text,
        error: saved.value === text ? null : tr('Сервер подтвердил другой текст. Сравните варианты.'),
        base: saved,
        server: same(prev.server, base) ? saved : prev.server,
      }));
    } catch (cause) {
      if (controller.signal.aborted) return;
      setState((prev) => ({ ...prev, pending: false, error: message(cause) }));
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) void refresh?.();
    }
  });
  useEffect(() => {
    if (!ready) return;
    const delay = due - Date.now();
    if (delay <= 0) {
      void send();
      return;
    }
    const timer = window.setTimeout(() => void send(), delay);
    return () => window.clearTimeout(timer);
  }, [ready, due]);

  return {
    ...state,
    dirty,
    conflict,
    setComposing,
    edit(value: string) {
      const due = Date.now() + 750;
      setState((prev) => ({ ...prev, text: value, due, saved: false }));
    },
    flush() {
      setState((prev) => ({ ...prev, due: 0 }));
    },
    reload() {
      setState(clean(server));
    },
    retry() {
      // Reverting while a write is in flight still needs confirmation if its response was lost.
      setState((prev) => ({ ...prev, base: server, resend: true, due: 0, error: null }));
    },
  };
}

export function AutoNote({
  editor,
  name,
  label = fieldName(name) ?? name,
  rows,
  maxLength = 32000,
  compare,
  children,
}: {
  editor: ReturnType<typeof useAutoNote>;
  name: string;
  label?: string;
  rows?: number;
  maxLength?: number;
  compare?: ReactNode;
  children?: ReactNode;
}) {
  const id = useId();
  const { base, server, text, dirty, pending, saved, error, conflict } = editor;
  const replaced = base.target !== server.target;
  const showError = !pending && !!(error || conflict);
  return (
    <div className="auto-note stack" data-dirty={dirty || undefined} data-pending={pending || undefined}>
      <div className="auto-note-heading">
        <label htmlFor={id}>{label}</label>
        {!showError && (
          <small id={id + '-status'} role="status" hidden={!dirty && !saved}>
            {pending
              ? uiText.editor.saving
              : dirty
                ? uiText.editor.dirty
                : saved
                  ? uiText.editor.clean
                  : ''}
          </small>
        )}
      </div>
      <textarea
        rows={rows}
        id={id}
        name={name}
        aria-describedby={id + '-status'}
        maxLength={maxLength}
        value={text}
        onChange={(event) => editor.edit(event.currentTarget.value)}
        onCompositionStart={() => editor.setComposing(true)}
        onCompositionEnd={(event) => {
          editor.edit(event.currentTarget.value);
          editor.setComposing(false);
        }}
        onBlur={editor.flush}
      />
      {showError ? (
        <div id={id + '-status'} role="alert" className="conflict stack">
          <strong>
            {replaced
              ? tr('Тема встречи изменилась. Скопируйте свой текст перед загрузкой новой заметки.')
              : conflict
                ? tr('Данные изменились')
                : error}
          </strong>
          {compare ?? (
            <p className="phrase">
              {conflict ? tr('На сервере') : tr('Последнее подтверждение')} ·{' '}
              {server.value || tr('Пусто')}
            </p>
          )}
          <div className="inline">
            {conflict && (
              <button type="button" className="quiet" onClick={editor.reload}>
                {tr('Загрузить с сервера')}
              </button>
            )}
            {!replaced && (
              <button type="button" className="quiet" onClick={editor.retry}>
                {conflict ? tr('Оставить мой вариант') : tr('Повторить отправку')}
              </button>
            )}
          </div>
        </div>
      ) : (
        children
      )}
    </div>
  );
}
