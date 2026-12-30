import { Language, StudioLanguage } from '../../../shared/ui/Language';
import { language, tr } from '../../../shared/i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { logout } from '../api';
import { canLeave, hasUnsavedChanges, safeUrl } from '../../../shared/lib/navigation';
import { LogOut } from 'lucide-react';
import { api, RequestError } from '../../../shared/api/client';
import { useAccount } from '../../../shared/api/queries';
import { Field, Form, Note, value, number, uiText } from '../../../shared/ui';
import { ChangePassword, type PasswordChanged } from './ChangePassword';
import './Profile.css';

function ProfileZone({ zone }: { zone: string }) {
  const zones = new Set([
    zone,
    'UTC',
    ...(Intl.supportedValuesOf?.('timeZone') ?? [
      'Europe/Moscow',
      'Asia/Almaty',
      'Asia/Shanghai',
      'Europe/London',
      'America/New_York',
    ]),
  ]);
  return (
    <label>
      {tr('Часовой пояс')}
      <select name="timezone" defaultValue={zone} required>
        {Array.from(zones, (item) => (
          <option key={item} value={item}>
            {item.replaceAll('_', ' ')}
          </option>
        ))}
      </select>
    </label>
  );
}

function StudioIntro({
  name,
  slogan,
  onRestore,
}: {
  name: string;
  slogan: string;
  onRestore: () => void;
}) {
  const [title, setTitle] = useState(name);
  const [text, setText] = useState(slogan);
  const [preview, setPreview] = useState(false);
  const id = useId();
  return (
    <>
      <Field
        name="studio_name"
        required
        maxLength={150}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <div className="profile-field">
        <Note
          name="slogan"
          label={tr('Слоган на странице входа')}
          rows={2}
          maxLength={250}
          aria-describedby={id + '-help'}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <small id={id + '-help'}>
          {tr('До 250 символов. Оставьте поле пустым, чтобы скрыть слоган.')}
        </small>
        <div className="inline between">
          <button
            type="button"
            className="link"
            aria-expanded={preview}
            aria-controls={id}
            onClick={() => setPreview(!preview)}
          >
            {preview ? tr('Скрыть предпросмотр') : tr('Предпросмотр')}
          </button>
          {text !== slogan && (
            <button
              type="button"
              className="link"
              onClick={() => {
                setText(slogan);
                onRestore();
              }}
            >
              {tr('Вернуть сохранённый слоган')}
            </button>
          )}
        </div>
        <div id={id} className="profile-preview" hidden={!preview}>
          <span className="eyebrow">{tr('Учебная студия')}</span>
          <strong dir="auto">{title.trim() || 'DiLMS'}</strong>
          <p dir="auto">{text.trim() || tr('Слоган скрыт')}</p>
        </div>
      </div>
    </>
  );
}

function MessengerField({ url }: { url: string }) {
  const [draft, setDraft] = useState(url);
  const hint = useId();
  const link = /^https:\/\//i.test(draft) && safeUrl(draft);
  return (
    <div className="profile-field">
      <Field
        name="messenger_url"
        label={tr('Ссылка на мессенджер')}
        type="url"
        pattern="[Hh][Tt][Tt][Pp][Ss]://.*"
        placeholder="https://"
        maxLength={2048}
        autoCapitalize="none"
        spellCheck={false}
        aria-describedby={hint}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <small id={hint}>
        {tr(
          'Укажите HTTPS-ссылку на чат, чтобы ученики увидели кнопку «Написать преподавателю» в шапке студии. Чтобы убрать кнопку, очистите поле.',
        )}
      </small>
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer">
          {tr('Проверить ссылку')}
        </a>
      )}
    </div>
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
  const [resetRevision, setResetRevision] = useState(0);
  const account = useRef<HTMLElement>(null);
  const hint = useId();
  const [editingStudio, setEditingStudio] = useState(false);
  const savedDefault = useRef<string | null>(null);
  useEffect(() => {
    // Apply only our own successful change after Form releases its unsaved-edits guard.
    if (editingStudio || !savedDefault.current) return;
    const target = savedDefault.current;
    savedDefault.current = null;
    if (
      !user.language &&
      target === studio?.default_language &&
      target !== language &&
      !hasUnsavedChanges()
    ) {
      window.location.reload();
    }
  }, [editingStudio, studio?.default_language, user.language]);
  async function save(request: Promise<unknown>) {
    try {
      await request;
    } catch (error) {
      // The session owns both versions, so invalidating query data alone cannot resolve a conflict.
      if (error instanceof RequestError && error.status === 409) {
        await refresh();
        throw new RequestError(
          409,
          error.code,
          tr('Скопируйте нужные правки перед загрузкой новых настроек. При загрузке они пропадут.'),
        );
      }
      throw error;
    }
    await refresh();
  }
  return (
    <main className="stack">
      <div className="inline between">
        <h1>{tr('Настройки')}</h1>
        <Language personal={user.language ?? null} />
        {studio && (
          <button type="button" className="link profile-jump" onClick={() => account.current?.focus()}>
            {tr('Аккаунт ↓')}
          </button>
        )}
      </div>
      <div className="columns profile-layout">
        {user.role === 'student' && (
          <section className="paper stack">
            <h2>{tr('Профиль')}</h2>
            <Form
              showOnEdit
              version={user.version}
              run={(form) =>
                save(
                  api.PATCH('/api/v2/me', {
                    body: {
                      expected_version: user.version,
                      name: value(form, 'name'),
                      timezone: value(form, 'timezone'),
                    },
                  }),
                )
              }
            >
              <Field name="name" defaultValue={user.name} maxLength={150} required />
              <ProfileZone zone={user.timezone} />
            </Form>
          </section>
        )}
        {studio && (
          <section className="paper stack">
            <h2>{tr('Моя студия')}</h2>
            <Form
              showOnEdit
              commandScope={String(resetRevision)}
              version={studio.version}
              onDirtyChange={setEditingStudio}
              run={async (form) => {
                const nextDefault = value(form, 'default_language') === 'en' ? 'en' : 'ru';
                await save(
                  api.PATCH('/api/v2/studio', {
                    body: {
                      expected_version: studio.version,
                      default_language: nextDefault,
                      name: value(form, 'studio_name'),
                      teacher: value(form, 'teacher'),
                      timezone: value(form, 'timezone'),
                      slogan: value(form, 'slogan'),
                      voice_minutes: number(form, 'voice_minutes'),
                      duration: number(form, 'duration'),
                      mascot: form.has('mascot'),
                      messenger_url: value(form, 'messenger_url'),
                    },
                  }),
                );
                if (nextDefault !== studio.default_language) savedDefault.current = nextDefault;
              }}
            >
              <StudioIntro
                name={studio.name}
                slogan={studio.slogan}
                onRestore={() => setResetRevision((value) => value + 1)}
              />
              <MessengerField url={studio.messenger_url} />
              <StudioLanguage value={studio.default_language ?? 'ru'} />
              <div className="profile-pair">
                <Field
                  name="teacher"
                  label={tr('Имя преподавателя')}
                  required
                  maxLength={150}
                  defaultValue={studio.teacher}
                />
                <ProfileZone zone={studio.timezone} />
              </div>
              <div className="profile-pair">
                <div className="profile-field">
                  <Field
                    name="duration"
                    label={tr('Продолжительность урока, мин')}
                    type="number"
                    min={1}
                    max={120}
                    aria-describedby={hint + '-duration'}
                    required
                    defaultValue={studio.duration}
                  />
                  <small id={hint + '-duration'}>
                    {tr(
                      'От 1 до 120 минут для новых занятий. Расписание уже созданных уроков не изменится.',
                    )}
                  </small>
                </div>
                <div className="profile-field">
                  <Field
                    name="voice_minutes"
                    label={tr('Лимит голосового ответа, мин')}
                    type="number"
                    min={1}
                    max={10}
                    aria-describedby={hint + '-voice'}
                    required
                    defaultValue={studio.voice_minutes}
                  />
                  <small id={hint + '-voice'}>
                    {tr('От 1 до 10 минут на один ответ. Уже отправленные записи сохранятся целиком.')}
                  </small>
                </div>
              </div>
              <label>
                <input type="checkbox" name="mascot" defaultChecked={studio.mascot} />
                {tr(' Показывать панду')}
              </label>
            </Form>
          </section>
        )}
        <aside
          className="paper stack profile-account"
          aria-label={tr('Аккаунт')}
          ref={account}
          tabIndex={-1}
        >
          <div>
            <div className="eyebrow">{uiText.roles[user.role]}</div>
            <strong>{user.name}</strong>
            {user.username && (
              <p>
                {tr('Логин · ')}
                <b>{user.username}</b>
              </p>
            )}
          </div>
          {user.role === 'teacher' && (
            <>
              <a className="button quiet" href="#connections">
                {tr('Подключения и предложения')}
              </a>
              <a className="button quiet" href="#drafts">
                {tr('Материалы из чата')}
              </a>
            </>
          )}
          <ChangePassword passwordChanged={passwordChanged} />
          <Form
            label={
              <>
                <LogOut size={18} />
                {tr(' Выйти из аккаунта')}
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
