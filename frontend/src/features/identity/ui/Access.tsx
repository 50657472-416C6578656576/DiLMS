import { type ReactNode, useRef, useState } from 'react';
import { ArrowRight, Copy, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { api, read, RequestError } from '../../../shared/api/client';
import { type Session } from '../../../shared/api/queries';
import { Field, Zone, Form, value } from '../../../shared/ui';
import { dateLabel } from '../../../shared/lib/time';

import './access.css';

function Password({ login }: { login: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="password-field">
      <Field
        name="password"
        type={shown ? 'text' : 'password'}
        required
        autoComplete={login ? 'current-password' : 'new-password'}
      />
      <button
        type="button"
        className="quiet"
        title={shown ? 'Скрыть пароль' : 'Показать пароль'}
        onClick={() => setShown(!shown)}
      >
        {shown ? <EyeOff size={19} /> : <Eye size={19} />}
      </button>
    </div>
  );
}

export function Access({
  session,
  changed,
  illustration,
}: {
  session: Session;
  changed: () => void;
  illustration: ReactNode;
}) {
  const [mode, setMode] = useState<'login' | 'teacher' | 'register' | 'support'>(
    session.setup_required ? 'teacher' : 'login',
  );
  const [code, setCode] = useState('');
  const [approved, setApproved] = useState(false);
  const [copy, setCopy] = useState('');
  const supportCode = useRef<HTMLInputElement>(null);
  const submit = {
    login: 'Войти',
    teacher: 'Создать студию',
    register: 'Принять приглашение',
    support: 'Создать администратора',
  };
  return (
    <main className="welcome">
      <section className="intro stack">
        <span className="eyebrow">Учебная студия</span>
        <h1>{session.name || 'DiLMS'}</h1>
        {session.slogan && <p>{session.slogan}</p>}
        {illustration}
      </section>
      <section className="paper stack access-form">
        <h2>{mode === 'login' ? 'Вход в студию' : submit[mode]}</h2>
        {mode === 'register' && <p>Введите код, который вам прислали, и придумайте логин и пароль.</p>}
        {mode === 'teacher' && <p>Код настройки выдаёт тот, кто установил студию.</p>}
        {mode === 'support' && !approved && (
          <>
            <p>
              Передайте код оператору. Заявка действует 15 минут с момента выдачи кода. После одобрения
              завершите настройку в этом браузере за 10 минут, пока действует заявка.
            </p>
            {code && (
              <div className="stack token">
                <label>
                  Код для оператора
                  <input
                    ref={supportCode}
                    readOnly
                    value={code}
                    onFocus={(event) => event.target.select()}
                  />
                </label>
                <button
                  className="quiet"
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(code);
                      setCopy('Скопировано');
                    } catch {
                      supportCode.current?.select();
                      setCopy('Скопируйте выделенный код вручную');
                    }
                  }}
                >
                  <Copy size={16} /> Скопировать код
                </button>
                {copy && <small role="status">{copy}</small>}
              </div>
            )}
            <Form
              label={code ? 'Запросить новый код' : 'Запросить код'}
              secondary={!!code}
              {...(code ? { confirm: 'Предыдущий код станет недействительным. Заменить его?' } : {})}
              refresh={false}
              run={async () => {
                setCode((await read(api.POST('/api/v2/setup/requests'))).code);
                setCopy('');
              }}
            />
            <button type="button" className={code ? '' : 'link'} onClick={() => setApproved(true)}>
              Мне подтвердили доступ
            </button>
          </>
        )}
        {(mode !== 'support' || approved) && (
          <Form
            key={mode}
            success={false}
            label={
              <>
                {submit[mode]} <ArrowRight size={17} />
              </>
            }
            track={false}
            refresh={false}
            run={async (form) => {
              const credentials = {
                username: value(form, 'username'),
                password: value(form, 'password'),
              };
              const token = value(form, 'token');
              if (mode === 'login') await api.POST('/api/v2/session', { body: credentials });
              if (mode === 'support') await api.POST('/api/v2/setup/support', { body: credentials });
              if (mode === 'register') {
                try {
                  await api.POST('/api/v2/invitations/redeem', { body: { ...credentials, token } });
                } catch (error) {
                  if (error instanceof RequestError && error.code === 'invitation.invalid') {
                    throw new RequestError(
                      error.status,
                      error.code,
                      'Код не подошёл. Проверьте его или попросите новое приглашение.',
                      0,
                      ['token'],
                    );
                  }
                  throw error;
                }
              }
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
              <Field
                name="token"
                label={mode === 'teacher' ? 'Код настройки' : 'Код приглашения'}
                autoComplete="off"
                type="password"
                required
              />
            )}
            <Field
              name="username"
              required
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
            />
            <Password login={mode === 'login'} />
          </Form>
        )}
        {mode === 'support' && approved && (
          <button type="button" className="link" onClick={() => setApproved(false)}>
            Вернуться к коду
          </button>
        )}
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
  const code = useRef<HTMLInputElement>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [token, setToken] = useState<Awaited<ReturnType<typeof invite>>>();
  const [issued, setIssued] = useState(false);
  return (
    <div className="stack">
      <Form
        confirm="Новый код отменит предыдущий, если он ещё действует. Выпустить приглашение?"
        label={issued ? 'Перевыпустить код' : id ? 'Пригласить ученика' : 'Пригласить преподавателя'}
        refresh={false}
        run={async () => {
          setCopyState('idle');
          setToken(undefined);
          setToken(await invite(id));
          setIssued(true);
        }}
      />
      {token && (
        <div className="stack token">
          <b>Одноразовый код</b>
          {id && (
            <p>
              Отправьте ученику адрес студии и код отдельно. На странице входа нужно выбрать «У меня есть
              приглашение».
            </p>
          )}
          {copyState !== 'manual' && <output>{token.token}</output>}
          {copyState === 'manual' && (
            <label>
              Скопируйте код вручную
              <input
                readOnly
                ref={code}
                value={token.token}
                onFocus={(event) => event.target.select()}
              />
            </label>
          )}
          <small>
            Действует до {dateLabel(token.expires_at, Intl.DateTimeFormat().resolvedOptions().timeZone)}.
            После закрытия страницы код исчезнет.
          </small>
          <div className="inline">
            <button
              className="quiet"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(token.token);
                  setCopyState('copied');
                } catch {
                  setCopyState('manual');
                  requestAnimationFrame(() => code.current?.select());
                }
              }}
            >
              <Copy size={16} /> {copyState === 'copied' ? 'Скопировано' : 'Скопировать'}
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
