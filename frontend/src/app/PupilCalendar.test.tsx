import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Lesson } from '../features/planning';
import { api, RequestError } from '../shared/api/client';
import { Account, type Profile } from '../shared/api/queries';
import Calendar from './Calendar';

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

const user: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Тест',
  timezone: 'Asia/Shanghai',
  version: 1,
};
const month = '2038-04';
const lesson: Lesson = {
  id: 5,
  title: 'В кафе',
  student_id: 3,
  material_id: 6,
  start: '2038-04-04T22:00:00Z',
  duration: 45,
  status: 'planned',
  version: 1,
};
const cancelled: Lesson = {
  ...lesson,
  id: 6,
  title: '  ',
  start: '2038-04-05T22:00:00Z',
  status: 'cancelled',
};
const goal = 'Научиться спрашивать дорогу. '.repeat(8).trim();
const plans = [{ month, goal, items: [{ title: 'Закрытая тема' }] }];
const scope = [1, user.id, user.role];

function show(day = '', load: 'plans' | 'lessons' | 'none' = 'none') {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  client.setQueryData([...scope, 'students', false], []);
  if (load !== 'plans') client.setQueryData([...scope, 'plans', user.student_id], plans);
  if (load !== 'lessons')
    client.setQueryData([...scope, 'lessons', 0, user.timezone, month], [lesson, cancelled]);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Calendar month={month} studentId={99} day={day} action="series" />
      </Account.Provider>
    </QueryClientProvider>,
  );
}

it('keeps the public goal near the month grid, then puts the selected day first without losing the expanded goal', () => {
  show();
  const plan = screen.getByRole('region', { name: 'Цель месяца' });
  const agenda = screen.getByRole('region', { name: 'Список занятий' });
  expect(plan.compareDocumentPosition(agenda) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText(goal)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Показать цель полностью' }));
  expect(within(plan).getByText(goal)).toBeTruthy();
  expect(screen.queryByText('Закрытая тема')).toBeNull();
  expect(screen.queryByLabelText('По ученику')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  const link = screen.getByRole('link', {
    name: 'В кафе',
    description: /5 апр.*06:00.*Запланировано.*45 мин/,
  });
  expect(link.getAttribute('href')).toBe('#lesson/5');
  fireEvent.click(screen.getByRole('button', { name: '5 апреля, занятий 1' }));
  expect(agenda.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(plan).getByText(goal)).toBeTruthy();
  const row = screen.getByRole('article');
  expect(row.querySelector('time')?.dateTime).toBe(lesson.start);
  expect(row.querySelector('time')?.textContent).toMatch(/06:00.*45 мин/);
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть цель' }));
  expect(screen.queryByText(goal)).toBeNull();
});

it('distinguishes a cancellation from a free day and returns to the month from the empty day', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: '6 апреля, занятий 0, отменено 1' }));
  const agenda = within(screen.getByRole('region', { name: 'Список занятий' }));
  expect(agenda.getByText('0')).toBeTruthy();
  expect(agenda.getByText('Отменено занятий · 1')).toBeTruthy();
  expect(
    agenda.getByRole('link', { name: 'Без темы', description: /Отменено/ }).getAttribute('href'),
  ).toBe('#lesson/6');
  fireEvent.click(screen.getByRole('button', { name: '7 апреля, занятий 0' }));
  expect(agenda.queryByRole('article')).toBeNull();
  fireEvent.click(agenda.getByRole('button', { name: 'Показать занятия за месяц' }));
  expect(agenda.getAllByRole('article')).toHaveLength(2);
  expect(history.state.calendarDay).toBeNull();
});

it('retries the signed-in pupil’s goal independently from the day opened from a lesson', async () => {
  const get = vi
    .spyOn(api, 'GET')
    .mockRejectedValueOnce(new RequestError(503, 'offline', 'Нет связи'))
    .mockResolvedValueOnce({
      data: { items: [{ month, goal: 'Покупки' }], next_cursor: null },
      response: new Response(),
    });
  show('2038-04-05', 'plans');
  const alert = await screen.findByRole('alert');
  expect(screen.getByRole('region', { name: 'Цель месяца' }).contains(alert)).toBe(true);
  expect(screen.getByRole('link', { name: 'В кафе' })).toBeTruthy();
  fireEvent.click(within(alert).getByRole('button', { name: 'Повторить запрос' }));
  await screen.findByText('Покупки');
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenLastCalledWith(
    '/api/v2/students/{student_id}/plans',
    expect.objectContaining({
      params: { path: { student_id: 3 }, query: {} },
    }),
  );
  expect(screen.getByRole('button', { name: '5 апреля, занятий 1' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
});

it('keeps an unavailable lesson count unknown until the selected day loads on retry', async () => {
  const get = vi
    .spyOn(api, 'GET')
    .mockRejectedValueOnce(new RequestError(503, 'offline', 'Нет связи'))
    .mockResolvedValueOnce({
      data: { items: [lesson, cancelled], next_cursor: null },
      response: new Response(),
    });
  show('2038-04-05', 'lessons');
  const agenda = within(screen.getByRole('region', { name: 'Список занятий' }));
  await agenda.findByRole('alert');
  expect(screen.getByRole('button', { name: '5 апреля' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByText('На этот день занятий нет.')).toBeNull();
  fireEvent.click(agenda.getByRole('button', { name: 'Повторить запрос' }));
  await agenda.findByRole('link', { name: 'В кафе' });
  expect(agenda.getAllByRole('article')).toHaveLength(1);
  expect(get).toHaveBeenCalledTimes(2);
  for (const call of [1, 2]) {
    expect(get).toHaveBeenNthCalledWith(
      call,
      '/api/v2/lessons',
      expect.objectContaining({
        params: {
          query: { from: '2038-04-01T00:00:00+08:00', to: '2038-05-01T00:00:00+08:00' },
        },
      }),
    );
  }
});
