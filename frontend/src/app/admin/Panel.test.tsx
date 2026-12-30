import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError, type Read } from '../../shared/api/client';
import { Account, type Profile, type Session } from '../../shared/api/queries';
import { useHealth } from '../health';
import Panel from './Panel';

afterEach(cleanup);

const user: Profile = {
  id: 1,
  role: 'support',
  name: 'admin',
  timezone: 'UTC',
  student_id: null,
  version: 1,
};
const session: Session = {
  authenticated: true,
  setup_required: true,
  support_setup_required: false,
  name: 'Тестовая студия',
  mascot: true,
  slogan: '',
  language: 'ru' as const,
  default_language: 'ru' as const,
  csrf_token: 'demo',
};
const key = [1, user.id, user.role, 'accounts'];
const teacher = {
  id: 2,
  role: 'teacher',
  username: 'teacher',
  active: true,
  last_login: '2026-03-01T22:35:00Z',
  session_count: 2,
};
const accounts: Read<'/api/v2/admin/accounts'> = {
  items: [
    { ...teacher, id: user.id, role: user.role, username: user.name },
    teacher,
    { ...teacher, id: 3, role: 'student', username: 'pupil', last_login: null, session_count: 0 },
  ],
  lesson_count: 3,
  student_count: 1,
  next_cursor: null,
  events_backend: 'memory',
};

function Overview() {
  return <Panel session={session} health={useHealth()} drafts={false} />;
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  client.setQueryData(key, accounts);
  client.setQueryData([1, user.id, user.role, 'tunnels'], { items: [], server_configured: false });
  client.setQueryData(['health'], { status: 'ok', database: true, events: true });
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Overview />
      </Account.Provider>
    </QueryClientProvider>,
  );
  const list = within(screen.getByRole('region', { name: 'Учётные записи' }));
  const action = list.getByRole('button', { name: /Завершить сеансы пользователя teacher/ });
  return { client, list, action, actor: userEvent.setup() };
}

it('explains shared-device setup and returns to the chosen login after closing or cancelling', async () => {
  const post = vi.spyOn(api, 'POST');
  const { actor, list, action } = mount();
  expect(screen.getByText(/другом профиле браузера/)).toBeTruthy();
  expect(list.getByText('Вход не зафиксирован')).toBeTruthy();
  expect(list.getAllByRole('button')).toEqual([action]);
  for (const close of ['Закрыть', 'Отмена', 'Escape']) {
    await actor.click(action);
    const dialog = screen.getByRole('dialog', { name: /teacher/ });
    expect(dialog.textContent).toContain('Открытых сеансов — 2');
    expect(document.activeElement).toBe(within(dialog).getByText('Отмена'));
    if (close === 'Escape') fireEvent(dialog, new Event('cancel', { cancelable: true }));
    else await actor.click(within(dialog).getByRole('button', { name: close }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(action);
  }
  expect(post).not.toHaveBeenCalled();
});

it('blocks revocation while checking and rejects a confirmation after the account role changes', async () => {
  const post = vi.spyOn(api, 'POST');
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(api, 'GET').mockImplementationOnce(async () => {
    await pending;
    return { data: { ...accounts, items: [{ ...teacher, role: 'student' }] }, response: new Response() };
  });
  const { actor, client, action } = mount();
  await actor.click(action);
  const checking = client.invalidateQueries({ queryKey: key });
  const blocked = await screen.findByRole<HTMLButtonElement>('button', { name: 'Проверяем сеансы…' });
  expect(blocked.disabled).toBe(true);
  await act(async () => {
    release();
    await checking;
  });
  expect((await screen.findByRole('alert')).textContent).toContain('Список сеансов изменился');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('restores the session filter after a failed read without repeating the revocation', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({ data: undefined, response: new Response(null, { status: 204 }) });
  vi.spyOn(api, 'GET')
    .mockRejectedValueOnce(new RequestError(503, 'offline', 'Нет связи'))
    .mockResolvedValueOnce({
      data: {
        ...accounts,
        items: accounts.items.map((row) => (row.id === teacher.id ? { ...row, session_count: 0 } : row)),
      },
      response: new Response(),
    });
  const { actor, list, action } = mount();
  await actor.click(list.getByLabelText('Только с сеансами'));
  await actor.click(action);
  await actor.click(screen.getByRole('button', { name: 'Завершить все сеансы' }));
  await list.findByText('Нет связи');
  expect(list.queryByText('teacher')).toBeNull();
  expect(list.getByRole('status').textContent).toContain('Завершение сеансов подтверждено');
  await actor.click(list.getByRole('button', { name: 'Повторить запрос' }));
  expect((await list.findByLabelText<HTMLInputElement>('Только с сеансами')).checked).toBe(true);
  expect(list.getAllByRole('listitem')).toHaveLength(1);
  expect(list.getByText('Вы')).toBeTruthy();
  expect(list.queryByRole('alert')).toBeNull();
  expect(post).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledWith('/api/v2/admin/accounts/{account_id}/revocations', {
    params: { path: { account_id: teacher.id } },
  });
});

it('returns from an uncertain result to the affected account without automatically repeating the command', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(503, 'offline', 'Нет связи'));
  vi.spyOn(api, 'GET').mockResolvedValueOnce({ data: accounts, response: new Response() });
  const { actor, list, action } = mount();
  await actor.click(action);
  await actor.click(screen.getByRole('button', { name: 'Завершить все сеансы' }));
  const back = await list.findByRole('button', { name: 'К записи «teacher»' });
  await actor.click(back);
  expect(document.activeElement).toBe(action);
  expect(screen.queryByRole('dialog')).toBeNull();
  await actor.keyboard('{Enter}');
  expect(screen.getByRole('dialog', { name: /teacher/ })).toBeTruthy();
  expect(list.queryByRole('alert')).toBeNull();
  expect(post).toHaveBeenCalledOnce();
});
