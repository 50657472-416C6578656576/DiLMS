import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Lesson } from '../../features/planning';
import { api } from '../../shared/api/client';
import { Account, type Profile } from '../../shared/api/queries';
import Today from './Today';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const user: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'Asia/Shanghai',
  version: 1,
  messenger_url: '',
};
const lesson: Lesson = {
  id: 9,
  title: 'Topic',
  student_id: 3,
  material_id: 6,
  start: '2038-04-04T22:00:00Z',
  duration: 60,
  status: 'planned',
  version: 1,
};

function show(lessons: Lesson[], call?: string, nextId = 9) {
  vi.useFakeTimers({ now: new Date('2038-04-04T22:30:00Z') });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const scope = [1, user.id, user.role];
  client.setQueryData([...scope, 'lessons', 0, user.timezone, ''], lessons);
  client.setQueryData([...scope, 'home'], { lessons: [{ ...lesson, id: nextId }], next_call_url: call });
  client.setQueryData([...scope, 'works', 3], []);
  client.setQueryData([...scope, 'word-shortcut', 3], false);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Today />
      </Account.Provider>
    </QueryClientProvider>,
  );
}

it('shows a live local time range when the pupil is already on the following calendar day', () => {
  show([lesson]);
  expect(screen.getByText('Идёт занятие')).toBeTruthy();
  expect(screen.getByText('Сегодня, 06:00–07:00')).toBeTruthy();
  expect(screen.getByText('Расписание на сегодня')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Открыть урок' }).getAttribute('href')).toBe('#lesson/9');
});

it('updates a rescheduled lesson and newly assigned homework while Today stays open', async () => {
  const moved = { ...lesson, start: '2038-04-04T23:15:00Z' };
  const work = {
    id: 8,
    lesson_id: lesson.id,
    block_id: 7,
    mode: 'homework',
    status: 'draft',
    priority: true,
    prompt: 'A new exercise',
    attempts: [],
  };
  vi.spyOn(api, 'GET').mockImplementation(async (path) => {
    const response = new Response();
    if (path === '/api/v2/assignments/{assignment_id}') return { data: work, response };
    const items = path === '/api/v2/lessons' ? [moved] : [work];
    return { data: { items, next_cursor: null }, response };
  });
  show([lesson]);
  expect(screen.getByText('Идёт занятие')).toBeTruthy();
  expect(screen.queryByText(work.prompt)).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_100);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(screen.getByText('Ближайшее занятие')).toBeTruthy();
  expect(screen.getByText('Сегодня, 07:15–08:15')).toBeTruthy();
  expect(screen.getByRole('link', { name: /A new exercise/ }).getAttribute('href')).toBe('#work/9/7');
});

it.each([
  ['https://example.test/lesson', 9, true],
  ['https://example.test/old', 10, false],
  ['http://example.test', 9, false],
] as const)('only links the matching secure call on Today (%s, %i)', (url, id, expected) => {
  show([lesson], url, id);
  const link = screen.queryByRole('link', { name: 'К звонку' });
  if (!expected) return expect(link).toBeNull();
  expect(link?.getAttribute('href')).toBe(url);
  expect(link?.getAttribute('target')).toBe('_blank');
});

it('does not use a previous call URL while the same meeting is being rescheduled', () => {
  show([{ ...lesson, version: 2, start: '2038-04-04T22:15:00Z' }], 'https://example.test/old');
  expect(screen.queryByRole('link', { name: 'К звонку' })).toBeNull();
});

it('acknowledges a cancelled lesson and presents the next four meetings for an empty day', () => {
  show([
    { ...lesson, status: 'cancelled' },
    ...[6, 7, 8, 9, 10].map((day) => ({
      ...lesson,
      id: day + 10,
      title: 'Class ' + day,
      start: '2038-04-' + String(day).padStart(2, '0') + 'T09:00:00Z',
    })),
  ]);
  expect(screen.getByText('Ближайшее занятие')).toBeTruthy();
  expect(screen.getByText('Ближайшие уроки')).toBeTruthy();
  expect(screen.getAllByRole('link', { name: /Class/ })).toHaveLength(4);
  expect(screen.queryByText('Class 10')).toBeNull();
  expect(screen.getByText('Сегодня отменено').parentElement?.textContent).toContain('Topic');
  expect(screen.queryByRole('link', { name: /Topic/ })).toBeNull();
});

it('offers a useful start when neither lessons, assignments nor words exist yet', () => {
  show([]);
  expect(screen.getByText('Пока нет новых занятий')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Открыть словарь' }).getAttribute('href')).toBe('#words');
  expect(screen.queryByText(/У меня пять минут/)).toBeNull();
  expect(screen.getByRole('link', { name: 'На потом' }).getAttribute('href')).toBe('#bookmarks');
  expect(screen.getByRole('link', { name: 'Практика' }).getAttribute('href')).toBe('#practice');
});
