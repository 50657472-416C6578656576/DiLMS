import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { PlanningActions } from './Create';

afterEach(cleanup);

const user: Profile = {
  id: 1,
  name: 'Педагог',
  role: 'teacher',
  timezone: 'Europe/Moscow',
  student_id: null,
  version: 1,
};
const people = [
  { id: 8, name: 'Алиса', timezone: 'UTC', call_url: 'https://example.test/profile' },
  { id: 9, name: 'Борис', timezone: user.timezone, call_url: '' },
];

function show(
  initial: 'new' | 'series',
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } }),
) {
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  client.setQueryData(
    [1, 1, 'teacher', 'plans', 8],
    [
      {
        id: 1,
        month: '2037-02',
        version: 4,
        goal: 'В кафе',
        items: [{ material_id: 17, title: 'На улице' }],
      },
    ],
  );
  client.setQueryData([1, 1, 'teacher', 'plans', 9], []);
  function Planner() {
    const [action, setAction] = useState<string>(initial);
    return (
      <PlanningActions
        people={people}
        studentId={8}
        month="2037-02"
        action={action}
        onAction={setAction}
      />
    );
  }
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Planner />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return within(screen.getByRole('dialog'));
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function refreshPublication(client: QueryClient, published: boolean) {
  client.setQueryData(
    [1, 1, 'teacher', 'plans', 8],
    [{ id: 1, month: '2037-02', items: [{ material_id: 17, title: 'На улице', published }] }],
  );
}

it.each(['', 'https://example.test/lesson'])(
  'only sends an explicit call override (%s)',
  async (url) => {
    const post = vi.spyOn(api, 'POST').mockResolvedValue({
      data: { id: 1, start: '2037-02-01T10:00:00+03:00' },
      response: new Response(),
    });
    const panel = show('new');
    const link = panel.getByLabelText<HTMLInputElement>('Ссылка на встречу');
    expect(link.value).toBe('');
    expect(document.getElementById(link.getAttribute('aria-describedby')!)?.textContent).toContain(
      'ссылку из профиля',
    );
    expect(panel.getByText(/У ученика · .*07:00 · UTC/)).toBeTruthy();
    change('Тема', 'Парк');
    if (url) change('Ссылка на встречу', url);
    change('Ученик', '9');
    expect(link.value).toBe('');
    expect(panel.getByLabelText<HTMLInputElement>('Тема').value).toBe('');
    expect(panel.queryByText(/У ученика/)).toBeNull();
    change('Ученик', '8');
    expect(link.value).toBe(url);
    fireEvent.click(panel.getByRole('button', { name: 'Добавить урок' }));
    await screen.findByRole('link', { name: 'Открыть занятие' });
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: { student_id: 8, title: 'Парк', call_url: url },
    });
  },
);

it('warns and asks before linking a programme topic even when no other draft is at risk', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({
    data: { id: 1, start: '2037-02-01T10:00:00+03:00' },
    response: new Response(),
  });
  const panel = show('new');
  const save = panel.getByRole('button', { name: 'Добавить урок' });
  expect(panel.getByText(/До публикации занятие видите только вы/)).toBeTruthy();
  change('Из программы', '17');
  expect(panel.queryByText(/До публикации занятие видите только вы/)).toBeNull();
  expect(panel.getByText(/Если тема уже опубликована.*сразу увидит занятие в календаре/)).toBeTruthy();
  fireEvent.click(save);
  const question = within(screen.getByRole('dialog', { name: 'Подтвердите действие' }));
  expect(question.getByText(/Алиса.*сразу увидит занятие.*все занятия с этой темой/)).toBeTruthy();
  fireEvent.click(question.getByRole('button', { name: 'Отмена' }));
  expect(post).not.toHaveBeenCalled();
  expect(panel.getByLabelText<HTMLSelectElement>('Из программы').value).toBe('17');
  change('Из программы', '');
  expect(panel.queryByText(/Если тема уже опубликована/)).toBeNull();
  fireEvent.click(save);
  await screen.findByRole('link', { name: 'Открыть занятие' });
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { material_id: null } });
  expect(post.mock.calls[0]?.[1]).not.toHaveProperty('body.expected_published');
});

it.each([true, false])(
  'confirms the shared topic status and sends expected_published=%s',
  async (published) => {
    const post = vi.spyOn(api, 'POST').mockResolvedValue({
      data: { id: 1, start: '2037-02-01T10:00:00+03:00' },
      response: new Response(),
    });
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
    const panel = show('new', client);
    change('Из программы', '17');
    refreshPublication(client, published);
    const warning = published
      ? /Тема опубликована. Ученик сразу увидит занятие в календаре/
      : /Сейчас тема не опубликована. При публикации ученик увидит и это занятие/;
    await panel.findByText(warning);
    expect(panel.queryByText(/До публикации занятие видите только вы/)).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Добавить урок' }));
    const question = within(screen.getByRole('dialog', { name: 'Подтвердите действие' }));
    expect(question.getByText(warning)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(question.getByRole('button', { name: 'Подтвердить' }));
    await screen.findByRole('link', { name: 'Открыть занятие' });
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: { material_id: 17, expected_published: published },
    });
  },
);

it('cannot accept a stale warning if the topic is published during confirmation', async () => {
  const post = vi.spyOn(api, 'POST').mockRejectedValue(new Error('unexpected submission'));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  const panel = show('new', client);
  change('Из программы', '17');
  refreshPublication(client, false);
  await panel.findByText(/Сейчас тема не опубликована/);
  const save = panel.getByRole('button', { name: 'Добавить урок' });
  fireEvent.click(save);
  refreshPublication(client, true);
  await panel.findByText(/Тема опубликована. Ученик сразу увидит/);
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить' }));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(save);
  expect(screen.getByRole('dialog', { name: 'Подтвердите действие' }).textContent).toContain(
    'Тема опубликована',
  );
});

it('refreshes a publication conflict and asks again with the new visibility', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(409, 'calendar.publication', 'Доступ к теме изменился.'))
    .mockResolvedValueOnce({
      data: { id: 1, start: '2037-02-01T10:00:00+03:00' },
      response: new Response(),
    });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  const panel = show('new', client);
  vi.mocked(client.invalidateQueries).mockImplementationOnce(async () =>
    refreshPublication(client, true),
  );
  change('Из программы', '17');
  refreshPublication(client, false);
  await panel.findByText(/Сейчас тема не опубликована/);
  const save = panel.getByRole('button', { name: 'Добавить урок' });
  fireEvent.click(save);
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить' }));
  await panel.findByText(/Доступ к теме изменился/);
  await panel.findByText(/Тема опубликована. Ученик сразу увидит/);
  expect(panel.queryByRole('button', { name: 'Повторить отправку' })).toBeNull();
  fireEvent.click(save);
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить' }));
  await screen.findByRole('link', { name: 'Открыть занятие' });
  expect(post.mock.calls[0]?.[1]).toHaveProperty('body.expected_published', false);
  expect(post.mock.calls[1]?.[1]).toHaveProperty('body.expected_published', true);
});

it('keeps a programme selection with its pupil and does not send an unrelated new title', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({
    data: { id: 1, start: '2037-02-01T10:00:00+03:00' },
    response: new Response(),
  });
  const panel = show('new');
  change('Тема', 'Новая');
  change('Из программы', '17');
  change('Ученик', '9');
  expect(panel.getByLabelText<HTMLSelectElement>('Из программы').value).toBe('');
  change('Ученик', '8');
  expect(panel.getByLabelText<HTMLSelectElement>('Из программы').value).toBe('17');
  fireEvent.click(panel.getByRole('button', { name: 'Добавить урок' }));
  expect(
    screen.getByText(/Если тема уже опубликована.*Название новой темы будет потеряно/),
  ).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить' }));
  await screen.findByRole('link', { name: 'Открыть занятие' });
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { student_id: 8, title: '', material_id: 17 } });
  expect(post.mock.calls[0]?.[1]).not.toHaveProperty('body.expected_published');
});

it('requires a new choice if a selected topic disappears during a refresh', async () => {
  const post = vi.spyOn(api, 'POST').mockRejectedValue(new Error('unexpected submission'));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  const panel = show('new', client);
  change('Из программы', '17');
  client.setQueryData([1, 1, 'teacher', 'plans', 8], []);
  await panel.findByText(/Тема недоступна/);
  fireEvent.click(panel.getByRole('button', { name: 'Добавить урок' }));
  expect((await panel.findByRole('alert')).textContent).toContain('Выберите доступную тему');
  expect(screen.queryByRole('dialog', { name: 'Подтвердите действие' })).toBeNull();
  expect(post).not.toHaveBeenCalled();
  change('Из программы', '');
  expect(panel.getByLabelText('Тема')).toBeTruthy();
});

function openGoal() {
  fireEvent.click(screen.getByRole('button', { name: 'Цель месяца' }));
  return within(screen.getByRole('dialog', { name: 'Цель месяца' }));
}

it('saves just the selected pupil’s goal for another month without planning any lessons', async () => {
  const post = vi.spyOn(api, 'POST');
  const put = vi.spyOn(api, 'PUT').mockResolvedValue({
    data: { id: 2, month: '2037-04', version: 0, goal: 'В аэропорту', items: [] },
    response: new Response(),
  });
  const series = show('series');
  change('Ученик', '9');
  const start = series.getByLabelText<HTMLInputElement>(/Дата и время первого занятия/);
  fireEvent.change(start, { target: { value: '2037-03-15T13:00' } });
  const goal = openGoal();
  expect(goal.getByText('Борис')).toBeTruthy();
  expect(goal.getByLabelText<HTMLInputElement>('Месяц').value).toBe('2037-03');
  expect(goal.getByText(/ученик увидит цель при следующем открытии календаря/)).toBeTruthy();
  fireEvent.click(goal.getByRole('button', { name: 'Следующий месяц' }));
  fireEvent.change(goal.getByRole('textbox', { name: 'Цель месяца' }), {
    target: { value: 'В аэропорту' },
  });
  fireEvent.click(goal.getByRole('button', { name: 'Сохранить цель' }));
  await goal.findByText('Цель сохранена');
  expect(put).toHaveBeenCalledExactlyOnceWith('/api/v2/students/{student_id}/plans/{month}', {
    params: { path: { student_id: 9, month: '2037-04' } },
    body: { expected_version: null, goal: 'В аэропорту' },
  });
  fireEvent.click(goal.getByRole('button', { name: 'Закрыть' }));
  expect(start.isConnected && start.value).toBe('2037-03-15T13:00');
  expect(post).not.toHaveBeenCalled();
  expect(location.hash).toBe('');
});

it('keeps the series preview intact and never sends its topics when editing an existing goal', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: {
      items: [
        {
          id: 1,
          month: '2037-02',
          version: 4,
          goal: 'В кафе',
          items: [{ material_id: 17, title: 'На улице' }],
        },
      ],
      next_cursor: null,
    },
    response: new Response(),
  });
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { confirmed: 'reviewed' }, response: new Response() });
  const put = vi.spyOn(api, 'PUT').mockResolvedValue({
    data: {
      id: 1,
      month: '2037-02',
      version: 5,
      goal: 'В театре',
      items: [{ material_id: 17, title: 'На улице' }],
    },
    response: new Response(),
  });
  const series = show('series');
  change('Темы по одной на строку', 'Парк\nДом');
  change('Количество занятий', '2');
  fireEvent.click(series.getByRole('button', { name: 'Проверить даты' }));
  const confirm = await series.findByRole('button', { name: 'Подтвердить серию' });
  const trigger = series.getByRole('button', { name: 'Цель месяца' });
  trigger.focus();
  const goal = openGoal();
  const current = await goal.findByDisplayValue('В кафе');
  expect(goal.queryByText(/Темы месяца/)).toBeNull();
  fireEvent.change(current, { target: { value: 'В театре' } });
  fireEvent.click(goal.getByRole('button', { name: 'Сохранить цель' }));
  await goal.findByText('Цель сохранена');
  expect(put.mock.calls[0]?.[1]).toHaveProperty('body', { expected_version: 4, goal: 'В театре' });
  fireEvent.click(goal.getByRole('button', { name: 'Закрыть' }));
  expect(screen.queryByRole('dialog', { name: 'Цель месяца' })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(series.getByLabelText<HTMLTextAreaElement>('Темы по одной на строку').value).toBe('Парк\nДом');
  expect(series.getByRole('button', { name: 'Подтвердить серию' })).toBe(confirm);
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(confirm);
  await screen.findByRole('link', { name: 'Открыть в календаре' });
  expect(post.mock.calls[1]?.[1]).toMatchObject({
    body: {
      confirmed: 'reviewed',
      dates: [{ title: 'Парк' }, { title: 'Дом' }],
    },
  });
});

it('protects the goal across month changes, close, errors and a concurrent edit', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  const put = vi
    .spyOn(api, 'PUT')
    .mockRejectedValueOnce(new RequestError(409, 'plan.version', 'План изменился'))
    .mockResolvedValueOnce({
      data: { id: 1, month: '2037-02', version: 6, goal: 'В театре', items: [] },
      response: new Response(),
    });
  show('series', client);
  const goal = openGoal();
  const text = goal.getByDisplayValue<HTMLTextAreaElement>('В кафе');
  fireEvent.change(text, { target: { value: 'В театре' } });
  fireEvent.click(goal.getByRole('button', { name: 'Следующий месяц' }));
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(goal.getByLabelText<HTMLInputElement>('Месяц').value).toBe('2037-02');
  fireEvent.click(goal.getByRole('button', { name: 'Закрыть' }));
  fireEvent.click(screen.getByRole('button', { name: 'Продолжить редактирование' }));
  vi.mocked(client.invalidateQueries).mockImplementationOnce(async () => {
    client.setQueryData(
      [1, 1, 'teacher', 'plans', 8],
      [{ id: 1, month: '2037-02', version: 5, goal: 'В музее', items: [] }],
    );
  });
  const save = goal.getByRole<HTMLButtonElement>('button', { name: 'Сохранить цель' });
  fireEvent.click(save);
  await goal.findByText(/Цель на сервере · В музее/);
  expect(text.isConnected && text.value).toBe('В театре');
  expect(save.disabled).toBe(true);
  expect(put).toHaveBeenCalledOnce();
  fireEvent.click(goal.getByRole('button', { name: 'Оставить мой вариант' }));
  fireEvent.click(save);
  await goal.findByText('Цель сохранена');
  expect(put.mock.calls[1]?.[1]).toHaveProperty('body', { expected_version: 5, goal: 'В театре' });
});

it('keeps separate series drafts and asks before discarding another pupil’s topics', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { confirmed: 'ok' }, response: new Response() });
  const panel = show('series');
  const titles = panel.getByLabelText<HTMLTextAreaElement>('Темы по одной на строку');
  change('Темы по одной на строку', 'Парк');
  change('Ученик', '9');
  expect(titles.value).toBe('');
  change('Темы по одной на строку', 'Театр');
  fireEvent.click(panel.getByRole('button', { name: 'Проверить даты' }));
  fireEvent.click(await panel.findByRole('button', { name: 'Подтвердить серию' }));
  expect(screen.getByText(/Черновики других учеников будут потеряны/)).toBeTruthy();
  expect(post).toHaveBeenCalledOnce();
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: {
      student_id: 9,
      dates: expect.arrayContaining([expect.objectContaining({ title: 'Театр' })]),
    },
  });
  expect(JSON.stringify(post.mock.calls)).not.toContain('Парк');
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  change('Ученик', '8');
  expect(panel.queryByRole('button', { name: 'Подтвердить серию' })).toBeNull();
  expect(titles.value).toBe('Парк');
  change('Ученик', '9');
  expect(titles.value).toBe('Театр');
});

it('warns when shortening a series and restores the omitted topics if the teacher adds dates back', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { confirmed: 'ok' }, response: new Response() });
  const panel = show('series');
  change('Темы по одной на строку', 'Парк\n\nТеатр\n  ');
  change('Количество занятий', '2');
  expect(panel.getByText(/Темы после строки 2/)).toBeTruthy();
  const check = panel.getByRole('button', { name: 'Проверить даты' });
  fireEvent.click(check);
  fireEvent.click(await panel.findByRole('button', { name: 'Подтвердить серию' }));
  expect(screen.getByText(/Темы сверх числа занятий будут потеряны/)).toBeTruthy();
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  change('Количество занятий', '3');
  expect(panel.queryByText(/Темы после строки/)).toBeNull();
  fireEvent.click(check);
  fireEvent.click(await panel.findByRole('button', { name: 'Подтвердить серию' }));
  await screen.findByRole('link', { name: 'Открыть в календаре' });
  expect(post.mock.calls[2]?.[1]).toMatchObject({
    body: {
      confirmed: 'ok',
      dates: [{ title: 'Парк' }, { title: 'Урок 2' }, { title: 'Театр' }],
    },
  });
});
