import { useState } from 'react';
import { logout } from '../api';
import { canLeave, go } from '../../../shared/lib/navigation';
import { KeyRound, LogOut } from 'lucide-react';
import { api, RequestError } from '../../../shared/api/client';
import { useAccount } from '../../../shared/api/queries';
import { Zone, Field, Form, value, number, ru } from '../../../shared/ui';
import { Dialog } from '../../../shared/ui/Dialog';
import { toast } from '../../../shared/ui/toast';
import { Password } from './Access';

type PasswordChanged = () => Promise<void>;
export function ChangePassword({
  passwordChanged,
  direct = false,
}: {
  passwordChanged: PasswordChanged;
  direct?: boolean;
}) {
  const user = useAccount();
  const [open, setOpen] = useState(direct);
  function close() {
    setOpen(false);
    if (direct) go('today');
  }
  return (
    <>
      <button
        type="button"
        className="quiet change-password"
        aria-haspopup="dialog"
        aria-label="Сменить пароль"
        title="Сменить пароль"
        onClick={() => setOpen(true)}
      >
        <KeyRound size={18} />
        <span>Сменить пароль</span>
      </button>
      {open && (
        <Dialog title="Сменить пароль" onClose={close}>
          <Form
            label="Сохранить пароль"
            refresh={false}
            success={false}
            reset
            run={async (form) => {
              const next = value(form, 'new_password');
              if (value(form, 'confirm_password') !== next)
                throw new RequestError(422, 'password.mismatch', 'Пароли не совпадают.', 0, [
                  'confirm_password',
                ]);
              try {
                await api.POST('/api/v2/me/password', {
                  body: { current_password: value(form, 'current_password'), new_password: next },
                });
              } catch (error) {
                if (error instanceof RequestError && error.code.startsWith('password.'))
                  throw new RequestError(error.status, error.code, error.message, error.retryAfter, [
                    error.code === 'password.invalid' ? 'current_password' : 'new_password',
                  ]);
                throw error;
              }
              close();
              toast('Пароль изменён. Остальные сеансы завершены.');
              void passwordChanged();
            }}
          >
            <p>
              Вы останетесь в аккаунте <strong>{user.name}</strong> в этом браузере. На других
              устройствах и в других браузерах нужно будет войти заново.
            </p>
            <Password name="current_password" label="Текущий пароль" login />
            <Password name="new_password" label="Новый пароль" login={false} />
            <Password name="confirm_password" label="Повторите новый пароль" login={false} />
          </Form>
        </Dialog>
      )}
    </>
  );
}

export function Profile({
  refresh,
  changed,
  passwordChanged,
}: {
  refresh: () => Promise<void>;
  changed: () => void;
  passwordChanged: PasswordChanged;
}) {
  const user = useAccount();
  const studio = 'studio' in user ? user.studio : null;
  return (
    <main className="stack">
      <h1>Настройки</h1>
      {user.role === 'teacher' && <a href="#connections">Подключения и предложения →</a>}
      <div className="columns">
        {user.role === 'student' && (
          <section className="paper stack">
            <h2>Профиль</h2>
            <Form
              showOnEdit
              version={user.version}
              run={async (form) => {
                await api.PATCH('/api/v2/me', {
                  body: {
                    expected_version: user.version,
                    name: value(form, 'name'),
                    timezone: value(form, 'timezone'),
                  },
                });
                await refresh();
              }}
            >
              <Field name="name" defaultValue={user.name} required />
              <Zone zone={user.timezone} />
            </Form>
          </section>
        )}
        {studio && (
          <section className="paper stack">
            <h2>Моя студия</h2>
            <Form
              showOnEdit
              version={studio.version}
              run={async (form) => {
                await api.PATCH('/api/v2/studio', {
                  body: {
                    expected_version: studio.version,
                    name: value(form, 'studio_name'),
                    teacher: value(form, 'teacher'),
                    timezone: value(form, 'timezone'),
                    slogan: value(form, 'slogan'),
                    voice_minutes: number(form, 'voice_minutes'),
                    duration: number(form, 'duration'),
                    mascot: form.has('mascot'),
                    messenger_url: value(form, 'messenger_url'),
                  },
                });
                await refresh();
              }}
            >
              <Field name="teacher" label="Имя преподавателя" required defaultValue={studio.teacher} />
              <Zone zone={studio.timezone} />
              <Field name="studio_name" defaultValue={studio.name} required />
              <Field name="slogan" label="Слоган" defaultValue={studio.slogan} />
              <Field
                name="messenger_url"
                label="Мессенджер для учеников"
                type="url"
                pattern="https://.*"
                placeholder="https://"
                defaultValue={studio.messenger_url}
              />
              <small>Ученики увидят ссылку в шапке студии. Чтобы убрать её, оставьте поле пустым.</small>
              <Field
                name="duration"
                label="Продолжительность урока, мин"
                type="number"
                min={1}
                max={120}
                required
                defaultValue={studio.duration}
              />
              <small>Для новых занятий. Расписание уже созданных уроков не изменится.</small>
              <Field
                name="voice_minutes"
                label="Лимит голосового ответа, мин"
                type="number"
                min={1}
                max={10}
                required
                defaultValue={studio.voice_minutes}
              />
              <label>
                <input type="checkbox" name="mascot" defaultChecked={studio.mascot} /> Показывать панду
              </label>
            </Form>
          </section>
        )}
        <aside className="paper stack">
          <div>
            <div className="eyebrow">{ru.roles[user.role]}</div>
            <strong>{user.name}</strong>
          </div>
          {user.role === 'teacher' && (
            <a className="button quiet" href="#drafts">
              Материалы из чата
            </a>
          )}
          <ChangePassword passwordChanged={passwordChanged} />
          <Form
            label={
              <>
                <LogOut size={18} /> Выйти из аккаунта
              </>
            }
            secondary
            refresh={false}
            run={async () => {
              if (!canLeave()) return;
              await logout();
              changed();
            }}
          />
        </aside>
      </div>
    </main>
  );
}
