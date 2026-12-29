import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Connections, Tunnels } from '..';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const address = 'https://studio.example/mcp';
const tunnel = {
  id: 2,
  name: 'Студия',
  version: 3,
  enabled: true,
  tunnel_id: 'tunnel_' + 't'.repeat(32),
  status: 'online',
  online: true,
  last_seen: '2026-03-24T05:30:18Z',
};
const page = {
  items: [tunnel],
  server_configured: true,
  at_limit: false,
  chatgpt_cimd: true,
  mcp_url: address,
  next_cursor: null,
};

function mount(role: 'support' | 'teacher', panel = false) {
  const user: Profile = { id: 1, role, name: 'Пример', timezone: 'UTC', student_id: null, version: 1 };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const scope = [1, user.id, role];
  if (role === 'teacher' || panel) client.setQueryData([...scope, 'tunnels'], page);
  client.setQueryData([...scope, 'drafts'], []);
  client.setQueryData([...scope, 'connections'], []);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {panel ? <Tunnels /> : <Connections />}
      </Account.Provider>
    </QueryClientProvider>,
  );
}

const button = (name: string) => screen.getByRole('button', { name });

it('jumps past the setup guide and back without losing workspace or local form choices', () => {
  mount('teacher');
  fireEvent.click(button('Пространство команды'));
  fireEvent.click(button('Мои подключения'));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Мои подключения' }));
  fireEvent.click(button('Локальный MCP'));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Локальный доступ' }));
  fireEvent.click(screen.getByLabelText('Материалы и расписание'));
  expect(screen.getByText(/Черновики ответов учеников останутся закрыты/)).toBeTruthy();
  fireEvent.click(button('Импорт JSON'));
  expect(document.activeElement).toBe(screen.getByLabelText('Предложение в формате JSON'));
  fireEvent.click(button('К настройке ChatGPT'));
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  expect(button('Пространство команды').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText<HTMLInputElement>('Материалы и расписание').checked).toBe(true);
});

it('prepares optional Base scopes separately from the safe first check and never grants access', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const post = vi.spyOn(api, 'POST');
  const patch = vi.spyOn(api, 'PATCH');
  mount('teacher');
  const summary = screen.getByText('Дополнительные права ChatGPT после проверки');
  fireEvent.click(summary);
  const guide = within(summary.closest('details')!);
  const lessons = guide.getByLabelText<HTMLInputElement>('Читать материалы и расписание');
  const answers = guide.getByLabelText<HTMLInputElement>('Читать сданные ответы учеников');
  expect(guide.getByText('drafts')).toBeTruthy();
  expect(answers.disabled).toBe(true);
  fireEvent.click(lessons);
  fireEvent.click(answers);
  fireEvent.click(guide.getByLabelText('Читать личные записи в карточках учеников'));
  fireEvent.click(button('Скопировать Base scopes'));
  await guide.findByText('Скопировано');
  expect(writeText).toHaveBeenCalledExactlyOnceWith(
    'drafts, lessons:read, answers:read, profile_notes:read',
  );
  fireEvent.click(lessons);
  expect(answers.checked).toBe(false);
  expect(answers.disabled).toBe(true);
  expect(guide.queryByText('Скопировано')).toBeNull();
  expect(guide.getByText('drafts')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Материалы и расписание').checked).toBe(false);
  expect(post).not.toHaveBeenCalled();
  expect(patch).not.toHaveBeenCalled();
});

it('retrieves the configured MCP address on demand and retries without exposing tunnel data', async () => {
  const get = vi
    .spyOn(api, 'GET')
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', 'private error'))
    .mockResolvedValueOnce({ data: page, response: new Response() });
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  mount('support');
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Адрес MCP и настройка клиента'));
  await screen.findByText(/Не удалось получить адрес MCP/);
  expect(document.body.textContent).not.toContain('private error');
  fireEvent.click(button('Повторить'));
  await screen.findByText(/Bearer-токена/);
  fireEvent.click(button('Скопировать адрес MCP'));
  await screen.findByText('Скопировано');
  expect(writeText).toHaveBeenCalledExactlyOnceWith(address);
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenCalledWith('/api/v2/tunnels', expect.anything());
  expect(document.body.textContent).not.toContain(tunnel.tunnel_id);
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('never offers the local browser origin in place of a missing MCP gateway', async () => {
  vi.spyOn(api, 'GET').mockResolvedValueOnce({
    data: { ...page, mcp_url: null },
    response: new Response(),
  });
  mount('support');
  fireEvent.click(screen.getByText('Адрес MCP и настройка клиента'));
  await screen.findByText(/Адрес MCP в этой студии не настроен/);
  expect(screen.queryByRole('button', { name: 'Скопировать адрес MCP' })).toBeNull();
  expect(document.body.textContent).not.toContain(location.origin);
});

it('refreshes only the account list and explains how to change OAuth access without editing it', async () => {
  const oauth = {
    id: 3,
    name: 'Клиент',
    oauth: true,
    tunnel_id: null,
    refresh_expires_at: null,
    created_at: '2026-03-12T08:30:00Z',
    expires_at: '2026-03-12T08:45:00Z',
    grants: { read_lessons: false, read_answers: false, read_notes: false, read_profile_notes: false },
  };
  const get = vi.spyOn(api, 'GET').mockResolvedValueOnce({
    data: { items: [oauth], next_cursor: null },
    response: new Response(),
  });
  mount('teacher');
  fireEvent.click(button('Обновить подключения'));
  const row = within(await screen.findByRole('listitem', { name: oauth.name }));
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/v2/connections', expect.anything());
  expect(row.getByText(/Создано .*12 марта.*08:30/)).toBeTruthy();
  expect(row.getByText(/Чтобы изменить права, отзовите доступ/)).toBeTruthy();
  expect(row.queryByRole('button', { name: 'Изменить доступ' })).toBeNull();
  expect(row.getByRole('button', { name: 'Отозвать' })).toBeTruthy();
  expect(screen.queryByText(/Последняя связь/)).toBeNull();
});

it('cancels tunnel credentials from the form and returns focus to the matching action', () => {
  const save = vi.spyOn(api, 'POST');
  const change = vi.spyOn(api, 'PATCH');
  mount('support', true);
  expect(screen.getByText(/Последняя связь/).querySelector('time')?.dateTime).toBe(tunnel.last_seen);
  const add = button('Добавить туннель');
  fireEvent.click(add);
  const field = screen.getByLabelText('Ключ проекта OpenAI');
  fireEvent.change(field, { target: { value: 'sample input' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(document.activeElement).toBe(add);
  expect(screen.queryByLabelText('Ключ проекта OpenAI')).toBeNull();
  const rotate = button('Сменить ключ');
  fireEvent.click(rotate);
  const key = screen.getByLabelText<HTMLInputElement>('Новый ключ проекта OpenAI');
  expect(key.value).toBe('');
  fireEvent.click(within(key.form!).getByRole('button', { name: 'Отмена' }));
  expect(document.activeElement).toBe(rotate);
  expect(screen.queryByLabelText('Новый ключ проекта OpenAI')).toBeNull();
  expect(save).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});
