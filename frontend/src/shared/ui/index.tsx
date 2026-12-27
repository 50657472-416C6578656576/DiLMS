import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ComponentProps,
} from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { CircleAlert, LoaderCircle, LockKeyhole } from 'lucide-react';
import { RequestError, message } from '../api/client';
import { useWarnOnLeave } from '../lib/navigation';
import { fieldName, ru } from './text';
export { fieldName, kindName, statusName, ru } from './text';

export const value = (form: FormData, key: string) => String(form.get(key) ?? '');
export const number = (form: FormData, key: string) => Number(form.get(key));
export const files = (form: FormData, key = 'attachments') =>
  form.getAll(key).filter((file): file is File => file instanceof File && file.size > 0);

export function Field({
  name,
  label,
  ...props
}: ComponentProps<'input'> & { name: string; label?: string }) {
  return (
    <label>
      {label ?? fieldName(name)}
      <input name={name} {...props} />
    </label>
  );
}
export function Note({
  name,
  label,
  ...props
}: ComponentProps<'textarea'> & { name: string; label?: string }) {
  return (
    <label>
      {label ?? fieldName(name)}
      <textarea name={name} {...props} />
    </label>
  );
}
export function Zone({ zone }: { zone?: string }) {
  const [id] = useState(() => crypto.randomUUID());
  return (
    <>
      <Field
        name="timezone"
        defaultValue={zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
        list={id}
        required
      />
      <datalist id={id}>
        {['UTC', ...Intl.supportedValuesOf('timeZone')].map((item) => (
          <option key={item}>{item}</option>
        ))}
      </datalist>
    </>
  );
}
export function Waiting() {
  return (
    <p role="status" className="inline">
      <LoaderCircle className="spinner" size={18} /> Загружаем…
    </p>
  );
}
export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <CircleAlert size={18} />
      <span>
        {message(error)}
        {error instanceof RequestError &&
          error.fields.length > 0 &&
          ' · ' + error.fields.map(fieldName).join(', ')}
      </span>
      {retry && (
        <button className="quiet" type="button" onClick={retry}>
          {ru.actions.retry}
        </button>
      )}
    </div>
  );
}
export function Remote<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Waiting />;
  if (query.isError && (!query.data || (query.error instanceof RequestError && query.error.denied)))
    return <Problem error={query.error} retry={() => void query.refetch()} />;
  if (query.data == null) return null;
  return (
    <>
      {query.isError && <Problem error={query.error} retry={() => void query.refetch()} />}
      {children(query.data)}
    </>
  );
}
export function Private({ children }: { children: ReactNode }) {
  return (
    <section className="paper private stack">
      <div className="eyebrow">
        <LockKeyhole size={15} /> Только мне
      </div>
      {children}
    </section>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

interface FormProps {
  run: (data: FormData, key: string) => Promise<unknown>;
  label?: ReactNode;
  children?: ReactNode;
  confirm?: string | ((data: FormData) => string);
  secondary?: boolean;
  success?: string | false;
  disabled?: boolean;
  refresh?: boolean;
  reset?: boolean;
  track?: boolean;
  version?: string | number | null;
  commandScope?: string;
  compare?: ReactNode;
  onEdit?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}
export function Form({
  run,
  label = ru.actions.save,
  children,
  confirm,
  secondary,
  success = ru.actions.saved,
  disabled,
  refresh = true,
  reset,
  track = true,
  version,
  commandScope,
  compare,
  onEdit,
  onDirtyChange,
}: FormProps) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>();
  const [dirty, setDirty] = useState(false);
  function markDirty(next: boolean) {
    if (dirty !== next) onDirtyChange?.(next);
    setDirty(next);
  }
  const [revision, setRevision] = useState(0);
  const original = useRef(version);
  const initial = useRef(version);
  const [, redraw] = useState(0);
  const [retryAt, setRetryAt] = useState(0);
  const locked = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    // A disabled fieldset cannot receive focus until the command has settled.
    if (busy || !(error instanceof RequestError) || !error.fields[0]) return;
    const field = formRef.current?.elements.namedItem(error.fields[0]);
    if (field instanceof HTMLElement) field.focus();
  }, [busy, error]);
  const stale = dirty && version !== original.current;
  const snapshot = useRef<(() => Promise<unknown>) | null>(null);
  const activeScope = useRef(commandScope);
  // Controls outside the form can change the command even while its fieldset is disabled.
  useLayoutEffect(() => {
    if (activeScope.current === commandScope) return;
    activeScope.current = commandScope;
    snapshot.current = null;
    setDone(false);
    setError(undefined);
  }, [commandScope]);
  useWarnOnLeave(track && dirty);
  useEffect(() => {
    if (!retryAt) return;
    const id = window.setTimeout(() => setRetryAt(0), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(id);
  }, [retryAt]);
  const clear = () => {
    setRevision((v) => v + 1);
    markDirty(false);
    setError(undefined);
    snapshot.current = null;
  };
  return (
    <form
      ref={formRef}
      className="command"
      onChange={() => {
        if (!dirty) original.current = initial.current = version;
        markDirty(true);
        setDone(false);
        setError(undefined);
        snapshot.current = null;
        onEdit?.();
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (locked.current || retryAt || stale || disabled) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        if (confirm && !window.confirm(typeof confirm === 'string' ? confirm : confirm(data))) return;
        const key = crypto.randomUUID();
        const command = snapshot.current ?? (() => run(data, key));
        locked.current = true;
        setBusy(true);
        setError(undefined);
        setDone(false);
        try {
          await command();
          snapshot.current = null;
          if (commandScope === activeScope.current) {
            markDirty(false);
            setDone(true);
            if (reset) {
              form.reset();
              setRevision((v) => v + 1);
            }
          }
          if (refresh) await client.invalidateQueries();
        } catch (cause) {
          if (commandScope === activeScope.current) setError(cause);
          if (commandScope === activeScope.current && cause instanceof RequestError) {
            if (cause.retryAfter) setRetryAt(Date.now() + cause.retryAfter);
          }
          if (
            refresh &&
            (!(cause instanceof RequestError) || cause.uncertain || cause.status === 409 || cause.denied)
          )
            await client.invalidateQueries();
          if (
            commandScope === activeScope.current &&
            refresh &&
            (!(cause instanceof RequestError) || cause.uncertain)
          )
            snapshot.current = command;
        } finally {
          locked.current = false;
          setBusy(false);
        }
      }}
    >
      <fieldset
        className="stack"
        disabled={busy}
        key={revision + '-' + (dirty ? initial.current : version)}
      >
        {children}
        {stale && (
          <div role="alert" className="conflict stack">
            <strong>Данные изменились</strong>
            {compare}
            <div className="inline">
              <button type="button" className="quiet" onClick={clear}>
                Загрузить с сервера
              </button>
              {compare && !disabled && (
                <button
                  type="button"
                  className="quiet"
                  onClick={() => {
                    original.current = version;
                    setError(null);
                    snapshot.current = null;
                    redraw((v) => v + 1);
                  }}
                >
                  Оставить мой вариант
                </button>
              )}
            </div>
          </div>
        )}
        {error != null && <Problem error={error} />}
        <div className="inline">
          <button
            type="submit"
            className={secondary ? 'quiet' : ''}
            disabled={disabled || stale || !!retryAt}
          >
            {busy
              ? ru.actions.saving
              : retryAt
                ? 'Подождите…'
                : snapshot.current
                  ? 'Повторить отправку'
                  : label}
          </button>
          {done && !stale && success && (children || success !== ru.actions.saved) && (
            <small role="status">{success}</small>
          )}
        </div>
      </fieldset>
    </form>
  );
}
