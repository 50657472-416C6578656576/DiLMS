import { tr } from '../../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUp, KeyRound, Plug, RefreshCw } from 'lucide-react';
import { api, read, collect, RequestError, type Body } from '../../../shared/api/client';
import { useAccount, useRead, useRefresh } from '../../../shared/api/queries';
import { Form, Remote, Field, Problem, Waiting, value } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { dateLabel } from '../../../shared/lib/time';
import { Drafts } from './Drafts';
import { Tunnels } from './Tunnels';
import { CopyValue } from './CopyValue';

type Grants = Body<'/api/v2/connections'>['grants'];
const flags = ['read_lessons', 'read_answers', 'read_notes', 'read_profile_notes'] as const;
const labels = {
  read_lessons: tr('Материалы и расписание'),
  read_answers: tr('Сданные ответы'),
  read_notes: tr('Личные заметки к урокам'),
  read_profile_notes: tr('Личные записи в карточках'),
};
const draftsOnly: Grants = {
  read_lessons: false,
  read_answers: false,
  read_notes: false,
  read_profile_notes: false,
};

function describeGrants(current: Grants) {
  return [tr('Черновики'), ...flags.filter((flag) => current[flag]).map((flag) => labels[flag])].join(
    ' · ',
  );
}

function GrantsFields({ current }: { current?: Grants }) {
  const [selected, setSelected] = useState(current ?? draftsOnly);
  return (
    <>
      {flags.map((flag) => (
        <label key={flag}>
          <input
            name={flag}
            type="checkbox"
            data-autofocus={(!!current && flag === 'read_lessons') || undefined}
            checked={selected[flag]}
            disabled={flag !== 'read_lessons' && !selected.read_lessons}
            onChange={(event) => {
              const enabled = event.target.checked;
              setSelected(
                flag === 'read_lessons' && !enabled ? draftsOnly : { ...selected, [flag]: enabled },
              );
            }}
          />
          {labels[flag]}
        </label>
      ))}
      <small>
        {selected.read_lessons
          ? tr(
              'Ответы и личные заметки могут содержать персональные данные. Черновики ответов учеников останутся закрыты. Личные записи в карточках — это заметки преподавателя в профилях учеников.',
            )
          : tr(
              'Для доступа к ответам и личным записям сначала разрешите чтение материалов и расписания.',
            )}
      </small>
    </>
  );
}
function grants(data: FormData): Grants {
  if (!data.has('read_lessons')) return draftsOnly;
  return {
    read_lessons: true,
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
    if (error?.denied) message = tr('Подключение недоступно. Проверьте права и обновите список.');
    else if (error?.code === 'grant.dependency')
      message = tr('Сначала разрешите чтение материалов и расписания.');
    else if (error?.code === 'connection.changed')
      message = tr('Разрешения изменились. Сверьте их с текущими перед сохранением.');
    throw new RequestError(error?.status ?? 0, 'connection.error', message, error?.retryAfter);
  }
}

function LocalAddress() {
  const query = useRead(['tunnels'], (signal) => read(api.GET('/api/v2/tunnels', { signal })));
  if (query.isPending) return <Waiting />;
  if (query.isError)
    return (
      <div className="inline problem" role="alert">
        {tr('Не удалось получить адрес MCP.')}
        <button type="button" className="quiet" onClick={() => void query.refetch()}>
          {tr('Повторить')}
        </button>
      </div>
    );
  return query.data.mcp_url ? (
    <div className="mcp-direct stack">
      <p>
        {tr(
          'Укажите этот адрес в настройках локального MCP-клиента. Вставьте ключ в поле Bearer-токена. Не отправляйте токен в чат.',
        )}
      </p>
      <CopyValue text={query.data.mcp_url} label={tr('Скопировать адрес MCP')} />
    </div>
  ) : (
    <p>{tr('Адрес MCP в этой студии не настроен. Откройте рабочую студию с MCP по HTTPS.')}</p>
  );
}

function jumpTo(target: HTMLElement | null) {
  target?.focus({ preventScroll: true });
  target?.scrollIntoView?.({ block: 'start' });
}

export function Connections() {
  const user = useAccount();
  const teacher = user.role === 'teacher';
  const draftImport = useRef<HTMLDetailsElement>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const localHeading = useRef<HTMLHeadingElement>(null);
  const [showAddress, setShowAddress] = useState(false);
  const [issued, setIssued] = useState<{
    id: number;
    name: string;
    token: string;
    before: number;
  } | null>(null);
  const [editingId, setEditingId] = useState<number>();
  const [notice, setNotice] = useState('');
  const refresh = useRefresh();
  const query = useRead(
    ['connections'],
    (signal) =>
      connectionRequest(
        collect((cursor) =>
          read(api.GET('/api/v2/connections', { signal, params: { query: cursor ? { cursor } : {} } })),
        ),
        tr('Не удалось обновить список подключений.'),
      ),
    teacher ? 15_000 : undefined,
    teacher || user.role === 'support',
  );
  const denied = query.error instanceof RequestError && query.error.denied;
  const editing = teacher && !denied && query.data?.find((item) => item.id === editingId && !item.oauth);
  const removed =
    issued &&
    query.isSuccess &&
    issued.before !== query.dataUpdatedAt &&
    !query.data.some((item) => item.id === issued.id && !item.oauth);
  useEffect(() => {
    if (denied || removed) setIssued(null);
    if (denied) setNotice('');
    if (!editing) setEditingId(undefined);
  }, [denied, removed, editing, issued, notice]);
  if (!teacher && user.role !== 'support')
    return (
      <main>
        <p role="alert">{tr('Подключения недоступны для вашей роли.')}</p>
      </main>
    );

  function openImport() {
    if (!draftImport.current) return;
    draftImport.current.open = true;
    draftImport.current.querySelector('textarea')?.focus();
  }

  const local = (
    <section className="paper stack">
      <h2 ref={localHeading} tabIndex={-1} className="inline mcp-target">
        <KeyRound size={21} />
        {tr(' Локальный доступ')}
      </h2>
      <p>
        {teacher &&
          tr(
            'Для ChatGPT локальный токен не нужен. По умолчанию клиент может только читать и создавать черновики. ',
          )}
        {tr('Токен для MCP-клиента действует 30 дней. DiLMS покажет его только один раз.')}
      </p>
      <details onToggle={(event) => setShowAddress(event.currentTarget.open)}>
        <summary>{tr('Адрес MCP и настройка клиента')}</summary>
        {showAddress && <LocalAddress />}
      </details>
      <Form
        label={tr('Создать подключение')}
        reset
        success={false}
        disabled={query.isError || query.isPending || !!issued}
        refresh={false}
        run={async (data) => {
          setNotice('');
          const name = value(data, 'name').trim();
          if (!name || /sk-[\w-]{16,}|dilms_[\w-]{48}/.test(name))
            throw new RequestError(422, 'connection.name', tr('Укажите название без ключа или токена.'));
          try {
            const { id, token } = await connectionRequest(
              read(
                api.POST('/api/v2/connections', {
                  body: { name, grants: teacher ? grants(data) : draftsOnly },
                }),
              ),
              tr('Не удалось получить токен. Проверьте список подключений перед новой попыткой.'),
            );
            setIssued({ id, name, token, before: query.dataUpdatedAt });
          } finally {
            await refresh('connections');
          }
        }}
      >
        <Field
          name="name"
          label={tr('Название')}
          placeholder={tr('Например, рабочий ноутбук')}
          maxLength={100}
          required
        />
        {teacher && <GrantsFields />}
      </Form>
      {issued && !denied && !removed && (
        <Dialog title={tr('Ключ создан')} returnFocus={localHeading} onClose={() => setIssued(null)}>
          <p>
            {tr('Подключение «')}
            {issued.name}
            {tr(
              '» создано. Скопируйте токен в настройки клиента. После закрытия окна посмотреть его снова не получится.',
            )}
          </p>
          <div className="token stack">
            <CopyValue text={issued.token} label={tr('Скопировать токен')} />
          </div>
          <small>{tr('Не отправляйте токен в чат и не используйте его для туннеля.')}</small>
          <button type="button" className="quiet" onClick={() => setIssued(null)}>
            {tr('Скрыть токен')}
          </button>
        </Dialog>
      )}
    </section>
  );
  const list = (
    <section className="paper stack">
      <div className="inline between">
        <h2 ref={listHeading} tabIndex={-1} className="inline mcp-target">
          <Plug size={21} />
          {tr(' Мои подключения')}
        </h2>
        <button
          type="button"
          className="link"
          aria-label={tr('Обновить подключения')}
          disabled={query.isFetching}
          onClick={() => {
            setNotice('');
            void query.refetch();
          }}
        >
          <RefreshCw size={16} className={query.isFetching ? 'spinner' : ''} />
          {tr(' Обновить')}
        </button>
      </div>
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
                      {item.created_at && (
                        <small>
                          {tr('Создано ')}
                          {dateLabel(item.created_at, user.timezone)}
                        </small>
                      )}
                      <p>
                        {item.oauth ? tr('OAuth · токен') : tr('Локальный токен')}
                        {tr(' до')} {dateLabel(item.expires_at, user.timezone)}
                      </p>
                      {item.refresh_expires_at && (
                        <p>
                          {tr('Автопродление до ')}
                          {dateLabel(item.refresh_expires_at, user.timezone)}
                        </p>
                      )}
                      {item.oauth && (
                        <small>
                          {item.tunnel_id
                            ? tr('Через туннель {0}', item.tunnel_id)
                            : tr('Прямое подключение')}
                        </small>
                      )}
                    </div>
                    <div className="mcp-danger">
                      <Form
                        secondary
                        disabled={query.isError}
                        refresh={false}
                        confirm={tr(
                          'Отозвать подключение «{0}»? Клиент сразу потеряет доступ к DiLMS. Для повторного входа потребуется новое подключение.',
                          item.name,
                        )}
                        label={tr('Отозвать')}
                        run={async () => {
                          setNotice('');
                          try {
                            await connectionRequest(
                              api.DELETE('/api/v2/connections/{connection_id}', {
                                params: { path: { connection_id: item.id } },
                              }),
                              tr('Сервер не подтвердил отзыв. Проверьте список подключений.'),
                            );
                            setIssued((current) => (current?.id === item.id ? null : current));
                            setNotice(tr('Подключение «{0}» отозвано.', item.name));
                          } finally {
                            await refresh('connections');
                          }
                        }}
                      />
                    </div>
                  </div>
                  {teacher && (
                    <>
                      <p>{describeGrants(item.grants)}</p>
                      {item.oauth ? (
                        <small>
                          {tr('Чтобы изменить права, отзовите доступ и подключите клиент заново.')}
                        </small>
                      ) : (
                        <button
                          type="button"
                          className="link"
                          aria-haspopup="dialog"
                          onClick={() => {
                            setNotice('');
                            setEditingId(item.id);
                          }}
                        >
                          {tr('Изменить доступ')}
                        </button>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : query.isError ? null : (
            <p>{tr('Активных подключений пока нет.')}</p>
          )
        }
      </Remote>
      {editing && (
        <Dialog title={tr('Изменить доступ')} onClose={() => setEditingId(undefined)}>
          <p>
            {tr('Права подключения «')}
            {editing.name}
            {tr('» изменятся сразу. Ключ останется прежним.')}
          </p>
          {query.isError && <Problem error={query.error} retry={() => void query.refetch()} />}
          <Form
            label={tr('Сохранить доступ')}
            disabled={query.isError}
            version={JSON.stringify(editing.grants)}
            refresh={false}
            confirm={(form) =>
              tr('Изменить доступ для «') +
              editing.name +
              tr('»? После сохранения клиенту будут доступны следующие данные.\n') +
              describeGrants(grants(form))
            }
            run={async (form) => {
              try {
                await connectionRequest(
                  api.PATCH('/api/v2/connections/{connection_id}', {
                    params: { path: { connection_id: editing.id } },
                    body: { previous: editing.grants, grants: grants(form) },
                  }),
                  tr('Сервер не подтвердил изменение разрешений.'),
                );
                setEditingId(undefined);
                setNotice(tr('Доступ подключения «') + editing.name + tr('» обновлён.'));
              } finally {
                await refresh('connections');
              }
            }}
          >
            <GrantsFields current={editing.grants} />
          </Form>
        </Dialog>
      )}
    </section>
  );

  return (
    <main className="stack">
      {!teacher && (
        <div className="inline">
          <a className="inline" href="#today">
            <ArrowLeft size={17} />
            {tr(' К технической панели')}
          </a>
        </div>
      )}
      <div className="inline between">
        <h1 ref={pageHeading} tabIndex={-1} className="mcp-target">
          {teacher ? tr('Подключения') : tr('Подключения MCP')}
        </h1>
        {teacher && (
          <nav className="mcp-jumps" aria-label={tr('Разделы подключений')}>
            <button type="button" className="quiet" onClick={() => jumpTo(listHeading.current)}>
              {tr('Мои подключения')}
            </button>
            <button type="button" className="quiet" onClick={() => jumpTo(localHeading.current)}>
              {tr('Локальный MCP')}
            </button>
            <button type="button" className="quiet" onClick={openImport}>
              {tr('Импорт JSON')}
            </button>
          </nav>
        )}
      </div>
      {teacher && (
        <Tunnels connections={query.isSuccess ? query.data : undefined} onImport={openImport} />
      )}
      {!teacher && (
        <p>
          {tr(
            'Здесь только ваши подключения. Они могут читать и создавать ваши черновики без доступа к урокам. Выдачу материалов ученику подтверждает преподаватель.',
          )}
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
      {teacher && (
        <div className="inline">
          <button type="button" className="link" onClick={() => jumpTo(pageHeading.current)}>
            <ArrowUp size={17} />
            {tr(' К настройке ChatGPT')}
          </button>
        </div>
      )}
    </main>
  );
}
