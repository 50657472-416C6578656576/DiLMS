import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import type { Lesson } from '../api';
import { CopyProgram } from './CopyProgram';
import { Program } from './Create';

afterEach(cleanup);

const user: Profile = {
  id: 1,
  name: 'Педагог',
  role: 'teacher',
  student_id: null,
  version: 1,
  timezone: 'Europe/Moscow',
};
const people = [
  { id: 8, name: 'Алиса', timezone: user.timezone, call_url: '' },
  { id: 9, name: 'Борис', timezone: 'UTC', call_url: '' },
];
const month = '2037-01';
const lesson: Lesson = {
  id: 11,
  material_id: 45,
  student_id: 8,
  title: 'В кафе',
  status: 'planned',
  version: 2,
  start: '2037-01-31T09:00:00Z',
  duration: 40,
};
const cancelled: Lesson = {
  ...lesson,
  id: 12,
  material_id: 46,
  title: '',
  status: 'cancelled',
  start: '2037-01-07T10:00:00Z',
};

function show(page: 'program' | 'copy') {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  for (const id of [8, 9]) client.setQueryData([1, 1, 'teacher', 'plans', id], []);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {page === 'program' ? (
          <Program studentId={8} initialMonth={month} />
        ) : (
          <CopyProgram
            people={people}
            lessons={[lesson, cancelled]}
            source={8}
            month={month}
            zone={user.timezone}
          />
        )}
      </Account.Provider>
    </QueryClientProvider>,
  );
  if (page === 'copy') click('Копировать программу');
  return client;
}

function change(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}
function reply(data: object) {
  return { data, response: new Response() };
}
function checked(title: string, confirmed = 'checked') {
  return reply({
    confirmed,
    goal: null,
    items: [{ title, duration: 40, start: '2037-02-28T09:00:00Z' }],
  });
}

it('keeps new topic ids and version if the list refresh is unavailable, without creating the topic twice', async () => {
  const saved = {
    id: 5,
    month,
    version: 0,
    goal: 'Путешествие',
    items: [{ material_id: 7, title: 'Музей', position: 0 }],
  };
  const put = vi
    .spyOn(api, 'PUT')
    .mockResolvedValueOnce(reply(saved))
    .mockResolvedValueOnce(reply({ ...saved, version: 1, goal: 'Билеты' }));
  show('program');
  const topics = 'Добавить темы по одной на строку';
  change('Цель месяца', saved.goal);
  change(topics, 'Музей\n\n' + 'Я'.repeat(251));
  click('Сохранить');
  expect((await screen.findByRole('alert')).textContent).toContain('Строка 3');
  expect(put).not.toHaveBeenCalled();
  change(topics, Array(101).fill('Музей').join('\n'));
  click('Сохранить');
  expect((await screen.findByRole('alert')).textContent).toContain('до 100 тем');
  expect(put).not.toHaveBeenCalled();
  change(topics, ' Музей \n');
  click('Сохранить');
  await screen.findByRole('checkbox', { name: /Музей/ });
  expect(screen.getByLabelText<HTMLTextAreaElement>(topics).value).toBe('');
  expect(put.mock.calls[0]?.[1]).toMatchObject({
    body: { expected_version: null, goal: saved.goal, items: [{ title: 'Музей' }] },
  });
  change('Цель месяца', 'Билеты');
  click('Сохранить');
  await screen.findByRole('status');
  expect(put.mock.calls[1]?.[1]).toHaveProperty('body', { expected_version: 0, goal: 'Билеты' });
});

it('counts and toggles all lessons, keeps edited times in a short month and shows the verified copy in both zones', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce(checked('Проверенная тема'))
    .mockRejectedValueOnce(new RequestError(409, 'calendar.preview_changed', 'Обновите программу'))
    .mockResolvedValueOnce(checked('Обновлённая тема', 'next'))
    .mockResolvedValueOnce(reply({}));
  show('copy');
  expect(screen.getByText('Выбрано · 1 из 2')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Выбрать все'));
  expect(screen.getByText('Выбрано · 2 из 2')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Снять выделение'));
  click('Проверить копию');
  await screen.findByText(/Выберите занятия для копирования/);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /В кафе/ }));
  change('Кому', '9');
  const slot = screen.getByLabelText<HTMLInputElement>(/Время новой встречи · В кафе/);
  expect(slot.value).toBe('2037-02-28T12:00');
  fireEvent.change(slot, { target: { value: '2037-02-26T14:15' } });
  change('На какой месяц', '2037-03');
  expect(slot.value).toBe('2037-03-31T14:15');
  change('На какой месяц', '2037-02');
  expect(slot.value).toBe('2037-02-26T14:15');
  click('Проверить копию');
  const list = within(await screen.findByRole('list', { name: 'Новые занятия' }));
  expect(list.getByText('Проверенная тема')).toBeTruthy();
  expect(list.getByText(/14:15 · 40 мин/)).toBeTruthy();
  expect(list.getByText(/У ученика · .*11:15 · UTC/)).toBeTruthy();
  click('Вернуться к изменениям');
  expect(document.activeElement).toBe(screen.getByLabelText('Кому'));
  click('Скопировать');
  await screen.findByText(/Проверьте копию ещё раз/);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Скопировать' }).disabled).toBe(true);
  click('Проверить копию');
  await screen.findByText('Обновлённая тема');
  click('Скопировать');
  await screen.findByRole('link', { name: 'Открыть календарь · Борис' });
  expect(post.mock.calls[3]?.[1]).toMatchObject({ body: { confirmed: 'next' } });
});

it('loads only the requested outline, isolates adaptations by recipient and confirms the adapted plan verbatim', async () => {
  const get = vi.spyOn(api, 'GET').mockResolvedValue(
    reply({
      material_id: 45,
      version: 3,
      outline: ['goals — Заказать кофе', 'Часы работы\nМеню'],
    }),
  );
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce(checked('В кафе'))
    .mockResolvedValueOnce(checked('В кафе'))
    .mockResolvedValueOnce(checked('Кондитерская'))
    .mockResolvedValueOnce(reply({}));
  show('copy');
  expect(get).not.toHaveBeenCalled();
  change(/Тема урока · В кафе/, 'Кондитерская');
  fireEvent.click(screen.getAllByText('Адаптировать план урока')[0]!);
  const goals = await screen.findByLabelText<HTMLTextAreaElement>('Цели урока');
  expect(goals.value).toBe('Заказать кофе');
  expect(get).toHaveBeenCalledOnce();
  expect(get).toHaveBeenCalledWith(
    '/api/v2/lessons/{lesson_id}/outline',
    expect.objectContaining({ params: { path: { lesson_id: 11 } } }),
  );
  fireEvent.change(goals, { target: { value: 'Заказать торт' } });
  change('Кому', '9');
  expect(screen.getByLabelText<HTMLInputElement>(/Тема урока · В кафе/).value).toBe('В кафе');
  click('Проверить копию');
  await screen.findByRole('button', { name: 'Скопировать' });
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { student_id: 9, dates: [{ include_outline: false }] },
  });
  expect(JSON.stringify(post.mock.calls[0])).not.toContain('Кондитерская');
  expect(JSON.stringify(post.mock.calls[0])).not.toContain('Заказать торт');
  change('Кому', '8');
  fireEvent.click(screen.getByLabelText('Скопировать планы уроков'));
  click('Проверить копию');
  await screen.findByText(/Не удалось проверить изменённую тему/);
  expect(screen.queryByRole('button', { name: 'Скопировать' })).toBeNull();
  click('Проверить копию');
  await screen.findByText('Изменённый план урока');
  click('Скопировать');
  await screen.findByRole('link', { name: 'Открыть календарь · Алиса' });
  for (const call of post.mock.calls.slice(2))
    expect(call[1]).toMatchObject({
      body: {
        student_id: 8,
        dates: [
          {
            lesson_id: 11,
            title: 'Кондитерская',
            include_outline: true,
            material_id: 45,
            outline_version: 3,
            outline: ['goals — Заказать торт', 'Часы работы\nМеню'],
          },
        ],
      },
    });
});

it('blocks edits to an outline from a different material and omits the title for unnamed lessons', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue(
    reply({ material_id: 99, version: 3, outline: ['Скрытое поле'] }),
  );
  const post = vi.spyOn(api, 'POST').mockResolvedValueOnce(checked(''));
  show('copy');
  fireEvent.click(screen.getAllByText('Адаптировать план урока')[0]!);
  await screen.findByText(/Тема изменилась/);
  expect(screen.queryByText('Скрытое поле')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: /В кафе/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Без темы/ }));
  click('Проверить копию');
  await screen.findByRole('button', { name: 'Скопировать' });
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { dates: [{ lesson_id: 12, include_outline: false }] },
  });
  expect(post.mock.calls[0]?.[1]).not.toHaveProperty('body.dates.0.title');
});
