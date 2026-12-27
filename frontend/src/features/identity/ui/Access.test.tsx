import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Session, type Profile as AccountInfo } from '../../../shared/api/queries';
import { Access, Invite } from './Access';
import { Profile } from './Profile';

afterEach(cleanup);
const session: Session = {
  authenticated: false,
  setup_required: false,
  support_setup_required: true,
  name: 'Студия',
  mascot: true,
  slogan: '',
  csrf_token: 'demo',
};
function openAccess() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Access illustration={null} session={session} changed={vi.fn()} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
it('keeps the existing support request when its replacement is cancelled', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { code: 'example-request' }, response: new Response() });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const user = openAccess();
  await user.click(screen.getByText('Настроить поддержку'));
  expect(screen.getByText(/Заявка действует 15 минут.*за 10 минут/)).toBeTruthy();
  expect(screen.queryByLabelText('Пароль')).toBeNull();
  await user.click(screen.getByText('Запросить код'));
  await user.click(await screen.findByText('Запросить новый код'));
  expect(confirm).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.getByDisplayValue('example-request')).toBeTruthy();
  await user.click(screen.getByText('Мне подтвердили доступ'));
  expect(screen.getByLabelText('Пароль').getAttribute('autocomplete')).toBe('new-password');
  expect(screen.queryByDisplayValue('example-request')).toBeNull();
});
it('does not silently replace a pupil invitation after reopening their profile', async () => {
  const post = vi.spyOn(api, 'POST');
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Invite id={7} />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByText('Пригласить ученика'));
  expect(post).not.toHaveBeenCalled();
});
it('preserves the proposed login and points to a new code after a rejected invitation', async () => {
  vi.spyOn(api, 'POST').mockRejectedValue(new RequestError(403, 'invitation.invalid', 'Ошибка'));
  const user = openAccess();
  await user.click(screen.getByText('У меня есть приглашение'));
  await user.type(screen.getByLabelText('Код приглашения'), 'example');
  await user.type(screen.getByLabelText('Логин'), 'pupil');
  await user.type(screen.getByLabelText('Пароль'), 'only-a-fixture');
  await user.click(screen.getByRole('button', { name: 'Принять приглашение' }));
  expect((await screen.findByRole('alert')).textContent).toContain('новое приглашение');
  expect(screen.getByDisplayValue('pupil')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText('Код приглашения'));
});
it('prevents a password change from discarding a profile draft', async () => {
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
        <Profile changed={vi.fn()} refresh={vi.fn()} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  await userEvent.type(screen.getByLabelText('Имя'), ' Тест');
  await userEvent.click(screen.getByText('Сменить пароль', { selector: 'summary' }));
  expect(screen.getByRole('button', { name: 'Сменить пароль' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByText(/Сначала сохраните/)).toBeTruthy();
});
