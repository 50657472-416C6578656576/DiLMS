import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../shared/api/client';
import { Account, type Profile, type Session } from '../../shared/api/queries';
import { canLeave } from '../../shared/lib/navigation';
import { Form } from '../../shared/ui';
import { ToastRegion } from '../../shared/ui/toast';
import { AdminHeader } from './Header';

const user: Profile = {
  id: 2,
  name: 'Администратор',
  role: 'support',
  timezone: 'UTC',
  student_id: null,
  version: 1,
};
const session: Session = {
  authenticated: true,
  setup_required: false,
  support_setup_required: false,
  name: 'Тестовая студия',
  mascot: false,
  slogan: '',
  language: 'ru' as const,
  default_language: 'ru' as const,
  csrf_token: 'demo',
};
afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

function mount(section: string, withDraft = false) {
  history.replaceState(null, '', '/#' + section);
  const changed = vi.fn();
  const passwordChanged = vi.fn().mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user, generation: 1 }}>
        <ToastRegion />
        <AdminHeader
          section={section}
          session={{ ...session, mascot: true }}
          changed={changed}
          passwordChanged={passwordChanged}
        />
        {withDraft && (
          <Form run={vi.fn()}>
            <textarea aria-label="Черновик" />
          </Form>
        )}
      </Account.Provider>
    </QueryClientProvider>,
  );
  return { actor: userEvent.setup(), changed, passwordChanged };
}

it('keeps unsaved text on cancelled logout and leaves only after confirmation', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const logout = vi
    .spyOn(api, 'DELETE')
    .mockResolvedValueOnce({ data: undefined, response: new Response(null, { status: 204 }) });
  const { actor, changed } = mount('drafts', true);
  expect(screen.getByRole('link', { name: session.name }).title).toBe(session.name);
  expect(screen.getByRole('button', { name: 'Помахать панде' }).dataset.role).toBe('admin');
  await actor.type(screen.getByLabelText('Черновик'), 'demo');
  const exit = screen.getByRole('button', { name: 'Выйти' });
  await actor.click(exit);
  expect(screen.getByDisplayValue('demo')).toBeTruthy();
  expect(logout).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
  await actor.click(exit);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(logout).toHaveBeenCalledWith('/api/v2/session');
  expect(changed).toHaveBeenCalledOnce();
});

it('keeps the active admin section across a failed and successful password change', async () => {
  vi.spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(403, 'password.invalid', 'Проверьте текущий пароль'))
    .mockResolvedValueOnce({ data: undefined, response: new Response(null, { status: 204 }) });
  const { actor, changed, passwordChanged } = mount('drafts');
  const button = screen.getByRole('button', { name: 'Сменить пароль' });
  await actor.click(button);
  const dialog = within(screen.getByRole('dialog', { name: 'Сменить пароль' }));
  const current = dialog.getByLabelText('Текущий пароль');
  await actor.type(current, 'test-example');
  await actor.type(dialog.getByLabelText('Новый пароль'), 'new-example');
  await actor.type(dialog.getByLabelText('Повторите новый пароль'), 'new-example');
  await actor.click(dialog.getByText('Сохранить пароль'));
  expect(dialog.getByRole('alert').textContent).toContain('Проверьте текущий пароль');
  expect(document.activeElement).toBe(current);
  expect(passwordChanged).not.toHaveBeenCalled();
  await actor.type(current, '-corrected');
  await actor.click(dialog.getByText('Сохранить пароль'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('Пароль изменён');
  expect(location.hash).toBe('#drafts');
  expect(document.activeElement).toBe(button);
  expect(passwordChanged).toHaveBeenCalledOnce();
  expect(changed).not.toHaveBeenCalled();
});

it('opens an admin settings link directly and discards a password draft only when confirmed', async () => {
  const post = vi.spyOn(api, 'POST');
  const { actor } = mount('settings');
  const dialog = within(screen.getByRole('dialog', { name: 'Сменить пароль' }));
  await actor.type(dialog.getByLabelText('Новый пароль'), 'draft');
  await actor.click(dialog.getByRole('button', { name: 'Закрыть' }));
  expect(location.hash).toBe('#settings');
  await actor.click(screen.getByRole('button', { name: 'Закрыть без сохранения' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(canLeave()).toBe(true);
  expect(location.hash).toBe('#today');
  expect(post).not.toHaveBeenCalled();
});
