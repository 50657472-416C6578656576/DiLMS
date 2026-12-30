import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Session, type Profile as AccountInfo } from '../../../shared/api/queries';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import { Access, Invite } from './Access';
import { Profile } from './Profile';
import { StudentPage, Students } from './Students';

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});
const session: Session = {
  authenticated: false,
  setup_required: false,
  support_setup_required: true,
  name: 'Студия',
  mascot: true,
  slogan: '',
  language: 'ru' as const,
  default_language: 'ru' as const,
  csrf_token: 'demo',
};
function openAccess(state = session, changed = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Access illustration={null} session={state} changed={changed} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
it('returns from an invitation to login and retries with the corrected password', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(401, 'login.invalid', 'Проверьте имя и пароль'))
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  const changed = vi.fn();
  const user = openAccess(session, changed);
  await user.click(screen.getByText('У меня есть приглашение'));
  expect(document.activeElement).toBe(screen.getByLabelText('Код приглашения'));
  await user.click(screen.getByText('У меня есть аккаунт'));
  expect(document.activeElement).toBe(screen.getByLabelText('Логин'));
  const password = screen.getByLabelText('Пароль');
  expect(password.hasAttribute('minlength')).toBe(false);
  expect(password.hasAttribute('aria-describedby')).toBe(false);
  await user.type(screen.getByLabelText('Логин'), 'pupil');
  await user.type(password, 'typo');
  await user.click(screen.getByText('Войти'));
  await screen.findByRole('alert');
  expect(document.activeElement).toBe(password);
  expect(changed).not.toHaveBeenCalled();
  await user.clear(password);
  await user.type(password, 'fixture{Enter}');
  expect(post).toHaveBeenLastCalledWith('/api/v2/session', {
    body: { username: 'pupil', password: 'fixture' },
  });
  expect(changed).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('allows changing the entry form only once the submitted request has settled', async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(api, 'POST').mockImplementationOnce(async () => {
    await pending;
    throw new RequestError(401, 'login.invalid', 'Проверьте имя и пароль');
  });
  const user = openAccess();
  await user.type(screen.getByLabelText('Логин'), 'pupil');
  await user.type(screen.getByLabelText('Пароль'), 'fixture');
  await user.click(screen.getByText('Войти'));
  const invitation = screen.getByText('У меня есть приглашение');
  await user.click(invitation);
  expect(screen.queryByLabelText('Код приглашения')).toBeNull();
  await act(async () => release());
  await user.click(invitation);
  expect(document.activeElement).toBe(screen.getByLabelText('Код приглашения'));
});

it('keeps teacher details through a rejected setup code and explains the new account fields', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(403, 'invitation.invalid', 'Ошибка'))
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  const changed = vi.fn();
  const user = openAccess({ ...session, setup_required: true, name: 'DiLMS' }, changed);
  expect(screen.getByLabelText<HTMLInputElement>('Название студии').value).toBe('DiLMS');
  const login = screen.getByLabelText('Логин');
  const password = screen.getByLabelText<HTMLInputElement>('Пароль');
  expect(login.getAttribute('aria-describedby')).toBe(screen.getByText(/Без пробелов/).id);
  expect(password.getAttribute('aria-describedby')).toBe(screen.getByText(/От 8 символов/).id);
  expect(password.minLength).toBe(8);
  await user.type(screen.getByLabelText('Имя'), 'Аня');
  const token = screen.getByLabelText('Код настройки');
  await user.type(token, 'expired');
  await user.type(login, 'teacher');
  await user.type(password, 'demo-password');
  await user.click(screen.getByRole('button', { name: 'Создать студию' }));
  await screen.findByRole('alert');
  expect(document.activeElement).toBe(token);
  await user.clear(token);
  await user.type(token, 'latest');
  await user.click(screen.getByRole('button', { name: 'Создать студию' }));
  expect(post).toHaveBeenLastCalledWith('/api/v2/setup/teacher', {
    body: {
      name: 'Аня',
      studio_name: 'DiLMS',
      timezone: expect.any(String),
      username: 'teacher',
      password: 'demo-password',
      token: 'latest',
    },
  });
  expect(changed).toHaveBeenCalledOnce();
});

it('keeps the existing support request when its replacement is cancelled', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { code: 'example-request' }, response: new Response() });
  const user = openAccess();
  await user.click(screen.getByText('Настроить поддержку'));
  expect(document.activeElement).toBe(screen.getByText('Запросить код'));
  expect(screen.getByText(/Для преподавания нужен отдельный аккаунт/)).toBeTruthy();
  expect(screen.getByText(/Заявка действует 15 минут.*за 10 минут/)).toBeTruthy();
  expect(screen.queryByLabelText('Пароль')).toBeNull();
  await user.click(screen.getByText('Запросить код'));
  expect(document.activeElement).toBe(await screen.findByText('Скопировать код'));
  await user.click(await screen.findByText('Запросить новый код'));
  expect(screen.getByRole('dialog').textContent).toContain('Предыдущий код станет недействительным');
  await user.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.getByDisplayValue('example-request')).toBeTruthy();
  await user.click(screen.getByText('Мне подтвердили доступ'));
  expect(document.activeElement).toBe(screen.getByLabelText('Логин'));
  expect(screen.getByLabelText('Пароль').getAttribute('autocomplete')).toBe('new-password');
  expect(screen.queryByDisplayValue('example-request')).toBeNull();
});
it('does not silently replace a pupil invitation after reopening their profile', async () => {
  const post = vi.spyOn(api, 'POST');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Invite id={7} />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByText('Пригласить ученика'));
  expect(screen.getByRole('dialog').textContent).toContain('отменит предыдущий');
  await userEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(post).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('reveals a teacher code only after confirmation and makes a denied copy selectable', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({
    data: { token: 'test-once', expires_at: '2031-02-01T10:00:00Z' },
    response: new Response(),
  });
  const actor = userEvent.setup();
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Invite />
    </QueryClientProvider>,
  );
  await actor.click(screen.getByText('Пригласить преподавателя'));
  expect(post).not.toHaveBeenCalled();
  await actor.click(screen.getByText('Создать код'));
  await actor.click(await screen.findByText('Скопировать'));
  const code = screen.getByLabelText<HTMLInputElement>('Скопируйте код вручную');
  expect(code.readOnly).toBe(true);
  expect(code.value).toBe('test-once');
  await actor.click(screen.getByText('Скрыть'));
  expect(screen.queryByDisplayValue('test-once')).toBeNull();
  await actor.click(screen.getByText('Перевыпустить код'));
  expect(screen.getByRole('dialog').textContent).toContain('отменит предыдущий');
  await actor.click(screen.getByText('Отмена'));
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/v2/admin/teacher-invitations');
});
it('preserves the proposed login and points to a new code after a rejected invitation', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(403, 'invitation.invalid', 'Ошибка'))
    .mockRejectedValueOnce(new RequestError(409, 'username.taken', 'Логин занят'))
    .mockRejectedValueOnce(new RequestError(422, 'password.weak', 'Выберите более сложный пароль'))
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  const changed = vi.fn();
  const user = openAccess(session, changed);
  await user.click(screen.getByText('У меня есть приглашение'));
  await user.type(screen.getByLabelText('Код приглашения'), 'example');
  await user.type(screen.getByLabelText('Логин'), 'pupil');
  await user.type(screen.getByLabelText('Пароль'), 'only-a-fixture');
  await user.click(screen.getByRole('button', { name: 'Принять приглашение' }));
  expect((await screen.findByRole('alert')).textContent).toContain('новое приглашение');
  expect(screen.getByDisplayValue('pupil')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText('Код приглашения'));
  await user.clear(screen.getByLabelText('Код приглашения'));
  await user.paste(' latest ');
  const submit = screen.getByRole('button', { name: 'Принять приглашение' });
  await user.click(submit);
  const login = screen.getByLabelText('Логин');
  expect(document.activeElement).toBe(login);
  await user.type(login, '2');
  await user.click(submit);
  const password = screen.getByLabelText('Пароль');
  expect(document.activeElement).toBe(password);
  await user.clear(password);
  await user.type(password, 'better-fixture');
  await user.click(submit);
  expect(post).toHaveBeenLastCalledWith('/api/v2/invitations/redeem', {
    body: {
      token: 'latest',
      username: 'pupil2',
      password: 'better-fixture',
      timezone: expect.any(String),
    },
  });
  expect(changed).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
});
it('validates confirmation and changes the password without discarding a profile draft', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: undefined, response: new Response(null, { status: 204 }) });
  const passwordChanged = vi.fn().mockResolvedValue(undefined);
  const changed = vi.fn();
  const actor = userEvent.setup();
  const user: AccountInfo = {
    id: 5,
    name: 'Аня',
    role: 'student',
    timezone: 'UTC',
    student_id: 8,
    version: 1,
    messenger_url: '',
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Profile changed={changed} refresh={vi.fn()} passwordChanged={passwordChanged} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  await actor.type(screen.getByLabelText('Имя'), ' Тест');
  await actor.click(screen.getByRole('button', { name: 'Сменить пароль' }));
  const password = within(screen.getByRole('dialog', { name: 'Сменить пароль' }));
  expect(document.activeElement).toBe(password.getByLabelText('Текущий пароль'));
  await actor.type(password.getByLabelText('Текущий пароль'), 'current-sample');
  await actor.type(password.getByLabelText('Новый пароль'), 'new-sample');
  const repeat = password.getByLabelText('Повторите новый пароль');
  await actor.type(repeat, 'typo');
  await actor.click(password.getByText('Сохранить пароль'));
  expect(password.getByRole('alert').textContent).toContain('Пароли не совпадают');
  expect(document.activeElement).toBe(repeat);
  expect(post).not.toHaveBeenCalled();
  await actor.clear(repeat);
  await actor.type(repeat, 'new-sample');
  await actor.click(password.getByText('Сохранить пароль'));
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/v2/me/password', {
    body: { current_password: 'current-sample', new_password: 'new-sample' },
  });
  expect(passwordChanged).toHaveBeenCalledOnce();
  expect(changed).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByDisplayValue('Аня Тест')).toBeTruthy();
});

const teacher: AccountInfo = {
  id: 2,
  name: 'Преподаватель',
  role: 'teacher',
  timezone: 'Asia/Almaty',
  student_id: null,
  version: 1,
};
const pupil = {
  id: 7,
  name: 'Катя',
  archived: false,
  linked: false,
  timezone: 'UTC',
  version: 5,
  level: 'B1',
  goal: 'Экзамен',
  interests: '',
  preferences: '',
  profession: '',
  call_url: '',
  notes: { value: '', version: null },
  continuation: { value: '', version: null },
  revision: { value: '', version: null },
};
const scope = [1, teacher.id, teacher.role];

it('preserves a folded enrolment draft and offers the new pupil a one-time invitation', async () => {
  const actor = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([...scope, 'students', false], [pupil]);
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({ data: { ...pupil, id: 9 }, response: new Response() })
    .mockResolvedValueOnce({
      data: { token: 'test-student', expires_at: '2031-02-01T10:00:00Z' },
      response: new Response(),
    });
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { items: [pupil], next_cursor: null },
    response: new Response(),
  });
  const directory = render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: teacher, generation: 1 }}>
        <Students />
      </Account.Provider>
    </QueryClientProvider>,
  );
  await actor.click(screen.getByRole('button', { name: 'Добавить ученика' }));
  const form = within(screen.getByRole('dialog', { name: 'Новый ученик' }));
  expect(form.getByDisplayValue('Asia/Almaty')).toBeTruthy();
  await actor.type(form.getByLabelText('Имя'), 'Юля');
  await actor.click(form.getByText('Свернуть анкету'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await actor.click(screen.getByRole('button', { name: 'Добавить ученика' }));
  expect(form.getByDisplayValue('Юля')).toBeTruthy();
  await actor.click(form.getByText('Добавить ученика'));
  expect(location.hash).toBe('#student/9');
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/v2/students',
    expect.objectContaining({
      body: expect.objectContaining({ name: 'Юля', timezone: 'Asia/Almaty' }),
      headers: { 'Idempotency-Key': expect.any(String) },
    }),
  );
  history.replaceState({ ...history.state, other: 'kept' }, '');
  directory.rerender(
    <QueryClientProvider client={client}>
      <Invite id={9} name="Юля" />
    </QueryClientProvider>,
  );
  expect(history.state).toEqual({ other: 'kept' });
  const invitation = within(screen.getByRole('dialog', { name: 'Приглашение ученика' }));
  expect(invitation.getByText('Юля')).toBeTruthy();
  await actor.click(invitation.getByText('Создать код'));
  expect(post).toHaveBeenLastCalledWith('/api/v2/students/{student_id}/invitations', {
    params: { path: { student_id: 9 } },
  });
  const copyCode = await invitation.findByText('Скопировать');
  expect(document.activeElement).toBe(copyCode);
  expect(invitation.getByText(/Отправьте ученику адрес студии/)).toBeTruthy();
  await actor.click(copyCode);
  expect(copy).toHaveBeenCalledExactlyOnceWith('test-student');
  expect(invitation.getByText('Скопировано')).toBeTruthy();
  await actor.click(invitation.getByText('Скрыть'));
  expect(screen.queryByText('test-student')).toBeNull();
  expect(location.hash).toBe('#student/9');
});

it('keeps failed note edits and guards a stale profile inside its own edit dialog', async () => {
  const actor = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = [...scope, 'student', pupil.id];
  client.setQueryData(key, pupil);
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ data: pupil, response: new Response() });
  vi.spyOn(api, 'GET').mockResolvedValue({ data: pupil, response: new Response() });
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: teacher, generation: 1 }}>
        <StudentPage id={pupil.id}>Занятия</StudentPage>
      </Account.Provider>
    </QueryClientProvider>,
  );
  await actor.type(screen.getByLabelText('Личные заметки'), 'Черновик');
  await actor.click(screen.getByText('Изменить анкету'));
  const form = within(screen.getByRole('dialog', { name: 'Профиль ученика' }));
  await actor.type(form.getByLabelText('Имя'), ' Тест');
  await actor.click(form.getByRole('button', { name: 'Закрыть' }));
  await actor.click(screen.getByText('Продолжить редактирование'));
  expect(form.getByDisplayValue('Катя Тест')).toBeTruthy();
  await act(() => {
    client.setQueryData(key, { ...pupil, version: 6, name: 'Катерина' });
  });
  await form.findByText('Данные изменились');
  expect(form.getByRole('button', { name: 'Сохранить' }).hasAttribute('disabled')).toBe(true);
  await actor.click(form.getByText('Загрузить с сервера'));
  expect(form.getByDisplayValue('Катерина')).toBeTruthy();
  await actor.click(form.getByRole('button', { name: 'Сохранить' }));
  expect(patch).toHaveBeenCalledTimes(2);
  expect(patch.mock.calls[0]?.[1]).toMatchObject({
    body: { expected_version: 5, notes: { expected_version: null, value: 'Черновик' } },
  });
  expect(patch).toHaveBeenLastCalledWith('/api/v2/students/{student_id}', {
    signal: expect.any(AbortSignal),
    params: { path: { student_id: 7 } },
    body: expect.objectContaining({ expected_version: 6, name: 'Катерина' }),
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByDisplayValue('Черновик')).toBeTruthy();
  expect(screen.getByText('Повторить отправку')).toBeTruthy();
});

function openNotes() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = [...scope, 'student', pupil.id];
  client.setQueryData(key, pupil);
  const view = (id: number) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: teacher, generation: 1 }}>
        <StudentPage id={id} month="2031-02">
          Занятия
        </StudentPage>
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(pupil.id));
  return {
    archive() {
      client.setQueryData(key, { ...pupil, version: 7, archived: true });
    },
    edit(label: string, value: string) {
      const field = screen.getByLabelText(label);
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    },
    switchStudent() {
      client.setQueryData([...scope, 'student', 9], { ...pupil, id: 9, name: 'Оля' });
      rerender(view(9));
    },
  };
}

it('serializes the three card notes and keeps only pupil-specific actions', async () => {
  const { edit } = openNotes();
  expect(screen.getByText('Работы ученика').getAttribute('href')).toBe('#works/7');
  expect(screen.getByText('Календарь').getAttribute('href')).toBe('#calendar/7/0/2031-02');
  expect(screen.queryByText(/^(Словарь|Прогресс|Оплата)$/)).toBeNull();
  const first = { ...pupil, version: 6, continuation: { value: 'Город', version: 0 } };
  const second = { ...first, version: 7, revision: { value: 'Транспорт', version: 0 } };
  const third = { ...second, version: 8, notes: { value: 'Парк', version: 0 } };
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValueOnce({ data: first, response: new Response() })
    .mockResolvedValueOnce({ data: second, response: new Response() })
    .mockResolvedValueOnce({ data: third, response: new Response() });
  edit('Остановились на', 'Город');
  edit('Повторить', 'Транспорт');
  edit('Личные заметки', 'Парк');
  expect(hasUnsavedChanges()).toBe(true);
  await waitFor(() => expect(screen.getAllByText('Сохранено')).toHaveLength(3));
  expect(hasUnsavedChanges()).toBe(false);
  expect(patch.mock.calls).toMatchObject([
    [
      '/api/v2/students/{student_id}',
      { body: { expected_version: 5, continuation: { expected_version: null, value: 'Город' } } },
    ],
    [
      '/api/v2/students/{student_id}',
      { body: { expected_version: 6, revision: { expected_version: null, value: 'Транспорт' } } },
    ],
    [
      '/api/v2/students/{student_id}',
      { body: { expected_version: 7, notes: { expected_version: null, value: 'Парк' } } },
    ],
  ]);
});

it.each([true, false])(
  'keeps the profile editable across a note write (queued profile submit: %s)',
  async (submitEarly) => {
    const { edit } = openNotes();
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const withNote = { ...pupil, version: 6, notes: { value: 'Станция', version: 0 } };
    const updated = { ...withNote, name: 'Катерина', version: 7 };
    vi.spyOn(api, 'GET').mockResolvedValue({ data: updated, response: new Response() });
    const patch = vi
      .spyOn(api, 'PATCH')
      .mockImplementationOnce(async () => {
        await waiting;
        return { data: withNote, response: new Response() };
      })
      .mockResolvedValueOnce({ data: updated, response: new Response() });
    edit('Личные заметки', 'Станция');
    fireEvent.click(screen.getByText('Изменить анкету'));
    const dialog = within(screen.getByRole('dialog', { name: 'Профиль ученика' }));
    const name = dialog.getByLabelText('Имя');
    fireEvent.change(name, { target: { value: 'Катерина' } });
    const submit = dialog.getByRole<HTMLButtonElement>('button', { name: 'Сохранить' });
    if (submitEarly) fireEvent.click(submit);
    await waitFor(() => expect(patch).toHaveBeenCalledOnce());
    await act(async () => release());
    if (!submitEarly) {
      await screen.findByText('Сохранено');
      expect(dialog.queryByText('Данные изменились')).toBeNull();
      expect(dialog.getByDisplayValue('Катерина')).toBe(name);
      expect(submit.disabled).toBe(false);
      fireEvent.click(submit);
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patch).toHaveBeenCalledTimes(2);
    expect(patch.mock.calls[1]?.[1]).toMatchObject({ body: { expected_version: 6, name: 'Катерина' } });
    expect(screen.getByDisplayValue('Станция')).toBeTruthy();
  },
);

it('drops queued profile and note changes if the card is archived while saving', async () => {
  const { edit, archive } = openNotes();
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const patch = vi.spyOn(api, 'PATCH').mockImplementationOnce(async () => {
    await waiting;
    return {
      data: { ...pupil, version: 6, notes: { value: 'Текст', version: 0 } },
      response: new Response(),
    };
  });
  edit('Личные заметки', 'Текст');
  edit('Повторить', 'Слова');
  fireEvent.click(screen.getByText('Изменить анкету'));
  const dialog = within(screen.getByRole('dialog', { name: 'Профиль ученика' }));
  fireEvent.change(dialog.getByLabelText('Имя'), { target: { value: 'Катерина' } });
  fireEvent.click(dialog.getByText('Сохранить'));
  await waitFor(() => expect(patch).toHaveBeenCalledOnce());
  archive();
  await screen.findByText(/Ученик в архиве/);
  await act(async () => release());
  expect(patch).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('does not rebase a queued note if an earlier response contains another editor’s revision', async () => {
  const { edit } = openNotes();
  const updated = {
    ...pupil,
    version: 6,
    notes: { value: 'Парк', version: 0 },
    revision: { value: 'Другой вариант', version: 0 },
  };
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValueOnce({ data: updated, response: new Response() })
    .mockResolvedValueOnce({
      data: { ...updated, version: 7, revision: { value: 'Мой вариант', version: 1 } },
      response: new Response(),
    });
  vi.spyOn(api, 'GET').mockResolvedValue({ data: updated, response: new Response() });
  edit('Личные заметки', 'Парк');
  edit('Повторить', 'Мой вариант');
  await screen.findByText('На сервере · Другой вариант');
  expect(screen.getByDisplayValue('Мой вариант')).toBeTruthy();
  expect(patch).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Оставить мой вариант'));
  await waitFor(() => expect(hasUnsavedChanges()).toBe(false));
  expect(patch.mock.calls[1]?.[1]).toMatchObject({
    body: { expected_version: 6, revision: { expected_version: 0, value: 'Мой вариант' } },
  });
});

it('cancels the queued card write and ignores a late reply on a different pupil', async () => {
  const { edit, switchStudent } = openNotes();
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const patch = vi.spyOn(api, 'PATCH').mockImplementationOnce(async () => {
    await waiting;
    return {
      data: { ...pupil, version: 6, notes: { value: 'Парк', version: 0 } },
      response: new Response(),
    };
  });
  edit('Личные заметки', 'Парк');
  edit('Повторить', 'Цвета');
  await waitFor(() => expect(patch).toHaveBeenCalledOnce());
  switchStudent();
  await act(async () => release());
  expect(screen.getByText('Оля')).toBeTruthy();
  expect(screen.queryByDisplayValue('Парк')).toBeNull();
  expect(screen.queryByDisplayValue('Цвета')).toBeNull();
  expect(patch).toHaveBeenCalledOnce();
  expect(hasUnsavedChanges()).toBe(false);
});
