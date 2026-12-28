import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import { api, RequestError, type Read } from '../../../shared/api/client';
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
  refresh_expires_at: null,
  oauth: false,
  tunnel_id: null,
  grants,
};
type TunnelPage = Read<'/api/v2/tunnels'>;
const shared = {
  id: 7,
  name: 'Студия',
  tunnel_id: 'tunnel_' + 'a'.repeat(32),
  enabled: true,
  online: true,
  status: 'online',
} satisfies TunnelPage['items'][number];
const tunnel = { ...shared, version: 3 };
const secret = 'sk-' + 'x'.repeat(20);
const page = (
  items: (TunnelPage['items'][number] | Read<'/api/v2/connections'>['items'][number])[],
  at_limit = false,
) => ({
  data: {
    items,
    next_cursor: null,
    server_configured: true,
    at_limit,
    chatgpt_cimd: true,
    mcp_url: null,
  },
  response: new Response(),
});

function mount(
  view: 'connections' | 'tunnels',
  role: 'support' | 'teacher' | 'student' = 'support',
  tunnels: Partial<TunnelPage> = {},
) {
  const user: Profile = { id: 3, role, name: 'Пример', timezone: 'UTC', student_id: null, version: 1 };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([1, 3, role, 'tunnels'], { ...page([tunnel]).data, ...tunnels });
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
  const modal = within(await screen.findByRole('dialog', { name: 'Ключ создан' }));
  expect(modal.getByText(token)).toBeTruthy();
  expect(modal.getByText(/После закрытия окна/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Изменить доступ' })).toBeNull();
  expect(create).toHaveBeenCalledExactlyOnceWith('/api/v2/connections', {
    body: { name: connection.name, grants },
  });
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.click(button('Скопировать токен'));
  await screen.findByText('Скопировано');
  expect(writeText).toHaveBeenCalledExactlyOnceWith(token);
  expect(JSON.stringify(client.getQueriesData({}))).not.toContain(token);
  fireEvent.click(button('Скрыть токен'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Локальный доступ' }));
  expect(document.body.textContent).not.toContain(token);
  fireEvent.click(button('Отозвать'));
  expect(revoke).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog').textContent).toContain(connection.name);
  fireEvent.click(button('Отмена'));
  fireEvent.click(button('Отозвать'));
  fireEvent.click(button('Подтвердить'));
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

it('never offers local connections or fetches credentials to a student', () => {
  const get = vi.spyOn(api, 'GET');
  mount('connections', 'student');
  expect(screen.getByRole('alert').textContent).toContain('недоступны');
  expect(screen.queryByRole('button', { name: 'Создать подключение' })).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

it('removes a displayed key when another tab revokes the connection', async () => {
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([connection]));
  vi.spyOn(api, 'POST').mockResolvedValue({
    data: { id: connection.id, token: 'test-once' },
    response: new Response(),
  });
  const client = mount('connections');
  await screen.findByText('Активных подключений пока нет.');
  fill('Название', connection.name);
  fireEvent.click(button('Создать подключение'));
  await screen.findByRole('dialog', { name: 'Ключ создан' });
  await screen.findByRole('heading', { name: connection.name });
  await act(() => {
    client.setQueryData([1, 3, 'support', 'connections'], []);
  });
  await screen.findByText('Активных подключений пока нет.');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('test-once')).toBeNull();
});

it('confirms only the selected local grants, clearing dependent access when lessons are disabled', async () => {
  const next = { ...grants, read_lessons: true, read_answers: true };
  const get = vi.spyOn(api, 'GET').mockResolvedValue(page([{ ...connection, grants: next }]));
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValue({ data: { ...connection, grants: next }, response: new Response() });
  mount('connections', 'teacher');
  fireEvent.click(button('Изменить доступ'));
  const dialog = within(screen.getByRole('dialog', { name: 'Изменить доступ' }));
  const lessons = dialog.getByLabelText<HTMLInputElement>('Материалы и расписание');
  const answers = dialog.getByLabelText<HTMLInputElement>('Сданные ответы');
  const notes = dialog.getByLabelText<HTMLInputElement>('Личные заметки к урокам');
  expect(answers.disabled).toBe(true);
  expect(document.activeElement).toBe(lessons);
  fireEvent.click(lessons);
  fireEvent.click(notes);
  fireEvent.click(lessons);
  expect(notes.checked).toBe(false);
  expect(notes.disabled).toBe(true);
  fireEvent.click(lessons);
  fireEvent.click(answers);
  fireEvent.click(button('Сохранить доступ'));
  const confirm = screen.getByRole('dialog', { name: 'Подтвердите действие' });
  expect(confirm.textContent).toContain(connection.name);
  expect(confirm.textContent).toContain('Материалы и расписание · Сданные ответы');
  expect(confirm.textContent).not.toContain('Личные заметки');
  fireEvent.click(button('Отмена'));
  expect(patch).not.toHaveBeenCalled();
  expect(answers.checked).toBe(true);
  fireEvent.click(button('Сохранить доступ'));
  fireEvent.click(button('Подтвердить'));
  await screen.findByText('Доступ подключения «Ноутбук» обновлён.');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v2/connections/{connection_id}', {
    params: { path: { connection_id: connection.id } },
    body: { previous: grants, grants: next },
  });
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/v2/connections', expect.anything());
  await screen.findByText('Черновики · Материалы и расписание · Сданные ответы');
  expect(button('Отозвать')).toBeTruthy();
});

it('guards an edited permission set across refresh and offers no editor for OAuth', async () => {
  const client = mount('connections', 'teacher');
  const key = [1, 3, 'teacher', 'connections'];
  fireEvent.click(button('Изменить доступ'));
  const dialog = within(screen.getByRole('dialog', { name: 'Изменить доступ' }));
  fireEvent.click(dialog.getByLabelText('Материалы и расписание'));
  const current = { ...connection, grants: { ...grants, read_lessons: true, read_profile_notes: true } };
  await act(() => {
    client.setQueryData(key, [current]);
  });
  await dialog.findByText('Данные изменились');
  expect(button('Сохранить доступ').hasAttribute('disabled')).toBe(true);
  expect(dialog.getByLabelText<HTMLInputElement>('Личные записи в карточках').checked).toBe(false);
  fireEvent.click(dialog.getByText('Загрузить с сервера'));
  expect(dialog.getByLabelText<HTMLInputElement>('Личные записи в карточках').checked).toBe(true);
  await act(() => {
    client.setQueryData(key, [{ ...current, oauth: true }]);
  });
  await screen.findByText('Прямое подключение');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Изменить доступ' })).toBeNull();
  expect(button('Отозвать')).toBeTruthy();
});

it('keeps teacher grants and draft import, with a copy-only shared tunnel at the server limit', () => {
  mount('connections', 'teacher', { items: [shared], at_limit: true });
  expect(screen.getAllByRole('heading', { level: 2 })[0]?.textContent).toContain('Подключить ChatGPT');
  fireEvent.click(button('импортируйте JSON из чата'));
  expect(screen.getByText('Импортировать из чата')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText('Предложение в формате JSON'));
  fireEvent.click(button('Изменить доступ'));
  const dialog = within(screen.getByRole('dialog', { name: 'Изменить доступ' }));
  expect(dialog.getByRole('checkbox', { name: 'Сданные ответы' })).toBeTruthy();
  expect(dialog.getByRole('button', { name: 'Сохранить доступ' })).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Закрыть' }));
  expect(button('Скопировать ID')).toBeTruthy();
  expect(screen.getByText('Общий')).toBeTruthy();
  expect(screen.getByText(/Достигнут лимит/)).toBeTruthy();
  expect(screen.queryByText('Отключить')).toBeNull();
  expect(screen.queryByText('Сменить ключ')).toBeNull();
  expect(screen.queryByText('Добавить туннель')).toBeNull();
  expect(screen.queryByText('Удалить')).toBeNull();
});

it('copies a fixed setup guide, reveals it on clipboard failure and never includes entered credentials', async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error('blocked')).mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  mount('connections', 'teacher', { items: [] });
  const label = 'Скопировать инструкцию для ChatGPT';
  const details = screen.getByText('Показать текст').closest('details')!;
  expect(details.open).toBe(false);
  fireEvent.click(button(label));
  await screen.findByText(/Скопируйте текст вручную/);
  expect(details.open).toBe(true);
  const text = window.getSelection()?.toString();
  expect(text).toContain('Add custom MCP server');
  expect(text).toContain('Tunnels Read + Use');
  expect(text).toContain('только get_workspace');
  expect(text).toContain('["drafts"]');
  expect(text).toContain('Не проси и не считывай');
  expect(text).not.toContain(connection.name);
  fireEvent.click(button('Добавить туннель'));
  fill('Название туннеля', 'Моя организация');
  fill('ID туннеля', tunnel.tunnel_id);
  fill('Ключ проекта OpenAI', secret);
  fireEvent.click(button(label));
  await screen.findByText('Скопировано');
  expect(writeText.mock.calls).toEqual([[text], [text]]);
  expect(text).not.toContain(tunnel.tunnel_id);
  expect(text).not.toContain(secret);
  expect(text).not.toContain('Моя организация');
});

it('creates a personal tunnel with a default name and shows transport separately from OAuth', async () => {
  const created = { ...tunnel, name: 'Мой ChatGPT', online: false, status: 'pending' as const };
  vi.spyOn(api, 'GET').mockResolvedValue(page([created]));
  const create = vi.spyOn(api, 'POST').mockResolvedValue({
    data: { id: tunnel.id, version: 3 },
    response: new Response(null, { status: 201 }),
  });
  const client = mount('connections', 'teacher', { items: [] });
  fireEvent.click(button('Добавить туннель'));
  fill('ID туннеля', tunnel.tunnel_id);
  const key = fill('Ключ проекта OpenAI', secret);
  expect(key.type).toBe('password');
  expect(key.hasAttribute('name')).toBe(false);
  expect(Array.from(new FormData(key.form!).values())).not.toContain(secret);
  fireEvent.submit(key.form!);
  fireEvent.submit(key.form!);
  expect(key.value).toBe('');
  await screen.findByText('Подключается');
  expect(create).toHaveBeenCalledExactlyOnceWith('/api/v2/tunnels', {
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { name: created.name, tunnel_id: tunnel.tunnel_id, api_key: secret },
  });
  expect(screen.getByText('Личный')).toBeTruthy();
  expect(screen.getByText(/У вас пока нет подключения OAuth/)).toBeTruthy();
  expect(document.querySelector('input[type=password]')).toBeNull();
  expect(JSON.stringify(client.getQueriesData({}))).not.toContain(secret);
  expect(document.body.textContent).not.toContain(secret);
});

it('does not report success or replay a project key when creation returns an empty response', async () => {
  const create = vi.spyOn(api, 'POST').mockResolvedValue({ data: null, response: new Response() });
  vi.spyOn(api, 'GET').mockResolvedValue(page([]));
  mount('connections', 'teacher', { items: [] });
  fireEvent.click(button('Добавить туннель'));
  fill('ID туннеля', tunnel.tunnel_id);
  const key = fill('Ключ проекта OpenAI', secret);
  fireEvent.click(button('Добавить'));
  await screen.findByText(/Сервер не подтвердил изменение/);
  expect(create).toHaveBeenCalledOnce();
  expect(key.value).toBe('');
  expect(screen.queryByText(/Туннель добавлен/)).toBeNull();
  expect(screen.queryByText('Повторить отправку')).toBeNull();
});

it('refreshes OAuth evidence explicitly and drops it on errors even if a tunnel was online', async () => {
  const oauth = { ...connection, oauth: true, tunnel_id: tunnel.tunnel_id, name: 'Мой плагин' };
  const get = vi
    .spyOn(api, 'GET')
    .mockResolvedValueOnce(page([tunnel]))
    .mockResolvedValueOnce(page([oauth]))
    .mockResolvedValueOnce(page([{ ...tunnel, status: 'error', online: false }]))
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', secret));
  mount('connections', 'teacher');
  expect(screen.getByText('В сети')).toBeTruthy();
  expect(screen.getByText(/У вас пока нет подключения OAuth/)).toBeTruthy();
  fireEvent.click(button('Обновить статус'));
  await screen.findByText('Через туннель ' + tunnel.tunnel_id);
  expect(screen.getByText(/Есть разрешение OAuth/)).toBeTruthy();
  expect(get).toHaveBeenCalledWith('/api/v2/connections', expect.anything());
  fireEvent.click(button('Обновить статус'));
  await screen.findByText('Ошибка подключения');
  expect(screen.getByText(/Проверьте ID и права ключа/)).toBeTruthy();
  await screen.findByText('Не удалось обновить список подключений.');
  expect(screen.queryByText(/Есть разрешение OAuth/)).toBeNull();
  expect(screen.queryByText(oauth.name)).toBeNull();
  expect(document.body.textContent).not.toContain(secret);
});

it('rotates, pauses and deletes only a personal tunnel with the observed version and reloads grants', async () => {
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValue({ data: { id: 7, version: 4 }, response: new Response() });
  const remove = vi
    .spyOn(api, 'DELETE')
    .mockResolvedValue({ response: new Response(null, { status: 204 }) });
  const get = vi
    .spyOn(api, 'GET')
    .mockResolvedValueOnce(page([{ ...tunnel, version: 4 }]))
    .mockResolvedValueOnce(
      page([{ ...tunnel, version: 5, enabled: false, status: 'disabled', online: false }]),
    )
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([{ ...connection, oauth: true }]));
  const client = mount('connections', 'teacher');
  client.setQueryData(
    [1, 3, 'teacher', 'connections'],
    [{ ...connection, oauth: true, tunnel_id: tunnel.tunnel_id }],
  );
  await screen.findByText('Через туннель ' + tunnel.tunnel_id);
  fireEvent.click(button('Сменить ключ'));
  const key = fill('Новый ключ проекта OpenAI', secret);
  fireEvent.click(button('Сохранить новый ключ'));
  expect(key.value).toBe('');
  await screen.findByText(/Ключ заменён/);
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v2/tunnels/{tunnel_id}', {
    params: { path: { tunnel_id: 7 } },
    body: { expected_version: 3, api_key: secret },
  });
  fireEvent.click(button('Отключить'));
  fireEvent.click(button('Отмена'));
  expect(patch).toHaveBeenCalledOnce();
  fireEvent.click(button('Отключить'));
  fireEvent.click(button('Подтвердить'));
  await screen.findByText('Отключён');
  expect(patch).toHaveBeenLastCalledWith('/api/v2/tunnels/{tunnel_id}', {
    params: { path: { tunnel_id: 7 } },
    body: { expected_version: 4, enabled: false },
  });
  expect(screen.getByText(/Есть разрешение OAuth/)).toBeTruthy();
  fireEvent.click(button('Удалить'));
  expect(screen.getByRole('dialog').textContent).toContain(
    'подключения OAuth через этот туннель отозваны',
  );
  fireEvent.click(button('Подтвердить'));
  await screen.findByText('Прямое подключение');
  expect(get).toHaveBeenCalledWith('/api/v2/connections', expect.anything());
  expect(remove).toHaveBeenCalledExactlyOnceWith('/api/v2/tunnels/{tunnel_id}', {
    params: { path: { tunnel_id: 7 }, query: { expected_version: 5 } },
  });
  expect(document.body.textContent).not.toContain(tunnel.tunnel_id);
});

it('explains setup from an empty local studio without collecting keys or delegating to support', () => {
  const post = vi.spyOn(api, 'POST');
  mount('connections', 'teacher', { items: [], server_configured: false, chatgpt_cimd: false });
  expect(screen.getByText('Локальная демостудия')).toBeTruthy();
  expect(screen.queryByText(/администратор/iu)).toBeNull();
  expect(screen.getByText('Как создать свой туннель с нуля').closest('details')?.open).toBe(true);
  expect(screen.getByRole('link', { name: 'Туннели OpenAI Platform' }).getAttribute('href')).toBe(
    'https://platform.openai.com/settings/organization/tunnels',
  );
  expect(screen.getByText('рабочее пространство ChatGPT')).toBeTruthy();
  expect(button('Личное').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByText('Пример заполнения и проверка привязки'));
  expect(screen.getByText('Личная организация того же аккаунта')).toBeTruthy();
  fireEvent.click(button('Пространство команды'));
  expect(button('Пространство команды').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText(/Пространство вашей команды из шага 1/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'ключ проекта' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Добавить туннель' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Скопировать URL' })).toBeNull();
  expect(document.querySelector('input[type=password]')).toBeNull();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(button('импортируйте JSON из чата'));
  expect(document.activeElement).toBe(screen.getByLabelText('Предложение в формате JSON'));
});

it('keeps the guide and the direct HTTPS option without asking for keys if tunnels are unavailable', () => {
  const mcp_url = 'https://studio.example/mcp';
  mount('connections', 'teacher', { items: [], server_configured: false, mcp_url });
  expect(button('Скопировать инструкцию для ChatGPT')).toBeTruthy();
  expect(screen.getByText(/Добавление туннелей здесь недоступно/)).toBeTruthy();
  expect(screen.queryByText('Добавить туннель')).toBeNull();
  expect(screen.getByText('Без туннеля по HTTPS')).toBeTruthy();
  expect(screen.getByText(mcp_url).closest('details')).toBeNull();
  expect(screen.queryByRole('link', { name: 'ключ проекта' })).toBeNull();
  expect(screen.getByText(mcp_url)).toBeTruthy();
  expect(button('Скопировать URL')).toBeTruthy();
  expect(document.querySelector('input[type=password]')).toBeNull();
});

it('closes the key editor if ChatGPT sign-in becomes unavailable and keeps revocation', async () => {
  const client = mount('connections', 'teacher');
  fireEvent.click(button('Сменить ключ'));
  fill('Новый ключ проекта OpenAI', secret);
  const key = [1, 3, 'teacher', 'tunnels'];
  client.setQueryData(key, {
    ...page(
      [
        tunnel,
        { ...shared, id: 8, tunnel_id: 'tunnel_' + 'b'.repeat(32), status: 'offline', online: false },
      ],
      true,
    ).data,
    chatgpt_cimd: false,
    mcp_url: 'https://studio.example/mcp',
  });
  await screen.findByText(/Вход из ChatGPT недоступен/);
  expect(screen.queryByText(/администратор/iu)).toBeNull();
  expect(screen.queryByText('Добавить туннель')).toBeNull();
  expect(screen.queryByText('Сменить ключ')).toBeNull();
  expect(
    screen.queryByText(/используйте его ID|выберите туннель со статусом|можно подключиться по ссылке/iu),
  ).toBeNull();
  expect(document.querySelector('input[type=password]')).toBeNull();
  expect(button('Отключить')).toBeTruthy();
  expect(button('Удалить')).toBeTruthy();
  expect(screen.queryByText('Скопировать URL')).toBeNull();
  client.setQueryData(key, page([tunnel]).data);
  await screen.findByText('Сменить ключ');
  expect(document.querySelector('input[type=password]')).toBeNull();
});

it('can resume a configured personal tunnel without asking for a new key when CIMD is off', async () => {
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValue({ data: { id: tunnel.id, version: 4 }, response: new Response() });
  const online = page([tunnel]);
  vi.spyOn(api, 'GET').mockResolvedValue({ ...online, data: { ...online.data, chatgpt_cimd: false } });
  mount('connections', 'teacher', {
    server_configured: true,
    chatgpt_cimd: false,
    mcp_url: 'https://studio.example/mcp',
    items: [{ ...tunnel, enabled: false, online: false, status: 'disabled' }],
  });
  expect(screen.queryByText('Сменить ключ')).toBeNull();
  expect(screen.queryByText('Добавить туннель')).toBeNull();
  fireEvent.click(button('Включить'));
  fireEvent.click(button('Подтвердить'));
  await screen.findByText('Отключить');
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v2/tunnels/{tunnel_id}', {
    params: { path: { tunnel_id: tunnel.id } },
    body: { expected_version: tunnel.version, enabled: true },
  });
  expect(document.querySelector('input[type=password]')).toBeNull();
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

it('updates the expiry and drops a revoked grant while the tunnel stays online', async () => {
  vi.useFakeTimers();
  const get = vi
    .spyOn(api, 'GET')
    .mockImplementation(async (path) => (path === '/api/v2/tunnels' ? page([tunnel]) : page([])));
  const client = mount('connections', 'teacher');
  await act(async () => {
    client.setQueryData(
      [1, 3, 'teacher', 'connections'],
      [
        {
          ...connection,
          oauth: true,
          tunnel_id: tunnel.tunnel_id,
          refresh_expires_at: '2027-02-22T09:00:00Z',
        },
      ],
    );
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(screen.getByText(/Есть разрешение OAuth/)).toBeTruthy();
  expect(screen.getByText(/Автопродление до .*22 февраля/)).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_100);
  });
  expect(get).toHaveBeenCalledWith('/api/v2/connections', expect.anything());
  expect(get).toHaveBeenCalledWith('/api/v2/tunnels', expect.anything());
  expect(screen.getByText('В сети')).toBeTruthy();
  expect(screen.getByText(/У вас пока нет подключения OAuth/)).toBeTruthy();
  expect(screen.queryByText(/Автопродление до/)).toBeNull();
  expect(screen.queryByText(/Есть разрешение OAuth/)).toBeNull();
});

it('periodically updates the online indicator and stops polling after unmount', async () => {
  vi.useFakeTimers();
  const get = vi
    .spyOn(api, 'GET')
    .mockResolvedValue(page([{ ...tunnel, online: false, status: 'offline' }]));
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
  vi.spyOn(api, 'GET').mockResolvedValue(page(items, true));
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
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([{ ...tunnel, version: 5 }]))
    .mockResolvedValueOnce(
      page([{ ...tunnel, version: 6, enabled: false, status: 'disabled', online: false }]),
    )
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
  fireEvent.click(button('Подтвердить'));
  await screen.findByText('Отключён');
  expect(patch).toHaveBeenLastCalledWith('/api/v2/admin/tunnels/{tunnel_id}', {
    params: { path: { tunnel_id: 7 } },
    body: { expected_version: 5, enabled: false },
  });
  fireEvent.click(button('Удалить'));
  expect(screen.getByRole('dialog').textContent).toContain(
    'подключения OAuth через этот туннель отозваны',
  );
  fireEvent.click(button('Подтвердить'));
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
