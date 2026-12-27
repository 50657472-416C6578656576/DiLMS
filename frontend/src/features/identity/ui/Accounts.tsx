import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MonitorSmartphone, UsersRound } from 'lucide-react';
import { api, collectPage, message, read, RequestError, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { Problem, Remote, ru } from '../../../shared/ui';

type AccountRow = Read<'/api/v2/admin/accounts'>['items'][number];
const loginTime = new Intl.DateTimeFormat('ru-RU', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export function useAccounts() {
  return useRead(
    ['accounts'],
    (signal) =>
      collectPage((cursor) =>
        read(api.GET('/api/v2/admin/accounts', { signal, params: { query: cursor ? { cursor } : {} } })),
      ),
    30_000,
  );
}

type Feedback = { message: string; failed: boolean };
function Revoke({
  row,
  done,
  cancel,
}: {
  row: AccountRow;
  done: (result: Feedback) => void;
  cancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function revoke() {
    setPending(true);

    try {
      await api.POST('/api/v2/admin/accounts/{account_id}/revocations', {
        params: { path: { account_id: row.id } },
      });
      done({ message: 'Все сеансы пользователя «' + row.username + '» завершены.', failed: false });
    } catch (reason) {
      done({
        message:
          reason instanceof RequestError && !reason.uncertain
            ? message(reason)
            : 'Сервер не подтвердил завершение сеансов. Проверьте обновлённый список перед повторной попыткой.',
        failed: true,
      });
    }
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="revoke-title"
      aria-describedby="revoke-warning"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) cancel();
      }}
    >
      <div className="stack">
        <h2 id="revoke-title">Завершить все сеансы «{row.username}»?</h2>
        <p id="revoke-warning">
          Пользователю придётся снова войти на всех устройствах. Несохранённые изменения могут пропасть.
        </p>

        <div className="inline">
          <button className="quiet" disabled={pending} onClick={cancel}>
            Отмена
          </button>
          <button className="revoke-confirm" disabled={pending} onClick={revoke}>
            {pending ? 'Завершаем…' : 'Завершить все сеансы'}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function AccountLine({
  row,
  current,
  onRevoke,
  checking,
}: {
  row: AccountRow;
  current: boolean;
  onRevoke: () => void;
  checking: boolean;
}) {
  const role =
    row.role === 'teacher' || row.role === 'support' || row.role === 'student'
      ? ru.roles[row.role]
      : null;
  const active = role !== null && row.active;
  return (
    <li className="account-grid">
      <div className="account-login">
        <span className="account-avatar" data-role={row.role} aria-hidden="true">
          {Array.from(row.username)[0]?.toLocaleUpperCase()}
        </span>
        <div>
          <strong>{row.username}</strong>
          {current && <small className="account-self">Вы</small>}
          <small>
            {role ? role + ' · ' : ''}ID {row.id}
          </small>
        </div>
      </div>
      <span className="admin-indicator" data-state={active ? 'ok' : 'off'}>
        {active ? 'Доступ открыт' : 'Доступ закрыт'}
      </span>
      <div className="account-date">
        <span>Последний вход</span>
        {row.last_login ? (
          <time dateTime={row.last_login}>{loginTime.format(new Date(row.last_login))}</time>
        ) : (
          'Нет данных'
        )}
      </div>
      <div className={row.session_count ? 'account-count has-sessions' : 'account-count'}>
        <MonitorSmartphone size={17} aria-hidden="true" />
        <span>Сеансы</span> {row.session_count}
      </div>
      {!current && row.session_count > 0 && (
        <button
          className="quiet"
          disabled={checking}
          aria-label={'Завершить сеансы пользователя ' + row.username}
          onClick={onRevoke}
        >
          Завершить сеансы
        </button>
      )}
    </li>
  );
}

export function Accounts({ query }: { query: ReturnType<typeof useAccounts> }) {
  const [result, setResult] = useState<Feedback>();
  const feedback = useRef<HTMLParagraphElement>(null);
  const denied = query.error instanceof RequestError && query.error.denied;
  useEffect(() => {
    if (denied) setResult(undefined);
    else if (result) feedback.current?.focus();
  }, [denied, result]);
  return (
    <section className="paper stack admin-accounts" aria-labelledby="accounts-title">
      <div className="inline between">
        <h2 className="inline" id="accounts-title">
          <UsersRound size={22} />
          Учётные записи
        </h2>
        <small>Местное время · {loginTime.resolvedOptions().timeZone}</small>
      </div>
      {result && !denied && (
        <p
          ref={feedback}
          tabIndex={-1}
          role={result.failed ? 'alert' : 'status'}
          className={result.failed ? 'problem' : 'admin-feedback'}
        >
          {query.isError && !result.failed
            ? 'Завершение сеансов подтверждено. Не удалось обновить список.'
            : result.message}
        </p>
      )}
      {query.isError ? (
        <Problem error={query.error} retry={() => void query.refetch()} />
      ) : (
        <Remote query={query}>
          {({ items }) => (
            <AccountList
              items={items}
              checking={query.isFetching}
              setResult={setResult}
              refresh={() => void query.refetch()}
            />
          )}
        </Remote>
      )}
    </section>
  );
}

function AccountList({
  items,
  setResult,
  checking,
  refresh,
}: {
  items: AccountRow[];
  setResult: (result?: Feedback) => void;
  checking: boolean;
  refresh: () => void;
}) {
  const me = useAccount();
  const [target, setTarget] = useState<AccountRow>();
  const [sessionsOnly, setSessionsOnly] = useState(false);
  const selected =
    target &&
    items.find(
      (row) =>
        row.id === target.id &&
        row.id !== me.id &&
        row.username === target.username &&
        row.session_count > 0 &&
        row.session_count === target.session_count &&
        row.last_login === target.last_login,
    );
  useEffect(() => {
    if (target && !selected) {
      setTarget(undefined);
      setResult({
        message: 'Список сеансов изменился. Проверьте учётную запись перед завершением сеансов.',
        failed: true,
      });
    }
  }, [selected, target]);
  if (!items.length) return <p>Пока нет учётных записей.</p>;
  const visible = sessionsOnly ? items.filter((row) => row.session_count > 0) : items;
  return (
    <div>
      <label>
        <input
          type="checkbox"
          checked={sessionsOnly}
          onChange={(event) => setSessionsOnly(event.target.checked)}
        />
        Только с сеансами
      </label>
      {!visible.length && <p role="status">Открытых сеансов нет.</p>}
      <div className="account-grid account-columns" aria-hidden="true">
        <span>Логин и роль</span>
        <span>Статус</span>
        <span>Последний вход</span>
        <span>Сеансы</span>
      </div>
      <ul>
        {visible.map((row) => (
          <AccountLine
            key={row.id}
            row={row}
            current={row.id === me.id}
            checking={checking}
            onRevoke={() => {
              setResult(undefined);
              setTarget(row);
            }}
          />
        ))}
      </ul>
      {selected && (
        <Revoke
          row={selected}
          cancel={() => setTarget(undefined)}
          done={(outcome) => {
            setTarget(undefined);
            setResult(outcome);
            refresh();
          }}
        />
      )}
    </div>
  );
}
