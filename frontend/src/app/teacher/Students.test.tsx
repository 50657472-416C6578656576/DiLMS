import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError, type Read } from '../../shared/api/client';
import { Account, type Profile } from '../../shared/api/queries';
import { StudentPage, Students } from './Students';

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

const user: Profile = {
  id: 2,
  role: 'teacher',
  name: 'Преподаватель',
  timezone: 'UTC',
  student_id: null,
  version: 1,
};
const scope = [1, user.id, user.role];
const person = {
  id: 7,
  name: 'Алиса',
  timezone: 'Asia/Kolkata',
  version: 3,
  goal: 'Общение',
  level: 'B1',
  linked: true,
  archived: false,
  call_url: 'https://example.test/lesson',
  profession: 'Инженер',
  interests: 'Книги',
  preferences: 'Утром',
  notes: { value: '' },
  continuation: { value: '' },
  revision: { value: '' },
} satisfies Read<'/api/v2/students'>['items'][number];
const archived = { ...person, archived: true, version: 4 };
const offline = new RequestError(503, 'offline', 'Нет связи');

function open(
  node: ReactNode,
  {
    people = [person],
    card = person,
    lessons = [],
  }: {
    people?: Read<'/api/v2/students'>['items'];
    card?: Read<'/api/v2/students'>['items'][number];
    lessons?: object[];
  } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  client.setQueryData([...scope, 'students', false], people);
  client.setQueryData([...scope, 'students', true], [archived]);
  client.setQueryData([...scope, 'student', person.id], card);
  for (const id of [0, person.id]) client.setQueryData([...scope, 'lessons', id, 'UTC', ''], lessons);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>{node}</Account.Provider>
    </QueryClientProvider>,
  );
}

it('keeps the active count, search and enrolment action when looking for a pupil in the archive', () => {
  open(<Students />, {
    people: [
      { ...person, id: 8, name: 'Яна' },
      { ...person, id: 9, name: 'анна' },
    ],
  });
  expect(screen.getAllByRole('link')[0]?.textContent).toContain('анна');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'АЛИСА' } });
  expect(screen.getByText('Сбросить поиск')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Архив' }));
  expect(screen.getByRole('button', { name: 'Активные · 2' })).toBeTruthy();
  expect(screen.getByDisplayValue('АЛИСА')).toBeTruthy();
  const row = screen.getByRole('link', { name: /Алиса/ });
  expect(row.textContent).toContain('сейчас +5:30 ч');
  expect(row.textContent).toContain('Доступ закрыт');
  expect(row.textContent).not.toContain('Есть доступ');
  fireEvent.click(screen.getByRole('button', { name: 'Добавить ученика' }));
  expect(screen.getByRole('dialog', { name: 'Новый ученик' })).toBeTruthy();
});

it('moves the restored row into the active list even if the following read fails', async () => {
  vi.spyOn(api, 'GET').mockRejectedValue(offline);
  vi.spyOn(api, 'POST').mockResolvedValueOnce({
    data: { ...person, version: 5 },
    response: new Response(),
  });
  open(<Students />, { people: [{ ...person, id: 8, name: 'Яна' }], card: archived });
  fireEvent.click(screen.getByText('Архив'));
  fireEvent.click(screen.getByText('Восстановить'));
  fireEvent.click(screen.getByText('Подтвердить'));
  await screen.findByText('Архив пуст');
  fireEvent.click(screen.getByText('Активные · 2'));
  expect(screen.getByRole('link', { name: /Алиса/ }).textContent).toContain('Есть доступ');
});

it('keeps an automatically opened first enrolment and its command after the response is lost', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(offline)
    .mockResolvedValueOnce({
      data: { ...person, linked: false },
      response: new Response(),
    });
  vi.spyOn(api, 'GET').mockRejectedValue(offline);
  open(<Students />, { people: [] });
  const form = within(screen.getByRole('dialog', { name: 'Новый ученик' }));
  fireEvent.change(form.getByLabelText('Имя'), { target: { value: 'Алиса' } });
  fireEvent.click(form.getByRole('button', { name: 'Добавить ученика' }));
  const retry = await form.findByRole('button', { name: 'Повторить отправку' });
  expect(screen.getByRole('dialog', { name: 'Новый ученик' })).toBeTruthy();
  expect(form.getByDisplayValue('Алиса')).toBeTruthy();
  fireEvent.click(retry);
  await waitFor(() => expect(location.hash).toBe('#student/7'));
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(history.state.inviteStudent).toBe(7);
});

it('opens shared bookmarks and the profile meeting, and limits the lesson list to the selected month', () => {
  const lesson = {
    id: 20,
    title: 'Встреча',
    status: 'completed',
    duration: 60,
    start: '2021-03-01T10:00:00Z',
  };
  open(
    <StudentPage id={7} month="2021-03">
      Программа
    </StudentPage>,
    { lessons: [{ ...lesson, id: 19, title: 'В феврале', start: '2021-02-28T10:00:00Z' }, lesson] },
  );
  expect(screen.getByRole('link', { name: 'Обсудить' }).getAttribute('href')).toBe('#bookmarks/7');
  expect(screen.getByRole('link', { name: 'Видеовстреча' }).getAttribute('href')).toBe(person.call_url);
  expect(screen.getByText('Инженер')).toBeTruthy();
  expect(screen.getByText('Проведено уроков · 2')).toBeTruthy();
  expect(screen.getByText('Домашние работы').getAttribute('href')).toBe('#works/7/homework');
  expect(screen.getByText('Встреча')).toBeTruthy();
  expect(screen.queryByText('В феврале')).toBeNull();
  fireEvent.click(screen.getByText('Все занятия'));
  expect(screen.getByText('В феврале')).toBeTruthy();
  fireEvent.click(screen.getByText('За выбранный месяц'));
  expect(screen.queryByText('В феврале')).toBeNull();
});

it('offers the unlinked pupil an invitation, planning and work, hiding shared bookmarks and unsafe calls', () => {
  open(<StudentPage id={7}>Программа</StudentPage>, {
    card: { ...person, linked: false, call_url: 'http://example.test' },
  });
  expect(screen.queryByText('Обсудить')).toBeNull();
  expect(screen.queryByText('Видеовстреча')).toBeNull();
  expect(screen.getByText('Работы ученика').getAttribute('href')).toBe('#works/7');
  expect(screen.getByText('Новое занятие')).toBeTruthy();
  fireEvent.click(screen.getByText('Пригласить ученика'));
  expect(screen.getByRole('dialog', { name: 'Приглашение ученика' })).toBeTruthy();
});

it.each([false, true])(
  'retries the confirmed archive action with the same key and version (restore: %s)',
  async (restore) => {
    vi.spyOn(api, 'GET').mockRejectedValue(offline);
    const post = vi
      .spyOn(api, 'POST')
      .mockRejectedValueOnce(offline)
      .mockResolvedValueOnce({
        data: restore ? { ...person, version: 5 } : archived,
        response: new Response(),
      });
    const card = restore ? archived : person;
    open(<StudentPage id={7}>Программа</StudentPage>, { card });
    const action = restore ? 'Восстановить' : 'В архив';
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Подтвердить'));
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить отправку' }));
    fireEvent.click(screen.getByText('Подтвердить'));
    await screen.findByRole('button', { name: restore ? 'В архив' : 'Восстановить' });
    expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: { expected_version: card.version },
      headers: { 'Idempotency-Key': expect.any(String) },
    });
    expect(!!screen.queryByText('Обсудить')).toBe(restore);
  },
);
