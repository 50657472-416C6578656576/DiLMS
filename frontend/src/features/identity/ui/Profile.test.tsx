import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile as AccountInfo } from '../../../shared/api/queries';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import { Profile } from './Profile';

afterEach(cleanup);

const teacher = {
  id: 1,
  name: 'Учитель',
  username: 'test-teacher',
  role: 'teacher',
  student_id: null,
  version: 3,
  timezone: 'UTC',
  studio: {
    default_language: 'ru' as const,
    name: 'Студия',
    slogan: 'First line\nSecond line',
    teacher: 'Учитель',
    timezone: 'UTC',
    messenger_url: 'https://chat.example/teacher',
    mascot: true,
    duration: 60,
    voice_minutes: 10,
    version: 3,
  },
} as const;
const pupil = {
  id: 2,
  name: 'Ученик',
  username: 'test-pupil',
  role: 'student',
  student_id: 7,
  version: 4,
  timezone: 'UTC',
  messenger_url: teacher.studio.messenger_url,
  voice_minutes: 10,
} as const;

function open(user: AccountInfo) {
  const client = new QueryClient();
  const refresh = vi.fn().mockResolvedValue(undefined);
  const changed = vi.fn();
  const content = (account: AccountInfo) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: account, generation: 1 }}>
        <Profile refresh={refresh} changed={changed} passwordChanged={vi.fn()} />
      </Account.Provider>
    </QueryClientProvider>
  );
  const view = render(content(user));
  return {
    actor: userEvent.setup(),
    refresh,
    changed,
    update: (next: AccountInfo) => view.rerender(content(next)),
  };
}

it('previews the login copy without saving and restores the saved multiline slogan', async () => {
  const patch = vi.spyOn(api, 'PATCH');
  const { actor } = open(teacher);
  const field = screen.getByLabelText<HTMLTextAreaElement>('Слоган на странице входа');
  expect(field.maxLength).toBe(250);
  expect(field.value).toBe(teacher.studio.slogan);
  const button = screen.getByRole('button', { name: 'Предпросмотр' });
  await actor.click(button);
  const preview = document.getElementById(button.getAttribute('aria-controls')!)!;
  expect(preview.hidden).toBe(false);
  expect(preview.textContent).toContain(teacher.studio.slogan);
  expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
  expect(hasUnsavedChanges()).toBe(false);
  fireEvent.change(screen.getByLabelText('Название студии'), { target: { value: 'Новое название' } });
  await actor.clear(field);
  expect(preview.textContent).toContain('Новое название');
  expect(preview.textContent).toContain('Слоган скрыт');
  await actor.click(screen.getByText('Вернуть сохранённый слоган'));
  expect(field.value).toBe(teacher.studio.slogan);
  await actor.click(screen.getByText('Скрыть предпросмотр'));
  expect(preview.hidden).toBe(true);
  expect(patch).not.toHaveBeenCalled();
});

it('discards the failed public command when the teacher restores the saved slogan', async () => {
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ data: teacher.studio, response: new Response() });
  const { actor } = open(teacher);
  fireEvent.change(screen.getByLabelText('Слоган на странице входа'), {
    target: { value: 'Do not publish' },
  });
  await actor.click(screen.getByRole('button', { name: 'Сохранить' }));
  await screen.findByText('Повторить отправку');
  await actor.click(screen.getByText('Вернуть сохранённый слоган'));
  await actor.click(screen.getByRole('button', { name: 'Сохранить' }));
  await screen.findByText('Сохранено');
  expect(patch.mock.calls[1]?.[1]).toMatchObject({ body: { slogan: teacher.studio.slogan } });
});

it('allows checking only HTTPS contacts and retains line breaks through a failed edit and retry', async () => {
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockRejectedValueOnce(new RequestError(422, 'invalid_input', 'Проверьте поля запроса'))
    .mockResolvedValueOnce({ data: teacher.studio, response: new Response() });
  const { actor, refresh } = open(teacher);
  const contact = screen.getByLabelText<HTMLInputElement>('Ссылка на мессенджер');
  const checkLink = screen.getByRole<HTMLAnchorElement>('link', { name: 'Проверить ссылку' });
  expect(checkLink.href).toBe(teacher.studio.messenger_url);
  expect(checkLink.rel).toContain('noreferrer');
  expect(document.getElementById(contact.getAttribute('aria-describedby')!)?.textContent).toContain(
    'Написать преподавателю',
  );
  fireEvent.change(contact, { target: { value: 'http://chat.example/plain' } });
  expect(screen.queryByText('Проверить ссылку')).toBeNull();
  const save = screen.getByRole('button', { name: 'Сохранить' });
  await actor.click(save);
  expect(patch).not.toHaveBeenCalled();
  await actor.clear(contact);
  fireEvent.change(screen.getByLabelText('Лимит голосового ответа, мин'), { target: { value: '5' } });
  await actor.click(save);
  expect((await screen.findByRole('alert')).textContent).toContain('Проверьте поля запроса');
  expect(contact.value).toBe('');
  expect(refresh).not.toHaveBeenCalled();
  await actor.click(save);
  await screen.findByText('Сохранено');
  expect(patch).toHaveBeenCalledTimes(2);
  expect(patch).toHaveBeenLastCalledWith('/api/v2/studio', {
    body: {
      name: teacher.studio.name,
      teacher: teacher.name,
      expected_version: 3,
      default_language: 'ru',
      timezone: 'UTC',
      slogan: teacher.studio.slogan,
      voice_minutes: 5,
      duration: 60,
      mascot: true,
      messenger_url: '',
    },
  });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
  expect(refresh).toHaveBeenCalledOnce();
});

it('reloads account versions on a conflict and keeps the studio draft until explicit reload', async () => {
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockRejectedValueOnce(new RequestError(409, 'conflict', 'Изменено'));
  const { actor, refresh, update } = open(teacher);
  refresh.mockImplementationOnce(async () =>
    update({
      ...teacher,
      version: 4,
      studio: { ...teacher.studio, version: 4, slogan: 'Другая вкладка' },
    }),
  );
  const slogan = () => screen.getByLabelText<HTMLTextAreaElement>('Слоган на странице входа');
  fireEvent.change(slogan(), { target: { value: 'Черновик' } });
  await actor.click(screen.getByRole('button', { name: 'Сохранить' }));
  await screen.findByText('Данные изменились');
  expect(slogan().value).toBe('Черновик');
  expect(screen.getByText(/Скопируйте нужные правки/)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранить' }).disabled).toBe(true);
  await actor.click(screen.getByText('Загрузить с сервера'));
  expect(slogan().value).toBe('Другая вкладка');
  expect(patch).toHaveBeenCalledOnce();
  expect(hasUnsavedChanges()).toBe(false);
});

it('saves only the pupil profile and offers a list of time zones', async () => {
  const patch = vi.spyOn(api, 'PATCH').mockResolvedValue({ data: pupil, response: new Response() });
  const { actor } = open(pupil);
  expect(screen.queryByLabelText('Ссылка на мессенджер')).toBeNull();
  expect(screen.queryByText('Подключения и предложения')).toBeNull();
  expect(screen.queryByText('Материалы из чата')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
  await actor.selectOptions(screen.getByRole('combobox', { name: 'Часовой пояс' }), 'Asia/Almaty');
  await actor.click(screen.getByRole('button', { name: 'Сохранить' }));
  await screen.findByText('Сохранено');
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v2/me', {
    body: { expected_version: 4, timezone: 'Asia/Almaty', name: pupil.name },
  });
});

it('keeps unsaved profile changes when cancelling logout and allows retry after an outage', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const logout = vi
    .spyOn(api, 'DELETE')
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', 'Сервис временно недоступен'))
    .mockResolvedValueOnce({ data: undefined, response: new Response(null, { status: 204 }) });
  const { actor, changed } = open(pupil);
  const exit = screen.getByRole('button', { name: 'Выйти из аккаунта' });
  fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Черновик' } });
  await actor.click(exit);
  expect(logout).not.toHaveBeenCalled();
  await actor.click(exit);
  expect((await screen.findByRole('alert')).textContent).toContain('Сервис временно недоступен');
  expect(changed).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('Черновик')).toBeTruthy();
  await actor.click(exit);
  expect(confirm).toHaveBeenCalledTimes(3);
  expect(logout).toHaveBeenCalledTimes(2);
  expect(changed).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the signed-in login, reveals only the requested field and restores focus on discard', async () => {
  const post = vi.spyOn(api, 'POST');
  const { actor } = open(teacher);
  await actor.click(screen.getByText('Аккаунт ↓'));
  const account = screen.getByRole('complementary', { name: 'Аккаунт' });
  expect(document.activeElement).toBe(account);
  expect(within(account).getByText(teacher.username)).toBeTruthy();
  expect(within(account).getByText('Материалы из чата').getAttribute('href')).toBe('#drafts');
  expect(within(account).getByText('Подключения и предложения').getAttribute('href')).toBe(
    '#connections',
  );
  const change = screen.getByRole('button', { name: 'Сменить пароль' });
  await actor.click(change);
  const dialog = within(screen.getByRole('dialog'));
  const current = dialog.getByLabelText<HTMLInputElement>('Текущий пароль');
  expect(current.form?.querySelector<HTMLInputElement>('[autocomplete=username]')?.value).toBe(
    teacher.username,
  );
  expect(current.type).toBe('password');
  await actor.type(current, 'test');
  await actor.click(dialog.getByTitle('Показать значение поля «Текущий пароль»'));
  expect(current.type).toBe('text');
  expect(dialog.getByLabelText<HTMLInputElement>('Новый пароль').type).toBe('password');
  await actor.click(dialog.getByLabelText('Закрыть'));
  await actor.click(screen.getByText('Продолжить редактирование'));
  expect(current.value).toBe('test');
  await actor.click(dialog.getByLabelText('Закрыть'));
  await actor.click(screen.getByRole('button', { name: 'Закрыть без сохранения' }));
  expect(document.activeElement).toBe(change);
  await actor.click(change);
  expect(screen.getByLabelText<HTMLInputElement>('Текущий пароль').type).toBe('password');
  expect(screen.getByLabelText<HTMLInputElement>('Текущий пароль').value).toBe('');
  expect(post).not.toHaveBeenCalled();
});
