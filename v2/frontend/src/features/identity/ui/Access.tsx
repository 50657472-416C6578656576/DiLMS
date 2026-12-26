import { useState } from 'react';
import { ArrowRight, Copy, ShieldCheck } from 'lucide-react';
import { api, read, collectPage } from '../../../shared/api/client';
import { useRead, useAccount, type Session } from '../../../shared/api/queries';
import { Field, Zone, Form, value, Remote, ru } from '../../../shared/ui';
import { dateLabel } from '../../../shared/lib/time';

export function Access({ session, changed }: { session: Session; changed: () => void }) {
  const [mode, setMode] = useState<'login' | 'teacher' | 'register' | 'support'>(
    session.setup_required ? 'teacher' : 'login',
  );
  const [code, setCode] = useState('');
  const submit = {
    login: 'Войти',
    teacher: 'Создать студию',
    register: 'Принять приглашение',
    support: 'Создать администратора',
  };
  return (
    <main className="welcome">
      <section className="intro stack">
        <div className="eyebrow">
          <span className="dot" /> Учебная студия
        </div>
        <h1>{session.name || 'DiLMS'}</h1>
        <p>{session.slogan || 'Ваши занятия, материалы и практика в одной тетради.'}</p>
        <svg viewBox="0 0 360 152" aria-hidden="true">
          <path
            d="M37 114 Q115 83 180 119 Q246 83 323 114 L315 136 Q242 111 180 143 Q118 111 45 136Z"
            fill="#175b49"
          />
          <path
            d="M180 119 Q115 79 40 104 L51 15 Q116 -6 180 30 Q243 -6 310 15 L321 104 Q247 79 180 119Z"
            fill="white"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M180 30V119 M68 39Q106 24 154 44 M66 60Q106 45 154 65 M65 81Q105 67 124 76 M205 78Q247 60 290 74"
            fill="none"
            stroke="#719a87"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M225 43l12 10 26-31"
            fill="none"
            stroke="#175b49"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M299 104l39-83 12 6-40 83-14 12Z"
            fill="#f3bf52"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
      </section>
      <section className="paper stack">
        <h2>{mode === 'login' ? 'Вход в студию' : submit[mode]}</h2>
        {mode === 'support' && (
          <>
            <p>
              Запросите код и передайте его оператору. После подтверждения завершите настройку в этой
              вкладке.
            </p>
            <Form
              label="Запросить код"
              secondary
              refresh={false}
              run={async () => setCode((await read(api.POST('/api/v2/setup/requests'))).code)}
            />
            {code && <output>{code}</output>}
          </>
        )}
        <Form
          key={mode}
          label={
            <>
              {submit[mode]} <ArrowRight size={17} />
            </>
          }
          track={false}
          refresh={false}
          run={async (form) => {
            const credentials = { username: value(form, 'username'), password: value(form, 'password') };
            const token = value(form, 'token');
            if (mode === 'login') await api.POST('/api/v2/session', { body: credentials });
            if (mode === 'support') await api.POST('/api/v2/setup/support', { body: credentials });
            if (mode === 'register')
              await api.POST('/api/v2/invitations/redeem', { body: { ...credentials, token } });
            if (mode === 'teacher')
              await api.POST('/api/v2/setup/teacher', {
                body: {
                  ...credentials,
                  token,
                  name: value(form, 'name'),
                  studio_name: value(form, 'studio_name'),
                  timezone: value(form, 'timezone'),
                },
              });
            changed();
          }}
        >
          {mode === 'teacher' && (
            <>
              <Field name="studio_name" required />
              <Field name="name" required />
              <Zone />
            </>
          )}
          {(mode === 'teacher' || mode === 'register') && (
            <Field name="token" autoComplete="off" type="password" required />
          )}
          <Field name="username" required autoComplete="username" />
          <Field
            name="password"
            type="password"
            required
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
        </Form>
        <div className="inline switches">
          {mode !== 'login' && (
            <button type="button" className="link" onClick={() => setMode('login')}>
              У меня есть аккаунт
            </button>
          )}
          {mode !== 'register' && !session.setup_required && (
            <button type="button" className="link" onClick={() => setMode('register')}>
              У меня есть приглашение
            </button>
          )}
          {mode !== 'teacher' && session.setup_required && (
            <button type="button" className="link" onClick={() => setMode('teacher')}>
              Создать студию
            </button>
          )}
          {mode !== 'support' && session.support_setup_required && (
            <button type="button" className="link" onClick={() => setMode('support')}>
              <ShieldCheck size={16} /> Настроить поддержку
            </button>
          )}
        </div>
      </section>
    </main>
  );
}

async function invite(student_id?: number) {
  return student_id
    ? read(api.POST('/api/v2/students/{student_id}/invitations', { params: { path: { student_id } } }))
    : read(api.POST('/api/v2/admin/teacher-invitations'));
}
export function Invite({ id }: { id?: number }) {
  const [token, setToken] = useState<Awaited<ReturnType<typeof invite>>>();
  return (
    <div className="stack">
      <Form
        label={token ? 'Перевыпустить код' : id ? 'Пригласить ученика' : 'Пригласить преподавателя'}
        refresh={false}
        run={async () => {
          setToken(undefined);
          setToken(await invite(id));
        }}
      />
      {token && (
        <div className="stack token">
          <b>Одноразовый код</b>
          <output>{token.token}</output>
          <small>
            Действует до {dateLabel(token.expires_at, Intl.DateTimeFormat().resolvedOptions().timeZone)}.
            После закрытия страницы код исчезнет.
          </small>
          <div className="inline">
            <button className="quiet" onClick={() => void navigator.clipboard.writeText(token.token)}>
              <Copy size={16} /> Скопировать
            </button>
            <button className="link" onClick={() => setToken(undefined)}>
              Скрыть
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Admin({ session }: { session: Session }) {
  const me = useAccount();
  const accounts = useRead(['accounts'], (signal) =>
    collectPage((cursor) =>
      read(api.GET('/api/v2/admin/accounts', { signal, params: { query: cursor ? { cursor } : {} } })),
    ),
  );
  return (
    <main className="stack">
      <div className="inline between">
        <h1>Учётные записи</h1>
        <a href="#connections">Подключения и предложения</a>
        {session.setup_required && <Invite />}
      </div>
      <Remote query={accounts}>
        {(data) => (
          <section className="paper stack">
            <p>Занятий в студии · {data.lesson_count}</p>
            {data.items.map((row) => (
              <div key={row.id} className="row">
                <div>
                  <h3>{row.username}</h3>
                  <small>
                    {row.role === 'student' || row.role === 'teacher' || row.role === 'support'
                      ? ru.roles[row.role]
                      : 'Неактивна'}{' '}
                    · {row.active ? 'Активен' : 'Недоступен'} ·{' '}
                    {row.last_login ? dateLabel(row.last_login, 'UTC') + ' UTC' : 'Входов пока нет'}
                  </small>
                </div>
                <Form
                  disabled={row.id === me.id}
                  confirm="Завершить все сеансы этой учётной записи?"
                  secondary
                  label="Завершить сеансы"
                  run={() =>
                    api.POST('/api/v2/admin/accounts/{account_id}/revocations', {
                      params: { path: { account_id: row.id } },
                    })
                  }
                />
              </div>
            ))}
          </section>
        )}
      </Remote>
    </main>
  );
}
