import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, Plug } from 'lucide-react';
import { api, read, collect, RequestError, type Body } from '../../../shared/api/client';
import { useAccount, useRead, useRefresh } from '../../../shared/api/queries';
import { Form, Remote, Field, value } from '../../../shared/ui';
import { dateLabel } from '../../../shared/lib/time';
import { Drafts } from './Drafts';
import { Tunnels } from './Tunnels';
import { CopyValue } from './CopyValue';

type Grants = Body<'/api/v2/connections'>['grants'];
const flags = ['read_lessons', 'read_answers', 'read_notes', 'read_profile_notes'] as const;
const labels = {
  read_lessons: 'Материалы и расписание',
  read_answers: 'Сданные ответы',
  read_notes: 'Личные заметки к урокам',
  read_profile_notes: 'Личные записи в карточках',
};
function GrantsFields({ current }: { current?: Grants }) {
  return (
    <>
      {flags.map((flag) => (
        <label key={flag}>
          <input name={flag} type="checkbox" defaultChecked={current?.[flag]} />
          {labels[flag]}
        </label>
      ))}
    </>
  );
}
function grants(data: FormData): Grants {
  return {
    read_lessons: data.has('read_lessons'),
    read_answers: data.has('read_answers'),
    read_notes: data.has('read_notes'),
    read_profile_notes: data.has('read_profile_notes'),
  };
}

async function connectionRequest<T>(request: Promise<T>, fallback: string) {
  try {
    return await request;
  } catch (cause) {
    const error = cause instanceof RequestError ? cause : null;
    let message = fallback;
    if (error?.denied) message = 'Подключение недоступно. Проверьте права и обновите список.';
    else if (error?.code === 'grant.dependency')
      message = 'Сначала разрешите чтение материалов и расписания.';
    else if (error?.code === 'connection.changed')
      message = 'Разрешения изменились. Сверьте их с текущими перед сохранением.';
    throw new RequestError(error?.status ?? 0, 'connection.error', message, error?.retryAfter);
  }
}

export function Connections() {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const draftImport = useRef<HTMLDetailsElement>(null);
  const [issued, setIssued] = useState<{ id: number; token: string } | null>(null);
  const [notice, setNotice] = useState('');
  const refresh = useRefresh();
  const query = useRead(
    ['connections'],
    (signal) =>
      connectionRequest(
        collect((cursor) =>
          read(api.GET('/api/v2/connections', { signal, params: { query: cursor ? { cursor } : {} } })),
        ),
        'Не удалось обновить список подключений.',
      ),
    teacher ? 15_000 : undefined,
  );
  const denied = query.error instanceof RequestError && query.error.denied;
  useEffect(() => {
    if (denied) {
      setIssued(null);
      setNotice('');
    }
  }, [denied, issued, notice]);

  const local = (
    <section className="paper stack">
      <h2 className="inline">
        <KeyRound size={21} /> Локальный доступ
      </h2>
      <p>
        {teacher &&
          'Для ChatGPT через туннель локальный токен не нужен. По умолчанию доступны только предложения. '}
        Токен для MCP-клиента действует 30 дней. DiLMS покажет его только один раз.
      </p>
      {issued && !denied ? (
        <div className="token stack">
          <strong role="status">Подключение создано</strong>
          <p>Скопируйте токен в настройки клиента. Не отправляйте его в чат.</p>
          <CopyValue text={issued.token} label="Скопировать токен" />
          <div className="inline">
            <button type="button" className="quiet" onClick={() => setIssued(null)}>
              Скрыть токен
            </button>
          </div>
        </div>
      ) : (
        <Form
          label="Создать подключение"
          disabled={query.isError || query.isPending}
          refresh={false}
          run={async (data) => {
            setNotice('');
            const name = value(data, 'name').trim();
            if (!name || /sk-[\w-]{16,}|dilms_[\w-]{48}/.test(name))
              throw new RequestError(422, 'connection.name', 'Укажите название без ключа или токена.');
            try {
              const { id, token } = await connectionRequest(
                read(
                  api.POST('/api/v2/connections', {
                    body: { name, grants: grants(data) },
                  }),
                ),
                'Не удалось получить токен. Проверьте список подключений перед новой попыткой.',
              );
              setIssued({ id, token });
            } finally {
              await refresh('connections');
            }
          }}
        >
          <Field
            name="name"
            label="Название"
            placeholder="Например, рабочий ноутбук"
            maxLength={100}
            required
          />
          {teacher && <GrantsFields />}
        </Form>
      )}
    </section>
  );
  const list = (
    <section className="paper stack">
      <h2 className="inline">
        <Plug size={21} /> Мои подключения
      </h2>
      {notice && !denied && (
        <p role="status" className="hint">
          {notice}
        </p>
      )}
      <Remote query={query}>
        {(items) =>
          teacher && query.isError ? null : items.length ? (
            <ul className="mcp-list">
              {items.map((item) => (
                <li key={item.id} aria-label={item.name}>
                  <div className="inline between">
                    <div className="mcp-description">
                      <h3>{item.name}</h3>
                      <p>
                        {item.oauth ? 'OAuth · токен' : 'Локальный токен'} до{' '}
                        {dateLabel(item.expires_at, user.timezone)}
                      </p>
                      {item.refresh_expires_at && (
                        <p>Автопродление до {dateLabel(item.refresh_expires_at, user.timezone)}</p>
                      )}
                      {item.oauth && (
                        <small>
                          {item.tunnel_id ? `Через туннель ${item.tunnel_id}` : 'Прямое подключение'}
                        </small>
                      )}
                    </div>
                    <div className="mcp-danger">
                      <Form
                        secondary
                        disabled={query.isError}
                        refresh={false}
                        confirm={`Отозвать подключение «${item.name}»? Клиент сразу потеряет доступ к DiLMS. Для повторного входа потребуется новое подключение.`}
                        label="Отозвать"
                        run={async () => {
                          setNotice('');
                          try {
                            await connectionRequest(
                              api.DELETE('/api/v2/connections/{connection_id}', {
                                params: { path: { connection_id: item.id } },
                              }),
                              'Сервер не подтвердил отзыв. Проверьте список подключений.',
                            );
                            setIssued((current) => (current?.id === item.id ? null : current));
                            setNotice(`Подключение «${item.name}» отозвано.`);
                          } finally {
                            await refresh('connections');
                          }
                        }}
                      />
                    </div>
                  </div>
                  {teacher && (
                    <>
                      <p>
                        Черновики
                        {flags.filter((flag) => item.grants[flag]).map((flag) => ' · ' + labels[flag])}
                      </p>
                      {!item.oauth && (
                        <details>
                          <summary>Разрешения</summary>
                          <Form
                            label="Изменить разрешения"
                            disabled={query.isError}
                            version={JSON.stringify(item.grants)}
                            run={(form) =>
                              connectionRequest(
                                api.PATCH('/api/v2/connections/{connection_id}', {
                                  params: { path: { connection_id: item.id } },
                                  body: { previous: item.grants, grants: grants(form) },
                                }),
                                'Сервер не подтвердил изменение разрешений.',
                              )
                            }
                          >
                            <GrantsFields current={item.grants} />
                          </Form>
                        </details>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : query.isError ? null : (
            <p>Активных подключений пока нет.</p>
          )
        }
      </Remote>
    </section>
  );

  return (
    <main className="stack">
      {!teacher && (
        <div className="inline">
          <a className="inline" href="#today">
            <ArrowLeft size={17} /> К технической панели
          </a>
        </div>
      )}
      <h1>{teacher ? 'Подключения' : 'Подключения MCP'}</h1>
      {teacher && (
        <Tunnels
          connections={query.isSuccess ? query.data : undefined}
          onImport={() => {
            if (!draftImport.current) return;
            draftImport.current.open = true;
            draftImport.current.querySelector('textarea')?.focus();
          }}
        />
      )}
      {!teacher && (
        <p>
          Здесь только ваши подключения. Они могут читать и создавать ваши черновики без доступа к
          урокам. Выдачу материалов ученику подтверждает преподаватель.
        </p>
      )}
      <div className="columns">
        {teacher ? (
          <>
            <div className="stack">
              {list}
              {local}
            </div>
            <Drafts importRef={draftImport} />
          </>
        ) : (
          <>
            {local}
            {list}
          </>
        )}
      </div>
    </main>
  );
}
