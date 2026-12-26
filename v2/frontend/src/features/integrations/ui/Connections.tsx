import { useState } from 'react';
import { api, read, collect, withKey, type Body } from '../../../shared/api/client';
import { useAccount, useRead, useRefresh } from '../../../shared/api/queries';
import { Form, Remote, Field, value } from '../../../shared/ui';
import { dateLabel } from '../../../shared/lib/time';
import { Drafts } from './Drafts';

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
function Tunnels() {
  const admin = useAccount().role === 'support';
  const refresh = useRefresh();
  const query = useRead(['tunnels'], (signal) => read(api.GET('/api/v2/tunnels', { signal })));
  const [reset, setReset] = useState(0);
  async function save(command: () => Promise<unknown>) {
    try {
      await command();
    } finally {
      setReset((n) => n + 1);
      await refresh('tunnels');
    }
  }
  return (
    <section className="paper stack">
      <h2>Туннели</h2>
      <Remote query={query}>
        {(data) =>
          data.items.map((item) => (
            <div className="stack" key={item.id}>
              <strong>
                {item.name} · {!item.enabled ? 'Отключён' : item.online ? 'В сети' : 'Нет связи'}
              </strong>
              <p className="answer">{item.tunnel_id}</p>
              {admin && 'version' in item && (
                <>
                  <Form
                    secondary
                    confirm="Изменить состояние туннеля?"
                    label={item.enabled ? 'Отключить' : 'Включить'}
                    run={() =>
                      api.PATCH('/api/v2/admin/tunnels/{tunnel_id}', {
                        params: { path: { tunnel_id: item.id } },
                        body: { expected_version: item.version, enabled: !item.enabled },
                      })
                    }
                  />
                  <Form
                    secondary
                    refresh={false}
                    track={false}
                    label="Заменить ключ"
                    version={item.version}
                    run={(form) =>
                      save(() =>
                        api.PATCH('/api/v2/admin/tunnels/{tunnel_id}', {
                          params: { path: { tunnel_id: item.id } },
                          body: { expected_version: item.version, api_key: value(form, 'api_key') },
                        }),
                      )
                    }
                  >
                    <Field
                      key={reset}
                      label="Новый ключ"
                      name="api_key"
                      type="password"
                      autoComplete="off"
                      required
                    />
                  </Form>
                  <Form
                    secondary
                    label="Удалить"
                    confirm="Удалить туннель и отозвать подключения?"
                    run={() =>
                      api.DELETE('/api/v2/admin/tunnels/{tunnel_id}', {
                        params: {
                          path: { tunnel_id: item.id },
                          query: { expected_version: item.version },
                        },
                      })
                    }
                  />
                </>
              )}
            </div>
          ))
        }
      </Remote>
      {admin && (
        <Form
          label="Добавить туннель"
          track={false}
          reset
          refresh={false}
          run={(data, key) =>
            save(() =>
              api.POST('/api/v2/admin/tunnels', {
                headers: withKey(key),
                body: {
                  name: value(data, 'name'),
                  tunnel_id: value(data, 'tunnel_id'),
                  api_key: value(data, 'api_key'),
                },
              }),
            )
          }
        >
          <Field name="name" label="Название туннеля" required />
          <Field name="tunnel_id" label="ID туннеля" required />
          <Field key={reset} label="Ключ" name="api_key" type="password" autoComplete="off" required />
        </Form>
      )}
    </section>
  );
}
export function Connections() {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const [token, setToken] = useState('');
  const refresh = useRefresh();
  const query = useRead(['connections'], (signal) =>
    collect((cursor) =>
      read(api.GET('/api/v2/connections', { signal, params: { query: cursor ? { cursor } : {} } })),
    ),
  );
  return (
    <main className="stack">
      <h1>Подключения</h1>
      <div className="columns">
        <div className="stack">
          <section className="paper stack">
            <h2>Локальный доступ</h2>
            <p>По умолчанию доступны только предложения. Токен показывается один раз.</p>
            <Form
              label="Создать подключение"
              reset
              refresh={false}
              run={async (data) => {
                setToken('');
                const { token } = await read(
                  api.POST('/api/v2/connections', {
                    body: { name: value(data, 'name'), grants: grants(data) },
                  }),
                );
                setToken(token);
                await refresh('connections');
              }}
            >
              <Field name="name" label="Название" required />
              {teacher && <GrantsFields />}
            </Form>
            {token && (
              <div className="token stack">
                <output>{token}</output>
                <button type="button" className="quiet" onClick={() => setToken('')}>
                  Скрыть токен
                </button>
              </div>
            )}
            <Remote query={query}>
              {(items) =>
                items.map((item) => (
                  <details key={item.id}>
                    <summary>
                      {item.name} · до {dateLabel(item.expires_at, user.timezone)}
                    </summary>
                    <div className="stack">
                      <p>
                        {item.oauth ? 'OAuth' : 'Локальный токен'} · Черновики{' '}
                        {flags.filter((flag) => item.grants[flag]).map((flag) => ' · ' + labels[flag])}
                      </p>
                      {teacher && !item.oauth && (
                        <Form
                          label="Изменить разрешения"
                          version={JSON.stringify(item.grants)}
                          run={(form) =>
                            api.PATCH('/api/v2/connections/{connection_id}', {
                              params: { path: { connection_id: item.id } },
                              body: { previous: item.grants, grants: grants(form) },
                            })
                          }
                        >
                          <GrantsFields current={item.grants} />
                        </Form>
                      )}
                      <Form
                        secondary
                        confirm="Отозвать подключение?"
                        label="Отозвать"
                        run={async () => {
                          await api.DELETE('/api/v2/connections/{connection_id}', {
                            params: { path: { connection_id: item.id } },
                          });
                          setToken('');
                        }}
                      />
                    </div>
                  </details>
                ))
              }
            </Remote>
          </section>
          <Tunnels />
        </div>
        <Drafts />
      </div>
    </main>
  );
}
