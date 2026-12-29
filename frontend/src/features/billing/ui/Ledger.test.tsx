import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api, type Read, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { monthAt, today } from '../../../shared/lib/time';
import { BillingOverview } from './BillingOverview';
import { Ledger } from './Ledger';

afterEach(cleanup);

type Statement = Read<'/api/v2/students/{student_id}/ledger'>;
const teacher: Profile = {
  id: 1,
  role: 'teacher',
  student_id: null,
  name: 'Преподаватель',
  timezone: 'UTC',
  version: 1,
};
const account = { student_id: 7, price: '25.00', currency: 'EUR', version: 4 };
const statement: Statement = { account, balance: 2, items: [], next_cursor: null };
const ledgerKey = [1, teacher.id, teacher.role, 'ledger', account.student_id];
const button = (name: string) => screen.getByRole('button', { name });

function overview(profile: Profile = teacher) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: profile, generation: 1 }}>
        <BillingOverview />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it('opens the studio summary on demand, keeps currencies separate and links each pupil to billing', async () => {
  const month = today(teacher.timezone).slice(0, 7);
  const accounts = [
    { student_id: 7, name: 'Катя', price: '25.00', currency: 'EUR', balance: -1 },
    { student_id: 9, name: 'Марк', price: null, currency: null, balance: 0 },
  ];
  const get = vi
    .spyOn(api, 'GET')
    .mockResolvedValueOnce({
      data: { month, income: { EUR: '50.00', USD: '14.00' }, accounts },
      response: new Response(),
    })
    .mockResolvedValueOnce({
      data: { month: monthAt(month, -1), income: {}, accounts },
      response: new Response(),
    });
  const actor = overview();
  expect(get).not.toHaveBeenCalled();
  await actor.click(button('Сводка оплат'));
  const dialog = within(screen.getByRole('dialog', { name: 'Оплаты студии' }));
  await dialog.findByText('50.00 EUR');
  expect(dialog.getByText('14.00 USD')).toBeTruthy();
  expect(dialog.getByText(/по времени студии · UTC/)).toBeTruthy();
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/v2/billing', {
    signal: expect.any(AbortSignal),
    params: { query: { month, overview: true } },
  });
  expect(dialog.getByRole('link', { name: /Катя.*25.00 EUR.*Остаток · -1/ }).getAttribute('href')).toBe(
    '#billing/7',
  );
  expect(dialog.getByRole('link', { name: /Марк.*Тариф не настроен/ }).getAttribute('href')).toBe(
    '#billing/9',
  );
  await actor.click(button('Предыдущий месяц'));
  await dialog.findByText('Платежей за этот месяц пока нет.');
  expect(get).toHaveBeenLastCalledWith(
    '/api/v2/billing',
    expect.objectContaining({
      params: { query: { month: monthAt(month, -1), overview: true } },
    }),
  );
  expect(dialog.queryByText('14.00 USD')).toBeNull();
  expect(dialog.getByText('Остаток · -1').dataset.low).toBe('true');
  await actor.click(button('Закрыть'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(button('Сводка оплат'));
});

it('retries the overview and hides cached financial data when access is revoked', async () => {
  const get = vi
    .spyOn(api, 'GET')
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', 'Нет связи'))
    .mockResolvedValueOnce({
      data: { month: '2031-02', income: { EUR: '10.05' }, accounts: [] },
      response: new Response(),
    })
    .mockRejectedValueOnce(new RequestError(403, 'forbidden', 'Нет доступа'));
  const actor = overview();
  await actor.click(button('Сводка оплат'));
  await screen.findByText('Нет связи');
  await actor.click(button('Повторить запрос'));
  await screen.findByText('10.05 EUR');
  expect(screen.getByRole('link', { name: 'К ученикам' }).getAttribute('href')).toBe('#students');
  await actor.click(button('Обновить оплаты'));
  await screen.findByText('Нет доступа');
  expect(screen.queryByText('10.05 EUR')).toBeNull();
  expect(get).toHaveBeenCalledTimes(3);
});

it.each(['student', 'support'] as const)('does not offer or load the overview for %s', (role) => {
  const get = vi.spyOn(api, 'GET');
  overview({ ...teacher, role });
  expect(screen.queryByRole('button')).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

function mount(initial: Statement = statement) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  const server = { data: initial };
  vi.spyOn(api, 'GET').mockImplementation(async (path) => ({
    data: path === '/api/v2/billing' ? { income: { EUR: '50.00' } } : server.data,
    response: new Response(),
  }));
  client.setQueryData(ledgerKey, initial);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: teacher, generation: 1 }}>
        <Ledger student_id={account.student_id} studentName="Катя" />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return { client, server, actor: userEvent.setup() };
}

it('sets the first rate inline and edits an existing rate in a versioned dialog', async () => {
  const put = vi.spyOn(api, 'PUT').mockResolvedValue({ data: account, response: new Response() });
  const { actor, server } = mount({ ...statement, account: null, balance: 0 });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Внести оплату')).toBeNull();
  await actor.type(screen.getByLabelText('Стоимость занятия'), '25,0');
  await actor.clear(screen.getByLabelText('Валюта'));
  await actor.type(screen.getByLabelText('Валюта'), 'eur');
  server.data = statement;
  await actor.click(button('Сохранить тариф'));
  expect(put).toHaveBeenCalledExactlyOnceWith('/api/v2/students/{student_id}/rate', {
    params: { path: { student_id: 7 } },
    body: { expected_version: null, currency: 'EUR', price: '25.00' },
  });
  await actor.click(await screen.findByText('Изменить тариф'));
  const dialog = within(screen.getByRole('dialog', { name: 'Тариф за занятие' }));
  expect(dialog.getByText('Катя')).toBeTruthy();
  const price = dialog.getByLabelText('Стоимость занятия');
  expect(document.activeElement).toBe(price);
  await actor.clear(price);
  await actor.type(price, '30');
  await actor.click(button('Сохранить тариф'));
  expect(put).toHaveBeenLastCalledWith('/api/v2/students/{student_id}/rate', {
    params: { path: { student_id: 7 } },
    body: { expected_version: 4, currency: 'EUR', price: '30.00' },
  });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('previews a signed adjustment, rejects zero and never posts money for it', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  const { actor, server } = mount();
  await actor.click(button('Скорректировать'));
  const dialog = within(screen.getByRole('dialog', { name: 'Скорректировать остаток' }));
  expect(dialog.queryByLabelText(/Сумма/)).toBeNull();
  const count = dialog.getByLabelText('Изменение числа занятий');
  await actor.type(count, '0');
  await actor.click(button('Сохранить корректировку'));
  expect(post).not.toHaveBeenCalled();
  await actor.clear(count);
  await actor.type(count, '-3');
  expect(dialog.getByText('Останется занятий · -1')).toBeTruthy();
  await actor.type(dialog.getByLabelText('Комментарий'), 'Исправление');
  server.data = { ...statement, balance: -1 };
  await actor.click(button('Сохранить корректировку'));
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/v2/students/{student_id}/entries', {
    headers: { 'Idempotency-Key': expect.any(String) },
    params: { path: { student_id: 7 } },
    body: { expected_version: 4, lessons: -3, kind: 'adjustment', amount: '0.00', note: 'Исправление' },
  });
  await screen.findByText('Осталось занятий · -1');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('replays a lost first rate response with the original version after a server refresh', async () => {
  const put = vi
    .spyOn(api, 'PUT')
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', 'Нет связи'))
    .mockResolvedValueOnce({ data: account, response: new Response() });
  const { actor, server } = mount({ ...statement, account: null, balance: 0 });
  await actor.type(screen.getByLabelText('Стоимость занятия'), '25');
  await actor.clear(screen.getByLabelText('Валюта'));
  await actor.type(screen.getByLabelText('Валюта'), 'EUR');
  server.data = statement;
  await actor.click(button('Сохранить тариф'));
  await actor.click(await screen.findByRole('button', { name: 'Повторить отправку' }));
  await screen.findByText('Внести оплату');
  expect(put).toHaveBeenCalledTimes(2);
  expect(put.mock.calls[0]).toEqual(put.mock.calls[1]);
  expect(put.mock.calls[1]?.[1]).toMatchObject({ body: { expected_version: null } });
  expect(screen.queryByText('Данные изменились')).toBeNull();
});

it('keeps the original single-lesson quote when retrying without manual entry', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', 'Нет связи'))
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  const { actor, server } = mount();
  await actor.click(button('Внести оплату'));
  expect(screen.getByLabelText<HTMLInputElement>('Количество занятий').value).toBe('1');
  expect(screen.getByLabelText<HTMLInputElement>('Сумма в EUR').value).toBe('25.00');
  expect(screen.getByText('Останется занятий · 3')).toBeTruthy();
  server.data = {
    ...statement,
    account: { ...account, version: 6, currency: 'USD', price: '9.00' },
    balance: 3,
  };
  await actor.click(button('Записать оплату'));
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { kind: 'payment', lessons: 1, amount: '25.00' },
  });
  await screen.findByText('9.00 USD за занятие');
  const retry = await screen.findByRole('button', { name: 'Повторить отправку' });
  expect(screen.getByLabelText<HTMLInputElement>('Сумма в EUR').value).toBe('25.00');
  expect(screen.getByText('Останется занятий · 3')).toBeTruthy();
  await actor.click(retry);
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
});

it('replays a lost payment response after the ledger has already advanced', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', 'Нет связи'))
    .mockResolvedValueOnce({ data: { id: 9, version: 5 }, response: new Response() });
  const { actor, server } = mount();
  await actor.click(button('Внести оплату'));
  await actor.type(screen.getByLabelText('Количество занятий'), '2');
  server.data = { ...statement, account: { ...account, version: 5 }, balance: 4 };
  await actor.click(button('Записать оплату'));
  await screen.findByText('Осталось занятий · 4');
  await actor.click(await screen.findByRole('button', { name: 'Повторить отправку' }));
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(post.mock.calls[1]?.[1]).toMatchObject({ body: { expected_version: 4 } });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('retries the same payment unchanged and gives a restored tariff a new key after errors', async () => {
  const failure = new RequestError(503, 'unavailable', 'Нет связи');
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ data: { id: 9, version: 5 }, response: new Response() });
  const { actor } = mount();
  await actor.click(button('Внести оплату'));
  const dialog = within(screen.getByRole('dialog', { name: 'Внести оплату' }));
  await actor.type(dialog.getByLabelText('Количество занятий'), '4');
  const total = dialog.getByLabelText<HTMLInputElement>('Сумма в EUR');
  expect(total.value).toBe('100.00');
  expect(dialog.getByText('Останется занятий · 6')).toBeTruthy();
  await actor.clear(total);
  await actor.type(total, '75');
  await actor.click(button('Записать оплату'));
  await actor.click(await dialog.findByText('Повторить отправку'));
  await dialog.findByText('Повторить отправку');
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { kind: 'payment', lessons: 4, amount: '75.00', expected_version: 4 },
  });
  await actor.click(dialog.getByText(/По тарифу/));
  expect(total.value).toBe('100.00');
  await actor.click(button('Записать оплату'));
  const first = post.mock.calls[0]?.[1] as { headers: Record<string, string> } | undefined;
  expect(post.mock.calls[2]?.[1]).toMatchObject({
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { kind: 'payment', amount: '100.00' },
  });
  expect(post.mock.calls[2]?.[1]).not.toMatchObject({ headers: first?.headers });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps the original currency and forecast on conflict until the teacher reloads', async () => {
  const { actor, client } = mount();
  await actor.click(button('Внести оплату'));
  const dialog = within(screen.getByRole('dialog', { name: 'Внести оплату' }));
  await actor.type(dialog.getByLabelText('Количество занятий'), '2');
  await act(() => {
    client.setQueryData(ledgerKey, {
      ...statement,
      balance: 6,
      account: { ...account, version: 5, currency: 'RUB', price: '1200.00' },
    });
  });
  await dialog.findByText('Данные изменились');
  expect(dialog.getByText('Останется занятий · 4')).toBeTruthy();
  expect(dialog.getByLabelText<HTMLInputElement>('Сумма в EUR').value).toBe('50.00');
  expect(button('Записать оплату').hasAttribute('disabled')).toBe(true);
  await actor.click(dialog.getByText('Загрузить с сервера'));
  await actor.type(dialog.getByLabelText('Количество занятий'), '2');
  expect(dialog.getByText('Останется занятий · 8')).toBeTruthy();
  expect(dialog.getByLabelText<HTMLInputElement>('Сумма в RUB').value).toBe('2400.00');
});

it('shows a compact journal with historical rates and all purchased lessons', async () => {
  const items = Array.from({ length: 5 }, (_, id) => ({
    id,
    kind: id === 4 ? 'payment' : 'charge',
    amount: '60.00',
    lessons: id === 4 ? 6 : -1,
    price: '10.00',
    currency: 'USD',
    lesson_id: id === 4 ? null : id + 3,
    lesson_deleted: id === 1,
    note: 'Запись ' + id,
    created_at: '2031-02-01T10:00:00Z',
  }));
  const { actor } = mount({ ...statement, items });
  expect(screen.getByText('Оплачено всего · 6')).toBeTruthy();
  expect(screen.getAllByRole('article')).toHaveLength(4);
  expect(
    screen.getAllByRole('link', { name: 'К уроку' }).map((link) => link.getAttribute('href')),
  ).toEqual(['#lesson/3', '#lesson/5', '#lesson/6']);
  expect(screen.getByText('Занятие в корзине')).toBeTruthy();
  expect(screen.getAllByText(/2031/)).toHaveLength(4);
  expect(screen.queryByText('Запись 4')).toBeNull();
  await actor.click(button('Показать ещё'));
  expect(screen.getByText('Запись 4')).toBeTruthy();
  expect(screen.getByText('60.00 USD')).toBeTruthy();
  expect(screen.getByText('Пакет · +6 зан.')).toBeTruthy();
  expect(screen.getAllByText(/Тариф 10.00 USD/)).toHaveLength(5);
  expect(screen.queryByText('Показать ещё')).toBeNull();
});
