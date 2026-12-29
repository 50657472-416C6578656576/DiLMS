import { tr } from '../i18n';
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
import { ConfirmDialog } from './Dialog';
import { useWarnOnLeave } from '../lib/navigation';
import { fieldName, uiText } from './text';
export { fieldName, kindName, statusName, uiText } from './text';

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
      <LoaderCircle className="spinner" size={18} />
      {tr(' Загружаем…')}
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
          {uiText.actions.retry}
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
        <LockKeyhole size={15} />
        {tr(' Только мне')}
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
  // Existing records with an explicit commit. Creating and sending stay available immediately.
  showOnEdit?: boolean;
  success?: string | false;
  disabled?: boolean;
  // Only for commands whose server checks the original key before validating versions again.
  replayAfterRefresh?: boolean;
  previewError?: string | false;
  refresh?: boolean;
  reset?: boolean;
  track?: boolean;
  version?: string | number | null;
  commandScope?: string;
  actions?: ReactNode;
  compare?: ReactNode;
  onEdit?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}
export function Form({
  run,
  label = uiText.actions.save,
  children,
  confirm,
  secondary,
  showOnEdit = false,
  success = uiText.actions.saved,
  disabled,
  replayAfterRefresh,
  previewError,
  refresh = true,
  reset,
  track = true,
  version,
  commandScope,
  actions,
  compare,
  onEdit,
  onDirtyChange,
}: FormProps) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  type Pending = { message: string; version: FormProps['version']; command: () => Promise<unknown> };
  const [question, setQuestion] = useState<Pending>();
  const accepted = useRef<Pending | undefined>(undefined);
  useLayoutEffect(() => {
    if (question && (disabled || version !== question.version || !confirm)) setQuestion(undefined);
  }, [question, version, disabled, confirm]);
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
  const snapshot = useRef<(() => Promise<unknown>) | null>(null);
  const activeScope = useRef(commandScope);
  const replaying = replayAfterRefresh && !!snapshot.current && commandScope === activeScope.current;
  const stale = !replaying && dirty && version !== original.current;
  const invalidPreview = !replaying && previewError;
  // Controls outside the form can change the command even while its fieldset is disabled.
  useLayoutEffect(() => {
    if (activeScope.current === commandScope) return;
    activeScope.current = commandScope;
    snapshot.current = null;
    setQuestion(undefined);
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
    <>
      <form
        ref={formRef}
        data-dirty={(track && dirty) || undefined}
        data-pending={busy || undefined}
        className="command"
        onChange={() => {
          if (!dirty) original.current = initial.current = version;
          setQuestion(undefined);
          markDirty(true);
          setDone(false);
          setError(undefined);
          snapshot.current = null;
          onEdit?.();
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          if (showOnEdit && !dirty) return;
          if (locked.current || retryAt || stale || disabled || invalidPreview) return;
          const form = event.currentTarget;
          const data = new FormData(form);
          const key = crypto.randomUUID();
          // Bind the confirmation to exactly the data, versions and command seen on first submit.
          const command = accepted.current?.command ?? snapshot.current ?? (() => run(data, key));
          if (confirm) {
            const message = typeof confirm === 'string' ? confirm : confirm(data);
            if (!accepted.current) {
              setQuestion({ message, version, command });
              return;
            }
            if (accepted.current.message !== message || accepted.current.version !== version) return;
          }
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
              (!(cause instanceof RequestError) ||
                cause.uncertain ||
                cause.status === 409 ||
                cause.denied)
            )
              await client.invalidateQueries();
            if (commandScope === activeScope.current && (refresh || replayAfterRefresh))
              snapshot.current = !(cause instanceof RequestError) || cause.uncertain ? command : null;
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
              <strong>{tr('Данные изменились')}</strong>
              {compare}
              <div className="inline">
                <button type="button" className="quiet" onClick={clear}>
                  {tr('Загрузить с сервера')}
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
                    {tr('Оставить мой вариант')}
                  </button>
                )}
              </div>
            </div>
          )}
          {invalidPreview && <p role="alert">{invalidPreview}</p>}
          {replaying && (
            <p>{tr('Повтор отправит тот же запрос. Уже выполненная операция не продублируется.')}</p>
          )}
          {error != null && <Problem error={error} />}
          <div className="inline" hidden={showOnEdit && !dirty && !done}>
            <button
              hidden={showOnEdit && !dirty}
              data-save={showOnEdit || label === uiText.actions.save || undefined}
              type="submit"
              className={secondary ? 'quiet' : ''}
              disabled={disabled || stale || !!invalidPreview || !!retryAt}
            >
              {busy
                ? uiText.actions.saving
                : retryAt
                  ? tr('Подождите…')
                  : snapshot.current
                    ? tr('Повторить отправку')
                    : label}
            </button>
            {actions}
            {done && !busy && !stale && success && (children || success !== uiText.actions.saved) && (
              <small role="status">{success}</small>
            )}
          </div>
        </fieldset>
      </form>
      {question !== undefined && !stale && !disabled && !invalidPreview && (
        <ConfirmDialog
          message={question.message}
          cancel={() => setQuestion(undefined)}
          accept={() => {
            accepted.current = question;
            setQuestion(undefined);
            // Revalidate the live form and its current command before committing.
            try {
              formRef.current?.requestSubmit();
            } finally {
              accepted.current = undefined;
            }
          }}
        />
      )}
    </>
  );
}
