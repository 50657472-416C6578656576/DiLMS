import { useRef, useState } from 'react';
import { Cable, Plus, RefreshCw } from 'lucide-react';
import { api, read, RequestError, withKey, type Read } from '../../../shared/api/client';
import { useAccount, useRead, useRefresh } from '../../../shared/api/queries';
import { Field, Form, value, Waiting } from '../../../shared/ui';
import { CopyValue } from './CopyValue';
import './integrations.css';

type Tunnel = Read<'/api/v2/tunnels'>['items'][number];
type AdminTunnel = Extract<Tunnel, { version: number }>;
type Save = (command: () => Promise<unknown>, success: string) => Promise<void>;
const limit = 4;
const platform = 'https://platform.openai.com/settings/organization/tunnels';
const keys = 'https://platform.openai.com/settings/organization/api-keys';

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

function Credentials({ item, save, disabled }: { item?: AdminTunnel; save: Save; disabled: boolean }) {
  const key = useRef<HTMLInputElement>(null);
  return (
    <div className="mcp-editor">
      <Form
        label={item ? 'Сохранить новый ключ' : 'Добавить'}
        version={item?.version ?? null}
        disabled={disabled}
        track={false}
        refresh={false}
        run={async (form, commandId) => {
          // Keep the secret out of FormData, React state and any retry snapshot.
          const api_key = key.current?.value.trim() ?? '';
          if (key.current) key.current.value = '';
          if (!/^sk-[A-Za-z0-9_-]{16,509}$/.test(api_key) || api_key.startsWith('sk-admin-'))
            throw new RequestError(
              422,
              'tunnel.key',
              'Введите ограниченный ключ проекта OpenAI с префиксом sk-. Административный ключ не подходит.',
            );
          if (item) {
            await save(
              () =>
                api.PATCH('/api/v2/admin/tunnels/{tunnel_id}', {
                  params: { path: { tunnel_id: item.id } },
                  body: { expected_version: item.version, api_key },
                }),
              'Ключ заменён. После проверки связи отзовите прежний ключ в OpenAI Platform.',
            );
            return;
          }
          const name = value(form, 'name').trim();
          const tunnel_id = value(form, 'tunnel_id').trim();
          if (
            !name ||
            name.includes('sk-') ||
            /dilms_[\w-]{48}/.test(name) ||
            !/^tunnel_(?:[a-z0-9]{4}_)?[a-z0-9]{32}$/.test(tunnel_id)
          )
            throw new RequestError(
              422,
              'tunnel.invalid',
              'Укажите название без ключа, скопируйте полный ID из OpenAI Platform и введите ключ ещё раз.',
            );
          await save(
            () =>
              api.POST('/api/v2/admin/tunnels', {
                headers: withKey(commandId),
                body: { name, tunnel_id, api_key },
              }),
            'Туннель добавлен. Установка связи может занять несколько секунд.',
          );
        }}
      >
        {item ? (
          <p>Новый ключ заменит текущий ключ туннеля «{item.name}». Связь ненадолго прервётся.</p>
        ) : (
          <div className="mcp-fields">
            <Field label="Название туннеля" name="name" required maxLength={60} autoComplete="off" />
            <Field
              label="ID туннеля"
              name="tunnel_id"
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
  onRotate,
  save,
  disabled,
  busy,
}: {
  item: AdminTunnel;
  editing: boolean;
  configured: boolean;
  onRotate: () => void;
  save: Save;
  disabled: boolean;
  busy: boolean;
}) {
  const path = { tunnel_id: item.id };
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
                api.PATCH('/api/v2/admin/tunnels/{tunnel_id}', {
                  params: { path },
                  body: { expected_version: item.version, enabled: !item.enabled },
                }),
              item.enabled ? 'Туннель отключён.' : 'Туннель включён.',
            )
          }
        />
      )}
      {configured && (
        <button
          className="quiet"
          type="button"
          disabled={busy || (!editing && disabled)}
          aria-expanded={editing}
          onClick={onRotate}
        >
          {editing ? 'Отмена' : 'Сменить ключ'}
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
                api.DELETE('/api/v2/admin/tunnels/{tunnel_id}', {
                  params: {
                    path,
                    query: { expected_version: item.version },
                  },
                }),
              'Туннель удалён из DiLMS. Подключения через него отозваны.',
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
  offline: 'Нет связи',
};
function Status({ item, stale }: { item: Tunnel; stale: boolean }) {
  const status = stale ? 'unknown' : !item.enabled ? 'disabled' : item.online ? 'online' : 'offline';
  return (
    <span className="mcp-status" data-status={status}>
      {statuses[status]}
    </span>
  );
}

export function Tunnels() {
  const user = useAccount();
  const admin = user.role === 'support';
  const refresh = useRefresh();
  const query = useRead(['tunnels'], (signal) => read(api.GET('/api/v2/tunnels', { signal })), 15_000);
  const [editor, setEditor] = useState<'add' | number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const denied = query.error instanceof RequestError && query.error.denied;
  const items = denied ? undefined : query.data?.items;
  const configured = query.data?.server_configured === true;
  const full = !!items && items.length >= limit;
  const disabled = busy || query.isError;

  function toggle(target: 'add' | number) {
    setNotice('');
    setEditor(editor === target ? null : target);
  }

  const save: Save = async (command, success) => {
    setBusy(true);
    setNotice('');
    try {
      await command();
      setEditor(null);
      setNotice(success);
    } catch (cause) {
      throw tunnelError(cause);
    } finally {
      await refresh('tunnels');
      setBusy(false);
    }
  };

  return (
    <section className="paper stack mcp-tunnels" aria-label="Туннели OpenAI">
      <div className="inline between">
        <h2 className="inline">
          <Cable size={22} /> Туннели OpenAI
        </h2>
        <div className="inline mcp-controls">
          <button
            type="button"
            className="link"
            aria-label="Обновить статус"
            disabled={busy || query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={16} className={query.isFetching ? 'spinner' : ''} />
            <span>
              Обновить<span className="mcp-refresh-detail"> статус</span>
            </span>
          </button>
          {admin && configured && items && (!full || editor === 'add') && (
            <button
              type="button"
              disabled={busy || (editor !== 'add' && query.isError)}
              aria-expanded={editor === 'add'}
              onClick={() => toggle('add')}
            >
              {editor === 'add' ? (
                'Отмена'
              ) : (
                <>
                  <Plus size={18} /> Добавить туннель
                </>
              )}
            </button>
          )}
        </div>
      </div>
      {query.isPending && <Waiting />}
      {query.isError && (
        <p role="alert" className="problem">
          {denied
            ? 'Нет доступа к туннелям.'
            : 'Не удалось обновить статус. Проверьте соединение и повторите попытку.'}
        </p>
      )}
      {notice && (
        <p role="status" className="hint">
          {notice}
        </p>
      )}
      {items && (
        <>
          {admin && !configured && !query.isError && (
            <p>
              Туннели не настроены на сервере. Для подключения нужны хранилище ключей и служба туннелей.
              После настройки обновите статус.
            </p>
          )}
          {!items.length && !query.isError && (!admin || configured) && (
            <p>
              Туннелей пока нет. Через туннель ChatGPT подключается к MCP-серверу DiLMS.
              {!admin && ' Добавить туннель может технический администратор.'}
            </p>
          )}
          {admin && full && <p>Достигнут лимит туннелей в студии ({limit}).</p>}
          {admin && configured && editor === 'add' && (
            <Credentials save={save} disabled={disabled || full} />
          )}
          {items.length > 0 && (
            <ul className="mcp-list">
              {items.map((item) => (
                <li key={item.id} aria-label={item.name}>
                  <div className="inline between">
                    <div className="mcp-description">
                      <div className="inline">
                        <h3>{item.name}</h3>
                        <Status item={item} stale={query.isError} />
                      </div>
                      <CopyValue text={item.tunnel_id} label="Скопировать ID" />
                    </div>
                    {admin && 'version' in item && (
                      <TunnelActions
                        item={item}
                        editing={editor === item.id}
                        configured={configured}
                        onRotate={() => toggle(item.id)}
                        save={save}
                        disabled={disabled}
                        busy={busy}
                      />
                    )}
                  </div>
                  {admin && configured && 'version' in item && editor === item.id && (
                    <Credentials item={item} save={save} disabled={disabled} />
                  )}
                </li>
              ))}
            </ul>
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
                    Скопируйте Tunnel ID, выберите «Добавить туннель» и укажите ID и ограниченный ключ
                    проекта.
                  </li>
                  <li>
                    Дождитесь статуса «В сети». Каждый пользователь подтверждает доступ к DiLMS через
                    OAuth отдельно.
                  </li>
                </ol>
              </details>
            )}
            <small>
              Проверено ·{' '}
              {new Date(query.dataUpdatedAt).toLocaleTimeString(
                'ru-RU',
                admin ? {} : { timeZone: user.timezone },
              )}
            </small>
          </div>
        </>
      )}
    </section>
  );
}
