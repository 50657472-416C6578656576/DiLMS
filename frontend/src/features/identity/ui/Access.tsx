import { guestLanguage } from '../../../shared/api/initialSession';
import { Language } from '../../../shared/ui/Language';
import { tr } from '../../../shared/i18n';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Copy, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { api, read, RequestError } from '../../../shared/api/client';
import { type Session } from '../../../shared/api/queries';
import { Field, Zone, Form, value } from '../../../shared/ui';
import { dateLabel } from '../../../shared/lib/time';
import { Dialog } from '../../../shared/ui/Dialog';

import './access.css';

export function Password({
  login,
  name = 'password',
  label = tr('Пароль'),
}: {
  login: boolean;
  name?: string;
  label?: string;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const action = shown ? tr('Скрыть') : tr('Показать');
  const creating = !login && name === 'password';
  return (
    <>
      <div className="password-field">
        <Field
          id={id}
          name={name}
          label={label}
          autoCapitalize="none"
          spellCheck={false}
          minLength={creating ? 8 : undefined}
          aria-describedby={creating ? id + '-hint' : undefined}
          maxLength={256}
          data-autofocus={name === 'current_password' || undefined}
          type={shown ? 'text' : 'password'}
          required
          autoComplete={login ? 'current-password' : 'new-password'}
        />
        <button
          type="button"
          className="quiet"
          aria-controls={id}
          title={
            name === 'password' ? action + tr(' пароль') : action + tr(' значение поля «{0}»', label)
          }
          onClick={() => setShown(!shown)}
        >
          {shown ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      </div>
      {creating && (
        <small className="access-hint" id={id + '-hint'}>
          {tr('От 8 символов. Пароль не должен состоять только из цифр или напоминать логин.')}
        </small>
      )}
    </>
  );
}

function accessError(error: unknown) {
  if (!(error instanceof RequestError)) return error;
  const fields: Record<string, string> = {
    'login.invalid': 'password',
    'username.invalid': 'username',
    'username.taken': 'username',
    'password.weak': 'password',
    'invitation.invalid': 'token',
  };
  const field = fields[error.code];
  if (!field) return error;
  const message =
    error.code === 'invitation.invalid'
      ? tr('Код не подошёл. Проверьте его или попросите новое приглашение.')
      : error.message;
  return new RequestError(error.status, error.code, message, error.retryAfter, [field]);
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
  const panel = useRef<HTMLElement>(null);
  const loginHint = useId();
  const step = mode === 'support' && approved ? 'approved' : mode;
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    panel.current?.querySelector<HTMLElement>('input, button:not(.language-switch)')?.focus();
  }, [step]);
  const submit = {
    login: tr('Войти'),
    teacher: tr('Создать студию'),
    register: tr('Принять приглашение'),
    support: tr('Создать администратора'),
  };
  const actions = (
    <>
      {mode === 'support' && !approved && (
        <button type="button" className={code ? '' : 'link'} onClick={() => setApproved(true)}>
          {tr('Мне подтвердили доступ')}
        </button>
      )}
      {mode === 'support' && approved && (
        <button type="button" className="link" onClick={() => setApproved(false)}>
          {tr('Вернуться к коду')}
        </button>
      )}
      <div className="inline switches">
        {mode !== 'login' && (
          <button type="button" className="link" onClick={() => setMode('login')}>
            {tr('У меня есть аккаунт')}
          </button>
        )}
        {mode !== 'register' && !session.setup_required && (
          <button type="button" className="link" onClick={() => setMode('register')}>
            {tr('У меня есть приглашение')}
          </button>
        )}
        {mode !== 'teacher' && session.setup_required && (
          <button type="button" className="link" onClick={() => setMode('teacher')}>
            {tr('Создать студию')}
          </button>
        )}
        {mode !== 'support' && session.support_setup_required && (
          <button type="button" className="link" onClick={() => setMode('support')}>
            <ShieldCheck size={16} />
            {tr(' Настроить поддержку')}
          </button>
        )}
      </div>
    </>
  );
  return (
    <main className="welcome">
      <section className="intro stack" data-mascot={session.mascot || undefined}>
        <span className="eyebrow">{tr('Учебная студия')}</span>
        <h1>{session.name || 'DiLMS'}</h1>
        {session.slogan && <p>{session.slogan}</p>}
        {illustration}
      </section>
      <section ref={panel} className="paper stack access-form">
        <div className="access-heading">
          <h2>{mode === 'login' ? tr('Вход в студию') : submit[mode]}</h2>
          <Language access />
        </div>
        {mode === 'register' && (
          <p>{tr('Введите код, который вам прислали, и придумайте логин и пароль.')}</p>
        )}
        {mode === 'teacher' && (
          <p>
            {tr(
              'Создайте аккаунт преподавателя. Подойдёт код настройки от владельца сервера или код приглашения от администратора.',
            )}
          </p>
        )}
        {mode === 'support' && !approved && (
          <>
            <p>
              {tr(
                'Администратор управляет сеансами и следит за работой сервера. Для преподавания нужен отдельный аккаунт.',
              )}
            </p>
            <p>
              {tr(
                'Передайте код оператору. Заявка действует 15 минут с момента выдачи кода. После одобрения завершите настройку в этом браузере за 10 минут, пока действует заявка.',
              )}
            </p>
            {code && (
              <div className="stack token">
                <label>
                  {tr('Код для оператора')}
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
                  autoFocus
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(code);
                      setCopy(tr('Скопировано'));
                    } catch {
                      supportCode.current?.select();
                      setCopy(tr('Скопируйте выделенный код вручную'));
                    }
                  }}
                >
                  <Copy size={16} />
                  {tr(' Скопировать код')}
                </button>
                {copy && <small role="status">{copy}</small>}
              </div>
            )}
            <Form
              label={code ? tr('Запросить новый код') : tr('Запросить код')}
              actions={actions}
              secondary={!!code}
              {...(code ? { confirm: tr('Предыдущий код станет недействительным. Заменить его?') } : {})}
              refresh={false}
              run={async () => {
                setCode((await read(api.POST('/api/v2/setup/requests'))).code);
                setCopy('');
              }}
            />
          </>
        )}
        {(mode !== 'support' || approved) && (
          <Form
            key={mode}
            actions={actions}
            success={false}
            label={
              <>
                {submit[mode]} <ArrowRight size={17} />
              </>
            }
            track={false}
            refresh={false}
            run={async (form) => {
              const selected = guestLanguage();
              const credentials = {
                ...(selected ? { language: selected } : {}),
                username: value(form, 'username'),
                password: value(form, 'password'),
              };
              const token = value(form, 'token');
              try {
                if (mode === 'login') await api.POST('/api/v2/session', { body: credentials });
                if (mode === 'support') await api.POST('/api/v2/setup/support', { body: credentials });
                if (mode === 'register')
                  await api.POST('/api/v2/invitations/redeem', {
                    body: { ...credentials, token: token.trim(), timezone: value(form, 'timezone') },
                  });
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
              } catch (error) {
                throw accessError(error);
              }
              changed();
            }}
          >
            {mode === 'teacher' && (
              <>
                <Field
                  name="studio_name"
                  defaultValue={session.name || 'DiLMS'}
                  maxLength={150}
                  required
                />
                <Field name="name" autoComplete="name" maxLength={150} required />
                <Zone />
              </>
            )}
            {(mode === 'teacher' || mode === 'register') && (
              <Field
                name="token"
                label={mode === 'teacher' ? tr('Код настройки') : tr('Код приглашения')}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={512}
                type="password"
                required
              />
            )}
            <Field
              name="username"
              required
              maxLength={150}
              placeholder={mode === 'login' ? undefined : tr('Например, alex.english')}
              aria-describedby={mode === 'login' ? undefined : loginHint}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
            />
            {mode !== 'login' && (
              <small id={loginHint} className="access-hint">
                {tr('Без пробелов. Можно использовать буквы, цифры и знаки @ . + - _')}
              </small>
            )}
            <Password login={mode === 'login'} />
            {mode === 'register' && (
              <>
                <Zone />
                <small className="access-hint">
                  {tr('Уроки будут показаны по этому времени. Проверьте часовой пояс устройства.')}
                </small>
              </>
            )}
          </Form>
        )}
      </section>
    </main>
  );
}

async function invite(student_id?: number) {
  return student_id
    ? read(api.POST('/api/v2/students/{student_id}/invitations', { params: { path: { student_id } } }))
    : read(api.POST('/api/v2/admin/teacher-invitations'));
}
export function Invite({ id, name }: { id?: number; name?: string }) {
  const [open, setOpen] = useState(() => !!id && history.state?.inviteStudent === id);
  const [issued, setIssued] = useState(false);
  useEffect(() => {
    if (!id || history.state?.inviteStudent !== id) return;
    const state = { ...history.state };
    delete state.inviteStudent;
    history.replaceState(state, '');
  }, [id]);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {issued
          ? tr('Перевыпустить код')
          : id
            ? tr('Пригласить ученика')
            : tr('Пригласить преподавателя')}
      </button>
      {open && (
        <Dialog
          title={id ? tr('Приглашение ученика') : tr('Приглашение преподавателя')}
          onClose={() => setOpen(false)}
        >
          {name && (
            <p>
              {tr('Профиль · ')}
              <strong>{name}</strong>
            </p>
          )}
          <p>
            {id
              ? tr(
                  'Отправьте ученику адрес студии и код отдельно. На странице входа нужно выбрать «У меня есть приглашение».',
                )
              : tr('Передайте код лично преподавателю. Он понадобится для создания студии.')}
          </p>
          <InvitationCode id={id} issued={() => setIssued(true)} close={() => setOpen(false)} />
        </Dialog>
      )}
    </>
  );
}

function InvitationCode({
  id,
  issued,
  close,
}: {
  id: number | undefined;
  issued: () => void;
  close: () => void;
}) {
  const code = useRef<HTMLInputElement>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [token, setToken] = useState<Awaited<ReturnType<typeof invite>>>();
  if (!token)
    return (
      <Form
        label={tr('Создать код')}
        actions={
          <button type="button" className="quiet" onClick={close}>
            {tr('Отмена')}
          </button>
        }
        refresh={false}
        run={async () => {
          setToken(await invite(id));
          issued();
        }}
      >
        <p>{tr('Новый одноразовый код отменит предыдущий, если он ещё действует.')}</p>
      </Form>
    );
  return (
    <div className="stack token">
      <b>{tr('Одноразовый код')}</b>
      {copyState !== 'manual' ? (
        <output>{token.token}</output>
      ) : (
        <label>
          {tr('Скопируйте код вручную')}
          <input readOnly ref={code} value={token.token} onFocus={(event) => event.target.select()} />
        </label>
      )}
      <small>
        {tr('Действует до ')}
        {dateLabel(token.expires_at, Intl.DateTimeFormat().resolvedOptions().timeZone)}
        {tr('. После закрытия окна код исчезнет.')}
      </small>
      <div className="inline">
        <button
          type="button"
          autoFocus
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(token.token);
              setCopyState('copied');
            } catch {
              setCopyState('manual');
              requestAnimationFrame(() => {
                code.current?.focus();
                code.current?.select();
              });
            }
          }}
        >
          <Copy size={16} /> {copyState === 'copied' ? tr('Скопировано') : tr('Скопировать')}
        </button>
        <button type="button" className="quiet" onClick={close}>
          {tr('Скрыть')}
        </button>
      </div>
    </div>
  );
}
