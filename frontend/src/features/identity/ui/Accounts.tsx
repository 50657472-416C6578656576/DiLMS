import { locale, tr } from '../../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import { MonitorSmartphone, UsersRound } from 'lucide-react';
import { api, collectPage, message, read, RequestError, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { Problem, Remote, uiText } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';

type AccountRow = Read<'/api/v2/admin/accounts'>['items'][number];
const loginTime = new Intl.DateTimeFormat(locale, {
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

type Feedback = { message: string; failed: boolean; retryId?: number };
const revokeActionId = (id: number) => 'revoke-sessions-' + id;
function Revoke({
  row,
  checking,
  done,
  cancel,
}: {
  row: AccountRow;
  checking: boolean;
  done: (result: Feedback) => void;
  cancel: () => void;
}) {
  const [pending, setPending] = useState(false);

  async function revoke() {
    setPending(true);

    try {
      await api.POST('/api/v2/admin/accounts/{account_id}/revocations', {
        params: { path: { account_id: row.id } },
      });
      done({
        message: tr('Все сеансы пользователя «') + row.username + tr('» завершены.'),
        failed: false,
      });
    } catch (reason) {
      const uncertain = !(reason instanceof RequestError) || reason.uncertain;
      done({
        message: uncertain
          ? tr(
              'Сервер не подтвердил завершение сеансов. Проверьте обновлённый список перед повторной попыткой.',
            )
          : message(reason),
        failed: true,
        ...(uncertain && { retryId: row.id }),
      });
    }
  }
  return (
    <Dialog title={tr('Завершить все сеансы «{0}»?', row.username)} busy={pending} onClose={cancel}>
      <p id="revoke-warning">
        {tr('Открытых сеансов — ')}
        {row.session_count}
        {tr(
          '. Пользователю придётся снова войти на всех устройствах. Несохранённые изменения могут пропасть.',
        )}
      </p>
      <div className="inline confirm-actions">
        <button
          className="quiet"
          data-autofocus
          aria-describedby="revoke-warning"
          disabled={pending}
          onClick={cancel}
        >
          {tr('Отмена')}
        </button>
        <button
          className="revoke-confirm"
          aria-describedby="revoke-warning"
          disabled={pending || checking}
          onClick={revoke}
        >
          {pending ? tr('Завершаем…') : checking ? tr('Проверяем сеансы…') : tr('Завершить все сеансы')}
        </button>
      </div>
    </Dialog>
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
      ? uiText.roles[row.role]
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
          {current && <small className="account-self">{tr('Вы')}</small>}
          <small>
            {role ? role + ' · ' : ''}ID {row.id}
          </small>
        </div>
      </div>
      <span className="admin-indicator" data-state={active ? 'ok' : 'off'}>
        {active ? tr('Доступ открыт') : tr('Доступ закрыт')}
      </span>
      <div className="account-date">
        <span>{tr('Последний вход')}</span>
        {row.last_login ? (
          <time dateTime={row.last_login}>{loginTime.format(new Date(row.last_login))}</time>
        ) : (
          tr('Вход не зафиксирован')
        )}
      </div>
      <div className={row.session_count ? 'account-count has-sessions' : 'account-count'}>
        <MonitorSmartphone size={17} aria-hidden="true" />
        <span>{tr('Сеансы')}</span> {row.session_count}
      </div>
      {!current && row.session_count > 0 && (
        <button
          id={revokeActionId(row.id)}
          className="quiet"
          disabled={checking}
          aria-label={tr('Завершить сеансы пользователя ') + row.username}
          onClick={onRevoke}
        >
          {tr('Завершить сеансы')}
        </button>
      )}
    </li>
  );
}

export function Accounts({ query }: { query: ReturnType<typeof useAccounts> }) {
  const [result, setResult] = useState<Feedback>();
  const [sessionsOnly, setSessionsOnly] = useState(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const denied = query.error instanceof RequestError && query.error.denied;
  const retry =
    result?.retryId &&
    query.isSuccess &&
    query.data.items.find((row) => row.id === result.retryId && row.session_count > 0);
  useEffect(() => {
    if (denied) {
      setResult(undefined);
      setSessionsOnly(false);
    } else if (result) feedback.current?.focus();
  }, [denied, result]);
  return (
    <section className="paper stack admin-accounts" aria-labelledby="accounts-title">
      <div className="inline between">
        <h2 className="inline" id="accounts-title">
          <UsersRound size={22} />
          {tr('Учётные записи')}
        </h2>
        <small>
          {tr('Местное время · ')}
          {loginTime.resolvedOptions().timeZone}
        </small>
      </div>
      {result && !denied && (
        <p
          ref={feedback}
          tabIndex={-1}
          role={result.failed ? 'alert' : 'status'}
          className={result.failed ? 'problem' : 'admin-feedback'}
        >
          {query.isError && !result.failed
            ? tr('Завершение сеансов подтверждено. Не удалось обновить список.')
            : result.message}
          {retry && (
            <button
              type="button"
              className="quiet"
              disabled={query.isFetching}
              onClick={() => document.getElementById(revokeActionId(retry.id))?.focus()}
            >
              {tr('К записи «{0}»', retry.username)}
            </button>
          )}
        </p>
      )}
      {query.isError ? (
        <Problem error={query.error} retry={() => void query.refetch()} />
      ) : (
        <Remote query={query}>
          {({ items }) => (
            <div>
              {items.length > 0 && (
                <label>
                  <input
                    type="checkbox"
                    checked={sessionsOnly}
                    onChange={(event) => setSessionsOnly(event.target.checked)}
                  />
                  {tr('Только с сеансами')}
                </label>
              )}
              <AccountList
                items={items}
                sessionsOnly={sessionsOnly}
                checking={query.isFetching}
                setResult={setResult}
                refresh={() => void query.refetch()}
              />
            </div>
          )}
        </Remote>
      )}
    </section>
  );
}

function AccountList({
  items,
  sessionsOnly,
  setResult,
  checking,
  refresh,
}: {
  items: AccountRow[];
  sessionsOnly: boolean;
  setResult: (result?: Feedback) => void;
  checking: boolean;
  refresh: () => void;
}) {
  const me = useAccount();
  const [target, setTarget] = useState<AccountRow>();
  const selected =
    target &&
    items.find(
      (row) =>
        row.id === target.id &&
        row.id !== me.id &&
        row.username === target.username &&
        row.role === target.role &&
        row.active === target.active &&
        row.session_count > 0 &&
        row.session_count === target.session_count &&
        row.last_login === target.last_login,
    );
  useEffect(() => {
    if (target && !selected) {
      setTarget(undefined);
      setResult({
        message: tr('Список сеансов изменился. Проверьте учётную запись перед завершением сеансов.'),
        failed: true,
      });
    }
  }, [selected, target]);
  if (!items.length) return <p>{tr('Здесь появятся учётные записи после регистрации.')}</p>;
  const visible = sessionsOnly ? items.filter((row) => row.session_count > 0) : items;
  if (!visible.length) return <p role="status">{tr('Открытых сеансов нет.')}</p>;
  return (
    <>
      <div className="account-grid account-columns" aria-hidden="true">
        <span>{tr('Логин и роль')}</span>
        <span>{tr('Статус')}</span>
        <span>{tr('Последний вход')}</span>
        <span>{tr('Сеансы')}</span>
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
          checking={checking}
          cancel={() => setTarget(undefined)}
          done={(outcome) => {
            setTarget(undefined);
            setResult(outcome);
            refresh();
          }}
        />
      )}
    </>
  );
}
