import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import { api, RequestError } from '../../../shared/api/client';
import { Connections, Tunnels } from '..';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const grants = {
  read_lessons: false,
  read_answers: false,
  read_notes: false,
  read_profile_notes: false,
};
const connection = {
  id: 21,
  name: 'Ноутбук',
  expires_at: '2027-01-23T09:00:00Z',
  oauth: false,
  grants,
};
const tunnel = {
  id: 7,
  name: 'Студия',
  tunnel_id: 'tunnel_' + 'a'.repeat(32),
  version: 3,
  enabled: true,
  online: true,
};
const secret = 'sk-' + 'x'.repeat(20);
const page = (items: (typeof tunnel | typeof connection)[]) => ({
  data: { items, next_cursor: null, server_configured: true },
  response: new Response(),
});

function mount(view: 'connections' | 'tunnels', role: 'support' | 'teacher' = 'support') {
  const user: Profile = { id: 3, role, name: 'Пример', timezone: 'UTC', student_id: null, version: 1 };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([1, 3, role, 'tunnels'], { items: [tunnel], server_configured: true });
  if (role === 'teacher') {
    client.setQueryData([1, 3, role, 'connections'], [connection]);
    client.setQueryData([1, 3, role, 'drafts'], []);
  }
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {view === 'connections' ? <Connections /> : <Tunnels />}
      </Account.Provider>
    </QueryClientProvider>,
  );
  return client;
}

const button = (name: string) => screen.getByRole('button', { name });
function fill(label: string, value: string) {
  const input = screen.getByLabelText<HTMLInputElement>(label);
  fireEvent.change(input, { target: { value } });
  return input;
}

it('limits support to personal MCP connections, copies a one-time token and confirms a specific revocation', async () => {
  const token = 'dilms_' + 'x'.repeat(48);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const get = vi
    .spyOn(api, 'GET')
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([connection]))
    .mockResolvedValueOnce(page([]));
  const create = vi.spyOn(api, 'POST').mockResolvedValue({
    data: { token, id: connection.id },
    response: new Response(null, { status: 201 }),
  });
  const revoke = vi
    .spyOn(api, 'DELETE')
    .mockResolvedValue({ response: new Response(null, { status: 204 }) });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const client = mount('connections');
  await screen.findByText('Активных подключений пока нет.');
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/v2/connections', expect.anything());
  expect(screen.getByRole('link', { name: 'К технической панели' }).getAttribute('href')).toBe('#today');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText('Туннели OpenAI')).toBeNull();
  expect(screen.queryByText('Предложения')).toBeNull();
  const field = fill('Название', connection.name);
  fireEvent.submit(field.form!);
  fireEvent.submit(field.form!);
  await screen.findByText(token);
  expect(create).toHaveBeenCalledExactlyOnceWith('/api/v2/connections', {
    body: { name: connection.name, grants },
  });
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.click(button('Скопировать токен'));
  await screen.findByText('Скопировано');
  expect(writeText).toHaveBeenCalledExactlyOnceWith(token);
  expect(JSON.stringify(client.getQueriesData({}))).not.toContain(token);
  fireEvent.click(button('Скрыть токен'));
  expect(document.body.textContent).not.toContain(token);
  fireEvent.click(button('Отозвать'));
  expect(revoke).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(connection.name));
  fireEvent.click(button('Отозвать'));
  await screen.findByText('Подключение «Ноутбук» отозвано.');
  await screen.findByText('Активных подключений пока нет.');
  expect(revoke).toHaveBeenCalledExactlyOnceWith('/api/v2/connections/{connection_id}', {
    params: { path: { connection_id: 21 } },
  });
  get.mockRejectedValueOnce(new RequestError(403, 'denied', 'denied')).mockResolvedValueOnce(page([]));
  await client.invalidateQueries();
  await screen.findByText(/Подключение недоступно/);
  expect(document.body.textContent).not.toContain(connection.name);
  await client.invalidateQueries();
  await screen.findByText('Активных подключений пока нет.');
  expect(document.body.textContent).not.toContain(connection.name);
});

it('drops the displayed token if access is lost and never renders raw errors', async () => {
  const token = 'dilms_' + 't'.repeat(48);
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([connection]))
    .mockRejectedValueOnce(new RequestError(403, 'denied', secret, 0, [secret]))
    .mockResolvedValueOnce(page([connection]));
  vi.spyOn(api, 'POST').mockResolvedValue({
    data: { token, id: connection.id },
    response: new Response(null, { status: 201 }),
  });
  const client = mount('connections');
  await screen.findByText('Активных подключений пока нет.');
  fill('Название', connection.name);
  fireEvent.click(button('Создать подключение'));
  await screen.findByText(connection.name);
  expect(screen.getByText(token)).toBeTruthy();
  await client.invalidateQueries();
  await screen.findByText(/Подключение недоступно/);
  expect(document.body.textContent).not.toContain(secret);
  expect(screen.queryByText(token)).toBeNull();
  expect(screen.queryByText(connection.name)).toBeNull();
  await client.invalidateQueries();
  await screen.findByText(connection.name);
  expect(screen.queryByText(token)).toBeNull();
});

it('checks the list instead of retrying an unconfirmed token issue', async () => {
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([connection]));
  const create = vi.spyOn(api, 'POST').mockRejectedValue(new RequestError(503, 'unavailable', secret));
  mount('connections');
  await screen.findByText('Активных подключений пока нет.');
  fill('Название', connection.name);
  fireEvent.click(button('Создать подключение'));
  await screen.findByText(/Не удалось получить токен/);
  await screen.findByText(connection.name);
  expect(create).toHaveBeenCalledOnce();
  expect(document.body.textContent).not.toContain(secret);
  expect(screen.queryByText('Повторить отправку')).toBeNull();
});

it('keeps the teacher grants, draft import and read-only tunnel list', () => {
  mount('connections', 'teacher');
  expect(screen.getByText('Импортировать из чата')).toBeTruthy();
  fireEvent.click(screen.getByText('Разрешения'));
  expect(screen.getAllByRole('checkbox', { name: 'Сданные ответы' })).toHaveLength(2);
  expect(screen.getByText('Изменить разрешения')).toBeTruthy();
  expect(button('Скопировать ID')).toBeTruthy();
  expect(screen.queryByText('Сменить ключ')).toBeNull();
  expect(screen.queryByText('Добавить туннель')).toBeNull();
  expect(screen.queryByText('Удалить')).toBeNull();
});

it('selects only the ID if clipboard access fails and marks stale status after a failed refresh', async () => {
  vi.stubGlobal('navigator', {
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error('blocked')) },
  });
  const get = vi
    .spyOn(api, 'GET')
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', secret))
    .mockRejectedValueOnce(new RequestError(403, 'denied', secret));
  mount('tunnels');
  expect(screen.getByText('В сети')).toBeTruthy();
  fireEvent.click(button('Скопировать ID'));
  await screen.findByText(/Скопируйте текст вручную/);
  expect(window.getSelection()?.toString()).toBe(tunnel.tunnel_id);
  fireEvent.click(button('Обновить статус'));
  await screen.findByText('Статус неизвестен');
  expect(document.body.textContent).not.toContain(secret);
  expect(screen.queryByText('В сети')).toBeNull();
  expect(button('Отключить').hasAttribute('disabled')).toBe(true);
  fireEvent.click(button('Обновить статус'));
  await screen.findByText('Нет доступа к туннелям.');
  expect(screen.queryByText(tunnel.tunnel_id)).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
});

it('periodically updates the online indicator and stops polling after unmount', async () => {
  vi.useFakeTimers();
  const get = vi.spyOn(api, 'GET').mockResolvedValue(page([{ ...tunnel, online: false }]));
  mount('tunnels');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_100);
  });
  expect(screen.getByText('Нет связи')).toBeTruthy();
  cleanup();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/v2/tunnels', expect.anything());
});

it('validates, clears and never replays a project key or displays a server echo', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue(page([tunnel]));
  const create = vi
    .spyOn(api, 'POST')
    .mockRejectedValue(new RequestError(503, 'tunnel.config', secret, 0, [secret]));
  mount('tunnels');
  expect(document.querySelector('input[type=password]')).toBeNull();
  fireEvent.click(button('Добавить туннель'));
  fill('Название туннеля', 'Другой');
  const id = 'tunnel_ab12_' + 'b'.repeat(32);
  fill('ID туннеля', id);
  const key = fill('Ключ проекта OpenAI', 'sk-admin-' + 'x'.repeat(24));
  fireEvent.click(button('Добавить'));
  await screen.findByText(/Административный ключ не подходит/);
  expect(key.value).toBe('');
  expect(create).not.toHaveBeenCalled();
  fill('Ключ проекта OpenAI', secret);
  expect(Array.from(new FormData(key.form!).values())).not.toContain(secret);
  fireEvent.submit(key.form!);
  fireEvent.submit(key.form!);
  expect(key.value).toBe('');
  await screen.findByText(/Хранилище ключей не настроено/);
  expect(create).toHaveBeenCalledExactlyOnceWith('/api/v2/admin/tunnels', {
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { name: 'Другой', tunnel_id: id, api_key: secret },
  });
  expect(document.body.textContent).not.toContain(secret);
  expect(screen.queryByText('Повторить отправку')).toBeNull();
  fireEvent.click(button('Отмена'));
  expect(document.querySelector('input[type=password]')).toBeNull();
});

it('closes the editor after creation and shows the studio limit after reloading the list', async () => {
  const items = [1, 2, 3, 4].map((id) => ({
    ...tunnel,
    id,
    name: 'Студия ' + id,
    tunnel_id: 'tunnel_' + String(id).repeat(32),
  }));
  vi.spyOn(api, 'GET').mockResolvedValue(page(items));
  vi.spyOn(api, 'POST').mockResolvedValue({
    data: { id: 4, version: 0 },
    response: new Response(null, { status: 201 }),
  });
  mount('tunnels');
  fireEvent.click(button('Добавить туннель'));
  fill('Название туннеля', 'Студия 4');
  fill('ID туннеля', 'tunnel_' + '4'.repeat(32));
  fill('Ключ проекта OpenAI', secret);
  fireEvent.click(button('Добавить'));
  await screen.findByText(/Туннель добавлен/);
  await screen.findByText(/Достигнут лимит/);
  expect(screen.getAllByRole('listitem', { name: /Студия/ })).toHaveLength(4);
  expect(screen.queryByRole('button', { name: 'Добавить туннель' })).toBeNull();
  expect(document.querySelector('input[type=password]')).toBeNull();
});

it('requires re-entry on a version conflict and confirms versioned changes and deletion', async () => {
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValue({ data: { id: 7, version: 5 }, response: new Response() });
  const erase = vi
    .spyOn(api, 'DELETE')
    .mockResolvedValue({ response: new Response(null, { status: 204 }) });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([{ ...tunnel, version: 5 }]))
    .mockResolvedValueOnce(page([{ ...tunnel, version: 6, enabled: false }]))
    .mockResolvedValueOnce(page([]));
  const client = mount('tunnels');
  fireEvent.click(button('Сменить ключ'));
  fill('Новый ключ проекта OpenAI', secret);
  client.setQueryData([1, 3, 'support', 'tunnels'], {
    items: [{ ...tunnel, version: 4 }],
    server_configured: true,
  });
  await screen.findByText('Данные изменились');
  fireEvent.click(button('Сохранить новый ключ'));
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(button('Загрузить с сервера'));
  expect(screen.getByLabelText<HTMLInputElement>('Новый ключ проекта OpenAI').value).toBe('');
  fill('Новый ключ проекта OpenAI', secret);
  fireEvent.click(button('Сохранить новый ключ'));
  await screen.findByText(/Ключ заменён/);
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v2/admin/tunnels/{tunnel_id}', {
    params: { path: { tunnel_id: 7 } },
    body: { expected_version: 4, api_key: secret },
  });
  expect(document.querySelector('input[type=password]')).toBeNull();
  await waitFor(() => expect(button('Отключить').hasAttribute('disabled')).toBe(false));
  fireEvent.click(button('Отключить'));
  await screen.findByText('Отключён');
  expect(patch).toHaveBeenLastCalledWith('/api/v2/admin/tunnels/{tunnel_id}', {
    params: { path: { tunnel_id: 7 } },
    body: { expected_version: 5, enabled: false },
  });
  fireEvent.click(button('Удалить'));
  expect(confirm).toHaveBeenLastCalledWith(
    expect.stringContaining('подключения OAuth через этот туннель отозваны'),
  );
  await screen.findByText(/Туннелей пока нет/);
  expect(erase).toHaveBeenCalledExactlyOnceWith('/api/v2/admin/tunnels/{tunnel_id}', {
    params: { path: { tunnel_id: 7 }, query: { expected_version: 6 } },
  });
});

it('does not request a project key when server configuration is missing', async () => {
  const client = mount('tunnels');
  fireEvent.click(button('Добавить туннель'));
  await act(async () => {
    client.setQueryData([1, 3, 'support', 'tunnels'], { items: [], server_configured: false });
  });
  await screen.findByText(/Туннели не настроены/);
  expect(screen.queryByText(/Туннелей пока нет/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Добавить туннель' })).toBeNull();
  expect(document.querySelector('input[type=password]')).toBeNull();
});
