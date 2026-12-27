import { useState } from 'react';
import { logout } from '../api';
import { canLeave } from '../../../shared/lib/navigation';
import { ArrowLeft, LogOut } from 'lucide-react';
import { api } from '../../../shared/api/client';
import { useAccount } from '../../../shared/api/queries';
import { Zone, Field, Form, value, number, ru } from '../../../shared/ui';

export function Profile({ refresh, changed }: { refresh: () => Promise<void>; changed: () => void }) {
  const user = useAccount();
  const [editing, setEditing] = useState(false);
  const studio = 'studio' in user ? user.studio : null;
  const passwordForm = (
    <section className={user.role === 'support' ? 'paper stack' : 'stack'}>
      <p>После смены пароля другие сеансы завершатся.</p>
      <Form
        label="Сменить пароль"
        disabled={editing}
        track={false}
        refresh={false}
        reset
        run={async (form) => {
          await api.POST('/api/v2/me/password', {
            body: {
              current_password: value(form, 'current_password'),
              new_password: value(form, 'new_password'),
            },
          });
          changed();
        }}
      >
        <Field
          name="current_password"
          label="Текущий пароль"
          type="password"
          required
          autoComplete="current-password"
        />
        <Field
          name="new_password"
          label="Новый пароль"
          type="password"
          required
          autoComplete="new-password"
        />
      </Form>
    </section>
  );
  return (
    <main className={user.role === 'support' ? 'stack admin-password' : 'stack'}>
      {user.role === 'support' && (
        <a href="#today" className="inline">
          <ArrowLeft size={17} />К технической панели
        </a>
      )}
      <h1>{user.role === 'support' ? 'Смена пароля' : 'Настройки'}</h1>
      {user.role === 'teacher' && <a href="#connections">Подключения и предложения →</a>}
      <div className="columns">
        {user.role === 'student' && (
          <section className="paper stack">
            <h2>Профиль</h2>
            <p>{ru.roles[user.role]}</p>
            <Form
              onDirtyChange={setEditing}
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
              onDirtyChange={setEditing}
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
        <div className="stack">
          {user.role === 'support' ? (
            passwordForm
          ) : (
            <>
              <details className="paper">
                <summary>Сменить пароль</summary>
                {editing && <p role="status">Сначала сохраните изменения в настройках.</p>}
                {passwordForm}
              </details>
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
            </>
          )}
        </div>
      </div>
    </main>
  );
}
