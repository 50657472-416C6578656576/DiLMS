import { useEffect, useRef, useState } from 'react';
import { Cable, Plus, RefreshCw } from 'lucide-react';
import { api, read, RequestError, withKey, type Read } from '../../../shared/api/client';
import { useAccount, useRead, useRefresh } from '../../../shared/api/queries';
import { Field, Form, value, Waiting } from '../../../shared/ui';
import { guide, keys, platform } from '../model/setupInstruction';
import { ChatGPTSetup } from './ChatGPTSetup';
import { CopyValue } from './CopyValue';
import './integrations.css';

type Tunnel = Read<'/api/v2/tunnels'>['items'][number];
type ManagedTunnel = Extract<Tunnel, { version: number }>;
type Save = (command: () => Promise<unknown>, success: string, revoke?: boolean) => Promise<void>;

function useTunnelRoutes() {
  const admin = useAccount().role === 'support';
  const list = admin ? '/api/v2/admin/tunnels' : '/api/v2/tunnels';
  return { admin, list, item: `${list}/{tunnel_id}` } as const;
}

function tunnelError(cause: unknown) {
  // A response to a credential change must never echo the request or a proxy error.
  const error = cause instanceof RequestError ? cause : null;
  let message = 'Сервер не подтвердил изменение. Проверьте статус перед повторной попыткой.';
  if (error?.code === 'tunnel.config')
    message = 'Хранилище ключей не настроено. Проверьте настройки сервера DiLMS.';
  else if (error?.code === 'tunnel.exists')
    message = 'Такой ID уже добавлен или достигнут лимит туннелей. Проверьте список.';
  else if (error?.status === 409)
    message = 'Туннель уже изменён. Сверьте данные перед повторной попыткой.';
  else if (error?.denied) message = 'Туннель недоступен. Проверьте права и обновите список.';
  else if (error?.status === 422) message = 'Проверьте данные туннеля и введите ключ проекта заново.';
  else if (error?.status === 429) message = 'Слишком много запросов. Повторите позже.';
  return new RequestError(error?.status ?? 0, 'tunnel.change', message, error?.retryAfter);
}

function Credentials({
  item,
  save,
  disabled,
  onCancel,
}: {
  item?: ManagedTunnel;
  save: Save;
  disabled: boolean;
  onCancel: () => void;
}) {
  const key = useRef<HTMLInputElement>(null);
  const routes = useTunnelRoutes();
  return (
    <div
      className="mcp-editor"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || disabled) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <Form
        label={item ? 'Сохранить новый ключ' : 'Добавить'}
        version={item?.version ?? null}
        disabled={disabled}
        track={false}
        refresh={false}
        actions={
          <button type="button" className="quiet" disabled={disabled} onClick={onCancel}>
            Отмена
          </button>
        }
        run={async (form, commandId) => {
          // Keep the secret out of FormData, React state and any retry snapshot.
          const api_key = key.current?.value.trim() ?? '';
          if (key.current) key.current.value = '';
          if (!/^sk-[A-Za-z0-9_-]{16,509}$/.test(api_key) || api_key.startsWith('sk-admin-'))
            throw new RequestError(
              422,
              'tunnel.key',
              'Введите ограниченный ключ проекта OpenAI с префиксом sk-. Административный ключ не подходит.',
              0,
              ['tunnel_key'],
            );
          if (item) {
            await save(
              () =>
                read(
                  api.PATCH(routes.item, {
                    params: { path: { tunnel_id: item.id } },
                    body: { expected_version: item.version, api_key },
                  }),
                ),
              'Ключ заменён. После проверки связи отзовите прежний ключ в OpenAI Platform.',
            );
            return;
          }
          const name = value(form, 'name').trim();
          const tunnel_id = value(form, 'tunnel_id').trim();
          if (!name || name.toLowerCase().includes('sk-') || /dilms_[\w-]{48}/.test(name))
            throw new RequestError(
              422,
              'tunnel.invalid',
              'Укажите название без ключа или токена. Затем введите ключ ещё раз.',
              0,
              ['tunnel_name'],
            );
          if (!/^tunnel_(?:[a-z0-9]{4}_)?[a-z0-9]{32}$/.test(tunnel_id))
            throw new RequestError(
              422,
              'tunnel.invalid',
              'Скопируйте полный ID туннеля из OpenAI Platform и введите ключ ещё раз.',
              0,
              ['tunnel_id'],
            );
          await save(
            () =>
              read(
                api.POST(routes.list, {
                  headers: withKey(commandId),
                  body: { name, tunnel_id, api_key },
                }),
              ),
            'Туннель добавлен. Установка связи может занять несколько секунд.',
          );
        }}
      >
        {item ? (
          <p>Новый ключ заменит текущий ключ туннеля «{item.name}». Связь ненадолго прервётся.</p>
        ) : (
          <div className="mcp-fields">
            <Field
              label="Название туннеля"
              id="tunnel_name"
              name="name"
              autoFocus={routes.admin}
              required
              maxLength={60}
              autoComplete="off"
              defaultValue={routes.admin ? '' : 'Мой ChatGPT'}
            />
            <Field
              label="ID туннеля"
              name="tunnel_id"
              autoFocus={!routes.admin}
              placeholder="tunnel_…"
              required
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
            />
          </div>
        )}
        <label>
          {item ? 'Новый ключ проекта OpenAI' : 'Ключ проекта OpenAI'}
          <input
            ref={key}
            id="tunnel_key"
            autoFocus={!!item}
            type="password"
            required
            placeholder="sk-…"
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="none"
          />
        </label>
        <small>
          Используйте{' '}
          <a href={keys} target="_blank" rel="noreferrer">
            отдельный ключ проекта
          </a>{' '}
          только с правами Tunnels Read и Use. После сохранения посмотреть ключ в DiLMS нельзя. Не
          отправляйте его в чат.
        </small>
      </Form>
    </div>
  );
}

function TunnelActions({
  item,
  editing,
  configured,
  canUseCredentials,
  onRotate,
  save,
  disabled,
  busy,
}: {
  item: ManagedTunnel;
  editing: boolean;
  configured: boolean;
  canUseCredentials: boolean;
  onRotate: (trigger: HTMLButtonElement) => void;
  save: Save;
  disabled: boolean;
  busy: boolean;
}) {
  const path = { tunnel_id: item.id };
  const routes = useTunnelRoutes();
  return (
    <div className="inline mcp-actions">
      {(configured || item.enabled) && (
        <Form
          secondary
          disabled={disabled}
          refresh={false}
          confirm={
            item.enabled
              ? `Отключить туннель «${item.name}»? Доступ через него приостановится. Подключения OAuth сохранятся.`
              : `Включить туннель «${item.name}»? Действующие подключения снова получат доступ через него.`
          }
          label={item.enabled ? 'Отключить' : 'Включить'}
          run={() =>
            save(
              () =>
                read(
                  api.PATCH(routes.item, {
                    params: { path },
                    body: { expected_version: item.version, enabled: !item.enabled },
                  }),
                ),
              item.enabled ? 'Туннель отключён.' : 'Туннель включён.',
            )
          }
        />
      )}
      {canUseCredentials && (
        <button
          className="quiet"
          type="button"
          disabled={busy || (!editing && disabled)}
          aria-expanded={editing}
          onClick={(event) => onRotate(event.currentTarget)}
        >
          {editing ? 'Скрыть форму' : 'Сменить ключ'}
        </button>
      )}
      <div className="mcp-danger">
        <Form
          secondary
          disabled={disabled}
          refresh={false}
          label="Удалить"
          confirm={`Удалить туннель «${item.name}» из DiLMS? Ключ в студии будет удалён, а подключения OAuth через этот туннель отозваны. В OpenAI Platform туннель и ключ останутся. Прямые подключения сохранятся.`}
          run={() =>
            save(
              () =>
                api.DELETE(routes.item, {
                  params: {
                    path,
                    query: { expected_version: item.version },
                  },
                }),
              'Туннель удалён из DiLMS. Подключения через него отозваны.',
              true,
            )
          }
        />
      </div>
    </div>
  );
}

const statuses = {
  unknown: 'Статус неизвестен',
  disabled: 'Отключён',
  online: 'В сети',
  pending: 'Подключается',
  offline: 'Нет связи',
  error: 'Ошибка подключения',
};
function Status({ item, stale }: { item: Tunnel; stale: boolean }) {
  const status = stale ? 'unknown' : item.status;
  return (
    <span className="mcp-status" data-status={status}>
      {statuses[status]}
    </span>
  );
}

export function Tunnels({
  connections,
  onImport,
}: {
  connections?: Read<'/api/v2/connections'>['items'] | undefined;
  onImport?: () => void;
}) {
  const user = useAccount();
  const admin = user.role === 'support';
  const refresh = useRefresh();
  const query = useRead(['tunnels'], (signal) => read(api.GET('/api/v2/tunnels', { signal })), 15_000);
  const [editor, setEditor] = useState<'add' | number | null>(null);
  const editorTrigger = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const denied = query.error instanceof RequestError && query.error.denied;
  const items = denied ? undefined : query.data?.items;
  const configured = query.data?.server_configured === true;
  const full = query.data?.at_limit;
  const canUseCredentials = configured && (admin || query.data?.chatgpt_cimd === true);
  const canAdd = canUseCredentials && !full;
  const disabled = busy || query.isError;
  useEffect(() => {
    if (query.isError) setNotice('');
    if (query.isError || !canUseCredentials || (editor === 'add' && full)) setEditor(null);
  }, [query.isError, canUseCredentials, editor, full]);

  function toggle(target: 'add' | number, trigger: HTMLButtonElement) {
    editorTrigger.current = trigger;
    setNotice('');
    setEditor(editor === target ? null : target);
  }

  function cancelEditor() {
    setEditor(null);
    editorTrigger.current?.focus();
  }

  const save: Save = async (command, success, revoke) => {
    setBusy(true);
    setNotice('');
    try {
      await command();
      setEditor(null);
      setNotice(success);
    } catch (cause) {
      throw tunnelError(cause);
    } finally {
      await Promise.all([refresh('tunnels'), revoke && refresh('connections')]);
      setBusy(false);
    }
  };

  const addButton = canAdd && items && (
    <button
      type="button"
      disabled={busy || (editor !== 'add' && query.isError)}
      aria-expanded={editor === 'add'}
      onClick={(event) => toggle('add', event.currentTarget)}
    >
      {editor === 'add' ? (
        'Скрыть форму'
      ) : (
        <>
          <Plus size={18} /> Добавить туннель
        </>
      )}
    </button>
  );
  const management = (
    <>
      {query.isPending && <Waiting />}
      {query.isError && (
        <p role="alert" className="problem">
          {denied
            ? 'Нет доступа к туннелям.'
            : 'Не удалось обновить статус. Проверьте соединение и повторите попытку.'}
        </p>
      )}
      {notice && !busy && query.isSuccess && (
        <p role="status" className="hint">
          {notice}
        </p>
      )}
      {items && (
        <>
          {!configured && !query.isError && admin && (
            <p>
              Туннели не настроены на сервере. Для подключения нужны хранилище ключей и служба туннелей.
              После настройки обновите статус.
            </p>
          )}
          {!configured && !query.isError && !admin && query.data?.chatgpt_cimd && query.data.mcp_url && (
            <p>Добавление туннелей здесь недоступно. Используйте ссылку студии без ключа OpenAI.</p>
          )}
          {admin && !items.length && !query.isError && configured && (
            <p>Туннелей пока нет. Через туннель ChatGPT подключается к MCP-серверу DiLMS.</p>
          )}
          {full && !query.isError && (
            <p>
              Достигнут лимит туннелей в студии.
              {!admin &&
                query.data?.chatgpt_cimd &&
                query.data.mcp_url &&
                ' Можно подключиться по ссылке без ключа.'}
            </p>
          )}
          {admin && canAdd && editor === 'add' && !query.isError && (
            <Credentials save={save} disabled={disabled} onCancel={cancelEditor} />
          )}
          {items.length > 0 && (
            <ul className="mcp-list">
              {items.map((item) => (
                <li key={item.id} aria-label={item.name}>
                  <div className="inline between">
                    <div className="mcp-description">
                      <div className="inline">
                        {admin ? (
                          <h3>{item.name}</h3>
                        ) : (
                          <>
                            <strong>{item.name}</strong>
                            <small>{'version' in item ? 'Личный' : 'Общий'}</small>
                          </>
                        )}
                        <Status item={item} stale={query.isError} />
                      </div>
                      <CopyValue text={item.tunnel_id} label="Скопировать ID" />
                      {admin && 'version' in item && item.last_seen !== undefined && (
                        <small>
                          {item.last_seen ? (
                            <>
                              Последняя связь ·{' '}
                              <time dateTime={item.last_seen}>
                                {new Date(item.last_seen).toLocaleString('ru-RU')}
                              </time>
                            </>
                          ) : (
                            'Связи ещё не было'
                          )}
                        </small>
                      )}
                      {!admin &&
                        canUseCredentials &&
                        !query.isError &&
                        ['unknown', 'offline', 'error'].includes(item.status) && (
                          <p>
                            <small>
                              {item.status === 'error' && 'version' in item
                                ? 'Проверьте ID и права ключа в OpenAI Platform. При необходимости смените ключ.'
                                : 'version' in item
                                  ? 'Обновите статус через минуту. Проверьте ID и срок действия ключа. Если нужно, смените ключ.'
                                  : 'Обновите статус через минуту. Для подключения выберите туннель со статусом «В сети».'}
                            </small>
                          </p>
                        )}
                      {connections && !query.isError && (
                        <small>
                          {connections.some(
                            (connection) => connection.oauth && connection.tunnel_id === item.tunnel_id,
                          )
                            ? 'Есть разрешение OAuth для вашего аккаунта'
                            : 'У вас пока нет подключения OAuth через этот туннель'}
                        </small>
                      )}
                    </div>
                    {'version' in item && (
                      <TunnelActions
                        item={item}
                        editing={editor === item.id}
                        configured={configured}
                        canUseCredentials={canUseCredentials}
                        onRotate={(trigger) => toggle(item.id, trigger)}
                        save={save}
                        disabled={disabled}
                        busy={busy}
                      />
                    )}
                  </div>
                  {!query.isError && canUseCredentials && 'version' in item && editor === item.id && (
                    <Credentials item={item} save={save} disabled={disabled} onCancel={cancelEditor} />
                  )}
                </li>
              ))}
            </ul>
          )}
          {!admin && canAdd && !query.isError && (
            <>
              <div className="inline">{addButton}</div>
              {editor === 'add' && (
                <Credentials save={save} disabled={disabled} onCancel={cancelEditor} />
              )}
            </>
          )}
          <div className="inline between">
            {admin && configured && (
              <details className="mcp-guide">
                <summary>Как настроить туннель</summary>
                <ol>
                  <li>
                    Создайте туннель в{' '}
                    <a href={platform} target="_blank" rel="noreferrer">
                      OpenAI Platform
                    </a>{' '}
                    с правами Tunnels Read и Manage. Свяжите его с нужным рабочим пространством ChatGPT.
                  </li>
                  <li>
                    Скопируйте Tunnel ID и создайте{' '}
                    <a href={keys} target="_blank" rel="noreferrer">
                      отдельный ключ проекта
                    </a>{' '}
                    только с правами Tunnels Read и Use. В «Добавить туннель» укажите ID и ключ.
                  </li>
                  <li>
                    Дождитесь статуса «В сети». Каждый пользователь подтверждает доступ к DiLMS через
                    OAuth отдельно.
                  </li>
                </ol>
                <a href={guide} target="_blank" rel="noreferrer">
                  Инструкция OpenAI
                </a>
              </details>
            )}
            <small>
              {query.isError ? 'Последние данные' : 'Проверено'} ·{' '}
              {new Date(query.dataUpdatedAt).toLocaleTimeString(
                'ru-RU',
                admin ? {} : { timeZone: user.timezone },
              )}
            </small>
          </div>
        </>
      )}
    </>
  );
  const title = admin ? 'Туннели OpenAI' : 'Подключить ChatGPT';
  return (
    <section className="paper stack mcp-tunnels" aria-label={title}>
      <div className="inline between">
        <h2 className="inline">
          <Cable size={22} /> {title}
        </h2>
        <div className="inline mcp-controls">
          <button
            type="button"
            className="link"
            aria-label="Обновить статус"
            disabled={busy || query.isFetching}
            onClick={() => {
              setNotice('');
              void query.refetch();
              if (!admin) void refresh('connections');
            }}
          >
            <RefreshCw size={16} className={query.isFetching ? 'spinner' : ''} />
            <span>
              Обновить<span className="mcp-refresh-detail"> статус</span>
            </span>
          </button>
          {admin && addButton}
        </div>
      </div>
      {admin ? (
        management
      ) : (
        <ChatGPTSetup page={query.isSuccess ? query.data : undefined} onImport={onImport}>
          {management}
        </ChatGPTSetup>
      )}
    </section>
  );
}
